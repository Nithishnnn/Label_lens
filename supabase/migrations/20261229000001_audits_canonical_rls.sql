-- ==============================================================================
-- LabelLens Canonical `public.audits` Hardening & Schema Refresh Migration
-- File: supabase/migrations/20261229000001_audits_canonical_rls.sql
--
-- Non-destructive migration:
--   - Uses `public.audits` as the SINGLE canonical scan-history table
--   - Preserves all existing columns and records
--   - Adds optional structured columns if missing (for direct SQL reporting)
--   - Enforces strict Row Level Security (`auth.uid() = user_id`)
--   - Refreshes PostgREST schema cache (`NOTIFY pgrst, 'reload schema'`)
-- ==============================================================================

-- 1. Optional additive columns on existing canonical `public.audits`
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS product_category TEXT;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS barcode TEXT;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS net_weight TEXT;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS extracted_ingredients JSONB;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS nutrition_data JSONB;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS ocr_results JSONB;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS gemini_analysis JSONB;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS fssai_compliance_results JSONB;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS validation_results JSONB;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS overall_status TEXT;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS scan_image_path TEXT;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS report_path TEXT;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now());

-- 2. Performance index for Scan History & Dashboard stats
CREATE INDEX IF NOT EXISTS idx_audits_user_created
    ON public.audits (user_id, created_at DESC);

-- 3. Strict Row Level Security on `public.audits`
ALTER TABLE public.audits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own audits" ON public.audits;
CREATE POLICY "Users can view own audits"
    ON public.audits FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own audits" ON public.audits;
CREATE POLICY "Users can insert own audits"
    ON public.audits FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own audits" ON public.audits;
CREATE POLICY "Users can update own audits"
    ON public.audits FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own audits" ON public.audits;
CREATE POLICY "Users can delete own audits"
    ON public.audits FOR DELETE
    USING (auth.uid() = user_id);

-- 4. Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';
