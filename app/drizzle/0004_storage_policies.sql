-- Event photos live in a public Supabase Storage bucket. The backend never holds a storage
-- key: it records an upload permission (app.media_uploads) with a path it chose, and these
-- policies let the signed-in user upload to exactly that path, once. There is no UPDATE
-- policy, so nothing can be overwritten. The bucket itself limits size and file type.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('event-media', 'event-media', true, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE
  SET public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
--> statement-breakpoint

CREATE SCHEMA IF NOT EXISTS storage_rules;
--> statement-breakpoint

REVOKE ALL ON SCHEMA storage_rules FROM PUBLIC;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION storage_rules.can_upload_media(object_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.media_uploads u
    WHERE u.path = object_name
      AND u.user_id = auth.uid()
      AND u.status = 'pending'
      AND u.expires_at > now()
  );
$$;
--> statement-breakpoint

-- A file can be deleted from storage only after the backend marked its media row removed,
-- and only by the uploader, the event's organizer or an admin.
CREATE OR REPLACE FUNCTION storage_rules.can_delete_media(object_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM app.event_media m
    JOIN app.events e ON e.id = m.event_id
    WHERE m.path = object_name
      AND m.status = 'removed'
      AND (
        m.uploader_id = auth.uid()
        OR e.organizer_id = auth.uid()
        OR EXISTS (SELECT 1 FROM app.profiles p WHERE p.id = auth.uid() AND p.role = 'admin' AND p.status = 'active')
      )
  );
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION storage_rules.can_upload_media(text) FROM PUBLIC, anon;
--> statement-breakpoint
REVOKE ALL ON FUNCTION storage_rules.can_delete_media(text) FROM PUBLIC, anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION storage_rules.can_upload_media(text) TO authenticated;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION storage_rules.can_delete_media(text) TO authenticated;
--> statement-breakpoint
-- The policies run as "authenticated"; it may use this schema but still has nothing in app.
GRANT USAGE ON SCHEMA storage_rules TO authenticated;
--> statement-breakpoint

DROP POLICY IF EXISTS "event media: upload approved path" ON storage.objects;
--> statement-breakpoint
CREATE POLICY "event media: upload approved path" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'event-media' AND storage_rules.can_upload_media(name));
--> statement-breakpoint

DROP POLICY IF EXISTS "event media: read removed for deletion" ON storage.objects;
--> statement-breakpoint
CREATE POLICY "event media: read removed for deletion" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'event-media' AND storage_rules.can_delete_media(name));
--> statement-breakpoint

DROP POLICY IF EXISTS "event media: delete removed" ON storage.objects;
--> statement-breakpoint
CREATE POLICY "event media: delete removed" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'event-media' AND storage_rules.can_delete_media(name));
