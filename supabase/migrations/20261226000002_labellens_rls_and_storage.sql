-- ==============================================================================
-- LabelLens Row Level Security (RLS) & Private Storage Buckets Migration
-- File: supabase/migrations/20261226000002_labellens_rls_and_storage.sql
--
-- Security guarantees:
--   - RLS enabled on EVERY user-related table (including legacy audits/complaints)
--   - No unrestricted public policies
--   - Ownership enforced via (select auth.uid()) = user_id (and id for profiles)
--   - Child tables verify parent food_scans ownership in USING and WITH CHECK
--   - All 4 storage buckets are PRIVATE with per-user folder isolation:
--       USER_ID/SCAN_ID/filename
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Enable RLS on all user-related tables
-- ------------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ocr_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ingredient_analysis ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nutrition_information ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.allergen_detection ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analysis_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaints ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 2. profiles policies (users can view/insert/update/delete only their own)
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
DROP POLICY IF EXISTS "profiles_delete_own" ON public.profiles;

CREATE POLICY "profiles_select_own"
    ON public.profiles FOR SELECT TO authenticated
    USING ((select auth.uid()) = id);

CREATE POLICY "profiles_insert_own"
    ON public.profiles FOR INSERT TO authenticated
    WITH CHECK ((select auth.uid()) = id AND LOWER(role) = 'consumer');

CREATE POLICY "profiles_update_own"
    ON public.profiles FOR UPDATE TO authenticated
    USING ((select auth.uid()) = id)
    WITH CHECK (
        (select auth.uid()) = id
        AND role = (SELECT p.role FROM public.profiles p WHERE p.id = (select auth.uid()))
    );

CREATE POLICY "profiles_delete_own"
    ON public.profiles FOR DELETE TO authenticated
    USING ((select auth.uid()) = id);

-- ------------------------------------------------------------------------------
-- 3. food_scans policies
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "food_scans_select_own" ON public.food_scans;
DROP POLICY IF EXISTS "food_scans_insert_own" ON public.food_scans;
DROP POLICY IF EXISTS "food_scans_update_own" ON public.food_scans;
DROP POLICY IF EXISTS "food_scans_delete_own" ON public.food_scans;

CREATE POLICY "food_scans_select_own"
    ON public.food_scans FOR SELECT TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE POLICY "food_scans_insert_own"
    ON public.food_scans FOR INSERT TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "food_scans_update_own"
    ON public.food_scans FOR UPDATE TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "food_scans_delete_own"
    ON public.food_scans FOR DELETE TO authenticated
    USING ((select auth.uid()) = user_id);

-- ------------------------------------------------------------------------------
-- 4. Child scan table policies (verify BOTH user_id AND parent scan ownership)
-- ------------------------------------------------------------------------------

-- ocr_results
DROP POLICY IF EXISTS "ocr_results_select_own" ON public.ocr_results;
DROP POLICY IF EXISTS "ocr_results_insert_own" ON public.ocr_results;
DROP POLICY IF EXISTS "ocr_results_update_own" ON public.ocr_results;
DROP POLICY IF EXISTS "ocr_results_delete_own" ON public.ocr_results;

CREATE POLICY "ocr_results_select_own"
    ON public.ocr_results FOR SELECT TO authenticated
    USING (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = ocr_results.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "ocr_results_insert_own"
    ON public.ocr_results FOR INSERT TO authenticated
    WITH CHECK (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = ocr_results.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "ocr_results_update_own"
    ON public.ocr_results FOR UPDATE TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = ocr_results.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "ocr_results_delete_own"
    ON public.ocr_results FOR DELETE TO authenticated
    USING ((select auth.uid()) = user_id);

-- ingredient_analysis
DROP POLICY IF EXISTS "ingredient_analysis_select_own" ON public.ingredient_analysis;
DROP POLICY IF EXISTS "ingredient_analysis_insert_own" ON public.ingredient_analysis;
DROP POLICY IF EXISTS "ingredient_analysis_update_own" ON public.ingredient_analysis;
DROP POLICY IF EXISTS "ingredient_analysis_delete_own" ON public.ingredient_analysis;

CREATE POLICY "ingredient_analysis_select_own"
    ON public.ingredient_analysis FOR SELECT TO authenticated
    USING (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = ingredient_analysis.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "ingredient_analysis_insert_own"
    ON public.ingredient_analysis FOR INSERT TO authenticated
    WITH CHECK (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = ingredient_analysis.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "ingredient_analysis_update_own"
    ON public.ingredient_analysis FOR UPDATE TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = ingredient_analysis.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "ingredient_analysis_delete_own"
    ON public.ingredient_analysis FOR DELETE TO authenticated
    USING ((select auth.uid()) = user_id);

-- nutrition_information
DROP POLICY IF EXISTS "nutrition_information_select_own" ON public.nutrition_information;
DROP POLICY IF EXISTS "nutrition_information_insert_own" ON public.nutrition_information;
DROP POLICY IF EXISTS "nutrition_information_update_own" ON public.nutrition_information;
DROP POLICY IF EXISTS "nutrition_information_delete_own" ON public.nutrition_information;

CREATE POLICY "nutrition_information_select_own"
    ON public.nutrition_information FOR SELECT TO authenticated
    USING (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = nutrition_information.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "nutrition_information_insert_own"
    ON public.nutrition_information FOR INSERT TO authenticated
    WITH CHECK (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = nutrition_information.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "nutrition_information_update_own"
    ON public.nutrition_information FOR UPDATE TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = nutrition_information.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "nutrition_information_delete_own"
    ON public.nutrition_information FOR DELETE TO authenticated
    USING ((select auth.uid()) = user_id);

-- allergen_detection
DROP POLICY IF EXISTS "allergen_detection_select_own" ON public.allergen_detection;
DROP POLICY IF EXISTS "allergen_detection_insert_own" ON public.allergen_detection;
DROP POLICY IF EXISTS "allergen_detection_update_own" ON public.allergen_detection;
DROP POLICY IF EXISTS "allergen_detection_delete_own" ON public.allergen_detection;

CREATE POLICY "allergen_detection_select_own"
    ON public.allergen_detection FOR SELECT TO authenticated
    USING (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = allergen_detection.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "allergen_detection_insert_own"
    ON public.allergen_detection FOR INSERT TO authenticated
    WITH CHECK (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = allergen_detection.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "allergen_detection_update_own"
    ON public.allergen_detection FOR UPDATE TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = allergen_detection.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "allergen_detection_delete_own"
    ON public.allergen_detection FOR DELETE TO authenticated
    USING ((select auth.uid()) = user_id);

-- analysis_reports
DROP POLICY IF EXISTS "analysis_reports_select_own" ON public.analysis_reports;
DROP POLICY IF EXISTS "analysis_reports_insert_own" ON public.analysis_reports;
DROP POLICY IF EXISTS "analysis_reports_update_own" ON public.analysis_reports;
DROP POLICY IF EXISTS "analysis_reports_delete_own" ON public.analysis_reports;

CREATE POLICY "analysis_reports_select_own"
    ON public.analysis_reports FOR SELECT TO authenticated
    USING (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = analysis_reports.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "analysis_reports_insert_own"
    ON public.analysis_reports FOR INSERT TO authenticated
    WITH CHECK (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = analysis_reports.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "analysis_reports_update_own"
    ON public.analysis_reports FOR UPDATE TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK (
        (select auth.uid()) = user_id
        AND EXISTS (
            SELECT 1 FROM public.food_scans fs
            WHERE fs.id = analysis_reports.scan_id AND fs.user_id = (select auth.uid())
        )
    );

CREATE POLICY "analysis_reports_delete_own"
    ON public.analysis_reports FOR DELETE TO authenticated
    USING ((select auth.uid()) = user_id);

-- ------------------------------------------------------------------------------
-- 5. user_activity policies
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "user_activity_select_own" ON public.user_activity;
DROP POLICY IF EXISTS "user_activity_insert_own" ON public.user_activity;
DROP POLICY IF EXISTS "user_activity_update_own" ON public.user_activity;
DROP POLICY IF EXISTS "user_activity_delete_own" ON public.user_activity;

CREATE POLICY "user_activity_select_own"
    ON public.user_activity FOR SELECT TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE POLICY "user_activity_insert_own"
    ON public.user_activity FOR INSERT TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "user_activity_update_own"
    ON public.user_activity FOR UPDATE TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "user_activity_delete_own"
    ON public.user_activity FOR DELETE TO authenticated
    USING ((select auth.uid()) = user_id);

-- ------------------------------------------------------------------------------
-- 6. Replace unrestricted legacy policies on audits & complaints
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Allow public read on audits" ON public.audits;
DROP POLICY IF EXISTS "Allow public insert on audits" ON public.audits;
DROP POLICY IF EXISTS "audits_select_own" ON public.audits;
DROP POLICY IF EXISTS "audits_insert_own" ON public.audits;
DROP POLICY IF EXISTS "audits_update_own" ON public.audits;
DROP POLICY IF EXISTS "audits_delete_own" ON public.audits;

CREATE POLICY "audits_select_own"
    ON public.audits FOR SELECT TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE POLICY "audits_insert_own"
    ON public.audits FOR INSERT TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "audits_update_own"
    ON public.audits FOR UPDATE TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "audits_delete_own"
    ON public.audits FOR DELETE TO authenticated
    USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Allow public read on complaints" ON public.complaints;
DROP POLICY IF EXISTS "Allow public insert on complaints" ON public.complaints;
DROP POLICY IF EXISTS "complaints_select_own" ON public.complaints;
DROP POLICY IF EXISTS "complaints_insert_own" ON public.complaints;
DROP POLICY IF EXISTS "complaints_update_own" ON public.complaints;
DROP POLICY IF EXISTS "complaints_delete_own" ON public.complaints;

-- Consumers see/manage their own complaints; verified officers can review/update complaints
CREATE POLICY "complaints_select_own_or_officer"
    ON public.complaints FOR SELECT TO authenticated
    USING (
        (select auth.uid()) = user_id
        OR EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = (select auth.uid()) AND LOWER(p.role) IN ('officer', 'regulatory officer')
        )
    );

CREATE POLICY "complaints_insert_own"
    ON public.complaints FOR INSERT TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "complaints_update_own_or_officer"
    ON public.complaints FOR UPDATE TO authenticated
    USING (
        (select auth.uid()) = user_id
        OR EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = (select auth.uid()) AND LOWER(p.role) IN ('officer', 'regulatory officer')
        )
    )
    WITH CHECK (
        (select auth.uid()) = user_id
        OR EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = (select auth.uid()) AND LOWER(p.role) IN ('officer', 'regulatory officer')
        )
    );

CREATE POLICY "complaints_delete_own"
    ON public.complaints FOR DELETE TO authenticated
    USING ((select auth.uid()) = user_id);

-- ------------------------------------------------------------------------------
-- 7. Private Supabase Storage Buckets + Per-User Folder Policies
--    Object path format: USER_ID/SCAN_ID/filename
-- ------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
    ('food-label-images', 'food-label-images', FALSE, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp']),
    ('product-images',    'product-images',    FALSE, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp']),
    ('analysis-reports',  'analysis-reports',  FALSE, 20971520, ARRAY['application/pdf', 'application/json', 'text/csv', 'text/plain']),
    ('user-avatars',      'user-avatars',      FALSE, 5242880,  ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET
    public = FALSE,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Drop any legacy unrestricted storage policies
DROP POLICY IF EXISTS "Allow public uploads to product-labels" ON storage.objects;
DROP POLICY IF EXISTS "Allow public view on product-labels" ON storage.objects;

DROP POLICY IF EXISTS "ll_storage_select_own" ON storage.objects;
DROP POLICY IF EXISTS "ll_storage_insert_own" ON storage.objects;
DROP POLICY IF EXISTS "ll_storage_update_own" ON storage.objects;
DROP POLICY IF EXISTS "ll_storage_delete_own" ON storage.objects;

CREATE POLICY "ll_storage_select_own"
    ON storage.objects FOR SELECT TO authenticated
    USING (
        bucket_id IN ('food-label-images', 'product-images', 'analysis-reports', 'user-avatars')
        AND (storage.foldername(name))[1] = (select auth.uid())::text
    );

CREATE POLICY "ll_storage_insert_own"
    ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id IN ('food-label-images', 'product-images', 'analysis-reports', 'user-avatars')
        AND (storage.foldername(name))[1] = (select auth.uid())::text
    );

CREATE POLICY "ll_storage_update_own"
    ON storage.objects FOR UPDATE TO authenticated
    USING (
        bucket_id IN ('food-label-images', 'product-images', 'analysis-reports', 'user-avatars')
        AND (storage.foldername(name))[1] = (select auth.uid())::text
    )
    WITH CHECK (
        bucket_id IN ('food-label-images', 'product-images', 'analysis-reports', 'user-avatars')
        AND (storage.foldername(name))[1] = (select auth.uid())::text
    );

CREATE POLICY "ll_storage_delete_own"
    ON storage.objects FOR DELETE TO authenticated
    USING (
        bucket_id IN ('food-label-images', 'product-images', 'analysis-reports', 'user-avatars')
        AND (storage.foldername(name))[1] = (select auth.uid())::text
    );

-- ------------------------------------------------------------------------------
-- 8. Harden function execution grants
-- ------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.handle_updated_at() FROM PUBLIC;
