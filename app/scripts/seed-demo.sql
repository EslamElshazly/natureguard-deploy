-- Demonstration data: one organizer account (cannot sign in, it has no password) and a set
-- of published events. Run as the database owner (Supabase SQL editor). Idempotent.
DO $$
DECLARE
  organizer_email text := 'team@natureguard.demo';
  uid uuid;
BEGIN
  SELECT id INTO uid FROM auth.users WHERE email = organizer_email;
  IF uid IS NULL THEN
    uid := gen_random_uuid();
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change
    ) VALUES (
      '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', organizer_email,
      '', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"NatureGuard Team"}',
      now(), now(), '', '', '', ''
    );
  END IF;
  UPDATE app.profiles SET role = 'organizer' WHERE id = uid;

  IF EXISTS (SELECT 1 FROM app.events WHERE organizer_id = uid) THEN
    RETURN;
  END IF;

  WITH inserted AS (
    INSERT INTO app.events (organizer_id, type, title, description, location, meeting_point, distance_from_center,
      difficulty, starts_at, ends_at, capacity, fee_kurus, estimated_shared_cost_kurus, whatsapp_link, status, published_at)
    VALUES
      (uid, 'hiking', 'Sunrise Hike at Polonezköy',
       E'A relaxed morning walk through the forests of Polonezköy Nature Park, finishing with breakfast at a village café.\n\nA great first trip for beginners. The route is about 10 km on wide forest paths. Bring water and a snack for the trail.',
       'Polonezköy Nature Park, Beykoz', 'Taksim Square (Atatürk Cultural Center front)', '32 km (~45 min drive)',
       'easy', '2026-12-06 07:30+03', '2026-12-06 13:00+03', 15, 0, NULL, 'https://chat.whatsapp.com/natureguard-demo', 'published', now()),
      (uid, 'hiking', 'Belgrad Forest Loop',
       E'A full loop of Belgrad Forest, past the historic Ottoman water reservoirs and through oak and beech woods.\n\nWe keep a steady pace with short breaks at the dams. Expect some mud in December, so waterproof shoes help.',
       'Belgrad Forest, Sarıyer', 'Bahçeköy entrance car park', '25 km (~40 min drive)',
       'moderate', '2026-12-13 08:00+03', '2026-12-13 14:00+03', 25, 15000, NULL, 'https://chat.whatsapp.com/natureguard-demo', 'published', now()),
      (uid, 'camping', 'Pine Forest Camping & Stargazing',
       E'One night among the pines of Yedigöller National Park, with a campfire dinner and a guided look at the winter sky.\n\nWe share cars from Kadıköy. Tick "I have a car" when you book if you can drive, or "I need a seat" if you need a ride.',
       'Yedigöller National Park, Bolu', 'Kadıköy Pier main entrance', '310 km (~4 hr drive)',
       'easy', '2026-12-19 14:00+03', '2026-12-20 12:00+03', 10, 45000, 120000, 'https://chat.whatsapp.com/natureguard-demo', 'published', now()),
      (uid, 'hiking', 'Kilyos Coastal Walk',
       E'An easy walk along the Black Sea dunes and cliffs between Kilyos and Demirciköy.\n\nWindy but beautiful in winter. Dress in layers.',
       'Kilyos, Sarıyer', 'Sarıyer ferry pier', '35 km (~50 min drive)',
       'easy', '2026-12-27 09:00+03', '2026-12-27 13:00+03', 30, 0, NULL, 'https://chat.whatsapp.com/natureguard-demo', 'published', now()),
      (uid, 'camping', 'Şile Winter Beach Camp',
       E'A weekend camp by the sea near Şile: beach walk, lighthouse visit and a big shared dinner.\n\nTents can be shared. The estimated shared costs cover fuel and campsite fees.',
       'Şile, Istanbul', 'Üsküdar Square', '70 km (~1 hr 15 min drive)',
       'moderate', '2027-01-09 10:00+03', '2027-01-10 15:00+03', 8, 60000, 80000, 'https://chat.whatsapp.com/natureguard-demo', 'published', now()),
      (uid, 'hiking', 'Aydos Forest Summit',
       E'A steep climb to the top of Aydos Hill, the highest point on the Asian side of Istanbul, with views over the Marmara Sea.\n\nFor people with some hiking experience.',
       'Aydos Forest, Sultanbeyli', 'Kartal metro station', '30 km (~40 min drive)',
       'hard', '2027-01-17 08:30+03', '2027-01-17 15:00+03', 20, 10000, NULL, 'https://chat.whatsapp.com/natureguard-demo', 'published', now())
    RETURNING id, title
  )
  INSERT INTO app.event_tools (event_id, name)
  SELECT inserted.id, tool
  FROM inserted
  CROSS JOIN LATERAL unnest(CASE inserted.title
    WHEN 'Sunrise Hike at Polonezköy' THEN ARRAY['Comfortable hiking shoes', 'Water bottle']
    WHEN 'Belgrad Forest Loop' THEN ARRAY['Waterproof shoes', 'Rain jacket']
    WHEN 'Pine Forest Camping & Stargazing' THEN ARRAY['Tent', 'Sleeping bag', 'Head torch']
    WHEN 'Kilyos Coastal Walk' THEN ARRAY['Windproof jacket']
    WHEN 'Şile Winter Beach Camp' THEN ARRAY['Tent', 'Sleeping bag', 'Warm layers']
    ELSE ARRAY['Trekking poles', 'Sturdy boots']
  END) AS tool;
END
$$;
