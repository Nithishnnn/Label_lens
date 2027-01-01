"""
backend/services/image_preprocessing.py
Smart OpenCV + Pillow image validation and adaptive preprocessing for PaddleOCR.
Key principle:
  - Always preserves the original image bytes.
  - Feeds clean EXIF-corrected / upscaled color images to PaddleOCR FIRST
    (adaptive thresholding destroys neural OCR accuracy on colored/glossy labels!).
  - Generates targeted enhancement, deskew, rotation, and region-crop variants
    only when needed for difficult/blurry/tilted/small-text labels.
"""

import io
import math
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

MIN_DIM = 40
MAX_PROCESS_DIM = 2200
SMALL_TEXT_MIN_SIDE = 960
MAX_FILE_BYTES = 10 * 1024 * 1024  # 10 MB

ALLOWED_PIL_FORMATS = {"JPEG", "JPG", "PNG", "WEBP", "BMP", "TIFF"}


def validate_and_load_image(raw_bytes: bytes, filename: str = "upload.jpg") -> Tuple[Image.Image, np.ndarray, Dict[str, object]]:
    """
    Validates raw image bytes, fixes EXIF orientation, and returns:
      (PIL RGB Image, OpenCV BGR ndarray, metadata dict)
    Raises ValueError with clear user-facing messages on invalid/corrupted files.
    """
    if not raw_bytes:
        raise ValueError(f"Image '{filename}' is empty.")
    if len(raw_bytes) > MAX_FILE_BYTES:
        raise ValueError(f"Image '{filename}' exceeds the {MAX_FILE_BYTES // (1024 * 1024)} MB limit.")

    try:
        with Image.open(io.BytesIO(raw_bytes)) as im:
            fmt = (im.format or "").upper()
            if fmt and fmt not in ALLOWED_PIL_FORMATS:
                raise ValueError(f"Unsupported image format '{fmt}'. Use JPEG, PNG, or WebP.")
            # Verify integrity without discarding pixels
            im_copy = ImageOps.exif_transpose(im)
            im_rgb = im_copy.convert("RGB")
            im_rgb.load()
    except UnidentifiedImageError as exc:
        raise ValueError(f"File '{filename}' is not a valid or readable image.") from exc
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"Corrupted image file '{filename}': {exc}") from exc

    w, h = im_rgb.size
    if w < MIN_DIM or h < MIN_DIM:
        raise ValueError(f"Image '{filename}' is too small ({w}x{h}px). Minimum is {MIN_DIM}x{MIN_DIM}px.")

    # Safely cap very large images to prevent excessive memory / slow OCR
    if max(w, h) > MAX_PROCESS_DIM:
        scale = MAX_PROCESS_DIM / float(max(w, h))
        new_size = (max(1, int(w * scale)), max(1, int(h * scale)))
        im_rgb = im_rgb.resize(new_size, Image.Resampling.LANCZOS)

    bgr = cv2.cvtColor(np.array(im_rgb), cv2.COLOR_RGB2BGR)
    meta = {
        "filename": filename,
        "format": fmt or "UNKNOWN",
        "original_width": w,
        "original_height": h,
        "working_width": int(bgr.shape[1]),
        "working_height": int(bgr.shape[0]),
        "size_bytes": len(raw_bytes),
    }
    return im_rgb, bgr, meta


def assess_quality(bgr: np.ndarray) -> Dict[str, object]:
    """Computes blur (Laplacian variance), brightness, contrast, and glare metrics."""
    if bgr is None or bgr.size == 0:
        return {
            "is_acceptable": False,
            "quality_tier": "Unreadable",
            "blur_score": 0.0,
            "brightness": 0.0,
            "contrast": 0.0,
            "glare_ratio_pct": 0.0,
            "warnings": ["Image is empty or unreadable."],
        }
    h, w = bgr.shape[:2]
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY) if len(bgr.shape) == 3 else bgr
    blur_score = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    brightness = float(np.mean(gray))
    contrast = float(np.std(gray))
    glare_pct = float(np.sum(gray > 248) / float(h * w) * 100.0)

    is_blurry = blur_score < 55.0
    is_dark = brightness < 55.0
    is_washed = glare_pct > 18.0
    is_low_contrast = contrast < 35.0
    is_small = min(h, w) < 500

    warnings: List[str] = []
    if is_blurry:
        warnings.append("Image appears slightly blurry; hold steady and tap to focus.")
    if is_dark:
        warnings.append("Low lighting detected; move to brighter even light.")
    if is_washed:
        warnings.append("Glare or flash reflection detected on packaging.")
    if is_low_contrast:
        warnings.append("Low text contrast detected; enhancement applied automatically.")
    if is_small:
        warnings.append("Small/low-resolution label; automatic upscaling applied.")

    tier = "High Quality" if not warnings else ("Acceptable" if len(warnings) == 1 else "Marginal")
    return {
        "is_acceptable": not (min(h, w) < 120 or (is_blurry and is_dark)),
        "quality_tier": tier,
        "blur_score": round(blur_score, 1),
        "brightness": round(brightness, 1),
        "contrast": round(contrast, 1),
        "glare_ratio_pct": round(glare_pct, 1),
        "width": w,
        "height": h,
        "needs_enhancement": bool(is_blurry or is_dark or is_low_contrast or is_washed),
        "needs_upscale": is_small,
        "warnings": warnings,
    }


def upscale_if_small(bgr: np.ndarray, min_long_side: int = SMALL_TEXT_MIN_SIDE, max_long_side: int = 1800) -> np.ndarray:
    """Upscales small packaging photos so tiny ingredient/nutrition fonts remain legible."""
    h, w = bgr.shape[:2]
    long_side = max(h, w)
    if long_side >= min_long_side:
        return bgr
    scale = min(2.5, min_long_side / float(long_side))
    if int(long_side * scale) > max_long_side:
        scale = max_long_side / float(long_side)
    if scale <= 1.05:
        return bgr
    return cv2.resize(bgr, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_CUBIC)


def deskew_image(bgr: np.ndarray, max_angle: float = 20.0) -> Tuple[np.ndarray, float]:
    """
    Gently deskews slightly tilted label text using Hough/minAreaRect line angle.
    Skips large rotations (handled separately by 90/180/270 rotation passes).
    """
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY) if len(bgr.shape) == 3 else bgr
    edges = cv2.Canny(gray, 50, 150, apertureSize=3)
    lines = cv2.HoughLinesP(
        edges, 1, math.pi / 180.0, threshold=80,
        minLineLength=max(40, int(gray.shape[1] * 0.12)),
        maxLineGap=15,
    )
    angles: List[float] = []
    if lines is not None:
        for line in lines[:200]:
            x1, y1, x2, y2 = line[0]
            if x2 == x1:
                continue
            deg = math.degrees(math.atan2(y2 - y1, x2 - x1))
            if -max_angle <= deg <= max_angle:
                angles.append(deg)

    if len(angles) < 5:
        return bgr, 0.0

    median_angle = float(np.median(angles))
    if abs(median_angle) < 0.7 or abs(median_angle) > max_angle:
        return bgr, 0.0

    h, w = bgr.shape[:2]
    mat = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), median_angle, 1.0)
    cos_v = abs(mat[0, 0])
    sin_v = abs(mat[0, 1])
    new_w = int(h * sin_v + w * cos_v)
    new_h = int(h * cos_v + w * sin_v)
    mat[0, 2] += (new_w / 2.0) - (w / 2.0)
    mat[1, 2] += (new_h / 2.0) - (h / 2.0)
    rotated = cv2.warpAffine(bgr, mat, (new_w, new_h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    return rotated, round(median_angle, 2)


def enhance_clahe_sharp(bgr: np.ndarray, clip_limit: float = 2.2) -> np.ndarray:
    """LAB-luminance CLAHE + gentle edge-preserving denoise + unsharp mask (keeps color!)."""
    denoised = cv2.bilateralFilter(bgr, d=7, sigmaColor=50, sigmaSpace=50)
    lab = cv2.cvtColor(denoised, cv2.COLOR_BGR2LAB)
    l_ch, a_ch, b_ch = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=clip_limit, tileGridSize=(8, 8))
    l_enh = clahe.apply(l_ch)
    merged = cv2.cvtColor(cv2.merge((l_enh, a_ch, b_ch)), cv2.COLOR_LAB2BGR)
    blurred = cv2.GaussianBlur(merged, (0, 0), sigmaX=1.6)
    sharpened = cv2.addWeighted(merged, 1.45, blurred, -0.45, 0)
    return np.clip(sharpened, 0, 255).astype(np.uint8)


def grayscale_high_contrast(bgr: np.ndarray) -> np.ndarray:
    """High-contrast grayscale 3-channel variant for dark or reflective labels."""
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    clahe = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8, 8))
    enhanced = clahe.apply(gray)
    blurred = cv2.GaussianBlur(enhanced, (0, 0), sigmaX=1.5)
    sharp = np.clip(cv2.addWeighted(enhanced, 1.6, blurred, -0.6, 0), 0, 255).astype(np.uint8)
    return cv2.cvtColor(sharp, cv2.COLOR_GRAY2BGR)


def adaptive_binary_variant(bgr: np.ndarray) -> np.ndarray:
    """Last-resort adaptive Gaussian binarization (3-channel BGR for PaddleOCR)."""
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (3, 3), 0)
    binary = cv2.adaptiveThreshold(
        blurred, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 25, 10
    )
    return cv2.cvtColor(binary, cv2.COLOR_GRAY2BGR)


def rotate_90(bgr: np.ndarray, degrees: int) -> np.ndarray:
    if degrees == 90:
        return cv2.rotate(bgr, cv2.ROTATE_90_CLOCKWISE)
    if degrees == 180:
        return cv2.rotate(bgr, cv2.ROTATE_180)
    if degrees == 270:
        return cv2.rotate(bgr, cv2.ROTATE_90_COUNTERCLOCKWISE)
    return bgr


def resize_for_gemini(raw_bytes: bytes, max_side: int = 1600, quality: int = 88) -> Tuple[bytes, str]:
    """Produces a clean, compact JPEG copy of the original image for Gemini multimodal inspection."""
    with Image.open(io.BytesIO(raw_bytes)) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        w, h = im.size
        if max(w, h) > max_side:
            scale = max_side / float(max(w, h))
            im = im.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=quality)
        return buf.getvalue(), "image/jpeg"


def split_label_regions(bgr: np.ndarray) -> List[Tuple[str, np.ndarray]]:
    """
    Produces overlapping horizontal/vertical strips to capture tiny dense text
    (e.g., nutrition facts panel & ingredient block on tall/wide wrappers).
    """
    h, w = bgr.shape[:2]
    regions: List[Tuple[str, np.ndarray]] = []
    if h >= 500:
        mid = int(h * 0.56)
        regions.append(("top_half", upscale_if_small(bgr[0:mid, :], min_long_side=1200)))
        regions.append(("bottom_half", upscale_if_small(bgr[int(h * 0.44):h, :], min_long_side=1200)))
    elif w >= 500:
        mid = int(w * 0.56)
        regions.append(("left_half", upscale_if_small(bgr[:, 0:mid], min_long_side=1200)))
        regions.append(("right_half", upscale_if_small(bgr[:, int(w * 0.44):w], min_long_side=1200)))
    return regions
