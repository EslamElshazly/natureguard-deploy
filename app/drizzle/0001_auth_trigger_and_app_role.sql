-- Links profiles to Supabase Auth, creates a profile for every new user,
-- keeps updated_at current, and sets up the restricted role the backend connects as.
-- The role's password is NOT set here; it is set once out of band so it never lives in git.

ALTER TABLE "app"."profiles"
  ADD CONSTRAINT "profiles_id_auth_users_fk"
  FOREIGN KEY ("id") REFERENCES auth.users ("id") ON DELETE CASCADE;
--> statement-breakpoint

-- Only full_name is read from signup metadata, so a user cannot inject role or status.
CREATE OR REPLACE FUNCTION app.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO app.profiles (id, full_name, email)
  VALUES (
    NEW.id,
    left(coalesce(trim(NEW.raw_user_meta_data ->> 'full_name'), ''), 120),
    coalesce(NEW.email, '')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION app.handle_new_user() FROM PUBLIC, anon, authenticated;
--> statement-breakpoint

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
--> statement-breakpoint

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION app.handle_new_user();
--> statement-breakpoint

-- Keeps the profile email in sync when a user changes it through Supabase Auth.
CREATE OR REPLACE FUNCTION app.handle_user_email_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE app.profiles SET email = coalesce(NEW.email, ''), updated_at = now() WHERE id = NEW.id;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION app.handle_user_email_change() FROM PUBLIC, anon, authenticated;
--> statement-breakpoint

DROP TRIGGER IF EXISTS on_auth_user_email_changed ON auth.users;
--> statement-breakpoint

CREATE TRIGGER on_auth_user_email_changed
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW WHEN (OLD.email IS DISTINCT FROM NEW.email)
  EXECUTE FUNCTION app.handle_user_email_change();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER profiles_touch BEFORE UPDATE ON app.profiles FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER events_touch BEFORE UPDATE ON app.events FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER participations_touch BEFORE UPDATE ON app.participations FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER payments_touch BEFORE UPDATE ON app.payments FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();
--> statement-breakpoint

-- The browser-facing Supabase roles get nothing in the app schema.
REVOKE ALL ON SCHEMA app FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA app FROM PUBLIC, anon, authenticated;
--> statement-breakpoint

-- Restricted application role: data access only, no DDL, no auth schema, no RLS bypass.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'natureguard_app') THEN
    CREATE ROLE natureguard_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION CONNECTION LIMIT 10;
  END IF;
END
$$;
--> statement-breakpoint

GRANT USAGE ON SCHEMA app TO natureguard_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO natureguard_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO natureguard_app;
--> statement-breakpoint
-- Profiles are created only by the signup trigger, never by the API.
REVOKE INSERT, DELETE ON app.profiles FROM natureguard_app;
--> statement-breakpoint
ALTER ROLE natureguard_app SET search_path = app;
--> statement-breakpoint
ALTER ROLE natureguard_app SET statement_timeout = '15s';
--> statement-breakpoint
ALTER ROLE natureguard_app SET lock_timeout = '12s';
--> statement-breakpoint
ALTER ROLE natureguard_app SET idle_in_transaction_session_timeout = '30s';
