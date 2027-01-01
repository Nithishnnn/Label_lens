-- ==============================================================================
-- LabelLens Standalone Storage Buckets & RLS Setup Reference
-- Buckets: food-label-images, product-images, analysis-reports, user-avatars
-- All buckets are PRIVATE with per-user folder isolation: USER_ID/SCAN_ID/file
-- ==============================================================================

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
