"""
backend/services/ocr_service.py
High-Accuracy PaddleOCR Service with Reading-Order Reconstruction,
Confidence Preservation, Adaptive Multi-Pass Preprocessing, Rotation Recovery,
and Optional Region Re-Extraction.
"""

import logging
import os
import re
from pathlib import Path
from typing import Dict, List, Optional, Tuple

os.environ.setdefault("PROTOCOL_BUFFERS_PYTHON_IMPLEMENTATION", "python")

import numpy as np

from services.image_preprocessing import (
    adaptive_binary_variant,
    assess_quality,
    deskew_image,
    enhance_clahe_sharp,
    grayscale_high_contrast,
    rotate_90,
    split_label_regions,
    upscale_if_small,
)

logger = logging.getLogger("LabelLensOCR")

BACKEND_DIR = Path(__file__).resolve().parent.parent
LOCAL_MODELS_DIR = BACKEND_DIR / "models" / "paddleocr"

try:
    import paddleocr.paddleocr as _ppocr
    from paddleocr import PaddleOCR

    PADDLEOCR_AVAILABLE = True
    PADDLEOCR_IMPORT_ERROR: Optional[str] = None
except Exception as _exc:
    _ppocr = None
    PaddleOCR = None
    PADDLEOCR_AVAILABLE = False
    PADDLEOCR_IMPORT_ERROR = str(_exc)

_ENGINES: Dict[str, object] = {}


def get_ocr_engine(lang: str = "en", use_angle_cls: bool = True, use_gpu: bool = False):
    """Returns cached PaddleOCR engine instance per language code."""
    if not PADDLEOCR_AVAILABLE or PaddleOCR is None:
        raise RuntimeError(f"PaddleOCR is not available: {PADDLEOCR_IMPORT_ERROR}")

    lang_key = (lang or "en").strip().lower()
    if lang_key in _ENGINES:
        return _ENGINES[lang_key]

    logger.info(f"Initializing PaddleOCR (lang='{lang_key}', angle_cls={use_angle_cls}, gpu={use_gpu})...")
    kwargs = {
        "use_angle_cls": use_angle_cls,
        "lang": lang_key,
        "use_gpu": use_gpu,
        "show_log": False,
        "det_db_thresh": 0.25,
        "det_db_box_thresh": 0.45,
        "det_db_unclip_ratio": 1.8,
        "det_limit_side_len": 1600,
    }

    if lang_key == "en" and LOCAL_MODELS_DIR.exists():
        if _ppocr is not None:
            _ppocr.BASE_DIR = str(LOCAL_MODELS_DIR)
        det_dir = LOCAL_MODELS_DIR / "det" / "en" / "en_PP-OCRv3_det_infer"
        rec_dir = LOCAL_MODELS_DIR / "rec" / "en" / "en_PP-OCRv4_rec_infer"
        cls_dir = LOCAL_MODELS_DIR / "cls" / "ch_ppocr_mobile_v2.0_cls_infer"
        if det_dir.exists():
            kwargs["det_model_dir"] = str(det_dir)
        if rec_dir.exists():
            kwargs["rec_model_dir"] = str(rec_dir)
        if cls_dir.exists():
            kwargs["cls_model_dir"] = str(cls_dir)

    engine = PaddleOCR(**kwargs)
    _ENGINES[lang_key] = engine
    logger.info(f"PaddleOCR ({lang_key}) initialized successfully.")
    return engine


def _parse_raw_boxes(raw_result) -> List[Dict[str, object]]:
    """Extracts ALL detected text boxes without silently discarding low-confidence lines."""
    if not raw_result or raw_result[0] is None:
        return []
    boxes: List[Dict[str, object]] = []
    for item in raw_result[0]:
        if not item or len(item) < 2:
            continue
        quad = item[0]
        text_info = item[1]
        if not isinstance(text_info, (tuple, list)) or len(text_info) < 2:
            continue
        text = str(text_info[0] or "").strip()
        conf = float(text_info[1] or 0.0)
        if not text:
            continue
        try:
            xs = [float(p[0]) for p in quad]
            ys = [float(p[1]) for p in quad]
            x_min, x_max = min(xs), max(xs)
            y_min, y_max = min(ys), max(ys)
            height = max(1.0, y_max - y_min)
            y_center = (y_min + y_max) / 2.0
        except Exception:
            x_min, x_max, y_min, y_max, height, y_center = 0.0, 0.0, 0.0, 0.0, 12.0, 0.0

        boxes.append({
            "text": text,
            "confidence": round(conf * 100.0, 2),
            "bbox": [round(x_min, 1), round(y_min, 1), round(x_max, 1), round(y_max, 1)],
            "height": height,
            "y_center": y_center,
            "low_confidence": conf < 0.65,
        })
    return boxes


def sort_and_group_reading_order(boxes: List[Dict[str, object]]) -> Tuple[List[Dict[str, object]], str]:
    """
    Reconstructs natural top-to-bottom, left-to-right reading order and merges
    items on the same horizontal row (preserving nutrition table columns like 'Energy  495 kcal').
    """
    if not boxes:
        return [], ""

    heights = sorted(float(b["height"]) for b in boxes)
    median_h = heights[len(heights) // 2] if heights else 16.0
    row_tolerance = max(8.0, median_h * 0.58)

    sorted_by_y = sorted(boxes, key=lambda b: (float(b["y_center"]), float(b["bbox"][0])))
    rows: List[List[Dict[str, object]]] = []
    for box in sorted_by_y:
        yc = float(box["y_center"])
        placed = False
        for row in rows:
            avg_y = sum(float(r["y_center"]) for r in row) / len(row)
            if abs(yc - avg_y) <= row_tolerance:
                row.append(box)
                placed = True
                break
        if not placed:
            rows.append([box])

    ordered_boxes: List[Dict[str, object]] = []
    text_lines: List[str] = []
    for row in rows:
        row_sorted = sorted(row, key=lambda b: float(b["bbox"][0]))
        ordered_boxes.extend(row_sorted)
        merged_line = "  ".join(str(r["text"]).strip() for r in row_sorted if str(r["text"]).strip())
        if merged_line:
            text_lines.append(merged_line)

    return ordered_boxes, "\n".join(text_lines)


def _score_extraction(boxes: List[Dict[str, object]], text: str) -> Tuple[float, bool, bool]:
    """Heuristic pass scorer combining confidence, text volume, and label-section coverage."""
    if not boxes or not text.strip():
        return 0.0, False, False

    lower = text.lower()
    has_ingredients = bool(re.search(r"\b(?:ingredient|ingredients|contains)\b", lower))
    has_nutrition = bool(
        re.search(r"\b(?:nutrition|nutritional|energy|kcal|protein|carbohydrate|sugar|fat|sodium)\b", lower)
    )
    avg_conf = sum(float(b["confidence"]) for b in boxes) / len(boxes)
    char_score = min(100.0, len(re.sub(r"\s+", "", text)) * 0.35)
    keyword_bonus = (22.0 if has_ingredients else 0.0) + (22.0 if has_nutrition else 0.0)
    # Weight confidence and usable content together
    total = (avg_conf * 0.55) + (char_score * 0.45) + keyword_bonus
    return round(total, 2), has_ingredients, has_nutrition


def _run_pass(engine, bgr: np.ndarray) -> Tuple[List[Dict[str, object]], str, float, bool, bool]:
    raw = engine.ocr(bgr, cls=True)
    boxes = _parse_raw_boxes(raw)
    ordered, text = sort_and_group_reading_order(boxes)
    score, has_ing, has_nutr = _score_extraction(ordered, text)
    return ordered, text, score, has_ing, has_nutr


def _dedupe_norm(line: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", line.lower())


def extract_label_ocr(
    bgr: np.ndarray,
    langs: Optional[List[str]] = None,
    enable_region_retry: bool = True,
) -> Dict[str, object]:
    """
    Runs adaptive multi-pass PaddleOCR on a validated BGR packaging image:
      Pass 1: Clean EXIF-corrected / upscaled color image (optimal for DBNet + SVTR).
      Pass 2: (If blurry/dark/weak/missing sections) CLAHE-enhanced + sharpened color + deskew.
      Pass 3: (If very weak) High-contrast grayscale + 90/180/270 rotations.
      Pass 4: (Last resort if still near-empty) Adaptive binary threshold.
      Pass 5: (If ingredients or nutrition still missing) Overlapping region crop retry.
    Preserves ALL lines including low-confidence lines (flagged explicitly).
    """
    if not PADDLEOCR_AVAILABLE:
        return {
            "text": "",
            "lines": [],
            "low_confidence_lines": [],
            "average_confidence": None,
            "extraction_status": "unavailable",
            "strategy_used": "none",
            "strategies_tried": [],
            "has_ingredients_section": False,
            "has_nutrition_section": False,
            "quality": assess_quality(bgr),
            "warning": f"PaddleOCR unavailable: {PADDLEOCR_IMPORT_ERROR}",
        }

    langs = langs or ["en"]
    primary_lang = langs[0]
    engine = get_ocr_engine(lang=primary_lang, use_angle_cls=True, use_gpu=False)

    quality = assess_quality(bgr)
    base_img = upscale_if_small(bgr) if quality.get("needs_upscale") else bgr
    strategies_tried: List[str] = []

    # Pass 1: Clean natural color image
    best_name = "clean_color"
    best_boxes, best_text, best_score, best_ing, best_nutr = _run_pass(engine, base_img)
    strategies_tried.append(f"clean_color(score={best_score},lines={len(best_boxes)})")

    avg_conf_p1 = (sum(float(b["confidence"]) for b in best_boxes) / len(best_boxes)) if best_boxes else 0.0
    needs_more = (
        len(best_boxes) < 4
        or avg_conf_p1 < 76.0
        or not (best_ing and best_nutr)
        or bool(quality.get("needs_enhancement"))
    )

    # Pass 2: Deskew + CLAHE color sharpening
    if needs_more:
        deskewed, angle = deskew_image(base_img)
        clahe_img = enhance_clahe_sharp(deskewed)
        b2, t2, s2, i2, n2 = _run_pass(engine, clahe_img)
        label = f"clahe_sharp_deskew_{angle}deg"
        strategies_tried.append(f"{label}(score={s2},lines={len(b2)})")
        if s2 > best_score:
            best_name, best_boxes, best_text, best_score, best_ing, best_nutr = label, b2, t2, s2, i2, n2

    # Pass 3: High-contrast grayscale if still weak
    if len(best_boxes) < 5 or best_score < 68.0:
        gray_img = grayscale_high_contrast(base_img)
        b3, t3, s3, i3, n3 = _run_pass(engine, gray_img)
        strategies_tried.append(f"grayscale_clahe(score={s3},lines={len(b3)})")
        if s3 > best_score:
            best_name, best_boxes, best_text, best_score, best_ing, best_nutr = "grayscale_clahe", b3, t3, s3, i3, n3

    # Pass 4: Rotation recovery (only if text is very sparse — handles sideways/upside-down labels)
    if len(best_boxes) < 4 or best_score < 48.0:
        for deg in (90, 270, 180):
            rot_img = rotate_90(base_img, deg)
            br, tr, sr, ir, nr = _run_pass(engine, rot_img)
            strategies_tried.append(f"rotate_{deg}(score={sr},lines={len(br)})")
            if sr > best_score + 5.0:
                best_name, best_boxes, best_text, best_score, best_ing, best_nutr = f"rotate_{deg}", br, tr, sr, ir, nr
                if best_score >= 85.0 and len(best_boxes) >= 6:
                    break

    # Pass 5: Last-resort adaptive threshold (ONLY if natural color/gray/rotations found very little)
    if len(best_boxes) < 3 or best_score < 32.0:
        bin_img = adaptive_binary_variant(base_img)
        bb, tb, sb, ib, nb = _run_pass(engine, bin_img)
        strategies_tried.append(f"adaptive_threshold(score={sb},lines={len(bb)})")
        if sb > best_score:
            best_name, best_boxes, best_text, best_score, best_ing, best_nutr = "adaptive_threshold", bb, tb, sb, ib, nb

    # Pass 6: Overlapping region crops when ingredients/nutrition are still missing
    region_extra_lines: List[str] = []
    if enable_region_retry and not (best_ing and best_nutr) and len(best_boxes) > 0:
        existing_norms = {_dedupe_norm(line) for line in best_text.splitlines() if line.strip()}
        for rname, crop in split_label_regions(base_img):
            rb, rt, rs, ri, rn = _run_pass(engine, enhance_clahe_sharp(crop))
            strategies_tried.append(f"region_{rname}(lines={len(rb)})")
            for line in rt.splitlines():
                norm = _dedupe_norm(line)
                if len(norm) >= 4 and norm not in existing_norms:
                    existing_norms.add(norm)
                    region_extra_lines.append(line.strip())
                    if re.search(r"\b(?:ingredient|ingredients|contains)\b", line, re.I):
                        best_ing = True
                    if re.search(r"\b(?:nutrition|nutritional|energy|kcal|protein|carbohydrate|sugar|fat|sodium)\b", line, re.I):
                        best_nutr = True

    combined_text = best_text
    if region_extra_lines:
        combined_text = (best_text + "\n" + "\n".join(region_extra_lines)).strip()

    # Optional additional language pass (e.g., Tamil 'ta')
    if len(langs) > 1 and "ta" in langs[1:]:
        try:
            ta_engine = get_ocr_engine(lang="ta", use_angle_cls=True, use_gpu=False)
            ta_boxes, ta_text, _, _, _ = _run_pass(ta_engine, base_img)
            if ta_text.strip():
                combined_text = (combined_text + "\n--- [TAMIL OCR] ---\n" + ta_text.strip()).strip()
                best_boxes.extend(ta_boxes)
                strategies_tried.append(f"lang_ta(lines={len(ta_boxes)})")
        except Exception as ta_err:
            logger.warning(f"Tamil OCR pass skipped: {ta_err}")

    avg_conf = (
        round(sum(float(b["confidence"]) for b in best_boxes) / len(best_boxes), 2)
        if best_boxes
        else None
    )
    low_conf_lines = [b for b in best_boxes if b.get("low_confidence")]

    if not combined_text.strip():
        status = "empty"
        warning = "No readable text detected. Try a closer, well-lit, straight-on photo."
    elif best_ing and best_nutr and (avg_conf or 0) >= 65.0:
        status = "complete"
        warning = None
    else:
        status = "partial"
        missing_parts = []
        if not best_ing:
            missing_parts.append("ingredients section")
        if not best_nutr:
            missing_parts.append("nutrition table")
        warning = (
            f"OCR extracted text (avg confidence: {avg_conf}%), "
            + (f"but could not clearly detect: {', '.join(missing_parts)}." if missing_parts else "with some low-confidence regions.")
        )

    return {
        "text": combined_text,
        "lines": best_boxes,
        "low_confidence_lines": low_conf_lines,
        "average_confidence": avg_conf,
        "extraction_status": status,
        "strategy_used": best_name,
        "strategies_tried": strategies_tried,
        "has_ingredients_section": best_ing,
        "has_nutrition_section": best_nutr,
        "quality": quality,
        "warning": warning,
    }
