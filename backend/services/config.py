"""
backend/services/config.py
Centralized environment configuration loader and startup validator.
Never prints or exposes secret credential values in logs or API responses.
"""

import logging
import os
from pathlib import Path
from typing import Dict, List

from dotenv import load_dotenv

logger = logging.getLogger("LabelLensConfig")

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent

for _env_path in (BACKEND_DIR / ".env", REPO_ROOT / ".env"):
    if _env_path.exists():
        load_dotenv(_env_path, override=False)
        break


def _is_set(val: str) -> bool:
    s = (val or "").strip()
    return bool(s) and not s.startswith("YOUR_")


def get_settings() -> Dict[str, object]:
    """Reads live configuration from environment variables safely."""
    supabase_url = (os.getenv("SUPABASE_URL") or "").strip().rstrip("/")
    supabase_pub = (
        os.getenv("SUPABASE_PUBLISHABLE_KEY")
        or os.getenv("SUPABASE_ANON_KEY")
        or ""
    ).strip()
    supabase_sec = (
        os.getenv("SUPABASE_SECRET_KEY")
        or os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        or ""
    ).strip()
    gemini_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    gemini_model = (os.getenv("GEMINI_MODEL") or "gemini-3.5-flash-lite").strip()
    ocr_langs = [
        lang.strip().lower()
        for lang in (os.getenv("OCR_LANGS") or "en").split(",")
        if lang.strip()
    ] or ["en"]
    cors_origins = [
        o.strip()
        for o in (
            os.getenv("CORS_ALLOW_ORIGINS")
            or "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173"
        ).split(",")
        if o.strip()
    ]
    return {
        "supabase_url": supabase_url,
        "supabase_publishable_key": supabase_pub if _is_set(supabase_pub) else "",
        "supabase_secret_key": supabase_sec if _is_set(supabase_sec) else "",
        "supabase_configured": bool(supabase_url.startswith("https://") and _is_set(supabase_pub)),
        "gemini_api_key": gemini_key if _is_set(gemini_key) else "",
        "gemini_model": gemini_model if _is_set(gemini_model) else "gemini-3.5-flash-lite",
        "gemini_configured": _is_set(gemini_key),
        "ocr_langs": ocr_langs,
        "cors_origins": cors_origins,
    }


def validate_startup_config() -> List[str]:
    """Logs non-secret warnings for missing required/optional environment variables."""
    s = get_settings()
    warnings: List[str] = []
    if not s["supabase_configured"]:
        warnings.append("Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY in backend/.env")
    if not s["supabase_secret_key"]:
        warnings.append("Missing SUPABASE_SECRET_KEY in backend/.env (admin storage/DB ops disabled)")
    if not s["gemini_configured"]:
        warnings.append("Missing GEMINI_API_KEY in backend/.env (AI analysis will run in rule-engine fallback)")
    for w in warnings:
        logger.warning(f"[CONFIG] {w}")
    return warnings
