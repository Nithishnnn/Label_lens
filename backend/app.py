"""
backend/app.py
==============================================================================
Module: LabelLens High-Performance REST API Server
Description:
    Exposes all LabelLens core audit engines over REST endpoints:
    - Computer Vision Preprocessing (OpenCV)
    - Text Extraction (PaddleOCR)
    - NLP Entity Parsing (Structured JSON)
    - Semantic Knowledge Retrieval (ChromaDB RAG over 2,241 FSSAI clauses)
    - AI Compliance Reasoning (Statutory Rules & Gazette Citations)
    - Clinical Health Risk & Demographic Profiling
    - ReportLab PDF Document Generation
    - Statutory Complaint Formulation & 4-Format Exports
    - SMTP Email Dispatch & WhatsApp Click-to-Chat Generation
    - SQLite & Supabase History Synchronization
==============================================================================
"""

import os
import sys
import json
import logging
import traceback
import uuid
from pathlib import Path
from datetime import datetime, timezone
from typing import Dict, Any, List, Optional, Tuple
from PIL import Image
import io

# Setup paths
BACKEND_DIR = Path(__file__).resolve().parent
REPO_ROOT = BACKEND_DIR.parent

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

# Safe Windows Protobuf settings & load environment variables early
os.environ["PROTOCOL_BUFFERS_PYTHON_IMPLEMENTATION"] = "python"

from dotenv import load_dotenv
for _env_candidate in (BACKEND_DIR / ".env", REPO_ROOT / ".env"):
    if _env_candidate.exists():
        load_dotenv(_env_candidate)
        break

from starlette.applications import Starlette
from starlette.responses import JSONResponse, FileResponse, Response
from starlette.routing import Route, Mount
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.staticfiles import StaticFiles

# Import core modular engines & services
import uuid
from services.config import get_settings, validate_startup_config
from services.image_preprocessing import validate_and_load_image
from services.ocr_service import (
    PADDLEOCR_AVAILABLE as OCR_AVAILABLE,
    PADDLEOCR_IMPORT_ERROR as OCR_IMPORT_ERROR,
    extract_label_ocr,
)
from services.gemini_service import (
    analyze_food_label_with_gemini,
    check_gemini_health,
    convert_gemini_to_labellens_views,
)
from src.parser import parse_food_label
from src.compliance_engine import AIComplianceEngine, run_compliance_audit
from src.health_engine import run_health_analysis
from src.report_generator import generate_audit_pdf, ReportGenerator
from src.complaint_generator import get_complaint_generator
from src.export_manager import get_export_manager
from src.email_service import get_email_service, SMTP_PRESETS
from src.whatsapp_service import get_whatsapp_service
from src.history_manager import get_history_manager
from src.multimodal_vision import synthesize_fallback_structured_inspection
from src.supabase_service import (
    ALLOWED_COMPLAINT_STATUSES,
    BUCKET_ANALYSIS_REPORTS,
    BUCKET_FOOD_LABELS,
    BUCKET_PRODUCT_IMAGES,
    BUCKET_USER_AVATARS,
    MAX_AVATAR_BYTES,
    MAX_IMAGE_BYTES,
    attach_complaint_evidence,
    check_supabase_health,
    create_food_scan_record,
    create_signed_url,
    delete_food_complaint,
    delete_user_scan,
    download_user_file,
    get_admin_client,
    get_authenticated_user,
    get_dashboard_stats,
    get_food_complaint,
    get_ocr_corrections,
    get_scan_detail,
    get_supabase_config,
    get_user_profile,
    list_food_complaints,
    list_user_scans,
    save_complete_scan_results,
    save_food_complaint,
    save_ocr_correction,
    save_supabase_complaint,
    sanitize_filename,
    update_food_scan,
    update_user_profile,
    upload_user_file,
)

validate_startup_config()

# Optional CV engine (for barcode / veg-symbol detection)
try:
    import cv2
    from src.vision_detector import run_complete_vision_inspection, assess_image_quality
    CV_AVAILABLE = True
    CV_IMPORT_ERROR = None
except Exception as _cv_err:
    cv2 = None
    run_complete_vision_inspection = None
    assess_image_quality = None
    CV_AVAILABLE = False
    CV_IMPORT_ERROR = str(_cv_err)

try:
    from src.retriever import get_retriever, retrieve_regulations_for_label
    from src.vector_store import get_database_stats
    RAG_AVAILABLE = True
    RAG_IMPORT_ERROR = None
except Exception as _rag_err:
    get_retriever = None
    retrieve_regulations_for_label = None
    get_database_stats = None
    RAG_AVAILABLE = False
    RAG_IMPORT_ERROR = str(_rag_err)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("LabelLensAPI")

EXPORTS_DIR = BACKEND_DIR / "complaints" / "exports"
REPORTS_DIR = BACKEND_DIR / "reports"
OUTPUTS_DIR = BACKEND_DIR / "outputs"
RAW_DIR = BACKEND_DIR / "data" / "raw"
RAW_DIR.mkdir(parents=True, exist_ok=True)


# ==============================================================================
# Helper functions
# ==============================================================================
def serialize_obj(obj: Any) -> Any:
    """Recursively serializes Pydantic models, Path objects, and sets to JSON-compatible types."""
    if hasattr(obj, "model_dump"):
        return obj.model_dump()
    if isinstance(obj, dict):
        return {k: serialize_obj(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple, set)):
        return [serialize_obj(i) for i in obj]
    if isinstance(obj, Path):
        return str(obj)
    return obj


# ==============================================================================
# API Endpoints
# ==============================================================================
async def health_check(request: Request) -> JSONResponse:
    """GET /api/health: Returns API and subsystem diagnostic metrics."""
    rag_ready = False
    total_chunks = 0
    if RAG_AVAILABLE and get_database_stats is not None:
        try:
            db_stats = get_database_stats()
            rag_ready = db_stats.get("is_ready", False)
            total_chunks = db_stats.get("total_chunks", 0)
        except Exception as e:
            logger.warning(f"ChromaDB health check warning: {e}")

    gemini_status = check_gemini_health()

    return JSONResponse({
        "status": "healthy",
        "service": "LabelLens AI Food Label Auditor API",
        "version": "2.0.0",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "subsystems": {
            "opencv_cv": {
                "status": "online" if CV_AVAILABLE else "unavailable",
                "error": CV_IMPORT_ERROR
            },
            "chromadb_rag": {
                "status": "online" if rag_ready else ("degraded" if RAG_AVAILABLE else "unavailable"),
                "total_chunks": total_chunks,
                "collection": "fssai_regulations",
                "error": RAG_IMPORT_ERROR
            },
            "paddleocr": {
                "status": "available" if OCR_AVAILABLE else "unavailable",
                "engine": "PaddleOCR PP-OCRv4 (Adaptive Multi-Pass + Reading Order)",
                "error": OCR_IMPORT_ERROR
            },
            "gemini_ai": gemini_status,
            "compliance_engine": {"status": "available", "provider": "Google Gemini (google-genai) + FSSAI Rule Engine"},
            "health_engine": {"status": "available", "thresholds": "FSSAI & WHO"},
            "supabase": check_supabase_health()
        }
    })


async def get_benchmark_samples(request: Request) -> JSONResponse:
    """GET /api/samples: Lists available benchmark food package samples."""
    samples = []
    if RAW_DIR.exists():
        for f in sorted(RAW_DIR.glob("*.png")):
            # Extract friendly label
            clean_name = f.stem.replace("_", " ").title()
            samples.append({
                "filename": f.name,
                "display_name": clean_name,
                "path": f"/api/samples/image/{f.name}"
            })
    return JSONResponse({"samples": samples, "total": len(samples)})


async def get_sample_image(request: Request) -> Response:
    """GET /api/samples/image/{filename}: Serves benchmark packaging photo."""
    filename = Path(request.path_params.get("filename", "")).name
    if not filename:
        return JSONResponse({"error": "Invalid filename"}, status_code=400)
    target = (RAW_DIR / filename).resolve()
    if target.parent != RAW_DIR.resolve() or not target.exists() or not target.is_file():
        return JSONResponse({"error": "Image file not found"}, status_code=404)
    return FileResponse(path=str(target), media_type="image/png")


async def scan_label_endpoint(request: Request) -> JSONResponse:
    """
    POST /api/audit/scan:
    Runs the complete 6-stage diagnostic pipeline:
    Images (Single or Multiple Packaging Panels) -> OpenCV Preprocess -> PaddleOCR -> 
    Combined Entity Parsing -> ChromaDB RAG -> AI Compliance -> Health Analysis.
    Supports uploading single or multiple files (front, back, side panels).
    """
    try:
        # Optional auth check: if caller provides a valid Bearer JWT, we auto-save
        # images, OCR, analysis, nutrition, allergens, PDF report, and activity to Supabase.
        auth_user = None
        auth_header = request.headers.get("authorization") or ""
        if auth_header.lower().startswith("bearer "):
            auth_user, auth_err = get_authenticated_user(request)
            if not auth_user:
                return JSONResponse({"success": False, "error": auth_err or "Unauthorized"}, status_code=401)

        content_type = request.headers.get("content-type", "")
        images: List[Image.Image] = []
        image_names: List[str] = []
        original_uploads: List[Dict[str, Any]] = []
        requested_scan_id: Optional[str] = None

        if "multipart/form-data" in content_type:
            form = await request.form()
            requested_scan_id = str(form.get("scan_id") or "").strip() or None
            if requested_scan_id:
                try:
                    requested_scan_id = str(uuid.UUID(requested_scan_id))
                except Exception:
                    requested_scan_id = None
            # Retrieve all uploaded files (handles both 'files' and 'file' field keys)
            file_items = form.getlist("files") or form.getlist("file")
            if not file_items:
                single = form.get("file") or form.get("files")
                if single and hasattr(single, "read"):
                    file_items = [single]

            seen_hashes = set()
            for item in file_items:
                if hasattr(item, "read"):
                    fbytes = await item.read()
                    if fbytes:
                        if len(fbytes) > MAX_IMAGE_BYTES:
                            return JSONResponse({
                                "success": False,
                                "error": f"Image exceeds maximum upload size of {MAX_IMAGE_BYTES // (1024 * 1024)} MB."
                            }, status_code=413)
                        import hashlib
                        fhash = hashlib.sha256(fbytes).hexdigest()
                        if fhash in seen_hashes:
                            continue
                        seen_hashes.add(fhash)
                        try:
                            im = Image.open(io.BytesIO(fbytes)).convert("RGB")
                            fname = getattr(item, "filename", f"panel_{len(images)+1}.jpg")
                            f_mime = (getattr(item, "content_type", "") or "image/jpeg").lower()
                            if f_mime not in ("image/jpeg", "image/jpg", "image/png", "image/webp"):
                                fmt = (im.format or "JPEG").upper()
                                f_mime = "image/png" if fmt == "PNG" else ("image/webp" if fmt == "WEBP" else "image/jpeg")
                            images.append(im)
                            image_names.append(fname)
                            original_uploads.append({"filename": fname, "bytes": fbytes, "content_type": f_mime})
                        except Exception as e:
                            logger.warning(f"Could not decode image panel '{getattr(item, 'filename', 'unknown')}': {e}")

            sample_name = form.get("sample_name")
            if not images and sample_name:
                safe_sample = Path(str(sample_name)).name
                sample_path = (RAW_DIR / safe_sample).resolve()
                if sample_path.parent == RAW_DIR.resolve() and sample_path.exists():
                    sbytes = sample_path.read_bytes()
                    images.append(Image.open(io.BytesIO(sbytes)).convert("RGB"))
                    image_names.append(safe_sample)
                    original_uploads.append({"filename": safe_sample, "bytes": sbytes, "content_type": "image/png"})
        else:
            try:
                body = await request.json()
                requested_scan_id = str(body.get("scan_id") or "").strip() or None
                if requested_scan_id:
                    try:
                        requested_scan_id = str(uuid.UUID(requested_scan_id))
                    except Exception:
                        requested_scan_id = None
                sample_name = body.get("sample_name")
                if sample_name:
                    safe_sample = Path(str(sample_name)).name
                    sample_path = (RAW_DIR / safe_sample).resolve()
                    if sample_path.parent == RAW_DIR.resolve() and sample_path.exists():
                        sbytes = sample_path.read_bytes()
                        images.append(Image.open(io.BytesIO(sbytes)).convert("RGB"))
                        image_names.append(safe_sample)
                        original_uploads.append({"filename": safe_sample, "bytes": sbytes, "content_type": "image/png"})
            except Exception:
                pass

        if not images:
            return JSONResponse({
                "success": False, 
                "error": "No food packaging images provided. Please select or capture at least one photo (front, back, or side panel) to audit."
            }, status_code=400)

        # 1. Validate images, inspect packaging symbols/barcodes, and run adaptive PaddleOCR
        settings = get_settings()
        ocr_langs = settings["ocr_langs"]
        raw_image_bytes: List[bytes] = []
        cv_inspection_results = []
        panel_extracted_texts: List[str] = []
        panel_ocr_details: List[Dict[str, Any]] = []
        all_lines: List[Dict[str, Any]] = []
        all_low_conf_lines: List[Dict[str, Any]] = []
        ocr_warnings: List[str] = []
        any_ing_section = False
        any_nutr_section = False

        for idx, item in enumerate(original_uploads, 1):
            fname = item["filename"]
            fbytes = item["bytes"]
            try:
                _, bgr_arr, img_meta = validate_and_load_image(fbytes, filename=fname)
            except ValueError as val_err:
                return JSONResponse({"success": False, "error": str(val_err)}, status_code=400)

            raw_image_bytes.append(fbytes)

            # OpenCV symbol & barcode detection
            if CV_AVAILABLE and cv2 is not None and run_complete_vision_inspection is not None:
                try:
                    cv_res = run_complete_vision_inspection(bgr_arr)
                    cv_inspection_results.append(cv_res)
                except Exception as cv_err:
                    logger.warning(f"CV inspection notice for '{fname}': {cv_err}")

            # Adaptive multi-pass PaddleOCR (preserves reading order & confidence scores)
            ocr_res = extract_label_ocr(bgr_arr, langs=ocr_langs, enable_region_retry=True)
            panel_ocr_details.append({
                "panel": idx,
                "filename": fname,
                "image_meta": img_meta,
                "extraction_status": ocr_res["extraction_status"],
                "average_confidence": ocr_res["average_confidence"],
                "strategy_used": ocr_res["strategy_used"],
                "strategies_tried": ocr_res["strategies_tried"],
                "has_ingredients_section": ocr_res["has_ingredients_section"],
                "has_nutrition_section": ocr_res["has_nutrition_section"],
                "warning": ocr_res["warning"],
            })
            if ocr_res["text"].strip():
                if len(original_uploads) > 1:
                    panel_extracted_texts.append(f"--- [PACKAGING PANEL {idx}: {fname}] ---\n{ocr_res['text'].strip()}")
                else:
                    panel_extracted_texts.append(ocr_res["text"].strip())
            for _ln in ocr_res["lines"]:
                all_lines.append({
                    **_ln,
                    "panel": idx,
                    "filename": fname,
                })
            for _lc in ocr_res["low_confidence_lines"]:
                all_low_conf_lines.append({
                    **_lc,
                    "panel": idx,
                    "filename": fname,
                })
            if ocr_res["has_ingredients_section"]:
                any_ing_section = True
            if ocr_res["has_nutrition_section"]:
                any_nutr_section = True
            if ocr_res["warning"]:
                ocr_warnings.append(ocr_res["warning"])

        # Combine CV inspection results across all panels
        combined_cv = {
            "quality_assessment": cv_inspection_results[0].get("quality_assessment", {}) if cv_inspection_results else {},
            "barcodes": {},
            "symbols": {
                "veg_symbol": {"detected": False, "confidence": 0.0},
                "non_veg_symbol": {"detected": False, "confidence": 0.0}
            }
        }
        for r in cv_inspection_results:
            if r.get("barcodes", {}).get("barcode_detected"):
                combined_cv["barcodes"] = r["barcodes"]
            if r.get("symbols", {}).get("veg_symbol", {}).get("detected"):
                combined_cv["symbols"]["veg_symbol"] = r["symbols"]["veg_symbol"]
            if r.get("symbols", {}).get("non_veg_symbol", {}).get("detected"):
                combined_cv["symbols"]["non_veg_symbol"] = r["symbols"]["non_veg_symbol"]

        extracted_text = "\n\n".join(panel_extracted_texts).strip()
        avg_confidence = (
            round(sum(float(b["confidence"]) for b in all_lines) / len(all_lines), 2)
            if all_lines
            else None
        )
        if not extracted_text:
            ocr_status = "unavailable" if not OCR_AVAILABLE else "empty"
            ocr_warning = ocr_warnings[0] if ocr_warnings else "No readable text could be extracted from the uploaded image(s)."
        elif any_ing_section and any_nutr_section and (avg_confidence or 0) >= 65.0:
            ocr_status = "complete"
            ocr_warning = None
        else:
            ocr_status = "partial"
            ocr_warning = "; ".join(dict.fromkeys(ocr_warnings)) if ocr_warnings else None

        ocr_metadata = {
            "extraction_status": ocr_status,
            "average_confidence": avg_confidence,
            "strategy_used": panel_ocr_details[0]["strategy_used"] if panel_ocr_details else "none",
            "has_ingredients_section": any_ing_section,
            "has_nutrition_section": any_nutr_section,
            "lines": [
                {
                    "text": b.get("text"),
                    "confidence": b.get("confidence"),
                    "bbox": b.get("bbox"),
                    "panel": b.get("panel", 1),
                    "filename": b.get("filename"),
                }
                for b in all_lines[:150]
            ],
            "low_confidence_lines": all_low_conf_lines[:50],
            "total_lines": len(all_lines),
            "panels": panel_ocr_details,
        }

        # 2. Deterministic NLP Entity Parsing (baseline, zero hallucination)
        parsed_json = parse_food_label(extracted_text)

        # 3. Optional ChromaDB RAG Retrieval (only when installed)
        retrieval_res = {"all_retrievals": [], "retrieval_summary": {"status": "unavailable", "total_regulatory_clauses_retrieved": 0}}
        if RAG_AVAILABLE and retrieve_regulations_for_label is not None and extracted_text:
            try:
                retrieval_res = retrieve_regulations_for_label(parsed_json, top_k=2)
            except Exception as rag_err:
                logger.warning(f"ChromaDB retrieval warning: {rag_err}")
                retrieval_res["retrieval_summary"]["error"] = str(rag_err)
        retrieved_regs = retrieval_res.get("all_retrievals", [])

        # 4. Official Google Gemini API Analysis (OCR text + original packaging images)
        gemini_analysis, gemini_error, gemini_model_label = analyze_food_label_with_gemini(
            ocr_text=extracted_text,
            image_bytes_list=raw_image_bytes,
            retrieved_regulations=retrieved_regs,
        )

        if gemini_analysis is not None:
            views = convert_gemini_to_labellens_views(gemini_analysis, gemini_model_label)
            vision_inspection = views["structured_inspection"]
            # Prefer Gemini cross-checked values while preserving extracted text
            parsed_json = views["parsed_label"]
            gemini_analysis_dict = views["gemini_analysis"]
        else:
            vision_inspection = synthesize_fallback_structured_inspection(extracted_text, combined_cv, parsed_json)
            vision_inspection["ai_error"] = gemini_error
            gemini_analysis_dict = {}

        # Cross-inject detected OpenCV barcode and symbols if found
        if combined_cv["barcodes"].get("barcode_detected"):
            b_val = combined_cv["barcodes"]["barcode_value"]
            vision_inspection.setdefault("regulatory_details", {})
            vision_inspection["regulatory_details"]["barcode_value"] = b_val
            vision_inspection["regulatory_details"]["barcode_confidence"] = combined_cv["barcodes"]["barcode_confidence"]
            det_items = vision_inspection.setdefault("consumer_summary", {}).setdefault("detected_items", [])
            if not any("Barcode" in str(it) for it in det_items):
                det_items.append(f"Barcode ({b_val})")

        if combined_cv["symbols"]["veg_symbol"].get("detected"):
            vision_inspection.setdefault("regulatory_details", {})
            vision_inspection["regulatory_details"]["veg_logo_detected"] = True
            vision_inspection["regulatory_details"]["veg_logo_confidence"] = combined_cv["symbols"]["veg_symbol"]["confidence"]
            det_items = vision_inspection.setdefault("consumer_summary", {}).setdefault("detected_items", [])
            if "Veg Logo" not in det_items:
                det_items.append("Veg Logo")
            miss_items = vision_inspection.setdefault("consumer_summary", {}).setdefault("missing_items", [])
            if "Veg / Non-Veg Logo" in miss_items:
                miss_items.remove("Veg / Non-Veg Logo")

        if combined_cv["symbols"]["non_veg_symbol"].get("detected"):
            vision_inspection.setdefault("regulatory_details", {})
            vision_inspection["regulatory_details"]["non_veg_logo_detected"] = True
            vision_inspection["regulatory_details"]["non_veg_logo_confidence"] = combined_cv["symbols"]["non_veg_symbol"]["confidence"]
            det_items = vision_inspection.setdefault("consumer_summary", {}).setdefault("detected_items", [])
            if "Non-Veg Logo" not in det_items:
                det_items.append("Non-Veg Logo")
            miss_items = vision_inspection.setdefault("consumer_summary", {}).setdefault("missing_items", [])
            if "Veg / Non-Veg Logo" in miss_items:
                miss_items.remove("Veg / Non-Veg Logo")

        # 5. Compliance Audit (reuses Gemini compliance output when available, else rule engine)
        if gemini_analysis is not None:
            from src.compliance_models import ComplianceResult, Violation, ComplianceWarning, MissingField
            c_violations = [
                Violation(
                    issue=v.issue,
                    severity=v.severity,
                    clause=v.clause,
                    regulation_source=v.regulation_source,
                )
                for v in gemini_analysis.violations
            ]
            c_warnings = [ComplianceWarning(message=w, category="General") for w in gemini_analysis.warnings]
            c_missing = [
                MissingField(
                    field_name=m,
                    statutory_requirement="Mandatory/recommended food label disclosure",
                    importance="Mandatory",
                )
                for m in gemini_analysis.missing_information
            ]
            c_score = gemini_analysis.compliance_score
            if c_score is None:
                c_score = gemini_analysis.safety_score if gemini_analysis.safety_score is not None else 0
            compliance_res = ComplianceResult(
                status=gemini_analysis.compliance_status,
                score=max(0, min(100, int(c_score))),
                violations=c_violations,
                warnings=c_warnings,
                matched_rules=[],
                missing_information=c_missing,
                reasoning=gemini_analysis.explanation or "Evaluated by Google Gemini from extracted packaging evidence.",
                confidence=round((gemini_analysis.analysis_confidence or 75.0) / 100.0, 2),
                model_used=gemini_model_label,
                audit_timestamp=datetime.now(timezone.utc).isoformat(),
            )
        else:
            compliance_res = run_compliance_audit(label_data=parsed_json, retrieved_regulations=retrieved_regs)

        # 6. Clinical Health Risk Analysis (deterministic evidence rules)
        health_res = run_health_analysis(parsed_json)

        # Build composite payload (OCR text preserved even if Gemini fails!)
        primary_name = ", ".join(image_names) if image_names else "packaging_panels.jpg"
        audit_payload = {
            "image_name": primary_name,
            "image_names": image_names,
            "panel_count": len(images),
            "ocr_warning": ocr_warning,
            "ocr_metadata": ocr_metadata,
            "ai_warning": gemini_error,
            "ai_model_used": gemini_model_label if gemini_analysis else compliance_res.model_used,
            "gemini_analysis": gemini_analysis_dict,
            "quality_assessment": combined_cv.get("quality_assessment", {}),
            "cv_objects": combined_cv,
            "raw_ocr_text": extracted_text,
            "parsed_label": parsed_json,
            "structured_inspection": vision_inspection,
            "nutrition_table": vision_inspection.get("nutrition_table", {}),
            "ingredients_list": vision_inspection.get("ingredients_list", []),
            "consumer_summary": vision_inspection.get("consumer_summary", {}),
            "officer_report": vision_inspection.get("officer_report", {}),
            "compliance_result": serialize_obj(compliance_res),
            "health_report": serialize_obj(health_res),
            "retrieved_regulations": retrieved_regs,
            "retrieval_summary": retrieval_res.get("retrieval_summary", {}),
            "audit_timestamp": datetime.now(timezone.utc).isoformat()
        }

        # Staged Supabase persistence when authenticated
        supabase_sync: Dict[str, Any] = {"saved": False, "reason": "unauthenticated"}
        if auth_user:
            import uuid as _uuid
            uid = auth_user["id"]
            scan_id = requested_scan_id or str(_uuid.uuid4())
            uploaded_paths: List[str] = []
            try:
                # Step 3: Upload original image(s) to private food-label-images bucket
                for idx, item in enumerate(original_uploads, 1):
                    safe_name = sanitize_filename(item["filename"], fallback=f"panel_{idx}.jpg")
                    obj_path = f"{uid}/{scan_id}/{idx}_{safe_name}"
                    stored_path = upload_user_file(
                        BUCKET_FOOD_LABELS,
                        uid,
                        obj_path,
                        item["bytes"],
                        item["content_type"],
                        upsert=True,
                    )
                    uploaded_paths.append(stored_path)

                primary_img_path = uploaded_paths[0] if uploaded_paths else None
                # Step 4: Create initial canonical public.audits record
                create_food_scan_record(
                    user_id=uid,
                    product_name=parsed_json.get("product_information", {}).get("product_name") or "Unidentified Food Product",
                    brand_name=parsed_json.get("product_information", {}).get("brand_name"),
                    image_path=primary_img_path,
                    image_paths=uploaded_paths,
                    scan_status="processing",
                    scan_id=scan_id,
                )

                # Step 12: Generate ReportLab PDF bytes
                pdf_bytes = None
                try:
                    pdf_path = generate_audit_pdf(
                        label_data=parsed_json,
                        compliance_data=serialize_obj(compliance_res),
                        health_data=serialize_obj(health_res),
                        retrieved_regulations=retrieved_regs,
                    )
                    pdf_bytes = Path(pdf_path).read_bytes()
                except Exception as pdf_err:
                    logger.warning(f"ReportLab PDF generation notice during scan save: {pdf_err}")

                # Persist full inspection into canonical public.audits + private storage
                audit_payload["image_path"] = primary_img_path
                audit_payload["image_paths"] = uploaded_paths
                saved_info = save_complete_scan_results(
                    scan_id=scan_id,
                    user_id=uid,
                    audit_payload=audit_payload,
                    pdf_bytes=pdf_bytes,
                )

                img_signed = create_signed_url(BUCKET_FOOD_LABELS, primary_img_path, uid) if primary_img_path else None
                rep_signed = create_signed_url(BUCKET_ANALYSIS_REPORTS, saved_info.get("report_path"), uid) if saved_info.get("report_path") else None

                audit_payload["scan_id"] = scan_id
                audit_payload["audit_id"] = scan_id
                audit_payload["image_path"] = primary_img_path
                audit_payload["image_paths"] = uploaded_paths
                audit_payload["image_signed_url"] = img_signed
                audit_payload["report_path"] = saved_info.get("report_path")
                audit_payload["report_signed_url"] = rep_signed
                audit_payload["overall_safety_status"] = saved_info.get("overall_safety_status")
                audit_payload["safety_score"] = saved_info.get("safety_score")

                supabase_sync = {
                    "saved": True,
                    "scan_id": scan_id,
                    "audit_id": scan_id,
                    "message": "Inspection saved successfully.",
                    "saved_sections": saved_info.get("saved_sections", []),
                    "image_path": primary_img_path,
                    "report_path": saved_info.get("report_path"),
                }
            except Exception as sb_err:
                logger.warning(f"Supabase audit save error: {sb_err}")
                try:
                    update_food_scan(scan_id, uid, {"scan_status": "failed", "error_message": str(sb_err)[:500]})
                except Exception:
                    pass
                supabase_sync = {
                    "saved": False,
                    "message": "Unable to save inspection. Please try again.",
                    "reason": "save_failed",
                }

        audit_payload["supabase_sync"] = supabase_sync

        # Cache outputs for backward compatibility
        try:
            OUTPUTS_DIR.mkdir(parents=True, exist_ok=True)
            with open(OUTPUTS_DIR / "result.json", "w", encoding="utf-8") as f:
                json.dump(parsed_json, f, indent=2)
            with open(OUTPUTS_DIR / "compliance_report.json", "w", encoding="utf-8") as f:
                json.dump(serialize_obj(compliance_res), f, indent=2)
            with open(OUTPUTS_DIR / "health_report.json", "w", encoding="utf-8") as f:
                json.dump(serialize_obj(health_res), f, indent=2)
        except Exception as e:
            logger.warning(f"Could not cache outputs to disk: {e}")

        return JSONResponse({"success": True, "data": audit_payload})

    except Exception as e:
        logger.error(f"Audit pipeline error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def generate_pdf_endpoint(request: Request) -> Response:
    """POST /api/audit/pdf: Generates and returns ReportLab PDF audit report."""
    try:
        body = await request.json()
        label_data = body.get("parsed_label") or body.get("label_data", {})
        compliance_data = body.get("compliance_result") or body.get("compliance_data", {})
        health_data = body.get("health_report") or body.get("health_data", {})
        retrieved_regs = body.get("retrieved_regulations") or body.get("retrieved_regs", [])
        audit_metadata = body.get("audit_metadata") or body.get("inspection_details") or {}

        pdf_path = generate_audit_pdf(
            label_data=label_data,
            compliance_data=compliance_data,
            health_data=health_data,
            retrieved_regulations=retrieved_regs,
            audit_metadata=audit_metadata
        )

        return FileResponse(
            path=str(pdf_path),
            media_type="application/pdf",
            filename=pdf_path.name
        )
    except Exception as e:
        logger.error(f"PDF generation error: {e}", exc_info=True)
        return JSONResponse({"error": str(e)}, status_code=500)


async def generate_complaint_endpoint(request: Request) -> JSONResponse:
    """POST /api/complaints/generate: Formulates statutory complaint dossier."""
    try:
        body = await request.json()
        label_data = body.get("parsed_label") or body.get("label_data") or {}
        compliance_data = body.get("compliance_result") or body.get("compliance_data") or {}
        health_data = body.get("health_report") or body.get("health_data") or {}
        retrieved_regs = body.get("retrieved_regulations") or body.get("retrieved_regs") or []
        user_remarks = body.get("user_remarks", "")

        # Product & Company overrides from user's complaint form
        prod_name = body.get("product_name") or ""
        comp_name = body.get("company_name") or ""
        shop_name = body.get("shop_name") or ""
        fssai_lic = body.get("fssai_license") or ""
        map_link = body.get("map_link") or ""

        # Ensure label_data has product_information populated from form inputs
        if not isinstance(label_data, dict):
            label_data = {}
        if "product_information" not in label_data:
            label_data["product_information"] = {}
        if prod_name:
            label_data["product_information"]["product_name"] = prod_name
            label_data["product_name"] = prod_name
        if comp_name:
            label_data["product_information"]["brand_name"] = comp_name
            label_data["product_information"]["manufacturer"] = comp_name
            label_data["brand_name"] = comp_name
        if fssai_lic:
            if "regulatory_details" not in label_data:
                label_data["regulatory_details"] = {}
            label_data["regulatory_details"]["fssai_license_number"] = fssai_lic

        # Extended inspection & complainant ground evidence fields
        org_name = body.get("organization_name") or body.get("org_name", "") or "FSSAI National Consumer Helpline"
        insp_date = body.get("inspection_date") or body.get("date", "") or datetime.now(timezone.utc).strftime("%Y-%m-%d")
        insp_loc = body.get("inspection_location") or body.get("location", "") or "Point of Sale"
        insp_name = body.get("inspector_name", "") or "Consumer Complainant"
        desc_summary = body.get("descriptive_summary") or body.get("summary", "") or user_remarks
        prod_img = body.get("product_image", "")
        prod_imgs = body.get("product_images", [])
        if not prod_img and prod_imgs:
            prod_img = prod_imgs[0]
        act_rec = body.get("action_recommended", "") or "Formal Inspection & Laboratory Testing"
        batch_no = body.get("batch_number", "")

        gen = get_complaint_generator()
        complaint_obj = gen.generate_complaint(
            label_data=label_data,
            compliance_data=compliance_data,
            health_data=health_data,
            retrieved_regulations=retrieved_regs,
            user_remarks=user_remarks,
            organization_name=org_name,
            inspection_date=insp_date,
            inspection_location=insp_loc,
            inspector_name=insp_name,
            descriptive_summary=desc_summary,
            product_image=prod_img,
            action_recommended=act_rec,
            batch_number_override=batch_no
        )

        # Attach additional custom fields to complaint_obj
        complaint_obj["shop_name"] = shop_name
        complaint_obj["company_name"] = comp_name
        complaint_obj["map_link"] = map_link
        complaint_obj["evidence_images"] = prod_imgs if prod_imgs else ([prod_img] if prod_img else [])

        # Log into SQLite history
        try:
            hist = get_history_manager()
            hist.add_complaint(complaint_obj=complaint_obj)
        except Exception as h_err:
            logger.warning(f"History log warning: {h_err}")

        # Sync to Supabase if authenticated
        auth_header = request.headers.get("authorization") or ""
        if auth_header.lower().startswith("bearer "):
            auth_user, _ = get_authenticated_user(request)
            if auth_user:
                save_supabase_complaint(complaint_obj, auth_user["id"])

        return JSONResponse({"success": True, "complaint": complaint_obj})
    except Exception as e:
        logger.error(f"Complaint generation error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def upload_evidence_endpoint(request: Request) -> JSONResponse:
    """POST /api/audit/upload-evidence: Uploads physical product packaging photo(s)."""
    try:
        auth_user = None
        auth_header = request.headers.get("authorization") or ""
        if auth_header.lower().startswith("bearer "):
            auth_user, auth_err = get_authenticated_user(request)
            if not auth_user:
                return JSONResponse({"success": False, "error": auth_err or "Unauthorized"}, status_code=401)

        form = await request.form()
        file_items = []
        if "files" in form:
            file_items = form.getlist("files")
        elif "file" in form:
            file_items = form.getlist("file")

        if not file_items:
            return JSONResponse({"success": False, "error": "No file uploaded"}, status_code=400)

        ev_dir = BACKEND_DIR / "outputs" / "evidence"
        ev_dir.mkdir(parents=True, exist_ok=True)

        saved_paths = []
        saved_names = []
        signed_urls = []
        seen_hashes = set()

        for idx, item in enumerate(file_items):
            if hasattr(item, "read"):
                contents = await item.read()
                if not contents:
                    continue
                if len(contents) > MAX_IMAGE_BYTES:
                    return JSONResponse({
                        "success": False,
                        "error": f"Evidence image exceeds {MAX_IMAGE_BYTES // (1024 * 1024)} MB limit."
                    }, status_code=413)
                import hashlib
                h = hashlib.sha256(contents).hexdigest()
                if h in seen_hashes:
                    continue
                seen_hashes.add(h)
                ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
                raw_name = getattr(item, "filename", f"evidence_{idx+1}.jpg")
                clean_name = sanitize_filename(raw_name, fallback=f"evidence_{idx+1}.jpg")
                safe_fname = f"evidence_{ts}_{idx}_{clean_name}"
                save_path = ev_dir / safe_fname
                with open(save_path, "wb") as f:
                    f.write(contents)
                saved_paths.append(str(save_path.resolve()))
                saved_names.append(safe_fname)

                # Upload to private Supabase product-images bucket if authenticated
                ev_url = f"/api/audit/evidence/{safe_fname}"
                if auth_user:
                    try:
                        mime = (getattr(item, "content_type", "") or "image/jpeg").lower()
                        if mime not in ("image/jpeg", "image/jpg", "image/png", "image/webp"):
                            mime = "image/png" if clean_name.lower().endswith(".png") else ("image/webp" if clean_name.lower().endswith(".webp") else "image/jpeg")
                        obj_path = f"{auth_user['id']}/evidence/{safe_fname}"
                        stored = upload_user_file(BUCKET_PRODUCT_IMAGES, auth_user["id"], obj_path, contents, mime, upsert=True)
                        s_url = create_signed_url(BUCKET_PRODUCT_IMAGES, stored, auth_user["id"], expires_in=3600)
                        if s_url:
                            ev_url = s_url
                    except Exception as sb_err:
                        logger.warning(f"Supabase evidence upload notice: {sb_err}")
                signed_urls.append(ev_url)

        if not saved_paths:
            return JSONResponse({"success": False, "error": "No valid image files received"}, status_code=400)

        return JSONResponse({
            "success": True,
            "filename": saved_names[0],
            "file_path": saved_paths[0],
            "file_url": signed_urls[0],
            "filenames": saved_names,
            "file_paths": saved_paths,
            "file_urls": signed_urls
        })
    except Exception as e:
        logger.error(f"Evidence upload error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def get_evidence_image_endpoint(request: Request) -> Response:
    """GET /api/audit/evidence/{filename}: Safely serves local evidence image."""
    filename = Path(request.path_params.get("filename", "")).name
    if not filename:
        return JSONResponse({"error": "Invalid filename"}, status_code=400)
    ev_dir = (BACKEND_DIR / "outputs" / "evidence").resolve()
    target = (ev_dir / filename).resolve()
    if target.parent != ev_dir or not target.exists() or not target.is_file():
        return JSONResponse({"error": "Evidence file not found"}, status_code=404)
    suffix = target.suffix.lower()
    mime = "image/png" if suffix == ".png" else ("image/webp" if suffix == ".webp" else "image/jpeg")
    return FileResponse(path=str(target), media_type=mime)


async def export_dossier_endpoint(request: Request) -> JSONResponse:
    """POST /api/complaints/export: Exports dossier in 4 formats (PDF, JSON, CSV, TXT)."""
    try:
        body = await request.json()
        complaint_obj = body.get("complaint")
        if not complaint_obj:
            return JSONResponse({"error": "Missing complaint object"}, status_code=400)

        exp_mgr = get_export_manager()
        exports = exp_mgr.export_all_formats(
            complaint_obj=complaint_obj,
            label_data=body.get("parsed_label") or body.get("label_data"),
            compliance_data=body.get("compliance_result") or body.get("compliance_data"),
            health_data=body.get("health_report") or body.get("health_data"),
            retrieved_regulations=body.get("retrieved_regulations")
        )

        results = {}
        for fmt, p in exports.items():
            results[fmt] = {
                "filename": p.name,
                "size_bytes": p.stat().st_size,
                "download_url": f"/api/complaints/download/{p.name}"
            }

        return JSONResponse({"success": True, "exports": results})
    except Exception as e:
        logger.error(f"Export error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def download_file_endpoint(request: Request) -> Response:
    """GET /api/complaints/download/{filename}: Serves exported files."""
    filename = Path(request.path_params.get("filename", "")).name
    if not filename:
        return JSONResponse({"error": "Invalid filename"}, status_code=400)
    target = (EXPORTS_DIR / filename).resolve()
    allowed_dir = EXPORTS_DIR.resolve()
    if target.parent != allowed_dir or not target.exists():
        # Check reports directory
        target = (REPORTS_DIR / filename).resolve()
        allowed_dir = REPORTS_DIR.resolve()

    if target.parent != allowed_dir or not target.exists() or not target.is_file():
        return JSONResponse({"error": "File not found"}, status_code=404)

    suffix = target.suffix.lower()
    media_map = {
        ".pdf": "application/pdf",
        ".json": "application/json",
        ".csv": "text/csv",
        ".txt": "text/plain"
    }
    return FileResponse(path=str(target), media_type=media_map.get(suffix, "application/octet-stream"), filename=target.name)


async def email_dispatch_endpoint(request: Request) -> JSONResponse:
    """POST /api/complaints/email: Previews or sends complaint email via SMTP."""
    try:
        body = await request.json()
        complaint_obj = body.get("complaint", {})
        recipient = body.get("recipient", "complaints@fssai.gov.in")
        send_now = body.get("send_now", False)
        provider = body.get("provider", "gmail")
        smtp_user = body.get("smtp_user")
        smtp_password = body.get("smtp_password")

        email_svc = get_email_service(provider=provider)
        if smtp_user and smtp_password:
            email_svc.smtp_user = smtp_user
            email_svc.smtp_password = smtp_password

        draft = email_svc.generate_email_draft(
            complaint_obj=complaint_obj,
            recipient_email=recipient,
            custom_remarks=body.get("custom_remarks")
        )

        if not send_now:
            return JSONResponse({"success": True, "draft": draft, "is_smtp_ready": email_svc.is_configured()})

        # Find attachments in exports
        c_id = complaint_obj.get("complaint_id", "")
        att_paths = []
        pdf_file = EXPORTS_DIR / f"{c_id}_report.pdf"
        json_file = EXPORTS_DIR / f"{c_id}.json"
        if pdf_file.exists():
            att_paths.append(pdf_file)
        if json_file.exists():
            att_paths.append(json_file)

        res = email_svc.send_email(
            subject=draft["subject"],
            body=draft["body"],
            recipient=recipient,
            attachment_paths=att_paths
        )

        if res.get("success"):
            hist = get_history_manager()
            hist.update_status(complaint_id=c_id, email_status="Sent Successfully", email_recipient=recipient)

        return JSONResponse(res)

    except Exception as e:
        logger.error(f"Email dispatch error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


OFFICIAL_COMPLAINT_PORTALS = [
    {
        "id": "foscos",
        "name": "FSSAI FoSCoS Consumer Grievance Portal",
        "url": "https://foscos.fssai.gov.in/",
        "note": "Official FSSAI portal to file food safety complaints and verify 14-digit licence numbers.",
    },
    {
        "id": "nch",
        "name": "National Consumer Helpline (1915)",
        "url": "https://consumerhelpline.gov.in/",
        "note": "Official Government of India consumer grievance portal (call 1915 or submit online).",
    },
]


def _build_complaint_whatsapp_text(c: Dict[str, Any], custom_note: str = "") -> str:
    """Formats a complete, consumer-ready WhatsApp complaint summary from real saved fields."""
    c_id = c.get("complaint_id") or "PENDING"
    store_name = c.get("store_name") or c.get("shop_name") or "Not specified"
    store_addr = c.get("store_address") or ""
    store_contact = c.get("store_contact") or ""
    prod = c.get("product_details") if isinstance(c.get("product_details"), dict) else {}
    p_name = c.get("product_name") or prod.get("product_name") or "Packaged Food Product"
    brand = c.get("brand") or prod.get("brand") or "Not specified"
    category = c.get("product_category") or ""
    fssai = c.get("fssai_license") or prod.get("fssai_license") or "Not declared / missing"
    batch = c.get("batch_number") or prod.get("batch_number") or ""
    mfg = c.get("manufacturing_date") or prod.get("manufacturing_date") or ""
    exp = c.get("expiry_date") or prod.get("expiry_date") or ""
    p_date = c.get("purchase_date") or ""
    loc = c.get("location_address") or ""
    lat = c.get("latitude")
    lng = c.get("longitude")
    map_link = c.get("map_link") or ""
    grievance = c.get("complaint_category") or "Food labelling / safety issue"
    authority = c.get("target_authority") or "FSSAI / Consumer Helpline"
    remarks = c.get("consumer_remarks") or c.get("user_remarks") or ""
    ev_urls = [
        e.get("signed_url") or e.get("url")
        for e in (c.get("evidence_urls") or [])
        if isinstance(e, dict) and str(e.get("signed_url") or e.get("url") or "").startswith("https://")
    ]

    lines = [
        "*FOOD SAFETY COMPLAINT SUMMARY*",
        f"*Complaint ID:* {c_id}",
        f"*Status:* {str(c.get('status') or 'saved').replace('_', ' ').title()}",
        "",
        "*Product Details*",
        f"• Product: {p_name}",
        f"• Brand: {brand}",
    ]
    if category:
        lines.append(f"• Category: {category}")
    lines.append(f"• FSSAI Licence: {fssai}")
    if batch:
        lines.append(f"• Batch / Lot No.: {batch}")
    if mfg:
        lines.append(f"• Mfg Date: {mfg}")
    if exp:
        lines.append(f"• Expiry / Best Before: {exp}")
    if p_date:
        lines.append(f"• Purchase Date: {p_date}")

    lines.extend(["", "*Retail Store & Location*", f"• Store: {store_name}"])
    if store_addr:
        lines.append(f"• Store Address: {store_addr}")
    if store_contact:
        lines.append(f"• Store Contact: {store_contact}")
    if loc:
        lines.append(f"• Location: {loc}")
    if lat is not None and lng is not None:
        lines.append(f"• GPS: {lat}, {lng}")
    if map_link:
        lines.append(f"• Map: {map_link}")

    lines.extend(["", "*Complaint Details*", f"• Category: {grievance}", f"• Authority: {authority}"])
    if remarks:
        lines.append(f"• Remarks: {remarks}")
    if custom_note:
        lines.append(f"• Note: {custom_note}")
    if ev_urls:
        lines.append("")
        lines.append(f"*Evidence Links ({len(ev_urls)} file(s), temporary signed links):*")
        for idx, u in enumerate(ev_urls[:4], 1):
            lines.append(f"{idx}. {u}")

    lines.extend(["", "_Prepared via LabelLens. Please attach photos/bill if links expire._"])
    return "\n".join(lines)


async def whatsapp_share_endpoint(request: Request) -> JSONResponse:
    """POST /api/complaints/whatsapp: Builds formatted WhatsApp message & Click-to-Chat deep links."""
    try:
        body = await request.json()
        complaint_obj = body.get("complaint", {}) or {}
        phone = body.get("phone_number", "")
        custom_note = body.get("custom_note", "")

        # Refresh signed evidence links when user owns this saved complaint
        auth_header = request.headers.get("authorization") or ""
        if auth_header.lower().startswith("bearer ") and complaint_obj.get("complaint_id"):
            auth_user, _ = get_authenticated_user(request)
            if auth_user:
                try:
                    hydrated = get_food_complaint(str(complaint_obj["complaint_id"]), auth_user["id"])
                    if hydrated:
                        complaint_obj = hydrated
                except Exception:
                    pass

        msg_text = _build_complaint_whatsapp_text(complaint_obj, custom_note=custom_note)
        wa_svc = get_whatsapp_service()
        web_link = wa_svc.generate_web_url(msg_text, phone_number=phone)
        mobile_link = wa_svc.generate_mobile_url(msg_text, phone_number=phone)

        return JSONResponse({
            "success": True,
            "payload": {
                "complaint_id": complaint_obj.get("complaint_id"),
                "raw_message": msg_text,
                "phone_number": phone or "",
                "whatsapp_web_url": web_link,
                "whatsapp_mobile_url": mobile_link,
                "delivery_confirmed": False,
                "notice": "WhatsApp link prepared. Select a recipient and send manually.",
            },
        })
    except Exception as e:
        logger.error(f"WhatsApp share error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


# ==============================================================================
# Authenticated Supabase Food Complaints CRUD & Evidence Endpoints
# ==============================================================================
def _attempt_official_api_submission(complaint: Dict[str, Any]) -> Tuple[bool, Optional[str], str]:
    """Submits to a documented external government complaint API ONLY when configured."""
    api_url = (os.getenv("OFFICIAL_COMPLAINT_API_URL") or "").strip()
    api_key = (os.getenv("OFFICIAL_COMPLAINT_API_KEY") or "").strip()
    if not api_url:
        return False, None, "No official external complaint API is configured. Use the official portal links below to submit manually."
    try:
        import requests as _req
        headers = {"Content-Type": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        resp = _req.post(api_url, json=complaint, headers=headers, timeout=15)
        if 200 <= resp.status_code < 300:
            data = resp.json() if resp.content else {}
            ref = data.get("reference_id") or data.get("ticket_id") or data.get("id")
            if ref:
                return True, str(ref), f"Confirmed by official API (Reference: {ref})."
        return False, None, f"External complaint API returned HTTP {resp.status_code}; complaint remains saved in LabelLens."
    except Exception as e:
        logger.warning(f"Official complaint API call failed: {type(e).__name__}")
        return False, None, "Could not reach external complaint API; complaint remains safely saved in LabelLens."


async def create_or_save_complaint_endpoint(request: Request) -> JSONResponse:
    """POST /api/complaints: Creates or updates a complaint in Supabase (authenticated)."""
    auth_user, auth_err = get_authenticated_user(request)
    if not auth_user:
        return JSONResponse({"success": False, "error": auth_err or "Authentication required."}, status_code=401)
    try:
        body = await request.json()
        if not isinstance(body, dict):
            return JSONResponse({"success": False, "error": "Invalid JSON body."}, status_code=400)

        product_name = str(body.get("product_name") or "").strip()
        if not product_name:
            return JSONResponse({"success": False, "error": "Product name is required."}, status_code=400)

        requested_status = str(body.get("status") or "saved").strip().lower()
        attempt_external = bool(body.get("attempt_external_submit"))

        # Validate required fields before marking ready_to_submit
        if requested_status == "ready_to_submit":
            missing = []
            if not str(body.get("store_name") or "").strip():
                missing.append("Store name")
            if not str(body.get("location_address") or "").strip():
                missing.append("Store location address")
            if not str(body.get("complaint_category") or "").strip():
                missing.append("Complaint category")
            if not str(body.get("consumer_remarks") or "").strip():
                missing.append("Consumer remarks")
            if missing:
                return JSONResponse({
                    "success": False,
                    "error": f"Missing required fields: {', '.join(missing)}.",
                    "missing_fields": missing,
                }, status_code=400)

        # Save to Supabase first (never pretend submitted before saving!)
        body["status"] = "ready_to_submit" if requested_status == "ready_to_submit" else (
            "draft" if requested_status == "draft" else "saved"
        )
        body["external_reference"] = None
        saved = save_food_complaint(body, auth_user["id"])

        official_api_configured = bool((os.getenv("OFFICIAL_COMPLAINT_API_URL") or "").strip())
        external_confirmed = False
        submission_message = "Complaint saved in Supabase."

        if attempt_external:
            ok, ext_ref, msg = _attempt_official_api_submission(saved)
            submission_message = msg
            if ok and ext_ref:
                external_confirmed = True
                saved = save_food_complaint({
                    "complaint_id": saved["complaint_id"],
                    "status": "submitted",
                    "submission_channel": "official_api",
                    "external_reference": ext_ref,
                }, auth_user["id"])

        return JSONResponse({
            "success": True,
            "complaint": saved,
            "storage_table": saved.get("storage_table"),
            "official_api_configured": official_api_configured,
            "external_submitted": external_confirmed,
            "official_portals": OFFICIAL_COMPLAINT_PORTALS,
            "message": submission_message,
        })
    except PermissionError as e:
        return JSONResponse({"success": False, "error": str(e)}, status_code=403)
    except ValueError as e:
        return JSONResponse({"success": False, "error": str(e)}, status_code=400)
    except Exception as e:
        logger.error(f"Save complaint error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": "Unable to save complaint right now."}, status_code=500)


async def list_complaints_endpoint(request: Request) -> JSONResponse:
    """GET /api/complaints: Lists complaints owned by the authenticated user."""
    auth_user, auth_err = get_authenticated_user(request)
    if not auth_user:
        return JSONResponse({"success": False, "error": auth_err or "Authentication required."}, status_code=401)
    try:
        status_filter = request.query_params.get("status")
        try:
            limit = int(request.query_params.get("limit", "100"))
        except ValueError:
            limit = 100
        res = list_food_complaints(auth_user["id"], limit=limit, status_filter=status_filter)
        return JSONResponse({
            "success": True,
            "complaints": res["complaints"],
            "storage_table": res["storage_table"],
            "official_portals": OFFICIAL_COMPLAINT_PORTALS,
        })
    except Exception as e:
        logger.error(f"List complaints error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": "Unable to load complaints."}, status_code=500)


async def get_complaint_detail_endpoint(request: Request) -> JSONResponse:
    """GET /api/complaints/{complaint_id}: Returns one user-owned complaint with signed evidence URLs."""
    auth_user, auth_err = get_authenticated_user(request)
    if not auth_user:
        return JSONResponse({"success": False, "error": auth_err or "Authentication required."}, status_code=401)
    c_id = str(request.path_params.get("complaint_id") or "").strip()
    try:
        comp = get_food_complaint(c_id, auth_user["id"])
        if not comp:
            return JSONResponse({"success": False, "error": "Complaint not found."}, status_code=404)
        return JSONResponse({"success": True, "complaint": comp, "official_portals": OFFICIAL_COMPLAINT_PORTALS})
    except Exception as e:
        logger.error(f"Get complaint error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": "Unable to load complaint."}, status_code=500)


async def update_complaint_endpoint(request: Request) -> JSONResponse:
    """PUT /api/complaints/{complaint_id}: Updates a user-owned complaint."""
    auth_user, auth_err = get_authenticated_user(request)
    if not auth_user:
        return JSONResponse({"success": False, "error": auth_err or "Authentication required."}, status_code=401)
    c_id = str(request.path_params.get("complaint_id") or "").strip()
    try:
        existing = get_food_complaint(c_id, auth_user["id"])
        if not existing:
            return JSONResponse({"success": False, "error": "Complaint not found."}, status_code=404)
        body = await request.json()
        if not isinstance(body, dict):
            return JSONResponse({"success": False, "error": "Invalid JSON body."}, status_code=400)
        body["complaint_id"] = c_id
        # Preserve external_reference only if previously confirmed server-side
        body["external_reference"] = existing.get("external_reference")
        saved = save_food_complaint(body, auth_user["id"])
        return JSONResponse({"success": True, "complaint": saved})
    except PermissionError as e:
        return JSONResponse({"success": False, "error": str(e)}, status_code=403)
    except ValueError as e:
        return JSONResponse({"success": False, "error": str(e)}, status_code=400)
    except Exception as e:
        logger.error(f"Update complaint error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": "Unable to update complaint."}, status_code=500)


async def delete_complaint_endpoint(request: Request) -> JSONResponse:
    """DELETE /api/complaints/{complaint_id}: Deletes a user-owned complaint and its stored evidence."""
    auth_user, auth_err = get_authenticated_user(request)
    if not auth_user:
        return JSONResponse({"success": False, "error": auth_err or "Authentication required."}, status_code=401)
    c_id = str(request.path_params.get("complaint_id") or "").strip()
    try:
        ok = delete_food_complaint(c_id, auth_user["id"])
        if not ok:
            return JSONResponse({"success": False, "error": "Complaint not found."}, status_code=404)
        return JSONResponse({"success": True, "deleted": c_id})
    except Exception as e:
        logger.error(f"Delete complaint error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": "Unable to delete complaint."}, status_code=500)


async def upload_complaint_evidence_endpoint(request: Request) -> JSONResponse:
    """POST /api/complaints/{complaint_id}/evidence: Uploads front/back/bill/extra proof to Supabase Storage."""
    auth_user, auth_err = get_authenticated_user(request)
    if not auth_user:
        return JSONResponse({"success": False, "error": auth_err or "Authentication required."}, status_code=401)
    c_id = str(request.path_params.get("complaint_id") or "").strip()
    try:
        existing = get_food_complaint(c_id, auth_user["id"])
        if not existing:
            return JSONResponse({"success": False, "error": "Save the complaint draft before uploading evidence."}, status_code=404)

        form = await request.form()
        slot = str(form.get("slot") or "extra").strip().lower()
        if slot not in ("front", "back", "bill", "extra"):
            slot = "extra"

        upload_item = form.get("file")
        if not upload_item or not hasattr(upload_item, "read"):
            return JSONResponse({"success": False, "error": "No file received."}, status_code=400)

        contents = await upload_item.read()
        if not contents:
            return JSONResponse({"success": False, "error": "Uploaded file is empty."}, status_code=400)
        if len(contents) > MAX_IMAGE_BYTES:
            return JSONResponse({
                "success": False,
                "error": f"File exceeds {MAX_IMAGE_BYTES // (1024 * 1024)} MB limit.",
            }, status_code=413)

        raw_name = getattr(upload_item, "filename", f"{slot}.jpg")
        clean_name = sanitize_filename(raw_name, fallback=f"{slot}.jpg")
        content_type = (getattr(upload_item, "content_type", "") or "").lower().split(";")[0].strip()
        is_pdf = content_type == "application/pdf" or clean_name.lower().endswith(".pdf")
        if is_pdf:
            if slot != "bill":
                return JSONResponse({"success": False, "error": "PDF upload is allowed only for bill / purchase proof."}, status_code=400)
            bucket = BUCKET_ANALYSIS_REPORTS
            mime = "application/pdf"
        else:
            bucket = BUCKET_PRODUCT_IMAGES
            if content_type in ("image/jpeg", "image/jpg", "image/png", "image/webp"):
                mime = "image/jpeg" if content_type == "image/jpg" else content_type
            else:
                mime = "image/png" if clean_name.lower().endswith(".png") else ("image/webp" if clean_name.lower().endswith(".webp") else "image/jpeg")

        ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        obj_path = f"{auth_user['id']}/complaints/{sanitize_filename(c_id, 'comp')}/{slot}_{ts}_{clean_name}"
        stored_path = upload_user_file(bucket, auth_user["id"], obj_path, contents, mime, upsert=True)
        signed_url = create_signed_url(bucket, stored_path, auth_user["id"], expires_in=3600)

        updated = attach_complaint_evidence(
            complaint_id=c_id,
            user_id=auth_user["id"],
            slot=slot,
            bucket=bucket,
            storage_path=stored_path,
            filename=clean_name,
            mime_type=mime,
        )
        return JSONResponse({
            "success": True,
            "evidence": {
                "slot": slot,
                "bucket": bucket,
                "path": stored_path,
                "filename": clean_name,
                "mime_type": mime,
                "signed_url": signed_url,
            },
            "complaint": updated,
        })
    except ValueError as e:
        return JSONResponse({"success": False, "error": str(e)}, status_code=400)
    except Exception as e:
        logger.error(f"Complaint evidence upload error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": "Failed to upload evidence file to Supabase Storage."}, status_code=500)


async def complaint_pdf_endpoint(request: Request) -> Response:
    """GET /api/complaints/{complaint_id}/pdf: Generates a real ReportLab PDF dossier from Supabase data."""
    auth_user, auth_err = get_authenticated_user(request)
    if not auth_user:
        return JSONResponse({"success": False, "error": auth_err or "Authentication required."}, status_code=401)
    c_id = str(request.path_params.get("complaint_id") or "").strip()
    try:
        comp = get_food_complaint(c_id, auth_user["id"])
        if not comp:
            return JSONResponse({"success": False, "error": "Complaint not found."}, status_code=404)

        cp = comp.get("complaint_payload") if isinstance(comp.get("complaint_payload"), dict) else {}
        label_data = {
            "product_information": {
                "product_name": comp.get("product_name") or "Packaged Food Product",
                "brand_name": comp.get("brand") or "Not Specified",
                "manufacturer_details": comp.get("brand") or "Not Specified",
                "food_category": comp.get("product_category") or "Not Specified",
            },
            "regulatory_details": {
                "fssai_license_number": comp.get("fssai_license") or "Not Declared",
                "batch_number": comp.get("batch_number") or "Not Specified",
                "mfg_date": comp.get("manufacturing_date") or "Not Specified",
                "expiry_date": comp.get("expiry_date") or "Not Specified",
            },
        }
        loc_parts = [comp.get("location_address") or ""]
        if comp.get("latitude") is not None and comp.get("longitude") is not None:
            loc_parts.append(f"GPS: {comp['latitude']}, {comp['longitude']}")
        if comp.get("map_link"):
            loc_parts.append(f"Map: {comp['map_link']}")

        audit_metadata = {
            "complaint_id": comp["complaint_id"],
            "report_id": comp["complaint_id"],
            "organization_name": f"{comp.get('store_name') or 'Retail Store'} ({comp.get('store_address') or 'Address not provided'})",
            "inspection_date": comp.get("purchase_date") or "",
            "inspection_location": " | ".join([p for p in loc_parts if p]) or "Not specified",
            "inspector_name": auth_user.get("email") or "Consumer Complainant",
            "descriptive_summary": (
                f"Category: {comp.get('complaint_category') or 'Food safety issue'}\n"
                f"Target Authority: {comp.get('target_authority') or 'FSSAI / NCH'}\n"
                f"Store Contact: {comp.get('store_contact') or 'N/A'}\n"
                f"Action Requested: {comp.get('action_requested') or 'Inspection'}\n"
                f"Status: {str(comp.get('status') or 'saved').replace('_', ' ').title()}\n\n"
                f"Consumer Remarks:\n{comp.get('consumer_remarks') or 'No remarks entered.'}"
            ),
        }

        # Embed front/first evidence image into PDF when available in private storage
        ev_items = comp.get("evidence_urls") or []
        first_img = next((e for e in ev_items if str(e.get("mime_type") or "").startswith("image/") and e.get("path")), None)
        tmp_img_path = None
        if first_img:
            try:
                img_bytes = download_user_file(first_img.get("bucket") or BUCKET_PRODUCT_IMAGES, first_img["path"], auth_user["id"])
                if img_bytes:
                    tmp_dir = REPORTS_DIR / "tmp"
                    tmp_dir.mkdir(parents=True, exist_ok=True)
                    tmp_img_path = tmp_dir / f"{sanitize_filename(c_id)}_front.jpg"
                    tmp_img_path.write_bytes(img_bytes)
                    audit_metadata["product_image"] = str(tmp_img_path.resolve())
            except Exception as img_err:
                logger.warning(f"Complaint PDF image fetch skipped: {type(img_err).__name__}")

        exp_mgr = get_export_manager()
        safe_pdf_name = f"{sanitize_filename(c_id, 'complaint')}.pdf"
        pdf_path = exp_mgr.export_pdf(
            label_data=label_data,
            compliance_data=cp.get("compliance_result") if isinstance(cp.get("compliance_result"), dict) else None,
            health_data=cp.get("health_report") if isinstance(cp.get("health_report"), dict) else None,
            audit_metadata=audit_metadata,
            custom_filename=safe_pdf_name,
        )
        pdf_bytes = Path(pdf_path).read_bytes()
        if tmp_img_path and tmp_img_path.exists():
            try:
                tmp_img_path.unlink()
            except Exception:
                pass
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{safe_pdf_name}"'},
        )
    except Exception as e:
        logger.error(f"Complaint PDF error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": "Unable to generate complaint PDF."}, status_code=500)


async def get_history_endpoint(request: Request) -> JSONResponse:
    """GET /api/history: Returns authenticated user's Supabase complaints (or local SQLite when unauthenticated)."""
    try:
        auth_header = request.headers.get("authorization") or ""
        if auth_header.lower().startswith("bearer "):
            auth_user, auth_err = get_authenticated_user(request)
            if not auth_user:
                return JSONResponse({"success": False, "error": auth_err or "Unauthorized"}, status_code=401)
            res = list_food_complaints(auth_user["id"], limit=100)
            items = res["complaints"]
            return JSONResponse({
                "success": True,
                "complaints": items,
                "storage_table": res["storage_table"],
                "stats": {
                    "total": len(items),
                    "saved": sum(1 for x in items if x.get("status") in ("draft", "saved", "ready_to_submit")),
                    "submitted": sum(1 for x in items if x.get("status") == "submitted"),
                    "under_review": sum(1 for x in items if x.get("status") == "under_review"),
                    "resolved": sum(1 for x in items if x.get("status") == "resolved"),
                },
            })
        hist = get_history_manager()
        complaints = hist.list_complaints(limit=100)
        stats = hist.get_history_stats()
        return JSONResponse({"success": True, "complaints": complaints, "stats": stats})
    except Exception as e:
        logger.error(f"History retrieval error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def update_complaint_status_endpoint(request: Request) -> JSONResponse:
    """POST /api/complaints/status: Updates investigation status or officer inspection notes for a filed complaint."""
    try:
        body = await request.json()
        c_id = body.get("complaint_id")
        status = body.get("status")
        officer_notes = body.get("officer_notes")
        if not c_id or (not status and not officer_notes):
            return JSONResponse({"error": "Missing complaint_id or update parameters"}, status_code=400)

        hist = get_history_manager()
        updated = hist.update_status(complaint_id=c_id, status=status, officer_notes=officer_notes)

        # Also sync status to Supabase complaints table if authenticated
        auth_header = request.headers.get("authorization") or ""
        if auth_header.lower().startswith("bearer "):
            auth_user, _ = get_authenticated_user(request)
            if auth_user:
                adm = get_admin_client()
                if adm is not None and status:
                    try:
                        # Only owning user or verified officer in `profiles` may update complaint status
                        prof_res = adm.table("profiles").select("role").eq("id", auth_user["id"]).limit(1).execute()
                        is_verified_officer = bool(
                            prof_res.data and "officer" in str(prof_res.data[0].get("role", "")).lower()
                        )
                        q = adm.table("complaints").update({
                            "status": status,
                            "updated_at": datetime.now(timezone.utc).isoformat()
                        }).eq("complaint_id", c_id)
                        if not is_verified_officer:
                            q = q.eq("user_id", auth_user["id"])
                        q.execute()
                    except Exception as sb_err:
                        logger.warning(f"Supabase complaint status update notice: {sb_err}")

        return JSONResponse({
            "success": updated,
            "complaint_id": c_id,
            "new_status": status,
            "officer_notes": officer_notes
        })
    except Exception as e:
        logger.error(f"Status update error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def knowledge_search_endpoint(request: Request) -> JSONResponse:
    """POST /api/knowledge/search: Direct semantic vector query into ChromaDB (2,241 FSSAI clauses & tables)."""
    try:
        body = await request.json()
        query = body.get("query", "").strip()
        try:
            top_k = max(1, min(50, int(body.get("top_k", 5))))
        except (TypeError, ValueError):
            return JSONResponse({"success": False, "error": "top_k must be an integer"}, status_code=400)
        filter_source = body.get("filter_source", None)
        filter_chunk_type = body.get("filter_chunk_type", None)

        if not query:
            return JSONResponse({"success": False, "error": "Query parameter is required"}, status_code=400)

        if not RAG_AVAILABLE or get_retriever is None:
            return JSONResponse({
                "success": False,
                "error": f"ChromaDB knowledge base is unavailable in this environment: {RAG_IMPORT_ERROR}"
            }, status_code=503)

        retriever = get_retriever()
        results_data = retriever.retrieve(
            query=query,
            top_k=top_k,
            filter_source=filter_source if filter_source != "All" else None,
            filter_chunk_type=filter_chunk_type if filter_chunk_type != "All" else None
        )

        return JSONResponse({
            "success": True,
            "data": serialize_obj(results_data)
        })
    except Exception as e:
        logger.error(f"Knowledge search error: {e}", exc_info=True)
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


# ==============================================================================
# Authenticated Supabase Scan, Report, Dashboard & Profile Endpoints
# ==============================================================================
async def create_scan_endpoint(request: Request) -> JSONResponse:
    """POST /api/scans & POST /api/analyze: Authenticated scan upload + pipeline + Supabase save."""
    user, err = get_authenticated_user(request)
    if not user:
        return JSONResponse({"success": False, "error": err or "Unauthorized"}, status_code=401)
    return await scan_label_endpoint(request)


async def list_scans_endpoint(request: Request) -> JSONResponse:
    """GET /api/scans: Returns authenticated user's scan history from Supabase."""
    user, err = get_authenticated_user(request)
    if not user:
        return JSONResponse({"success": False, "error": err or "Unauthorized"}, status_code=401)
    try:
        try:
            limit = int(request.query_params.get("limit", 50))
            offset = int(request.query_params.get("offset", 0))
        except (TypeError, ValueError):
            return JSONResponse(
                {"success": False, "error": "limit and offset must be integers"},
                status_code=400,
            )
        search = request.query_params.get("search")
        safety_status = request.query_params.get("safety_status")
        sort_dir = request.query_params.get("sort_dir") or "desc"
        data = list_user_scans(
            user_id=user["id"],
            limit=limit,
            offset=offset,
            search=search,
            safety_status=safety_status,
            sort_dir=sort_dir,
        )
        return JSONResponse({"success": True, **data})
    except Exception as e:
        logger.warning(f"List scans error: {e}")
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def get_scan_endpoint(request: Request) -> JSONResponse:
    """GET /api/scans/{scan_id}: Returns full scan details for owning user."""
    user, err = get_authenticated_user(request)
    if not user:
        return JSONResponse({"success": False, "error": err or "Unauthorized"}, status_code=401)
    scan_id = request.path_params.get("scan_id", "")
    try:
        detail = get_scan_detail(scan_id=scan_id, user_id=user["id"])
        if not detail:
            return JSONResponse({"success": False, "error": "Scan not found"}, status_code=404)
        return JSONResponse({"success": True, "data": detail})
    except Exception as e:
        logger.warning(f"Get scan error: {e}")
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def delete_scan_endpoint(request: Request) -> JSONResponse:
    """DELETE /api/scans/{scan_id}: Deletes scan + child rows + private storage files."""
    user, err = get_authenticated_user(request)
    if not user:
        return JSONResponse({"success": False, "error": err or "Unauthorized"}, status_code=401)
    scan_id = request.path_params.get("scan_id", "")
    try:
        deleted = delete_user_scan(scan_id=scan_id, user_id=user["id"])
        if not deleted:
            return JSONResponse({"success": False, "error": "Scan not found"}, status_code=404)
        return JSONResponse({"success": True, "deleted": True, "scan_id": scan_id})
    except Exception as e:
        logger.warning(f"Delete scan error: {e}")
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def get_report_endpoint(request: Request) -> Response:
    """GET /api/reports/{scan_id}: Returns signed PDF URL (or streams PDF when ?download=1)."""
    user, err = get_authenticated_user(request)
    if not user:
        return JSONResponse({"success": False, "error": err or "Unauthorized"}, status_code=401)
    scan_id = request.path_params.get("scan_id", "")
    download = request.query_params.get("download") in ("1", "true", "yes")
    try:
        detail = get_scan_detail(scan_id=scan_id, user_id=user["id"])
        if not detail:
            return JSONResponse({"success": False, "error": "Scan not found"}, status_code=404)

        pdf_report = next((r for r in detail["reports"] if r.get("report_type") == "pdf"), None)
        report_path = pdf_report.get("report_path") if pdf_report else None

        # Generate and upload PDF on demand if missing
        if not report_path:
            analysis = detail["scan"].get("analysis_json") or {}
            pdf_file = generate_audit_pdf(
                label_data=analysis.get("parsed_label") or {},
                compliance_data=analysis.get("compliance_result") or {},
                health_data=analysis.get("health_report") or {},
                retrieved_regulations=analysis.get("retrieved_regulations") or [],
            )
            pdf_bytes = Path(pdf_file).read_bytes()
            report_path = upload_user_file(
                BUCKET_ANALYSIS_REPORTS,
                user["id"],
                f"{user['id']}/{scan_id}/report.pdf",
                pdf_bytes,
                "application/pdf",
                upsert=True,
            )
            update_food_scan(scan_id, user["id"], {"report_path": report_path})

        if download:
            pdf_bytes = download_user_file(BUCKET_ANALYSIS_REPORTS, report_path, user["id"])
            safe_name = sanitize_filename(detail["scan"].get("product_name") or "report", fallback="report")
            return Response(
                content=pdf_bytes,
                media_type="application/pdf",
                headers={"Content-Disposition": f'attachment; filename="labellens_{safe_name}.pdf"'},
            )

        signed_url = create_signed_url(BUCKET_ANALYSIS_REPORTS, report_path, user["id"], expires_in=3600)
        return JSONResponse({
            "success": True,
            "scan_id": scan_id,
            "report_path": report_path,
            "signed_url": signed_url,
        })
    except Exception as e:
        logger.warning(f"Get report error: {e}")
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def dashboard_stats_endpoint(request: Request) -> JSONResponse:
    """GET /api/dashboard/stats: Real Supabase stats for authenticated user."""
    user, err = get_authenticated_user(request)
    if not user:
        return JSONResponse({"success": False, "error": err or "Unauthorized"}, status_code=401)
    try:
        stats = get_dashboard_stats(user["id"])
        return JSONResponse({"success": True, "stats": stats})
    except Exception as e:
        logger.warning(f"Dashboard stats error: {e}")
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def get_profile_endpoint(request: Request) -> JSONResponse:
    """GET /api/profile: Returns authenticated user's profile."""
    user, err = get_authenticated_user(request)
    if not user:
        return JSONResponse({"success": False, "error": err or "Unauthorized"}, status_code=401)
    try:
        profile = get_user_profile(user)
        return JSONResponse({"success": True, "profile": profile})
    except Exception as e:
        logger.warning(f"Get profile error: {e}")
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def update_profile_endpoint(request: Request) -> JSONResponse:
    """PUT /api/profile: Updates authenticated user's allowed profile fields."""
    user, err = get_authenticated_user(request)
    if not user:
        return JSONResponse({"success": False, "error": err or "Unauthorized"}, status_code=401)
    try:
        body = await request.json()
        updated = update_user_profile(
            user_id=user["id"],
            full_name=body.get("full_name"),
            organization=body.get("organization"),
            avatar_url=body.get("avatar_url"),
        )
        return JSONResponse({"success": True, "profile": updated})
    except Exception as e:
        logger.warning(f"Update profile error: {e}")
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def upload_avatar_endpoint(request: Request) -> JSONResponse:
    """POST /api/profile/avatar: Uploads avatar to private user-avatars bucket."""
    user, err = get_authenticated_user(request)
    if not user:
        return JSONResponse({"success": False, "error": err or "Unauthorized"}, status_code=401)
    try:
        form = await request.form()
        file_item = form.get("file") or form.get("avatar")
        if not file_item or not hasattr(file_item, "read"):
            return JSONResponse({"success": False, "error": "Avatar image file required."}, status_code=400)
        fbytes = await file_item.read()
        if len(fbytes) > MAX_AVATAR_BYTES:
            return JSONResponse({"success": False, "error": "Avatar exceeds 5 MB limit."}, status_code=413)
        mime = (getattr(file_item, "content_type", "") or "image/jpeg").lower()
        ext = "png" if "png" in mime else ("webp" if "webp" in mime else "jpg")
        path = upload_user_file(
            BUCKET_USER_AVATARS,
            user["id"],
            f"{user['id']}/avatar.{ext}",
            fbytes,
            mime,
            upsert=True,
        )
        update_user_profile(user["id"], avatar_url=path)
        signed = create_signed_url(BUCKET_USER_AVATARS, path, user["id"])
        return JSONResponse({"success": True, "avatar_path": path, "avatar_signed_url": signed})
    except ValueError as ve:
        return JSONResponse({"success": False, "error": str(ve)}, status_code=400)
    except Exception as e:
        logger.warning(f"Avatar upload error: {e}")
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def retry_scan_analyze_endpoint(request: Request) -> JSONResponse:
    """
    POST /api/scans/{scan_id}/analyze:
    Re-runs OCR + Gemini analysis + PDF generation on an existing stored scan
    WITHOUT duplicating the scan row or re-uploading images.
    """
    user, err = get_authenticated_user(request)
    if not user:
        return JSONResponse({"success": False, "error": err or "Unauthorized"}, status_code=401)
    scan_id = request.path_params.get("scan_id", "")
    try:
        detail = get_scan_detail(scan_id=scan_id, user_id=user["id"])
        if not detail:
            return JSONResponse({"success": False, "error": "Scan not found"}, status_code=404)
        scan_row = detail["scan"]
        img_paths = list(scan_row.get("image_paths") or [])
        if scan_row.get("image_path") and scan_row["image_path"] not in img_paths:
            img_paths.insert(0, scan_row["image_path"])
        if not img_paths:
            return JSONResponse({"success": False, "error": "No stored packaging image found for this scan."}, status_code=400)

        update_food_scan(scan_id, user["id"], {"scan_status": "processing", "error_message": None})

        settings = get_settings()
        raw_bytes_list: List[bytes] = []
        panel_texts: List[str] = []
        all_lines: List[Dict[str, Any]] = []
        any_ing = False
        any_nutr = False
        warnings: List[str] = []

        for idx, p in enumerate(img_paths, 1):
            fb = download_user_file(BUCKET_FOOD_LABELS, p, user["id"])
            raw_bytes_list.append(fb)
            _, bgr_arr, _ = validate_and_load_image(fb, filename=Path(p).name)
            ocr_res = extract_label_ocr(bgr_arr, langs=settings["ocr_langs"], enable_region_retry=True)
            if ocr_res["text"].strip():
                panel_texts.append(ocr_res["text"].strip())
            all_lines.extend(ocr_res["lines"])
            any_ing = any_ing or bool(ocr_res["has_ingredients_section"])
            any_nutr = any_nutr or bool(ocr_res["has_nutrition_section"])
            if ocr_res["warning"]:
                warnings.append(ocr_res["warning"])

        extracted_text = "\n\n".join(panel_texts).strip()
        avg_conf = round(sum(float(b["confidence"]) for b in all_lines) / len(all_lines), 2) if all_lines else None
        parsed_json = parse_food_label(extracted_text)

        gemini_analysis, gemini_err, gemini_label = analyze_food_label_with_gemini(
            ocr_text=extracted_text,
            image_bytes_list=raw_bytes_list,
        )
        if gemini_analysis:
            views = convert_gemini_to_labellens_views(gemini_analysis, gemini_label)
            vision_inspection = views["structured_inspection"]
            parsed_json = views["parsed_label"]
            g_dict = views["gemini_analysis"]
        else:
            vision_inspection = synthesize_fallback_structured_inspection(extracted_text, {}, parsed_json)
            g_dict = {}

        compliance_res = run_compliance_audit(label_data=parsed_json, retrieved_regulations=[])
        health_res = run_health_analysis(parsed_json)

        audit_payload = {
            "scan_id": scan_id,
            "image_names": [Path(p).name for p in img_paths],
            "panel_count": len(img_paths),
            "ocr_warning": "; ".join(dict.fromkeys(warnings)) if warnings else None,
            "ocr_metadata": {
                "extraction_status": "complete" if (any_ing and any_nutr) else ("partial" if extracted_text else "empty"),
                "average_confidence": avg_conf,
                "has_ingredients_section": any_ing,
                "has_nutrition_section": any_nutr,
            },
            "ai_warning": gemini_err,
            "ai_model_used": gemini_label if gemini_analysis else compliance_res.model_used,
            "gemini_analysis": g_dict,
            "raw_ocr_text": extracted_text,
            "parsed_label": parsed_json,
            "structured_inspection": vision_inspection,
            "nutrition_table": vision_inspection.get("nutrition_table", {}),
            "ingredients_list": vision_inspection.get("ingredients_list", []),
            "consumer_summary": vision_inspection.get("consumer_summary", {}),
            "officer_report": vision_inspection.get("officer_report", {}),
            "compliance_result": serialize_obj(compliance_res),
            "health_report": serialize_obj(health_res),
            "audit_timestamp": datetime.now(timezone.utc).isoformat(),
        }

        pdf_bytes = None
        try:
            pdf_file = generate_audit_pdf(
                label_data=parsed_json,
                compliance_data=serialize_obj(compliance_res),
                health_data=serialize_obj(health_res),
                retrieved_regulations=[],
            )
            pdf_bytes = Path(pdf_file).read_bytes()
        except Exception as pdf_err:
            logger.warning(f"Retry PDF notice: {pdf_err}")

        saved_info = save_complete_scan_results(scan_id, user["id"], audit_payload, pdf_bytes=pdf_bytes)
        return JSONResponse({"success": True, "data": audit_payload, "supabase_sync": saved_info})
    except Exception as e:
        logger.error(f"Retry analyze error: {e}", exc_info=True)
        try:
            update_food_scan(scan_id, user["id"], {"scan_status": "failed", "error_message": str(e)[:500]})
        except Exception:
            pass
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def get_ocr_corrections_endpoint(request: Request) -> JSONResponse:
    """GET /api/scans/{scan_id}/ocr-corrections: Returns human-verified OCR corrections without altering raw OCR."""
    user, err = get_authenticated_user(request)
    if not user:
        return JSONResponse({"success": False, "error": err or "Unauthorized"}, status_code=401)
    scan_id = request.path_params.get("scan_id", "")
    try:
        items = get_ocr_corrections(scan_id, user["id"])
        if items is None:
            return JSONResponse({"success": False, "error": "Scan not found"}, status_code=404)
        return JSONResponse({"success": True, "corrections": items})
    except Exception as e:
        logger.warning(f"Get OCR corrections notice: {e}")
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def save_ocr_correction_endpoint(request: Request) -> JSONResponse:
    """
    POST /api/scans/{scan_id}/ocr-corrections:
    Stores a verified OCR correction alongside (never overwriting) the original OCR output.
    """
    user, err = get_authenticated_user(request)
    if not user:
        return JSONResponse({"success": False, "error": err or "Unauthorized"}, status_code=401)
    scan_id = request.path_params.get("scan_id", "")
    try:
        body = await request.json()
        action = str(body.get("action") or "corrected").strip().lower()
        original_val = str(body.get("original_value") or "").strip()
        corrected_val = str(body.get("corrected_value") or "").strip()
        if action == "verified" and not corrected_val:
            corrected_val = original_val
            body["corrected_value"] = original_val
        if action != "verified" and not corrected_val:
            return JSONResponse({"success": False, "error": "Corrected value is required."}, status_code=400)
        items = save_ocr_correction(scan_id, user["id"], body)
        if items is None:
            return JSONResponse({"success": False, "error": "Scan not found"}, status_code=404)
        return JSONResponse({"success": True, "corrections": items})
    except Exception as e:
        logger.warning(f"Save OCR correction notice: {e}")
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)


async def save_audit_retry_endpoint(request: Request) -> JSONResponse:
    """
    POST /api/audits/save:
    Saves (or retries saving) an already-computed inspection payload to canonical `public.audits`
    without re-running OCR or Gemini AI.
    """
    user, err = get_authenticated_user(request)
    if not user:
        return JSONResponse({"success": False, "error": "Please log in to save your inspection."}, status_code=401)
    try:
        import uuid as _uuid
        body = await request.json()
        payload = body.get("audit_payload") if isinstance(body, dict) and isinstance(body.get("audit_payload"), dict) else body
        if not isinstance(payload, dict) or not (payload.get("parsed_label") or payload.get("raw_ocr_text") is not None):
            return JSONResponse({"success": False, "error": "Inspection data is incomplete."}, status_code=400)
        scan_id = str(payload.get("scan_id") or payload.get("audit_id") or _uuid.uuid4())

        pdf_bytes = None
        try:
            pdf_file = generate_audit_pdf(
                label_data=payload.get("parsed_label") or {},
                compliance_data=payload.get("compliance_result") or {},
                health_data=payload.get("health_report") or {},
                retrieved_regulations=payload.get("retrieved_regulations") or [],
            )
            pdf_bytes = Path(pdf_file).read_bytes()
        except Exception as pdf_err:
            logger.warning(f"Retry-save PDF generation notice: {pdf_err}")

        saved_info = save_complete_scan_results(scan_id, user["id"], payload, pdf_bytes=pdf_bytes)
        return JSONResponse({
            "success": True,
            "message": "Inspection saved successfully.",
            "scan_id": saved_info["scan_id"],
            "audit_id": saved_info["audit_id"],
            "report_path": saved_info.get("report_path"),
        })
    except Exception as e:
        logger.warning(f"Retry audit save error: {e}")
        return JSONResponse({"success": False, "error": "Unable to save inspection. Please try again."}, status_code=500)


# ==============================================================================
# Route Configuration & CORS Middleware
# ==============================================================================
routes = [
    Route("/api/health", health_check, methods=["GET"]),
    Route("/api/samples", get_benchmark_samples, methods=["GET"]),
    Route("/api/samples/image/{filename}", get_sample_image, methods=["GET"]),
    Route("/api/audit/scan", scan_label_endpoint, methods=["POST"]),
    Route("/api/audits/save", save_audit_retry_endpoint, methods=["POST"]),
    Route("/api/audit/pdf", generate_pdf_endpoint, methods=["POST"]),
    Route("/api/audit/upload-evidence", upload_evidence_endpoint, methods=["POST"]),
    Route("/api/audit/evidence/{filename}", get_evidence_image_endpoint, methods=["GET"]),
    Route("/api/complaints/generate", generate_complaint_endpoint, methods=["POST"]),
    Route("/api/complaints/export", export_dossier_endpoint, methods=["POST"]),
    Route("/api/complaints/download/{filename}", download_file_endpoint, methods=["GET"]),
    Route("/api/complaints/email", email_dispatch_endpoint, methods=["POST"]),
    Route("/api/complaints/whatsapp", whatsapp_share_endpoint, methods=["POST"]),
    Route("/api/complaints/status", update_complaint_status_endpoint, methods=["POST"]),
    Route("/api/complaints", list_complaints_endpoint, methods=["GET"]),
    Route("/api/complaints", create_or_save_complaint_endpoint, methods=["POST"]),
    Route("/api/complaints/{complaint_id}/evidence", upload_complaint_evidence_endpoint, methods=["POST"]),
    Route("/api/complaints/{complaint_id}/pdf", complaint_pdf_endpoint, methods=["GET"]),
    Route("/api/complaints/{complaint_id}", get_complaint_detail_endpoint, methods=["GET"]),
    Route("/api/complaints/{complaint_id}", update_complaint_endpoint, methods=["PUT"]),
    Route("/api/complaints/{complaint_id}", delete_complaint_endpoint, methods=["DELETE"]),
    Route("/api/history", get_history_endpoint, methods=["GET"]),
    Route("/api/knowledge/search", knowledge_search_endpoint, methods=["POST"]),
    # Authenticated Supabase REST API endpoints
    Route("/api/scans", create_scan_endpoint, methods=["POST"]),
    Route("/api/scans", list_scans_endpoint, methods=["GET"]),
    Route("/api/scans/{scan_id}", get_scan_endpoint, methods=["GET"]),
    Route("/api/scans/{scan_id}/analyze", retry_scan_analyze_endpoint, methods=["POST"]),
    Route("/api/scans/{scan_id}/ocr-corrections", get_ocr_corrections_endpoint, methods=["GET"]),
    Route("/api/scans/{scan_id}/ocr-corrections", save_ocr_correction_endpoint, methods=["POST"]),
    Route("/api/scans/{scan_id}", delete_scan_endpoint, methods=["DELETE"]),
    Route("/api/analyze", create_scan_endpoint, methods=["POST"]),
    Route("/api/reports/{scan_id}", get_report_endpoint, methods=["GET"]),
    Route("/api/dashboard/stats", dashboard_stats_endpoint, methods=["GET"]),
    Route("/api/profile", get_profile_endpoint, methods=["GET"]),
    Route("/api/profile", update_profile_endpoint, methods=["PUT"]),
    Route("/api/profile/avatar", upload_avatar_endpoint, methods=["POST"]),
]

# Check if static frontend build exists and mount if present
FRONTEND_DIST = REPO_ROOT / "frontend" / "dist"
if FRONTEND_DIST.exists():
    routes.append(Mount("/", app=StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend"))

_raw_origins = os.getenv(
    "CORS_ALLOW_ORIGINS",
    "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173",
)
_allowed_origins = [o.strip() for o in _raw_origins.split(",") if o.strip()]

middleware = [
    Middleware(
        CORSMiddleware,
        allow_origins=_allowed_origins,
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Accept"],
        allow_credentials=True
    )
]

_debug_mode = (os.getenv("DEBUG", "false").strip().lower() in ("1", "true", "yes", "on"))
app = Starlette(debug=_debug_mode, routes=routes, middleware=middleware)


if __name__ == "__main__":
    import uvicorn
    host = (os.getenv("BACKEND_HOST") or "0.0.0.0").strip()
    try:
        port = int(os.getenv("BACKEND_PORT", "8000"))
        if not 1 <= port <= 65535:
            raise ValueError
    except (TypeError, ValueError):
        raise SystemExit("BACKEND_PORT must be an integer between 1 and 65535.")
    print("\n" + "=" * 80)
    print(f"      LABELLENS: BACKEND REST API SERVER STARTING ON PORT {port}")
    print(f"      API Docs / Health : http://localhost:{port}/api/health")
    print(f"      Benchmark Samples : http://localhost:{port}/api/samples")
    print("=" * 80 + "\n")
    uvicorn.run("backend.app:app", host=host, port=port, reload=_debug_mode)
