-- Seeds a fixed pool of test users on the reserved domain natureguard.test, for the
-- integration tests when no SUPABASE_SECRET_KEY is available. Run as the database owner
-- (Supabase SQL editor). Replace :password with TEST_USER_PASSWORD from backend/.env.
-- Idempotent: existing users are left as they are.
--   ng-test-org@natureguard.test   organizer
--   ng-test-admin@natureguard.test admin
--   ng-test-01..24@natureguard.test participants
DO $$
DECLARE
  pw text := ':password';
  emails text[] := ARRAY['ng-test-org@natureguard.test', 'ng-test-admin@natureguard.test'] ||
    ARRAY(SELECT format('ng-test-%s@natureguard.test', lpad(i::text, 2, '0')) FROM generate_series(1, 24) i);
  e text;
  uid uuid;
BEGIN
  FOREACH e IN ARRAY emails LOOP
    IF EXISTS (SELECT 1 FROM auth.users WHERE email = e) THEN CONTINUE; END IF;
    uid := gen_random_uuid();
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change
    ) VALUES (
      '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', e,
      extensions.crypt(pw, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}',
      jsonb_build_object('full_name', 'Test ' || split_part(e, '@', 1)),
      now(), now(), '', '', '', ''
    );
    INSERT INTO auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    VALUES (gen_random_uuid(), uid, uid::text,
      jsonb_build_object('sub', uid::text, 'email', e, 'email_verified', true),
      'email', now(), now(), now());
  END LOOP;
  UPDATE app.profiles SET role = 'organizer' WHERE email = 'ng-test-org@natureguard.test';
  UPDATE app.profiles SET role = 'admin' WHERE email = 'ng-test-admin@natureguard.test';
END
$$;
