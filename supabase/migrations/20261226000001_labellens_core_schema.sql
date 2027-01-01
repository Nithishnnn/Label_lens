-- ==============================================================================
-- LabelLens Complete PostgreSQL Schema Migration
-- File: supabase/migrations/20261226000001_labellens_core_schema.sql
--
-- Non-destructive migration:
--   - Uses CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS
--   - Preserves existing profiles, audits, and complaints tables and data
--   - Enforces composite ownership foreign keys (scan_id, user_id) -> food_scans
--   - Adds UNIQUE constraints to prevent duplicate rows on scan retry/upsert
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ------------------------------------------------------------------------------
-- Helper: auto-update updated_at column
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- A. profiles (preserved + aligned with existing Supabase project columns)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT,
    email TEXT,
    organization TEXT DEFAULT 'Independent Consumer',
    role TEXT NOT NULL DEFAULT 'Consumer',
    avatar_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS full_name TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS organization TEXT DEFAULT 'Independent Consumer';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'Consumer';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Ensure profiles_role_check matches live Supabase roles and avoids case-sensitivity errors
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_role_check
    CHECK (LOWER(role) IN ('consumer', 'regulatory officer', 'officer', 'researcher'));

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- Auto-create profile row on auth.users registration.
-- Uses 'Consumer' (matching live profiles_role_check constraint).
-- To promote a verified Food Safety Officer, run as DB admin in SQL Editor:
--   UPDATE public.profiles SET role = 'Regulatory Officer' WHERE email = 'officer@example.com';
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.profiles (id, email, full_name, organization, role, avatar_url)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data ->> 'full_name'), ''), SPLIT_PART(NEW.email, '@', 1)),
        COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data ->> 'organization'), ''), 'Independent Consumer'),
        'Consumer',
        NEW.raw_user_meta_data ->> 'avatar_url'
    )
    ON CONFLICT (id) DO UPDATE SET
        email = EXCLUDED.email,
        full_name = COALESCE(NULLIF(public.profiles.full_name, ''), EXCLUDED.full_name),
        updated_at = NOW();

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user();

-- ------------------------------------------------------------------------------
-- B. food_scans (primary parent table for every food label scan)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.food_scans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    product_name TEXT NOT NULL DEFAULT 'Unidentified Food Product',
    brand_name TEXT,
    image_path TEXT,
    image_paths JSONB NOT NULL DEFAULT '[]'::jsonb,
    scan_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (scan_status IN ('pending', 'processing', 'completed', 'failed')),
    overall_safety_status TEXT NOT NULL DEFAULT 'unknown'
        CHECK (overall_safety_status IN ('safe', 'warning', 'unsafe', 'unknown')),
    safety_score NUMERIC(5,2)
        CHECK (safety_score IS NULL OR (safety_score >= 0 AND safety_score <= 100)),
    compliance_score NUMERIC(5,2)
        CHECK (compliance_score IS NULL OR (compliance_score >= 0 AND compliance_score <= 100)),
    compliance_status TEXT,
    health_score NUMERIC(5,2)
        CHECK (health_score IS NULL OR (health_score >= 0 AND health_score <= 100)),
    hazard_tier TEXT,
    net_quantity TEXT,
    fssai_license TEXT,
    violations_count INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    analysis_json JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_food_scans_id_user UNIQUE (id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_food_scans_user_created
    ON public.food_scans (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_food_scans_status
    ON public.food_scans (user_id, scan_status);
CREATE INDEX IF NOT EXISTS idx_food_scans_safety
    ON public.food_scans (user_id, overall_safety_status);
CREATE INDEX IF NOT EXISTS idx_food_scans_product_name
    ON public.food_scans (LOWER(product_name));

DROP TRIGGER IF EXISTS trg_food_scans_updated_at ON public.food_scans;
CREATE TRIGGER trg_food_scans_updated_at
    BEFORE UPDATE ON public.food_scans
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- ------------------------------------------------------------------------------
-- C. ocr_results (one row per scan; composite FK prevents cross-user linking)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ocr_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scan_id UUID NOT NULL,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    extracted_text TEXT NOT NULL DEFAULT '',
    ocr_confidence NUMERIC(5,2)
        CHECK (ocr_confidence IS NULL OR (ocr_confidence >= 0 AND ocr_confidence <= 100)),
    ocr_engine TEXT,
    raw_payload JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_ocr_results_scan UNIQUE (scan_id),
    CONSTRAINT fk_ocr_results_scan_user
        FOREIGN KEY (scan_id, user_id)
        REFERENCES public.food_scans (id, user_id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ocr_results_user_id ON public.ocr_results (user_id);

-- ------------------------------------------------------------------------------
-- D. ingredient_analysis (deduplicated per scan + ingredient_name)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ingredient_analysis (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scan_id UUID NOT NULL,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    ingredient_name TEXT NOT NULL,
    ingredient_category TEXT,
    risk_level TEXT NOT NULL DEFAULT 'unknown'
        CHECK (risk_level IN ('low', 'medium', 'high', 'unknown')),
    explanation TEXT,
    source_reference TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_ingredient_analysis_scan_user
        FOREIGN KEY (scan_id, user_id)
        REFERENCES public.food_scans (id, user_id)
        ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ingredient_analysis_scan_name
    ON public.ingredient_analysis (scan_id, LOWER(ingredient_name));
CREATE INDEX IF NOT EXISTS idx_ingredient_analysis_user_id
    ON public.ingredient_analysis (user_id);
CREATE INDEX IF NOT EXISTS idx_ingredient_analysis_risk
    ON public.ingredient_analysis (scan_id, risk_level);

-- ------------------------------------------------------------------------------
-- E. nutrition_information (one row per scan; idempotent upsert)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.nutrition_information (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scan_id UUID NOT NULL,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    calories TEXT,
    protein TEXT,
    carbohydrates TEXT,
    sugar TEXT,
    fat TEXT,
    saturated_fat TEXT,
    sodium TEXT,
    serving_size TEXT,
    nutrition_json JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_nutrition_information_scan UNIQUE (scan_id),
    CONSTRAINT fk_nutrition_information_scan_user
        FOREIGN KEY (scan_id, user_id)
        REFERENCES public.food_scans (id, user_id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_nutrition_information_user_id
    ON public.nutrition_information (user_id);

-- ------------------------------------------------------------------------------
-- F. allergen_detection (deduplicated per scan + allergen_name)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.allergen_detection (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scan_id UUID NOT NULL,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    allergen_name TEXT NOT NULL,
    detected BOOLEAN NOT NULL DEFAULT TRUE,
    explanation TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_allergen_detection_scan_user
        FOREIGN KEY (scan_id, user_id)
        REFERENCES public.food_scans (id, user_id)
        ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_allergen_detection_scan_name
    ON public.allergen_detection (scan_id, LOWER(allergen_name));
CREATE INDEX IF NOT EXISTS idx_allergen_detection_user_id
    ON public.allergen_detection (user_id);

-- ------------------------------------------------------------------------------
-- G. analysis_reports (one row per scan + report_type)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.analysis_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scan_id UUID NOT NULL,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    report_path TEXT NOT NULL,
    report_type TEXT NOT NULL DEFAULT 'pdf'
        CHECK (report_type IN ('pdf', 'json', 'csv', 'txt')),
    file_size_bytes BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_analysis_reports_scan_type UNIQUE (scan_id, report_type),
    CONSTRAINT fk_analysis_reports_scan_user
        FOREIGN KEY (scan_id, user_id)
        REFERENCES public.food_scans (id, user_id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_analysis_reports_user_id
    ON public.analysis_reports (user_id);

-- ------------------------------------------------------------------------------
-- H. user_activity (audit trail per user)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_activity (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    activity_type TEXT NOT NULL,
    description TEXT NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_activity_user_created
    ON public.user_activity (user_id, created_at DESC);

-- ------------------------------------------------------------------------------
-- Preserve existing legacy tables (audits, complaints) — ensure indexes exist
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_audits_user_created
    ON public.audits (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_complaints_user_created
    ON public.complaints (user_id, created_at DESC);
