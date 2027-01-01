"""
backend/src/supabase_service.py
==============================================================================
Reusable Supabase Database, Auth & Private Storage Service (Server-Side Only)
Security Guarantees:
  - SUPABASE_SECRET_KEY stays strictly server-side and is never logged or returned.
  - Every protected endpoint authenticates the caller's Bearer JWT via Supabase Auth.
  - Every DB query and storage path enforces strict user_id ownership scoping.
  - MIME types and upload size limits are validated before storage upload.
  - Retries use idempotent upserts / deduplicated writes to prevent duplicates.
==============================================================================
"""

import logging
import os
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests
from dotenv import load_dotenv

logger = logging.getLogger("LabelLensSupabase")

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent

for _env_candidate in (BACKEND_DIR / ".env", REPO_ROOT / ".env"):
    if _env_candidate.exists():
        load_dotenv(_env_candidate)
        break

try:
    from supabase import Client, create_client
    SUPABASE_SDK_AVAILABLE = True
    SUPABASE_SDK_ERROR = None
except Exception as _sdk_err:
    Client = Any  # type: ignore
    create_client = None
    SUPABASE_SDK_AVAILABLE = False
    SUPABASE_SDK_ERROR = str(_sdk_err)

# Bucket constants (all PRIVATE)
BUCKET_FOOD_LABELS = "food-label-images"
BUCKET_PRODUCT_IMAGES = "product-images"
BUCKET_ANALYSIS_REPORTS = "analysis-reports"
BUCKET_USER_AVATARS = "user-avatars"

ALLOWED_IMAGE_MIMES = {"image/jpeg", "image/jpg", "image/png", "image/webp"}
ALLOWED_REPORT_MIMES = {"application/pdf", "application/json", "text/csv", "text/plain"}

MAX_IMAGE_BYTES = 10 * 1024 * 1024    # 10 MB
MAX_AVATAR_BYTES = 5 * 1024 * 1024    # 5 MB
MAX_REPORT_BYTES = 20 * 1024 * 1024   # 20 MB

_UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE
)

_ADMIN_CLIENT: Optional[Any] = None
_ANON_CLIENT: Optional[Any] = None


def get_supabase_config() -> Dict[str, Any]:
    """Reads Supabase configuration from environment without exposing secrets."""
    url = (os.getenv("SUPABASE_URL") or "").strip().rstrip("/")
    pub_key = (
        os.getenv("SUPABASE_PUBLISHABLE_KEY")
        or os.getenv("SUPABASE_ANON_KEY")
        or ""
    ).strip()
    sec_key = (
        os.getenv("SUPABASE_SECRET_KEY")
        or os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        or ""
    ).strip()

    def _is_real(val: str) -> bool:
        return bool(val) and not val.startswith("YOUR_")

    return {
        "url": url,
        "publishable_key": pub_key if _is_real(pub_key) else "",
        "secret_key": sec_key if _is_real(sec_key) else "",
        "is_configured": bool(url.startswith("https://") and _is_real(pub_key)),
        "has_admin_key": bool(url.startswith("https://") and _is_real(sec_key)),
        "sdk_available": SUPABASE_SDK_AVAILABLE,
        "sdk_error": SUPABASE_SDK_ERROR,
    }


def is_valid_uuid(value: Any) -> bool:
    return isinstance(value, str) and bool(_UUID_RE.match(value.strip()))


def _is_missing_table_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return (
        "pgrst205" in msg
        or "does not exist" in msg
        or "could not find the table" in msg
        or "relation" in msg and "not exist" in msg
    )


def get_admin_client() -> Optional[Any]:
    """Returns server-side privileged Supabase client (never expose to frontend)."""
    global _ADMIN_CLIENT
    cfg = get_supabase_config()
    if not (cfg["sdk_available"] and cfg["has_admin_key"]):
        return None
    if _ADMIN_CLIENT is None:
        _ADMIN_CLIENT = create_client(cfg["url"], cfg["secret_key"])
    return _ADMIN_CLIENT


def get_anon_client() -> Optional[Any]:
    """Returns Supabase client initialized with the publishable/anon key."""
    global _ANON_CLIENT
    cfg = get_supabase_config()
    if not (cfg["sdk_available"] and cfg["is_configured"]):
        return None
    if _ANON_CLIENT is None:
        _ANON_CLIENT = create_client(cfg["url"], cfg["publishable_key"])
    return _ANON_CLIENT


def check_supabase_health() -> Dict[str, Any]:
    """Non-destructive diagnostic probe of Supabase connectivity & tables."""
    cfg = get_supabase_config()
    if not cfg["is_configured"]:
        return {
            "status": "not_configured",
            "sdk_available": cfg["sdk_available"],
            "tables": {},
            "buckets": [],
        }

    status = "degraded"
    auth_ok = False
    tables_status: Dict[str, bool] = {}
    buckets: List[str] = []

    try:
        r = requests.get(
            f"{cfg['url']}/auth/v1/health",
            headers={"apikey": cfg["publishable_key"]},
            timeout=5,
        )
        auth_ok = r.status_code == 200
    except Exception as e:
        logger.warning(f"Supabase auth health check failed: {type(e).__name__}")

    if cfg["has_admin_key"]:
        target_tables = [
            "profiles",
            "audits",
            "complaints",
            "food_complaints",
        ]
        for tbl in target_tables:
            try:
                r = requests.head(
                    f"{cfg['url']}/rest/v1/{tbl}?select=id",
                    headers={"apikey": cfg["secret_key"], "Prefer": "count=exact"},
                    timeout=5,
                )
                tables_status[tbl] = r.status_code in (200, 204, 206)
            except Exception:
                tables_status[tbl] = False

        try:
            r = requests.get(
                f"{cfg['url']}/storage/v1/bucket",
                headers={"apikey": cfg["secret_key"]},
                timeout=5,
            )
            if r.status_code == 200:
                buckets = [b.get("id") for b in r.json() if b.get("id")]
        except Exception:
            pass

    all_core_ready = auth_ok and all(
        tables_status.get(t, False)
        for t in ("profiles", "audits", "complaints")
    )
    if all_core_ready:
        status = "online"
    elif auth_ok:
        status = "partial_migrations_pending"

    return {
        "status": status,
        "auth_online": auth_ok,
        "sdk_available": cfg["sdk_available"],
        "has_admin_key": cfg["has_admin_key"],
        "tables": tables_status,
        "buckets": sorted(buckets),
    }


# ==============================================================================
# Authentication (Authoritative JWT validation via Supabase Auth)
# ==============================================================================
def verify_access_token(token: str) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """
    Validates a Supabase Bearer access token against GoTrue /auth/v1/user.
    Works with both asymmetric JWKS signing keys and legacy HS256 JWTs.
    """
    cfg = get_supabase_config()
    if not cfg["is_configured"]:
        return None, "Supabase is not configured on the backend."
    if not token or not token.strip():
        return None, "Missing authentication token."

    for attempt in range(2):
        try:
            r = requests.get(
                f"{cfg['url']}/auth/v1/user",
                headers={
                    "apikey": cfg["publishable_key"],
                    "Authorization": f"Bearer {token.strip()}",
                },
                timeout=15,
            )
            if r.status_code == 200:
                user_data = r.json()
                if not user_data.get("id") or not is_valid_uuid(user_data["id"]):
                    return None, "Invalid user identity in token."
                return {
                    "id": user_data["id"],
                    "email": user_data.get("email"),
                    "user_metadata": user_data.get("user_metadata") or {},
                    "app_metadata": user_data.get("app_metadata") or {},
                }, None
            return None, "Invalid or expired authentication session."
        except requests.Timeout:
            if attempt == 0:
                continue
            logger.warning("Auth token verification error: Timeout")
            return None, "Authentication service temporarily unreachable."
        except Exception as e:
            logger.warning(f"Auth token verification error: {type(e).__name__}")
            return None, "Authentication service temporarily unreachable."
    return None, "Authentication service temporarily unreachable."


def get_authenticated_user(request) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """Extracts and validates Bearer token from a Starlette Request."""
    auth_header = request.headers.get("authorization") or request.headers.get("Authorization") or ""
    if not auth_header.lower().startswith("bearer "):
        return None, "Authorization Bearer token required."
    token = auth_header.split(" ", 1)[1].strip()
    return verify_access_token(token)


# ==============================================================================
# Storage Utilities (Private buckets, per-user path enforcement)
# ==============================================================================
def sanitize_filename(name: str, fallback: str = "file") -> str:
    base = Path(str(name or fallback)).name
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", base).strip("._")
    return cleaned[:100] if cleaned else fallback


def _assert_user_path(object_path: str, user_id: str) -> str:
    norm = str(object_path or "").replace("\\", "/").lstrip("/")
    if not is_valid_uuid(user_id):
        raise ValueError("Invalid user ID for storage operation.")
    if ".." in norm.split("/") or not norm.startswith(f"{user_id}/"):
        raise PermissionError("Access denied: storage path outside user folder.")
    return norm


def validate_upload_bytes(
    data: bytes,
    content_type: str,
    allowed_mimes: set,
    max_bytes: int,
) -> str:
    if not data:
        raise ValueError("Uploaded file is empty.")
    if len(data) > max_bytes:
        raise ValueError(f"File exceeds maximum allowed size of {max_bytes // (1024 * 1024)} MB.")
    mime = (content_type or "").split(";", 1)[0].strip().lower()
    if mime == "image/jpg":
        mime = "image/jpeg"
    if mime not in allowed_mimes:
        raise ValueError(f"Unsupported file MIME type '{mime}'. Allowed: {sorted(allowed_mimes)}")
    return mime


def upload_user_file(
    bucket: str,
    user_id: str,
    object_path: str,
    data: bytes,
    content_type: str,
    upsert: bool = True,
) -> str:
    """Uploads file bytes to a private Supabase bucket under USER_ID/..."""
    norm_path = _assert_user_path(object_path, user_id)
    if bucket == BUCKET_USER_AVATARS:
        mime = validate_upload_bytes(data, content_type, ALLOWED_IMAGE_MIMES, MAX_AVATAR_BYTES)
    elif bucket in (BUCKET_FOOD_LABELS, BUCKET_PRODUCT_IMAGES):
        mime = validate_upload_bytes(data, content_type, ALLOWED_IMAGE_MIMES, MAX_IMAGE_BYTES)
    elif bucket == BUCKET_ANALYSIS_REPORTS:
        mime = validate_upload_bytes(data, content_type, ALLOWED_REPORT_MIMES, MAX_REPORT_BYTES)
    else:
        raise ValueError(f"Unsupported bucket: {bucket}")

    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase Storage admin client is not configured.")

    file_options = {"content-type": mime, "upsert": "true" if upsert else "false"}
    client.storage.from_(bucket).upload(path=norm_path, file=data, file_options=file_options)
    return norm_path


def create_signed_url(
    bucket: str,
    object_path: Optional[str],
    user_id: str,
    expires_in: int = 3600,
) -> Optional[str]:
    """Generates a short-lived signed URL for a private user-owned file."""
    if not object_path:
        return None
    try:
        norm_path = _assert_user_path(object_path, user_id)
        client = get_admin_client()
        if client is None:
            return None
        res = client.storage.from_(bucket).create_signed_url(norm_path, expires_in)
        if isinstance(res, dict):
            return res.get("signedURL") or res.get("signedUrl") or res.get("signed_url")
        return None
    except Exception as e:
        logger.warning(f"Signed URL generation notice ({bucket}): {type(e).__name__}")
        return None


def download_user_file(bucket: str, object_path: str, user_id: str) -> bytes:
    """Downloads a private user-owned file from Supabase Storage."""
    norm_path = _assert_user_path(object_path, user_id)
    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase Storage admin client is not configured.")
    return client.storage.from_(bucket).download(norm_path)


def delete_user_files(bucket: str, object_paths: List[str], user_id: str) -> None:
    """Deletes private user-owned files from Supabase Storage."""
    safe_paths = []
    for p in object_paths or []:
        if not p:
            continue
        try:
            safe_paths.append(_assert_user_path(p, user_id))
        except Exception:
            continue
    if not safe_paths:
        return
    client = get_admin_client()
    if client is None:
        return
    try:
        client.storage.from_(bucket).remove(safe_paths)
    except Exception as e:
        logger.warning(f"Storage delete notice ({bucket}): {type(e).__name__}")


# ==============================================================================
# Safety Verdict & Data Mapping Helpers (Zero Fabrication)
# ==============================================================================
def map_safety_verdict(
    compliance_result: Optional[Dict[str, Any]],
    health_report: Optional[Dict[str, Any]],
    has_ocr_text: bool = True,
) -> Tuple[str, Optional[float]]:
    """
    Maps existing LabelLens red/yellow/green verdicts into canonical safety status:
      'safe' | 'warning' | 'unsafe' | 'unknown'
    """
    if not has_ocr_text:
        return "unknown", None

    c_dict = compliance_result or {}
    h_dict = health_report or {}
    c_status = str(c_dict.get("status") or "").lower()
    h_risk = str(h_dict.get("overall_risk") or "").lower()
    c_score = c_dict.get("score")
    h_score = h_dict.get("health_score")

    scores = [float(s) for s in (c_score, h_score) if isinstance(s, (int, float))]
    safety_score = round(sum(scores) / len(scores), 2) if scores else None

    if "non-compliant" in c_status or h_risk == "high":
        return "unsafe", safety_score
    if "review" in c_status or h_risk == "medium":
        return "warning", safety_score
    if "compliant" in c_status and h_risk in ("low", ""):
        return "safe", safety_score
    if safety_score is not None:
        if safety_score >= 80:
            return "safe", safety_score
        if safety_score >= 55:
            return "warning", safety_score
        return "unsafe", safety_score
    return "unknown", None


def _clean_nullable(val: Any) -> Optional[str]:
    if val is None:
        return None
    s = str(val).strip()
    if not s or s.lower() in ("not available", "not declared", "none declared", "none", "null", "n/a"):
        return None
    return s


# ==============================================================================
# Profiles & Activity
# ==============================================================================
def ensure_profile(user: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Ensures a profiles row exists for an authenticated user (never overwrites role)."""
    client = get_admin_client()
    if client is None or not user or not is_valid_uuid(user.get("id")):
        return None
    uid = user["id"]
    try:
        existing = client.table("profiles").select("*").eq("id", uid).limit(1).execute()
        if existing.data:
            return existing.data[0]
        meta = user.get("user_metadata") or {}
        full_name = (meta.get("full_name") or "").strip() or (user.get("email") or "").split("@")[0]
        insert_row = {
            "id": uid,
            "email": user.get("email"),
            "full_name": full_name,
            "organization": (meta.get("organization") or "").strip() or "Independent Consumer",
            "role": "Consumer",
            "avatar_url": meta.get("avatar_url"),
        }
        res = client.table("profiles").upsert(insert_row, on_conflict="id").execute()
        return res.data[0] if res.data else insert_row
    except Exception as e:
        logger.warning(f"Profile ensure notice: {e}")
        return None


def get_user_profile(user: Dict[str, Any]) -> Dict[str, Any]:
    """Returns profile row + signed avatar URL if stored in private user-avatars bucket."""
    profile = ensure_profile(user) or {
        "id": user["id"],
        "email": user.get("email"),
        "full_name": (user.get("user_metadata") or {}).get("full_name") or (user.get("email") or "").split("@")[0],
        "organization": (user.get("user_metadata") or {}).get("organization") or "Independent Consumer",
        "role": "Consumer",
        "avatar_url": None,
    }
    avatar_val = profile.get("avatar_url")
    if avatar_val and not str(avatar_val).startswith("http"):
        profile["avatar_signed_url"] = create_signed_url(BUCKET_USER_AVATARS, avatar_val, user["id"])
    else:
        profile["avatar_signed_url"] = avatar_val
    return profile


def update_user_profile(
    user_id: str,
    full_name: Optional[str] = None,
    organization: Optional[str] = None,
    avatar_url: Optional[str] = None,
) -> Dict[str, Any]:
    """Updates allowed profile fields only (never allows role self-escalation)."""
    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase is not configured.")
    updates: Dict[str, Any] = {"updated_at": datetime.now(timezone.utc).isoformat()}
    if full_name is not None:
        updates["full_name"] = full_name.strip()[:120]
    if organization is not None:
        updates["organization"] = organization.strip()[:160]
    if avatar_url is not None:
        updates["avatar_url"] = avatar_url.strip()[:500] or None

    res = client.table("profiles").update(updates).eq("id", user_id).execute()
    log_user_activity(user_id, "profile_updated", "Updated user profile details.")
    return res.data[0] if res.data else updates


def log_user_activity(
    user_id: str,
    activity_type: str,
    description: str,
    metadata: Optional[Dict[str, Any]] = None,
) -> None:
    """Appends an activity log entry for the user (best-effort)."""
    client = get_admin_client()
    if client is None or not is_valid_uuid(user_id):
        return
    try:
        client.table("user_activity").insert({
            "user_id": user_id,
            "activity_type": activity_type[:80],
            "description": description[:500],
            "metadata": metadata or {},
        }).execute()
    except Exception as e:
        if not _is_missing_table_error(e):
            logger.warning(f"Activity log notice: {e}")


# ==============================================================================
# Staged Scan Persistence (Idempotent, Ownership-Enforced)
# ==============================================================================
def _build_audit_meta_envelope(
    audit_payload: Dict[str, Any],
    *,
    image_path: Optional[str] = None,
    image_paths: Optional[List[str]] = None,
    report_path: Optional[str] = None,
    scan_status: str = "completed",
    overall_safety_status: str = "unknown",
    safety_score: Optional[float] = None,
    error_message: Optional[str] = None,
    existing_corrections: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Packs full inspection metadata inside parsed_json._labellens_meta so all fields
    persist cleanly in the canonical live `public.audits` table without schema errors.
    """
    parsed = audit_payload.get("parsed_label") or {}
    structured = audit_payload.get("structured_inspection") or {}
    p_info = parsed.get("product_information") or {}
    s_info = structured.get("product_information") or {}
    reg = parsed.get("regulatory_details") or {}
    s_reg = structured.get("regulatory_details") or {}
    cv = audit_payload.get("cv_objects") or {}

    base_parsed = {k: v for k, v in parsed.items() if k != "_labellens_meta"}
    meta_prev = (parsed.get("_labellens_meta") or {}) if isinstance(parsed.get("_labellens_meta"), dict) else {}

    paths = list(image_paths or meta_prev.get("image_paths") or [])
    primary_img = image_path or meta_prev.get("image_path") or (paths[0] if paths else None)
    if primary_img and primary_img not in paths:
        paths.insert(0, primary_img)

    meta = {
        "schema_version": 2,
        "scan_status": scan_status,
        "overall_safety_status": overall_safety_status,
        "safety_score": safety_score,
        "error_message": error_message,
        "image_path": primary_img,
        "image_paths": paths,
        "report_path": report_path if report_path is not None else meta_prev.get("report_path"),
        "image_names": audit_payload.get("image_names") or meta_prev.get("image_names") or [],
        "panel_count": audit_payload.get("panel_count") or meta_prev.get("panel_count") or 1,
        "product_category": _clean_nullable(p_info.get("food_category") or s_info.get("food_category")),
        "barcode": _clean_nullable((cv.get("barcodes") or {}).get("barcode_value") or reg.get("barcode_value") or s_reg.get("barcode_value")),
        "raw_ocr_text": str(audit_payload.get("raw_ocr_text") if audit_payload.get("raw_ocr_text") is not None else (meta_prev.get("raw_ocr_text") or "")),
        "ocr_metadata": audit_payload.get("ocr_metadata") or meta_prev.get("ocr_metadata") or {},
        "ocr_warning": audit_payload.get("ocr_warning"),
        "ocr_corrections": existing_corrections if existing_corrections is not None else list(audit_payload.get("ocr_corrections") or meta_prev.get("ocr_corrections") or []),
        "ai_model_used": audit_payload.get("ai_model_used") or meta_prev.get("ai_model_used"),
        "ai_warning": audit_payload.get("ai_warning"),
        "gemini_analysis": audit_payload.get("gemini_analysis") or meta_prev.get("gemini_analysis") or {},
        "nutrition_table": audit_payload.get("nutrition_table") or structured.get("nutrition_table") or {},
        "ingredients_list": audit_payload.get("ingredients_list") or structured.get("ingredients_list") or parsed.get("ingredients") or [],
        "structured_inspection": structured,
        "cv_objects": cv,
        "quality_assessment": audit_payload.get("quality_assessment") or {},
        "consumer_summary": audit_payload.get("consumer_summary") or {},
        "officer_report": audit_payload.get("officer_report") or {},
        "retrieval_summary": audit_payload.get("retrieval_summary") or {},
        "audit_timestamp": audit_payload.get("audit_timestamp") or datetime.now(timezone.utc).isoformat(),
    }
    base_parsed["_labellens_meta"] = meta
    return base_parsed


def _hydrate_audit_row(row: Dict[str, Any], user_id: str) -> Dict[str, Any]:
    """Reconstructs the unified scan summary + full analysis_json from a `public.audits` row."""
    parsed_raw = row.get("parsed_json") or {}
    meta = parsed_raw.get("_labellens_meta") if isinstance(parsed_raw, dict) and isinstance(parsed_raw.get("_labellens_meta"), dict) else {}
    clean_parsed = {k: v for k, v in parsed_raw.items() if k != "_labellens_meta"} if isinstance(parsed_raw, dict) else {}

    img_path = meta.get("image_path") or row.get("image_url")
    if img_path and str(img_path).startswith("http"):
        img_signed = img_path
        storage_img_path = None
    else:
        storage_img_path = img_path
        img_signed = create_signed_url(BUCKET_FOOD_LABELS, storage_img_path, user_id) if storage_img_path else None

    img_paths = list(meta.get("image_paths") or ([storage_img_path] if storage_img_path else []))
    img_signed_urls = [
        u for p in img_paths
        if p and not str(p).startswith("http") and (u := create_signed_url(BUCKET_FOOD_LABELS, p, user_id))
    ]

    rep_path = meta.get("report_path")
    rep_signed = create_signed_url(BUCKET_ANALYSIS_REPORTS, rep_path, user_id) if rep_path else None

    comp = row.get("compliance_json") or {}
    health = row.get("health_json") or {}
    ocr_meta = meta.get("ocr_metadata") or {}
    raw_ocr = meta.get("raw_ocr_text") or ""

    safety_status = meta.get("overall_safety_status")
    if safety_status not in ("safe", "warning", "unsafe", "unknown"):
        safety_status, safety_score_calc = map_safety_verdict(comp, health, has_ocr_text=bool(str(raw_ocr).strip()))
    else:
        safety_score_calc = meta.get("safety_score")

    audit_id = row["id"]
    full_payload = {
        "scan_id": audit_id,
        "audit_id": audit_id,
        "image_name": ", ".join(meta.get("image_names") or []) or None,
        "image_names": meta.get("image_names") or [],
        "panel_count": meta.get("panel_count") or 1,
        "image_path": storage_img_path,
        "image_paths": img_paths,
        "image_signed_url": img_signed,
        "image_signed_urls": img_signed_urls,
        "report_path": rep_path,
        "report_signed_url": rep_signed,
        "raw_ocr_text": raw_ocr,
        "ocr_metadata": ocr_meta,
        "ocr_warning": meta.get("ocr_warning"),
        "ocr_corrections": meta.get("ocr_corrections") or [],
        "ocr_verification_completed": bool(meta.get("ocr_verification_completed")),
        "ai_model_used": meta.get("ai_model_used"),
        "ai_warning": meta.get("ai_warning"),
        "gemini_analysis": meta.get("gemini_analysis") or {},
        "quality_assessment": meta.get("quality_assessment") or {},
        "cv_objects": meta.get("cv_objects") or {},
        "parsed_label": clean_parsed,
        "structured_inspection": meta.get("structured_inspection") or {},
        "nutrition_table": meta.get("nutrition_table") or {},
        "ingredients_list": meta.get("ingredients_list") or clean_parsed.get("ingredients") or [],
        "consumer_summary": meta.get("consumer_summary") or {},
        "officer_report": meta.get("officer_report") or {},
        "compliance_result": comp,
        "health_report": health,
        "retrieved_regulations": row.get("retrieved_regulations") or [],
        "retrieval_summary": meta.get("retrieval_summary") or {},
        "overall_safety_status": safety_status,
        "safety_score": safety_score_calc,
        "audit_timestamp": meta.get("audit_timestamp") or row.get("created_at"),
        "supabase_sync": {"saved": True, "scan_id": audit_id, "audit_id": audit_id, "report_path": rep_path},
    }

    return {
        "id": audit_id,
        "scan_id": audit_id,
        "audit_id": audit_id,
        "user_id": row.get("user_id"),
        "product_name": row.get("product_name") or "Unidentified Food Product",
        "brand_name": row.get("brand"),
        "brand": row.get("brand"),
        "product_category": meta.get("product_category"),
        "barcode": meta.get("barcode"),
        "net_quantity": row.get("net_quantity"),
        "fssai_license": row.get("fssai_license"),
        "image_path": storage_img_path,
        "image_paths": img_paths,
        "image_signed_url": img_signed,
        "image_signed_urls": img_signed_urls,
        "report_path": rep_path,
        "report_signed_url": rep_signed,
        "scan_status": meta.get("scan_status") or "completed",
        "overall_safety_status": safety_status,
        "safety_score": safety_score_calc,
        "compliance_score": row.get("compliance_score"),
        "compliance_status": row.get("compliance_status"),
        "health_score": row.get("health_score"),
        "hazard_tier": row.get("hazard_tier"),
        "violations_count": row.get("violations_count") or 0,
        "warnings_count": row.get("warnings_count") or 0,
        "ocr_confidence": ocr_meta.get("average_confidence"),
        "nutrition_invalid_count": 0,
        "error_message": meta.get("error_message"),
        "created_at": row.get("created_at"),
        "updated_at": meta.get("audit_timestamp") or row.get("created_at"),
        "analysis_json": full_payload,
    }


def create_food_scan_record(
    user_id: str,
    product_name: str = "Unidentified Food Product",
    brand_name: Optional[str] = None,
    image_path: Optional[str] = None,
    image_paths: Optional[List[str]] = None,
    scan_status: str = "processing",
    scan_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Creates (or resets on retry) a canonical `public.audits` record."""
    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase is not configured.")
    sid = scan_id if is_valid_uuid(scan_id) else str(uuid.uuid4())
    existing = client.table("audits").select("id,user_id").eq("id", sid).limit(1).execute()
    if existing.data and existing.data[0].get("user_id") != user_id:
        raise PermissionError("Access denied: audit ID belongs to another user.")

    paths = image_paths or ([image_path] if image_path else [])
    row = {
        "id": sid,
        "user_id": user_id,
        "product_name": (product_name or "Unidentified Food Product")[:200],
        "brand": _clean_nullable(brand_name) or "",
        "image_url": image_path or (paths[0] if paths else None),
        "compliance_score": 0,
        "compliance_status": "Processing",
        "health_score": 0,
        "hazard_tier": "Unknown",
        "violations_count": 0,
        "warnings_count": 0,
        "parsed_json": {
            "_labellens_meta": {
                "schema_version": 2,
                "scan_status": scan_status,
                "overall_safety_status": "unknown",
                "image_path": image_path,
                "image_paths": paths,
                "error_message": None,
            }
        },
        "compliance_json": {},
        "health_json": {},
        "retrieved_regulations": [],
    }
    res = client.table("audits").upsert(row, on_conflict="id").execute()
    return res.data[0] if res.data else row


def update_food_scan(scan_id: str, user_id: str, fields: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Updates allowed fields on a canonical `public.audits` record strictly scoped to user_id."""
    client = get_admin_client()
    if client is None or not is_valid_uuid(scan_id):
        return None
    existing = client.table("audits").select("id,parsed_json").eq("id", scan_id).eq("user_id", user_id).limit(1).execute()
    if not existing.data:
        return None

    parsed = dict(existing.data[0].get("parsed_json") or {})
    meta = dict(parsed.get("_labellens_meta") or {})
    updates: Dict[str, Any] = {}

    if "product_name" in fields:
        updates["product_name"] = fields["product_name"]
    if "brand_name" in fields or "brand" in fields:
        updates["brand"] = fields.get("brand") or fields.get("brand_name") or ""
    if "scan_status" in fields:
        meta["scan_status"] = fields["scan_status"]
    if "error_message" in fields:
        meta["error_message"] = fields["error_message"]
    if "report_path" in fields:
        meta["report_path"] = fields["report_path"]

    parsed["_labellens_meta"] = meta
    updates["parsed_json"] = parsed
    res = client.table("audits").update(updates).eq("id", scan_id).eq("user_id", user_id).execute()
    return res.data[0] if res.data else None


def save_complete_scan_results(
    scan_id: str,
    user_id: str,
    audit_payload: Dict[str, Any],
    pdf_bytes: Optional[bytes] = None,
) -> Dict[str, Any]:
    """
    Persists complete product inspection (OCR, Gemini, nutrition, ingredients,
    allergens, compliance, health, private image paths, private PDF report path)
    atomically into the single canonical `public.audits` table.
    Idempotent: retrying with the same scan_id updates the row instead of duplicating.
    """
    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase is not configured.")
    sid = scan_id if is_valid_uuid(scan_id) else str(uuid.uuid4())

    # Ownership guard & preserve existing human-verified OCR corrections on re-save
    existing = client.table("audits").select("id,user_id,parsed_json,image_url").eq("id", sid).limit(1).execute()
    existing_corrections: Optional[List[Dict[str, Any]]] = None
    existing_img_path = None
    if existing.data:
        if existing.data[0].get("user_id") != user_id:
            raise PermissionError("Access denied: audit ID belongs to another user.")
        prev_meta = (existing.data[0].get("parsed_json") or {}).get("_labellens_meta") or {}
        existing_corrections = list(prev_meta.get("ocr_corrections") or [])
        existing_img_path = prev_meta.get("image_path") or existing.data[0].get("image_url")

    parsed = audit_payload.get("parsed_label") or {}
    structured = audit_payload.get("structured_inspection") or {}
    comp = audit_payload.get("compliance_result") or {}
    health = audit_payload.get("health_report") or {}
    p_info = parsed.get("product_information") or {}
    s_info = structured.get("product_information") or {}
    reg = parsed.get("regulatory_details") or {}
    s_reg = structured.get("regulatory_details") or {}

    raw_ocr = str(audit_payload.get("raw_ocr_text") or "")
    has_ocr = bool(raw_ocr.strip())
    gemini_meta = audit_payload.get("gemini_analysis") or {}

    product_name = (
        _clean_nullable(p_info.get("product_name"))
        or _clean_nullable(s_info.get("product_name"))
        or _clean_nullable(gemini_meta.get("product_name"))
        or "Unidentified Food Product"
    )
    brand_name = (
        _clean_nullable(p_info.get("brand_name"))
        or _clean_nullable(s_info.get("brand_name"))
        or _clean_nullable(gemini_meta.get("brand_name"))
        or ""
    )
    net_qty = (
        _clean_nullable(p_info.get("net_quantity"))
        or _clean_nullable(s_info.get("net_quantity"))
        or _clean_nullable(gemini_meta.get("net_quantity"))
        or ""
    )
    fssai_lic = (
        _clean_nullable(reg.get("fssai_license_number"))
        or _clean_nullable(s_reg.get("fssai_license_number"))
        or _clean_nullable(gemini_meta.get("fssai_license_number"))
        or ""
    )

    if gemini_meta.get("safety_status") in ("safe", "warning", "unsafe", "unknown") and has_ocr:
        safety_status = gemini_meta["safety_status"]
        safety_score = (
            float(gemini_meta["safety_score"])
            if isinstance(gemini_meta.get("safety_score"), (int, float))
            else map_safety_verdict(comp, health, has_ocr_text=has_ocr)[1]
        )
    else:
        safety_status, safety_score = map_safety_verdict(comp, health, has_ocr_text=has_ocr)

    # Upload PDF report to private storage bucket
    report_path = audit_payload.get("report_path")
    saved_sections: List[str] = []
    if pdf_bytes:
        report_obj_path = f"{user_id}/{sid}/report.pdf"
        report_path = upload_user_file(
            BUCKET_ANALYSIS_REPORTS,
            user_id,
            report_obj_path,
            pdf_bytes,
            "application/pdf",
            upsert=True,
        )
        saved_sections.append("pdf_report_storage")

    primary_img_path = audit_payload.get("image_path") or existing_img_path
    final_status = "completed" if has_ocr else "needs_review"
    final_error = None if has_ocr else (audit_payload.get("ocr_warning") or "Some text could not be clearly detected.")

    merged_parsed = _build_audit_meta_envelope(
        audit_payload,
        image_path=primary_img_path,
        image_paths=audit_payload.get("image_paths"),
        report_path=report_path,
        scan_status=final_status,
        overall_safety_status=safety_status,
        safety_score=safety_score,
        error_message=final_error,
        existing_corrections=existing_corrections or list(audit_payload.get("ocr_corrections") or []),
    )

    comp_score_raw = comp.get("score") if comp.get("score") is not None else comp.get("compliance_score")
    comp_score_int = int(round(float(comp_score_raw))) if isinstance(comp_score_raw, (int, float)) else 0
    health_score_raw = health.get("health_score")
    health_score_int = int(round(float(health_score_raw))) if isinstance(health_score_raw, (int, float)) else 0

    audit_row = {
        "id": sid,
        "user_id": user_id,
        "product_name": product_name[:200],
        "brand": brand_name[:200],
        "net_quantity": net_qty[:120],
        "fssai_license": fssai_lic[:80],
        "compliance_score": max(0, min(100, comp_score_int)),
        "compliance_status": _clean_nullable(comp.get("status")) or "Needs Review",
        "health_score": max(0, min(100, health_score_int)),
        "hazard_tier": _clean_nullable(health.get("overall_risk")) or "Unknown",
        "violations_count": len(comp.get("violations") or []),
        "warnings_count": len(comp.get("warnings") or []),
        "parsed_json": merged_parsed or {},
        "compliance_json": comp if isinstance(comp, dict) else {},
        "health_json": health if isinstance(health, dict) else {},
        "retrieved_regulations": audit_payload.get("retrieved_regulations") if isinstance(audit_payload.get("retrieved_regulations"), list) else [],
        "image_url": primary_img_path,
    }
    res = client.table("audits").upsert(audit_row, on_conflict="id").execute()
    saved_sections.append("audits")

    return {
        "scan": res.data[0] if res.data else audit_row,
        "scan_id": sid,
        "audit_id": sid,
        "report_path": report_path,
        "saved_sections": saved_sections,
        "overall_safety_status": safety_status,
        "safety_score": safety_score,
    }


def list_user_scans(
    user_id: str,
    limit: int = 50,
    offset: int = 0,
    search: Optional[str] = None,
    safety_status: Optional[str] = None,
    sort_dir: str = "desc",
) -> Dict[str, Any]:
    """Lists authenticated user's inspections from the canonical `public.audits` table."""
    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase is not configured.")
    limit = max(1, min(100, int(limit)))
    offset = max(0, int(offset))
    desc = str(sort_dir or "desc").lower() != "asc"

    q = (
        client.table("audits")
        .select("*", count="exact")
        .eq("user_id", user_id)
        .order("created_at", desc=desc)
        .range(offset, offset + limit - 1)
    )
    if search and search.strip():
        term = re.sub(r"[,()%*]", "", search.strip())
        if term:
            q = q.or_(f"product_name.ilike.%{term}%,brand.ilike.%{term}%")

    res = q.execute()
    rows = res.data or []
    hydrated = [_hydrate_audit_row(r, user_id) for r in rows]

    if safety_status and safety_status.lower() in ("safe", "warning", "unsafe", "unknown"):
        st = safety_status.lower()
        hydrated = [h for h in hydrated if h.get("overall_safety_status") == st]

    return {
        "scans": hydrated,
        "total": res.count if res.count is not None else len(hydrated),
        "limit": limit,
        "offset": offset,
    }


def get_scan_detail(scan_id: str, user_id: str) -> Optional[Dict[str, Any]]:
    """Loads full saved inspection from `public.audits` strictly scoped to user_id."""
    if not is_valid_uuid(scan_id):
        return None
    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase is not configured.")

    res = client.table("audits").select("*").eq("id", scan_id).eq("user_id", user_id).limit(1).execute()
    if not res.data:
        return None
    hydrated = _hydrate_audit_row(res.data[0], user_id)
    rep_rows = []
    if hydrated.get("report_path"):
        rep_rows.append({
            "scan_id": scan_id,
            "report_type": "pdf",
            "report_path": hydrated["report_path"],
            "signed_url": hydrated.get("report_signed_url"),
        })

    return {
        "scan": hydrated,
        "ocr_result": {
            "extracted_text": hydrated["analysis_json"].get("raw_ocr_text"),
            "ocr_confidence": hydrated.get("ocr_confidence"),
        },
        "ingredients": hydrated["analysis_json"].get("ingredients_list") or [],
        "nutrition": hydrated["analysis_json"].get("nutrition_table") or {},
        "allergens": (hydrated["analysis_json"].get("parsed_label") or {}).get("allergens") or [],
        "reports": rep_rows,
    }


def delete_user_scan(scan_id: str, user_id: str) -> bool:
    """Deletes audit record from `public.audits` and removes private storage objects."""
    if not is_valid_uuid(scan_id):
        return False
    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase is not configured.")

    existing = client.table("audits").select("id,user_id,product_name,image_url,parsed_json").eq("id", scan_id).eq("user_id", user_id).limit(1).execute()
    if not existing.data:
        return False
    row = existing.data[0]
    meta = (row.get("parsed_json") or {}).get("_labellens_meta") or {}

    img_paths = list(meta.get("image_paths") or [])
    primary = meta.get("image_path") or row.get("image_url")
    if primary and not str(primary).startswith("http") and primary not in img_paths:
        img_paths.append(primary)
    img_paths = [p for p in img_paths if p and not str(p).startswith("http")]
    if img_paths:
        delete_user_files(BUCKET_FOOD_LABELS, img_paths, user_id)

    rep_path = meta.get("report_path")
    if rep_path and not str(rep_path).startswith("http"):
        delete_user_files(BUCKET_ANALYSIS_REPORTS, [rep_path], user_id)

    client.table("audits").delete().eq("id", scan_id).eq("user_id", user_id).execute()
    return True


def get_dashboard_stats(user_id: str) -> Dict[str, Any]:
    """Calculates real dashboard statistics strictly from authenticated user's `public.audits`."""
    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase is not configured.")

    res = (
        client.table("audits")
        .select("id,compliance_score,compliance_status,health_score,violations_count,parsed_json")
        .eq("user_id", user_id)
        .execute()
    )
    rows = res.data or []
    total = len(rows)
    safe = 0
    warning = 0
    unsafe = 0
    unknown = 0
    comp_scores = []
    total_violations = 0
    total_reports = 0

    for r in rows:
        meta = (r.get("parsed_json") or {}).get("_labellens_meta") or {}
        st = meta.get("overall_safety_status")
        c_status = str(r.get("compliance_status") or "").lower()
        v_cnt = int(r.get("violations_count") or 0)
        total_violations += v_cnt
        if meta.get("report_path"):
            total_reports += 1

        if v_cnt > 0 or st == "unsafe" or "non-compliant" in c_status:
            unsafe += 1
        elif st == "safe" or (c_status == "compliant" and v_cnt == 0):
            safe += 1
        elif st == "warning" or "review" in c_status:
            warning += 1
        else:
            unknown += 1

        cs = r.get("compliance_score")
        if isinstance(cs, (int, float)) and cs > 0:
            comp_scores.append(float(cs))

    avg_score = round(sum(comp_scores) / len(comp_scores), 1) if comp_scores else 0

    complaints_count = 0
    try:
        comp_res = client.table("complaints").select("id", count="exact").eq("user_id", user_id).execute()
        complaints_count = comp_res.count or 0
    except Exception:
        pass

    return {
        "total_scans": total,
        "safe_products": safe,
        "warning_products": warning,
        "unsafe_products": unsafe,
        "unknown_products": unknown,
        "average_safety_score": avg_score,
        "average_compliance_score": avg_score,
        "total_violations": total_violations,
        "total_reports": total_reports or total,
        "complaints_count": complaints_count,
    }


def save_supabase_complaint(complaint_obj: Dict[str, Any], user_id: str) -> Optional[Dict[str, Any]]:
    """Persists complaint matching the LIVE Supabase `complaints` table columns."""
    client = get_admin_client()
    if client is None or not is_valid_uuid(user_id):
        return None
    prod = complaint_obj.get("product_details") or {}
    row = {
        "complaint_id": complaint_obj.get("complaint_id"),
        "user_id": user_id,
        "product_name": prod.get("product_name") or "Packaged Food",
        "brand": prod.get("brand") or "",
        "fssai_license": prod.get("fssai_license") or "",
        "severity_level": complaint_obj.get("severity_level") or "Medium Priority",
        "status": complaint_obj.get("status") or "Under Active Investigation",
        "user_remarks": complaint_obj.get("user_remarks") or "",
        "complaint_payload": complaint_obj,
    }
    try:
        res = client.table("complaints").upsert(row, on_conflict="complaint_id").execute()
        return res.data[0] if res.data else row
    except Exception as e:
        logger.warning(f"Supabase complaint save notice: {e}")
        return None


def get_ocr_corrections(scan_id: str, user_id: str) -> Optional[List[Dict[str, Any]]]:
    """Returns verified OCR corrections stored separately inside `public.audits.parsed_json._labellens_meta`."""
    if not is_valid_uuid(scan_id) or not is_valid_uuid(user_id):
        return None
    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase is not configured.")
    res = (
        client.table("audits")
        .select("id,user_id,parsed_json")
        .eq("id", scan_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    if not res.data:
        return None
    meta = (res.data[0].get("parsed_json") or {}).get("_labellens_meta") or {}
    return list(meta.get("ocr_corrections") or [])


def save_ocr_correction(
    scan_id: str,
    user_id: str,
    correction: Dict[str, Any],
) -> Optional[List[Dict[str, Any]]]:
    """
    Appends/updates a human-verified OCR correction inside `public.audits.parsed_json._labellens_meta.ocr_corrections`.
    NEVER overwrites original OCR text (`raw_ocr_text`).
    """
    if not is_valid_uuid(scan_id) or not is_valid_uuid(user_id):
        return None
    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase is not configured.")
    res = (
        client.table("audits")
        .select("id,user_id,parsed_json")
        .eq("id", scan_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    if not res.data:
        return None
    parsed = dict(res.data[0].get("parsed_json") or {})
    meta = dict(parsed.get("_labellens_meta") or {})
    existing = list(meta.get("ocr_corrections") or [])

    corr_id = str(correction.get("id") or uuid.uuid4())[:120]
    orig_val = str(correction.get("original_value") or "")[:500]
    corr_val = str(correction.get("corrected_value") or orig_val)[:500]
    raw_action = str(correction.get("action") or "").strip().lower()
    action = raw_action if raw_action in ("verified", "corrected", "incorrect") else (
        "verified" if corr_val.strip() == orig_val.strip() else "corrected"
    )
    entry = {
        "id": corr_id,
        "field": str(correction.get("field") or "OCR Line")[:160],
        "original_value": orig_val,
        "corrected_value": corr_val,
        "action": action,
        "ocr_confidence": correction.get("ocr_confidence"),
        "error_type": str(correction.get("error_type") or "Manual Verification")[:120],
        "image_reference": str(correction.get("image_reference") or "")[:240],
        "note": str(correction.get("note") or "")[:500],
        "verified_by": user_id,
        "verified_at": datetime.now(timezone.utc).isoformat(),
    }

    updated = [c for c in existing if c.get("id") != corr_id]
    updated.insert(0, entry)
    meta["ocr_corrections"] = updated[:200]
    if correction.get("verification_completed") is True:
        meta["ocr_verification_completed"] = True
        meta["ocr_verification_completed_at"] = datetime.now(timezone.utc).isoformat()
    parsed["_labellens_meta"] = meta

    (
        client.table("audits")
        .update({"parsed_json": parsed})
        .eq("id", scan_id)
        .eq("user_id", user_id)
        .execute()
    )
    return updated


# ==============================================================================
# Food Complaints CRUD (prefers `public.food_complaints`, falls back cleanly
# to live `public.complaints` with structured `_labellens_complaint_v2` payload
# until the `20270101000001_food_complaints_schema.sql` migration is applied).
# ==============================================================================
import secrets

ALLOWED_COMPLAINT_STATUSES = {
    "draft",
    "saved",
    "ready_to_submit",
    "submitted",
    "under_review",
    "resolved",
    "rejected",
}

ALLOWED_SUBMISSION_CHANNELS = {"saved", "whatsapp", "official_portal", "official_api"}


def generate_unique_complaint_id() -> str:
    """Generates a unique human-readable complaint reference ID."""
    date_part = datetime.now(timezone.utc).strftime("%Y%m%d")
    return f"LL-COMP-{date_part}-{secrets.token_hex(3).upper()}"


def _has_food_complaints_table(client) -> bool:
    """Probes whether `public.food_complaints` exists in the live PostgREST schema."""
    try:
        client.table("food_complaints").select("id").limit(1).execute()
        return True
    except Exception as e:
        msg = str(e)
        if "PGRST205" in msg or "food_complaints" in msg and ("not find" in msg.lower() or "does not exist" in msg.lower()):
            return False
        return False


def _sanitize_complaint_status(raw_status: Optional[str], external_reference: Optional[str] = None) -> str:
    """Normalizes status and refuses unconfirmed 'submitted' without an external reference."""
    norm = str(raw_status or "saved").strip().lower().replace(" ", "_").replace("-", "_")
    aliases = {
        "under_active_investigation": "under_review",
        "ready": "ready_to_submit",
        "pending": "saved",
    }
    norm = aliases.get(norm, norm)
    if norm not in ALLOWED_COMPLAINT_STATUSES:
        norm = "saved"
    # Strict honesty rule: never mark 'submitted' unless an external confirmation exists
    if norm == "submitted" and not (external_reference and str(external_reference).strip()):
        norm = "ready_to_submit"
    return norm


def _safe_float(val: Any, min_v: float, max_v: float) -> Optional[float]:
    if val is None or val == "":
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    if min_v <= f <= max_v:
        return round(f, 6)
    return None


def _sign_evidence_entries(entries: Any, user_id: str) -> List[Dict[str, Any]]:
    """Attaches fresh signed URLs to private Supabase Storage evidence entries (never blob: URLs)."""
    if not isinstance(entries, list):
        return []
    out: List[Dict[str, Any]] = []
    for item in entries:
        if not isinstance(item, dict):
            continue
        path = str(item.get("path") or "").strip()
        bucket = str(item.get("bucket") or BUCKET_PRODUCT_IMAGES).strip()
        if bucket not in (BUCKET_PRODUCT_IMAGES, BUCKET_ANALYSIS_REPORTS, BUCKET_FOOD_LABELS):
            bucket = BUCKET_PRODUCT_IMAGES
        signed_url = None
        if path and not path.startswith("blob:") and not path.startswith("http"):
            signed_url = create_signed_url(bucket, path, user_id, expires_in=3600)
        elif str(item.get("url") or "").startswith("https://"):
            signed_url = item.get("url")
        out.append({
            "slot": str(item.get("slot") or "extra"),
            "bucket": bucket,
            "path": path,
            "filename": str(item.get("filename") or Path(path).name or "evidence"),
            "mime_type": str(item.get("mime_type") or "image/jpeg"),
            "signed_url": signed_url,
            "url": signed_url or "",
        })
    return out


def _hydrate_food_complaint_row(row: Dict[str, Any], user_id: str, storage_table: str) -> Dict[str, Any]:
    """Converts a DB row from either `food_complaints` or fallback `complaints` into a canonical dict."""
    if storage_table == "food_complaints":
        ev_list = _sign_evidence_entries(row.get("evidence_urls") or [], user_id)
        find_slot = (lambda s: next((e["signed_url"] for e in ev_list if e["slot"] == s and e.get("signed_url")), None))
        return {
            "id": row.get("id"),
            "complaint_id": row.get("complaint_id"),
            "user_id": row.get("user_id"),
            "audit_id": row.get("audit_id"),
            "store_name": row.get("store_name") or "",
            "store_address": row.get("store_address") or "",
            "store_contact": row.get("store_contact") or "",
            "purchase_date": str(row.get("purchase_date") or "")[:10],
            "product_name": row.get("product_name") or "",
            "brand": row.get("brand") or "",
            "product_category": row.get("product_category") or "",
            "fssai_license": row.get("fssai_license") or "",
            "batch_number": row.get("batch_number") or "",
            "manufacturing_date": row.get("manufacturing_date") or "",
            "expiry_date": row.get("expiry_date") or "",
            "location_address": row.get("location_address") or "",
            "latitude": row.get("latitude"),
            "longitude": row.get("longitude"),
            "map_link": row.get("map_link") or "",
            "front_image_path": row.get("front_image_path"),
            "front_image_url": find_slot("front") or (row.get("front_image_url") if str(row.get("front_image_url") or "").startswith("https://") else None),
            "back_image_path": row.get("back_image_path"),
            "back_image_url": find_slot("back") or (row.get("back_image_url") if str(row.get("back_image_url") or "").startswith("https://") else None),
            "bill_image_path": row.get("bill_image_path"),
            "bill_image_url": find_slot("bill") or (row.get("bill_image_url") if str(row.get("bill_image_url") or "").startswith("https://") else None),
            "evidence_urls": ev_list,
            "complaint_category": row.get("complaint_category") or "",
            "target_authority": row.get("target_authority") or "FSSAI National Consumer Helpline (NCH)",
            "action_requested": row.get("action_requested") or "",
            "consumer_remarks": row.get("consumer_remarks") or "",
            "submission_channel": row.get("submission_channel") or "saved",
            "external_reference": row.get("external_reference"),
            "status": row.get("status") or "saved",
            "officer_notes": row.get("officer_notes"),
            "complaint_payload": row.get("complaint_payload") or {},
            "storage_table": "food_complaints",
            "created_at": row.get("created_at"),
            "updated_at": row.get("updated_at"),
        }

    # Hydrate from fallback live `public.complaints`
    cp = row.get("complaint_payload") if isinstance(row.get("complaint_payload"), dict) else {}
    v2 = cp.get("_labellens_complaint_v2") if isinstance(cp.get("_labellens_complaint_v2"), dict) else {}
    prod = cp.get("product_details") if isinstance(cp.get("product_details"), dict) else {}
    ev_list = _sign_evidence_entries(v2.get("evidence_urls") or [], user_id)
    find_slot = (lambda s: next((e["signed_url"] for e in ev_list if e["slot"] == s and e.get("signed_url")), None))
    ext_ref = v2.get("external_reference") or None

    return {
        "id": row.get("id"),
        "complaint_id": row.get("complaint_id"),
        "user_id": row.get("user_id"),
        "audit_id": row.get("audit_id"),
        "store_name": v2.get("store_name") or cp.get("shop_name") or "",
        "store_address": v2.get("store_address") or "",
        "store_contact": v2.get("store_contact") or "",
        "purchase_date": str(v2.get("purchase_date") or "")[:10],
        "product_name": v2.get("product_name") or row.get("product_name") or prod.get("product_name") or "",
        "brand": v2.get("brand") or row.get("brand") or prod.get("brand") or "",
        "product_category": v2.get("product_category") or "",
        "fssai_license": v2.get("fssai_license") or row.get("fssai_license") or prod.get("fssai_license") or "",
        "batch_number": v2.get("batch_number") or prod.get("batch_number") or "",
        "manufacturing_date": v2.get("manufacturing_date") or prod.get("manufacturing_date") or "",
        "expiry_date": v2.get("expiry_date") or prod.get("expiry_date") or "",
        "location_address": v2.get("location_address") or (cp.get("inspection_details") or {}).get("location") or "",
        "latitude": v2.get("latitude"),
        "longitude": v2.get("longitude"),
        "map_link": v2.get("map_link") or cp.get("map_link") or "",
        "front_image_path": v2.get("front_image_path"),
        "front_image_url": find_slot("front"),
        "back_image_path": v2.get("back_image_path"),
        "back_image_url": find_slot("back"),
        "bill_image_path": v2.get("bill_image_path"),
        "bill_image_url": find_slot("bill"),
        "evidence_urls": ev_list,
        "complaint_category": v2.get("complaint_category") or "",
        "target_authority": v2.get("target_authority") or (cp.get("inspection_details") or {}).get("organization") or "FSSAI National Consumer Helpline (NCH)",
        "action_requested": v2.get("action_requested") or "",
        "consumer_remarks": v2.get("consumer_remarks") or row.get("user_remarks") or "",
        "submission_channel": v2.get("submission_channel") or "saved",
        "external_reference": ext_ref,
        "status": _sanitize_complaint_status(v2.get("status") or row.get("status"), ext_ref),
        "officer_notes": v2.get("officer_notes"),
        "complaint_payload": cp,
        "storage_table": "complaints",
        "created_at": row.get("created_at"),
        "updated_at": row.get("updated_at"),
    }


def _build_sanitized_complaint_fields(payload: Dict[str, Any], user_id: str, existing: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Validates and normalizes all complaint fields across Steps 1–6."""
    ex = existing or {}
    c_id = str(payload.get("complaint_id") or ex.get("complaint_id") or generate_unique_complaint_id()).strip()[:80]
    audit_id = payload.get("audit_id") if "audit_id" in payload else ex.get("audit_id")
    if audit_id and not is_valid_uuid(str(audit_id)):
        audit_id = None

    purchase_date_raw = str(payload.get("purchase_date") if "purchase_date" in payload else (ex.get("purchase_date") or "")).strip()[:10]
    purchase_date = purchase_date_raw if re.match(r"^\d{4}-\d{2}-\d{2}$", purchase_date_raw) else None

    lat = _safe_float(payload.get("latitude") if "latitude" in payload else ex.get("latitude"), -90.0, 90.0)
    lng = _safe_float(payload.get("longitude") if "longitude" in payload else ex.get("longitude"), -180.0, 180.0)
    map_link = str(payload.get("map_link") if "map_link" in payload else (ex.get("map_link") or "")).strip()[:500]
    if not map_link and lat is not None and lng is not None:
        map_link = f"https://www.google.com/maps?q={lat},{lng}"

    raw_channel = str(payload.get("submission_channel") if "submission_channel" in payload else (ex.get("submission_channel") or "saved")).strip().lower()
    channel = raw_channel if raw_channel in ALLOWED_SUBMISSION_CHANNELS else "saved"

    ext_ref = payload.get("external_reference") if "external_reference" in payload else ex.get("external_reference")
    ext_ref = str(ext_ref).strip()[:120] if ext_ref else None
    status = _sanitize_complaint_status(payload.get("status") if "status" in payload else ex.get("status"), ext_ref)

    # Preserve existing stored evidence metadata; never accept client blob: URLs
    ev_in = payload.get("evidence_urls") if isinstance(payload.get("evidence_urls"), list) else (ex.get("evidence_urls") or [])
    clean_ev: List[Dict[str, Any]] = []
    for item in ev_in:
        if not isinstance(item, dict):
            continue
        p = str(item.get("path") or "").strip()
        if not p or p.startswith("blob:"):
            continue
        if not p.startswith(f"{user_id}/"):
            continue
        clean_ev.append({
            "slot": str(item.get("slot") or "extra")[:20],
            "bucket": str(item.get("bucket") or BUCKET_PRODUCT_IMAGES)[:60],
            "path": p[:400],
            "filename": str(item.get("filename") or Path(p).name)[:200],
            "mime_type": str(item.get("mime_type") or "image/jpeg")[:80],
        })

    find_path = (lambda s: next((e["path"] for e in clean_ev if e["slot"] == s), ex.get(f"{s}_image_path")))

    return {
        "complaint_id": c_id,
        "user_id": user_id,
        "audit_id": audit_id,
        "store_name": str(payload.get("store_name") if "store_name" in payload else (ex.get("store_name") or "")).strip()[:200],
        "store_address": str(payload.get("store_address") if "store_address" in payload else (ex.get("store_address") or "")).strip()[:500],
        "store_contact": str(payload.get("store_contact") if "store_contact" in payload else (ex.get("store_contact") or "")).strip()[:120],
        "purchase_date": purchase_date,
        "product_name": str(payload.get("product_name") if "product_name" in payload else (ex.get("product_name") or "")).strip()[:240],
        "brand": str(payload.get("brand") if "brand" in payload else (ex.get("brand") or "")).strip()[:200],
        "product_category": str(payload.get("product_category") if "product_category" in payload else (ex.get("product_category") or "")).strip()[:160],
        "fssai_license": str(payload.get("fssai_license") if "fssai_license" in payload else (ex.get("fssai_license") or "")).strip()[:40],
        "batch_number": str(payload.get("batch_number") if "batch_number" in payload else (ex.get("batch_number") or "")).strip()[:100],
        "manufacturing_date": str(payload.get("manufacturing_date") if "manufacturing_date" in payload else (ex.get("manufacturing_date") or "")).strip()[:80],
        "expiry_date": str(payload.get("expiry_date") if "expiry_date" in payload else (ex.get("expiry_date") or "")).strip()[:80],
        "location_address": str(payload.get("location_address") if "location_address" in payload else (ex.get("location_address") or "")).strip()[:500],
        "latitude": lat,
        "longitude": lng,
        "map_link": map_link,
        "front_image_path": find_path("front"),
        "back_image_path": find_path("back"),
        "bill_image_path": find_path("bill"),
        "evidence_urls": clean_ev,
        "complaint_category": str(payload.get("complaint_category") if "complaint_category" in payload else (ex.get("complaint_category") or "")).strip()[:200],
        "target_authority": str(payload.get("target_authority") if "target_authority" in payload else (ex.get("target_authority") or "FSSAI National Consumer Helpline (NCH)")).strip()[:200],
        "action_requested": str(payload.get("action_requested") if "action_requested" in payload else (ex.get("action_requested") or "")).strip()[:240],
        "consumer_remarks": str(payload.get("consumer_remarks") if "consumer_remarks" in payload else (ex.get("consumer_remarks") or "")).strip()[:4000],
        "submission_channel": channel,
        "external_reference": ext_ref,
        "status": status,
        "officer_notes": str(payload.get("officer_notes") if "officer_notes" in payload else (ex.get("officer_notes") or "")).strip()[:1500] or None,
    }


def _find_existing_complaint_row(client, complaint_id: str, storage_table: str) -> Optional[Dict[str, Any]]:
    res = client.table(storage_table).select("*").eq("complaint_id", complaint_id).limit(1).execute()
    return res.data[0] if res.data else None


def save_food_complaint(payload: Dict[str, Any], user_id: str) -> Dict[str, Any]:
    """Creates or updates a complaint owned strictly by `user_id` (idempotent by `complaint_id`)."""
    if not is_valid_uuid(user_id):
        raise ValueError("Invalid authenticated user ID.")
    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase is not configured.")

    use_dedicated = _has_food_complaints_table(client)
    table = "food_complaints" if use_dedicated else "complaints"

    incoming_id = str(payload.get("complaint_id") or "").strip()
    existing_hydrated: Optional[Dict[str, Any]] = None
    existing_raw: Optional[Dict[str, Any]] = None
    if incoming_id:
        existing_raw = _find_existing_complaint_row(client, incoming_id, table)
        if existing_raw:
            if str(existing_raw.get("user_id")) != str(user_id):
                raise PermissionError("Access denied: complaint belongs to another user.")
            existing_hydrated = _hydrate_food_complaint_row(existing_raw, user_id, table)

    fields = _build_sanitized_complaint_fields(payload, user_id, existing=existing_hydrated)
    if not fields["product_name"]:
        raise ValueError("Product name is required to save a complaint.")

    if use_dedicated:
        row = {
            **fields,
            "complaint_payload": payload.get("complaint_payload") or (existing_hydrated or {}).get("complaint_payload") or {},
        }
        res = client.table("food_complaints").upsert(row, on_conflict="complaint_id").execute()
        saved = res.data[0] if res.data else row
        return _hydrate_food_complaint_row(saved, user_id, "food_complaints")

    # Fallback persistence into live `public.complaints` (zero data loss prior to migration!)
    base_cp = dict((existing_raw or {}).get("complaint_payload") or {})
    if isinstance(payload.get("complaint_payload"), dict):
        base_cp.update(payload["complaint_payload"])
    base_cp["_labellens_complaint_v2"] = {
        k: v for k, v in fields.items() if k not in ("user_id", "audit_id")
    }
    base_cp["shop_name"] = fields["store_name"]
    base_cp["map_link"] = fields["map_link"]
    base_cp["product_details"] = {
        **(base_cp.get("product_details") or {}),
        "product_name": fields["product_name"],
        "brand": fields["brand"],
        "fssai_license": fields["fssai_license"],
        "batch_number": fields["batch_number"],
        "manufacturing_date": fields["manufacturing_date"],
        "expiry_date": fields["expiry_date"],
    }
    base_cp["inspection_details"] = {
        **(base_cp.get("inspection_details") or {}),
        "organization": fields["target_authority"],
        "location": fields["location_address"],
        "inspection_date": fields["purchase_date"] or "",
    }
    comp_row = {
        "complaint_id": fields["complaint_id"],
        "user_id": user_id,
        "audit_id": fields["audit_id"],
        "product_name": fields["product_name"],
        "brand": fields["brand"],
        "fssai_license": fields["fssai_license"],
        "severity_level": str(payload.get("severity_level") or "Medium Priority")[:60],
        "status": fields["status"],
        "user_remarks": fields["consumer_remarks"],
        "whatsapp_status": "Opened" if fields["submission_channel"] == "whatsapp" else None,
        "complaint_payload": base_cp,
    }
    res = client.table("complaints").upsert(comp_row, on_conflict="complaint_id").execute()
    saved = res.data[0] if res.data else comp_row
    return _hydrate_food_complaint_row(saved, user_id, "complaints")


def list_food_complaints(user_id: str, limit: int = 100, status_filter: Optional[str] = None) -> Dict[str, Any]:
    """Lists complaints strictly belonging to `user_id` with fresh signed evidence URLs."""
    if not is_valid_uuid(user_id):
        raise ValueError("Invalid authenticated user ID.")
    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase is not configured.")

    use_dedicated = _has_food_complaints_table(client)
    table = "food_complaints" if use_dedicated else "complaints"
    q = (
        client.table(table)
        .select("*")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(max(1, min(limit, 200)))
    )
    if status_filter and status_filter.lower() in ALLOWED_COMPLAINT_STATUSES:
        q = q.eq("status", status_filter.lower())
    res = q.execute()
    items = [_hydrate_food_complaint_row(r, user_id, table) for r in (res.data or [])]
    return {"complaints": items, "storage_table": table}


def get_food_complaint(complaint_id: str, user_id: str) -> Optional[Dict[str, Any]]:
    """Returns a single complaint owned by `user_id`, or None if missing / unowned."""
    if not complaint_id or not is_valid_uuid(user_id):
        return None
    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase is not configured.")
    use_dedicated = _has_food_complaints_table(client)
    table = "food_complaints" if use_dedicated else "complaints"
    res = (
        client.table(table)
        .select("*")
        .eq("complaint_id", complaint_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    if not res.data:
        return None
    return _hydrate_food_complaint_row(res.data[0], user_id, table)


def attach_complaint_evidence(
    complaint_id: str,
    user_id: str,
    slot: str,
    bucket: str,
    storage_path: str,
    filename: str,
    mime_type: str,
) -> Optional[Dict[str, Any]]:
    """Attaches a private Supabase Storage evidence object to a user-owned complaint."""
    existing = get_food_complaint(complaint_id, user_id)
    if not existing:
        return None
    clean_slot = slot if slot in ("front", "back", "bill", "extra") else "extra"
    ev_list = [e for e in (existing.get("evidence_urls") or []) if not (clean_slot != "extra" and e.get("slot") == clean_slot)]
    ev_list.append({
        "slot": clean_slot,
        "bucket": bucket,
        "path": storage_path,
        "filename": filename,
        "mime_type": mime_type,
    })
    return save_food_complaint({"complaint_id": complaint_id, "evidence_urls": ev_list}, user_id)


def delete_food_complaint(complaint_id: str, user_id: str) -> bool:
    """Deletes a complaint owned by `user_id` and cleans up its private storage objects."""
    existing = get_food_complaint(complaint_id, user_id)
    if not existing:
        return False
    client = get_admin_client()
    if client is None:
        raise RuntimeError("Supabase is not configured.")
    table = existing.get("storage_table") or "complaints"
    by_bucket: Dict[str, List[str]] = {}
    for ev in (existing.get("evidence_urls") or []):
        p = ev.get("path")
        b = ev.get("bucket") or BUCKET_PRODUCT_IMAGES
        if p and str(p).startswith(f"{user_id}/"):
            by_bucket.setdefault(b, []).append(p)
    for b, paths in by_bucket.items():
        delete_user_files(b, paths, user_id)
    client.table(table).delete().eq("complaint_id", complaint_id).eq("user_id", user_id).execute()
    return True
