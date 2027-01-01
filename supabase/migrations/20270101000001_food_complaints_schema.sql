-- ==============================================================================
-- LabelLens – Dedicated Food Complaints Table & Row Level Security
-- File: supabase/migrations/20270101000001_food_complaints_schema.sql
--
-- Non-destructive migration:
--   - Uses CREATE TABLE IF NOT EXISTS
--   - Preserves existing profiles, audits, and complaints tables & data
--   - Enforces strict per-user Row Level Security (auth.uid() = user_id)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.food_complaints (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    complaint_id TEXT NOT NULL UNIQUE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    audit_id UUID REFERENCES public.audits(id) ON DELETE SET NULL,

    -- Step 1: Retail Store
    store_name TEXT NOT NULL DEFAULT '',
    store_address TEXT NOT NULL DEFAULT '',
    store_contact TEXT NOT NULL DEFAULT '',
    purchase_date DATE,

    -- Step 2: Product Information
    product_name TEXT NOT NULL,
    brand TEXT NOT NULL DEFAULT '',
    product_category TEXT NOT NULL DEFAULT '',
    fssai_license TEXT NOT NULL DEFAULT '',
    batch_number TEXT NOT NULL DEFAULT '',
    manufacturing_date TEXT NOT NULL DEFAULT '',
    expiry_date TEXT NOT NULL DEFAULT '',

    -- Step 3: Location & Map
    location_address TEXT NOT NULL DEFAULT '',
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    map_link TEXT NOT NULL DEFAULT '',

    -- Step 4: Evidence Photos & Proof (Supabase Storage paths + metadata)
    front_image_path TEXT,
    front_image_url TEXT,
    back_image_path TEXT,
    back_image_url TEXT,
    bill_image_path TEXT,
    bill_image_url TEXT,
    evidence_urls JSONB NOT NULL DEFAULT '[]'::jsonb,

    -- Step 5: Grievance & Consumer Remarks
    complaint_category TEXT NOT NULL DEFAULT '',
    target_authority TEXT NOT NULL DEFAULT 'FSSAI National Consumer Helpline (NCH)',
    action_requested TEXT NOT NULL DEFAULT '',
    consumer_remarks TEXT NOT NULL DEFAULT '',

    -- Submission, External Tracking & Status
    submission_channel TEXT NOT NULL DEFAULT 'saved'
        CHECK (submission_channel IN ('saved', 'whatsapp', 'official_portal', 'official_api')),
    external_reference TEXT,
    status TEXT NOT NULL DEFAULT 'saved'
        CHECK (status IN ('draft', 'saved', 'ready_to_submit', 'submitted', 'under_review', 'resolved', 'rejected')),
    officer_notes TEXT,
    complaint_payload JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_food_complaints_user_created
    ON public.food_complaints (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_food_complaints_status
    ON public.food_complaints (status);
CREATE INDEX IF NOT EXISTS idx_food_complaints_complaint_id
    ON public.food_complaints (complaint_id);

DROP TRIGGER IF EXISTS trg_food_complaints_updated_at ON public.food_complaints;
CREATE TRIGGER trg_food_complaints_updated_at
    BEFORE UPDATE ON public.food_complaints
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.food_complaints ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own food complaints" ON public.food_complaints;
CREATE POLICY "Users can view own food complaints"
    ON public.food_complaints
    FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own food complaints" ON public.food_complaints;
CREATE POLICY "Users can insert own food complaints"
    ON public.food_complaints
    FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own food complaints" ON public.food_complaints;
CREATE POLICY "Users can update own food complaints"
    ON public.food_complaints
    FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own food complaints" ON public.food_complaints;
CREATE POLICY "Users can delete own food complaints"
    ON public.food_complaints
    FOR DELETE
    USING (auth.uid() = user_id);

-- Notify PostgREST to reload schema cache
NOTIFY pgrst, 'reload schema';
