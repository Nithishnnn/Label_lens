"""
backend/services/gemini_service.py
Official Google Gemini API Service (replaces obsolete Qwen / Ollama integration).
Uses the official `google-genai` Python SDK.

Guarantees:
  - Backend-only GEMINI_API_KEY (never exposed or logged).
  - Strict Pydantic schema validation of every Gemini response.
  - Zero hallucination: missing fields stay null; source_text cites OCR/label evidence.
  - Multimodal cross-checking: analyzes OCR text + original packaging image bytes.
  - Exponential backoff ONLY for transient errors (429, 5xx, timeouts).
  - Single JSON-repair retry on malformed JSON; never fabricates results.
"""

import json
import logging
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional, Tuple

from pydantic import BaseModel, Field, ValidationError

from services.config import get_settings
from services.image_preprocessing import resize_for_gemini

logger = logging.getLogger("LabelLensGemini")

try:
    from google import genai
    from google.genai import errors as genai_errors
    from google.genai import types as genai_types

    GENAI_SDK_AVAILABLE = True
    GENAI_IMPORT_ERROR: Optional[str] = None
except Exception as _exc:
    genai = None  # type: ignore
    genai_errors = None  # type: ignore
    genai_types = None  # type: ignore
    GENAI_SDK_AVAILABLE = False
    GENAI_IMPORT_ERROR = str(_exc)


# ==============================================================================
# Strict Pydantic Schemas for Gemini Structured Output
# ==============================================================================
class IngredientAnalysisItem(BaseModel):
    name: str
    category: str = "other"
    risk_level: Literal["low", "medium", "high", "unknown"] = "unknown"
    explanation: str = ""
    source_text: Optional[str] = None


class NutritionAnalysis(BaseModel):
    calories: Optional[str] = None
    protein: Optional[str] = None
    carbohydrates: Optional[str] = None
    sugar: Optional[str] = None
    fat: Optional[str] = None
    saturated_fat: Optional[str] = None
    sodium: Optional[str] = None
    serving_size: Optional[str] = None


class AllergenAnalysisItem(BaseModel):
    name: str
    detected: bool = True
    explanation: Optional[str] = None
    source_text: Optional[str] = None


class ComplianceViolationItem(BaseModel):
    issue: str
    severity: Literal["High", "Medium", "Low"] = "Medium"
    clause: str = "FSSAI Labelling & Display Regulations 2020"
    regulation_source: Optional[str] = None


class GeminiFoodLabelAnalysis(BaseModel):
    product_name: Optional[str] = None
    brand_name: Optional[str] = None
    food_category: Optional[str] = None
    net_quantity: Optional[str] = None
    fssai_license_number: Optional[str] = None
    dietary_type: Optional[Literal["Vegetarian", "Non-Vegetarian", "Vegan", "Not Declared"]] = "Not Declared"
    manufacturing_date: Optional[str] = None
    expiry_date: Optional[str] = None
    batch_number: Optional[str] = None
    ingredients: List[IngredientAnalysisItem] = Field(default_factory=list)
    nutrition: NutritionAnalysis = Field(default_factory=NutritionAnalysis)
    allergens: List[AllergenAnalysisItem] = Field(default_factory=list)
    additives: List[str] = Field(default_factory=list)
    preservatives: List[str] = Field(default_factory=list)
    artificial_colours: List[str] = Field(default_factory=list)
    sweeteners: List[str] = Field(default_factory=list)
    veg_logo_detected: Optional[bool] = None
    non_veg_logo_detected: Optional[bool] = None
    barcode_value: Optional[str] = None
    safety_status: Literal["safe", "warning", "unsafe", "unknown"] = "unknown"
    safety_score: Optional[int] = Field(default=None, ge=0, le=100)
    compliance_status: Literal["Compliant", "Needs Review", "Potentially Non-Compliant"] = "Needs Review"
    compliance_score: Optional[int] = Field(default=None, ge=0, le=100)
    health_score: Optional[int] = Field(default=None, ge=0, le=100)
    warnings: List[str] = Field(default_factory=list)
    missing_information: List[str] = Field(default_factory=list)
    violations: List[ComplianceViolationItem] = Field(default_factory=list)
    consumer_advice: Optional[str] = None
    explanation: str = ""
    analysis_confidence: Optional[float] = Field(default=None, ge=0.0, le=100.0)


SYSTEM_PROMPT = """You are LabelLens, an evidence-grounded Food Label Analysis AI assisting consumers and FSSAI compliance reviewers.

Analyze the provided OCR-extracted food label text (and packaging image(s) if attached). Cross-check OCR mistakes carefully against the visible packaging image(s).

STRICT ANTI-HALLUCINATION RULES:
1. NEVER invent, guess, or assume ingredients, nutrition values, allergens, expiry dates, license numbers, or brands.
2. If a field is NOT clearly visible on the image OR present in the OCR text, set it to null (or [] for lists).
3. Include `source_text` quoting the matching label text for each ingredient and allergen whenever available.
4. Distinguish clearly between OCR/label facts and your AI interpretation in `explanation`.
5. Do NOT classify `safety_status` as `"safe"` merely because no harmful ingredient was detected — if label data is missing/incomplete/illegible, set `safety_status` to `"unknown"` and list what is missing in `missing_information`.
6. Never present `safety_score` as a medical or government certification.
7. For `safety_status`:
   - `"safe"`: Clear, complete label with low nutritional/additive risk and no major statutory gaps.
   - `"warning"`: Moderate sugar/fat/sodium, regulated additives of concern, or missing minor/recommended declarations.
   - `"unsafe"`: High nutritional/additive hazard, banned substance, contradicting/misleading claim, or missing critical statutory declarations with severe risk.
   - `"unknown"`: Insufficient legible label evidence to judge.
8. Check for Veg (green dot in green square) and Non-Veg (brown triangle/dot in brown square) emblems visually if images are provided.
9. Extract INS/E-number additives, preservatives, artificial colours, and sweeteners explicitly visible on the label.
10. Respond STRICTLY with valid JSON matching the requested schema (no markdown fences, no commentary outside JSON)."""


def _clean_json_text(raw: str) -> str:
    t = (raw or "").strip()
    if "```" in t:
        m = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", t, re.IGNORECASE)
        if m:
            t = m.group(1).strip()
    brace = re.search(r"(\{[\s\S]*\})", t)
    if brace:
        t = brace.group(1).strip()
    return t


def _is_transient_error(exc: Exception) -> bool:
    """Distinguishes retryable transient errors (429/5xx/timeouts) from permanent auth/400 errors."""
    status = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if isinstance(status, int):
        if status in (400, 401, 403, 404):
            return False
        if status in (408, 429, 500, 502, 503, 504):
            return True
    msg = str(exc).lower()
    if any(tok in msg for tok in ("api_key_invalid", "invalid api key", "permission_denied", "unauthenticated", "not_found")):
        return False
    return any(tok in msg for tok in ("429", "rate limit", "resource_exhausted", "timeout", "timed out", "503", "502", "504", "500", "unavailable", "connection reset"))


def _build_client(api_key: str):
    if not GENAI_SDK_AVAILABLE or genai is None:
        raise RuntimeError(f"google-genai SDK not installed: {GENAI_IMPORT_ERROR}")
    return genai.Client(api_key=api_key)


def check_gemini_health() -> Dict[str, object]:
    """Reports live Gemini configuration status without leaking API keys."""
    s = get_settings()
    return {
        "status": "configured" if (s["gemini_configured"] and GENAI_SDK_AVAILABLE) else ("sdk_missing" if not GENAI_SDK_AVAILABLE else "not_configured"),
        "sdk": "google-genai" if GENAI_SDK_AVAILABLE else None,
        "model": s["gemini_model"],
        "api_key_present": bool(s["gemini_configured"]),
    }


def analyze_food_label_with_gemini(
    ocr_text: str,
    image_bytes_list: Optional[List[bytes]] = None,
    retrieved_regulations: Optional[List[Dict[str, Any]]] = None,
    max_retries: int = 3,
    timeout_s: float = 45.0,
) -> Tuple[Optional[GeminiFoodLabelAnalysis], Optional[str], str]:
    """
    Calls Google Gemini API to analyze extracted OCR text (+ original packaging images).

    Returns:
      (validated GeminiFoodLabelAnalysis or None, error_message or None, model_label)
    """
    settings = get_settings()
    api_key = str(settings["gemini_api_key"])
    model_name = str(settings["gemini_model"])

    if not api_key:
        return None, "GEMINI_API_KEY is not configured in backend/.env.", "not_configured"
    if not GENAI_SDK_AVAILABLE or genai_types is None:
        return None, f"google-genai SDK unavailable: {GENAI_IMPORT_ERROR}", "sdk_unavailable"

    if not (ocr_text or "").strip() and not image_bytes_list:
        return None, "No OCR text or packaging images provided for Gemini analysis.", model_name

    # Build grounded prompt context
    reg_snippet = ""
    if retrieved_regulations:
        lines = []
        for item in retrieved_regulations[:4]:
            for r in (item.get("results") or [])[:1]:
                lines.append(f"- {r.get('source', 'FSSAI')} (p.{r.get('page', '?')}): {str(r.get('text', ''))[:260]}")
        if lines:
            reg_snippet = "\n\nRETRIEVED FSSAI REGULATORY CONTEXT:\n" + "\n".join(lines)

    user_text = (
        "Analyze the following packaged food label using ONLY visible evidence.\n\n"
        f"OCR-EXTRACTED TEXT:\n---\n{(ocr_text or '[No OCR text extracted]').strip()}\n---"
        f"{reg_snippet}\n\n"
        "Cross-check the attached image(s) (if any) to fix obvious OCR misreads on ingredients, nutrition values, "
        "dates, FSSAI license, and Veg/Non-Veg logo. Use null for anything not clearly readable."
    )

    contents: List[Any] = [user_text]
    for raw_bytes in (image_bytes_list or [])[:4]:
        try:
            compact_bytes, mime = resize_for_gemini(raw_bytes, max_side=1600, quality=88)
            contents.append(genai_types.Part.from_bytes(data=compact_bytes, mime_type=mime))
        except Exception as img_err:
            logger.warning(f"Skipping unreadable image attachment for Gemini: {type(img_err).__name__}")

    config = genai_types.GenerateContentConfig(
        system_instruction=SYSTEM_PROMPT,
        temperature=0.0,
        response_mime_type="application/json",
        response_schema=GeminiFoodLabelAnalysis,
        http_options=genai_types.HttpOptions(timeout=int(timeout_s * 1000)),
    )

    client = _build_client(api_key)
    last_error: Optional[str] = None
    raw_output_text: Optional[str] = None

    for attempt in range(max_retries):
        try:
            resp = client.models.generate_content(
                model=model_name,
                contents=contents,
                config=config,
            )
            raw_output_text = getattr(resp, "text", None) or ""
            if not raw_output_text.strip():
                raise ValueError("Gemini returned an empty response.")

            cleaned = _clean_json_text(raw_output_text)
            parsed = json.loads(cleaned)
            validated = GeminiFoodLabelAnalysis.model_validate(parsed)
            logger.info(
                f"Gemini ({model_name}) analysis succeeded: "
                f"safety={validated.safety_status}, ingredients={len(validated.ingredients)}"
            )
            return validated, None, f"Google Gemini ({model_name})"

        except (json.JSONDecodeError, ValidationError) as parse_err:
            last_error = f"Gemini returned invalid structured output: {type(parse_err).__name__}"
            logger.warning(f"{last_error} (attempt {attempt + 1}/{max_retries})")
            # Single limited JSON repair retry
            if attempt == 0 and raw_output_text:
                try:
                    repair_resp = client.models.generate_content(
                        model=model_name,
                        contents=[
                            "Fix the following malformed JSON so it strictly matches the schema. "
                            "Do NOT invent or add missing data; keep unavailable fields as null.\n\n"
                            + raw_output_text[:6000]
                        ],
                        config=genai_types.GenerateContentConfig(
                            temperature=0.0,
                            response_mime_type="application/json",
                            response_schema=GeminiFoodLabelAnalysis,
                        ),
                    )
                    repaired = GeminiFoodLabelAnalysis.model_validate(
                        json.loads(_clean_json_text(getattr(repair_resp, "text", "") or ""))
                    )
                    return repaired, None, f"Google Gemini ({model_name})"
                except Exception as repair_err:
                    logger.warning(f"Gemini JSON repair attempt failed: {type(repair_err).__name__}")
                    last_error = f"Gemini response failed schema validation: {repair_err}"
            break

        except Exception as exc:
            err_name = type(exc).__name__
            status_code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
            # Never log raw key or request payload
            safe_msg = re.sub(r"AQ\.[A-Za-z0-9._-]+|AIza[A-Za-z0-9_-]+", "[REDACTED]", str(exc))[:240]
            last_error = f"Gemini API error ({err_name}{f' {status_code}' if status_code else ''}): {safe_msg}"

            if not _is_transient_error(exc) or attempt >= max_retries - 1:
                logger.error(f"{last_error} (not retrying)")
                break

            backoff = min(10.0, 1.5 * (2 ** attempt))
            logger.warning(f"{last_error}; retrying in {backoff:.1f}s (attempt {attempt + 1}/{max_retries})")
            time.sleep(backoff)

    return None, last_error or "Gemini analysis failed.", f"Google Gemini ({model_name})"


def convert_gemini_to_labellens_views(
    analysis: GeminiFoodLabelAnalysis,
    model_label: str,
) -> Dict[str, Any]:
    """
    Maps validated GeminiFoodLabelAnalysis onto existing LabelLens view structures
    so the React UI displays real Gemini results with zero UI redesign.
    """
    nutrition_table: Dict[str, str] = {}
    n_map = {
        "Energy": analysis.nutrition.calories,
        "Protein": analysis.nutrition.protein,
        "Total Carbohydrates": analysis.nutrition.carbohydrates,
        "Total Sugars": analysis.nutrition.sugar,
        "Total Fat": analysis.nutrition.fat,
        "Saturated Fat": analysis.nutrition.saturated_fat,
        "Sodium": analysis.nutrition.sodium,
        "Serving Size": analysis.nutrition.serving_size,
    }
    for k, v in n_map.items():
        if v is not None and str(v).strip():
            nutrition_table[k] = str(v).strip()

    flat_nutrition = {
        "energy": analysis.nutrition.calories or "Not Available",
        "protein": analysis.nutrition.protein or "Not Available",
        "carbohydrates": analysis.nutrition.carbohydrates or "Not Available",
        "total_sugars": analysis.nutrition.sugar or "Not Available",
        "added_sugars": "Not Available",
        "total_fat": analysis.nutrition.fat or "Not Available",
        "saturated_fat": analysis.nutrition.saturated_fat or "Not Available",
        "trans_fat": "Not Available",
        "sodium": analysis.nutrition.sodium or "Not Available",
        "serving_basis": analysis.nutrition.serving_size or "Not Specified",
    }

    ingredients_list = [i.name for i in analysis.ingredients if i.name and i.name.strip()]
    detected_allergens = [a.name for a in analysis.allergens if a.detected and a.name]

    detected_items: List[str] = []
    if analysis.product_name:
        detected_items.append("Product Name")
    if analysis.brand_name:
        detected_items.append("Brand")
    if ingredients_list:
        detected_items.append("Ingredients")
    if nutrition_table:
        detected_items.append("Nutrition Table")
    if analysis.veg_logo_detected:
        detected_items.append("Veg Logo")
    elif analysis.non_veg_logo_detected:
        detected_items.append("Non-Veg Logo")
    if analysis.barcode_value:
        detected_items.append(f"Barcode ({analysis.barcode_value})")
    if analysis.fssai_license_number:
        detected_items.append("FSSAI License")
    if analysis.net_quantity:
        detected_items.append("Net Quantity")
    if analysis.manufacturing_date:
        detected_items.append("Manufacturing Date")
    if analysis.expiry_date:
        detected_items.append("Best Before / Expiry Date")

    structured = {
        "product_information": {
            "product_name": analysis.product_name,
            "product_name_confidence": analysis.analysis_confidence or 0.0,
            "brand_name": analysis.brand_name,
            "brand_confidence": analysis.analysis_confidence or 0.0,
            "food_category": analysis.food_category,
            "net_quantity": analysis.net_quantity,
            "net_quantity_confidence": analysis.analysis_confidence or 0.0,
        },
        "regulatory_details": {
            "fssai_license_number": analysis.fssai_license_number,
            "fssai_license_confidence": analysis.analysis_confidence or 0.0,
            "veg_logo_detected": bool(analysis.veg_logo_detected),
            "non_veg_logo_detected": bool(analysis.non_veg_logo_detected),
            "barcode_value": analysis.barcode_value,
        },
        "dates_and_batch": {
            "manufacturing_date": analysis.manufacturing_date,
            "expiry_date": analysis.expiry_date,
            "batch_number": analysis.batch_number,
        },
        "nutrition_table": nutrition_table,
        "ingredients_list": ingredients_list,
        "ingredient_details": [i.model_dump() for i in analysis.ingredients],
        "allergens": detected_allergens,
        "allergen_details": [a.model_dump() for a in analysis.allergens],
        "additives": analysis.additives,
        "preservatives": analysis.preservatives,
        "artificial_colours": analysis.artificial_colours,
        "sweeteners": analysis.sweeteners,
        "safety_status": analysis.safety_status,
        "safety_score": analysis.safety_score,
        "compliance_score": analysis.compliance_score,
        "compliance_status": analysis.compliance_status,
        "consumer_summary": {
            "product_title": analysis.product_name or "Unidentified Food Product",
            "detected_items": detected_items,
            "missing_items": list(analysis.missing_information),
            "health_highlights": {
                "sugar": analysis.nutrition.sugar or "Not Detected",
                "fat": analysis.nutrition.fat or "Not Detected",
                "sodium": analysis.nutrition.sodium or "Not Detected",
                "allergens_summary": ", ".join(detected_allergens) if detected_allergens else "None detected",
            },
            "consumer_advice": analysis.consumer_advice or analysis.explanation,
            "recommendation": " | ".join(analysis.warnings[:3]) if analysis.warnings else analysis.explanation,
        },
        "officer_report": {
            "overall_statutory_verdict": analysis.explanation,
            "violations": [v.model_dump() for v in analysis.violations],
            "recommended_enforcement_action": (
                "Review flagged violations under FSSAI Labelling Regulations 2020."
                if analysis.violations
                else "No critical statutory breach flagged from available label evidence."
            ),
        },
        "model_used": model_label,
        "analysis_timestamp": datetime.now(timezone.utc).isoformat(),
    }

    parsed_label_merged = {
        "product_information": {
            "product_name": analysis.product_name or "Packaged Food Product",
            "brand_name": analysis.brand_name or "",
            "net_quantity": analysis.net_quantity or "Not Available",
            "dietary_type": analysis.dietary_type or "Not Declared",
            "food_category": analysis.food_category or "Packaged Food",
        },
        "regulatory_details": {
            "fssai_license_number": analysis.fssai_license_number or "Not Available",
        },
        "manufacturing_and_expiry": {
            "manufacturing_date": analysis.manufacturing_date or "Not Available",
            "expiry_date": analysis.expiry_date or "Not Available",
            "batch_number": analysis.batch_number or "Not Available",
        },
        "ingredients": ingredients_list if ingredients_list else ["Not Available"],
        "ins_additive_codes": analysis.additives if analysis.additives else ["Not Available"],
        "allergens": detected_allergens if detected_allergens else ["None Declared"],
        "claims": [],
        "nutrition_facts": flat_nutrition,
    }

    return {
        "structured_inspection": structured,
        "parsed_label": parsed_label_merged,
        "nutrition_table": nutrition_table,
        "ingredients_list": ingredients_list,
        "gemini_analysis": analysis.model_dump(),
        "model_used": model_label,
    }
