-- Test accounts and test data for the final exam's usability tasks
-- (pm-docs/Final Project Report/Usability testing). Run through
-- scripts/exam/exam-reset.sh, which passes the password hashes:
--   :'student_hash' :'student_salt' :'admin_hash' :'admin_salt'
--
-- Every run puts the test accounts back to the same starting point, so any
-- task can be done again (once before the exam; again only to redo a task):
--   test.student1..2@sdu.edu.kz  students (deleted and created again: their
--                                 posts, likes, chats, reviews, program,
--                                 restrictions and settings go with them)
--   test.admin@sdu.edu.kz        admin (kept; password, name and
--                                 restrictions reset, signed out)
--   test.seed@sdu.edu.kz         owner of the test data, can't log in
-- (the older exam.* test accounts are removed too)
-- Test data made again each run:
--   one question per student account with two answers from test_seed
--   two answers hidden by the AI check, waiting in the moderation queue
--   an unanswered AI chat question (3 times today) for the dashboard
--   an open "Report a mistake" on the library
--   a third INF 381 review, so its AI summary of reviews can be made
-- What the tasks tell the admin to create is removed: the FAQ entries
-- "Where can I print documents?" / "Can I bring a guest into the dorm
-- overnight?" and map points named "Exam info desk".
-- Nothing of real users is touched, except that likes given by the test
-- accounts are taken back from the posts' scores.

\set ON_ERROR_STOP on
BEGIN;

-- 1. Likes by the students and the seed account: the scores are kept as
--    running totals (store.Vote), so take these likes back first.
CREATE TEMP TABLE exam_old ON COMMIT DROP AS
  SELECT id FROM users
  WHERE email IN ('exam.student1@sdu.edu.kz', 'exam.student2@sdu.edu.kz', 'exam.student3@sdu.edu.kz',
                  'exam.seed@sdu.edu.kz', 'exam.admin@sdu.edu.kz',
                  'test.student1@sdu.edu.kz', 'test.student2@sdu.edu.kz', 'test.seed@sdu.edu.kz');

UPDATE comments c SET score = c.score - v.total
FROM (SELECT target_id, sum(value) AS total FROM votes
      WHERE user_id IN (SELECT id FROM exam_old) AND target_type = 'comment'
      GROUP BY target_id) v
WHERE c.id = v.target_id;

UPDATE threads t SET score = t.score - v.total
FROM (SELECT target_id, sum(value) AS total FROM votes
      WHERE user_id IN (SELECT id FROM exam_old) AND target_type = 'thread'
      GROUP BY target_id) v
WHERE t.id = v.target_id;

-- Photos they suggested for places would stay without an owner.
DELETE FROM location_photos WHERE uploaded_by IN (SELECT id FROM exam_old) AND status <> 'approved';

-- 2. Delete the old accounts: everything they made goes with them (ON DELETE
--    CASCADE), including notifications they caused for other people.
DELETE FROM users WHERE id IN (SELECT id FROM exam_old);

-- 3. What the admin tasks create.
DELETE FROM faqs WHERE question IN ('Where can I print documents?',
                                    'Can I bring a guest into the dorm overnight?');
DELETE FROM map_points WHERE name ILIKE 'Exam info desk%';

-- 4. The accounts.
INSERT INTO users (email, password_hash, salt, display_name, role, email_verified_at)
VALUES
  ('test.student1@sdu.edu.kz', :'student_hash', :'student_salt', 'test_student1', 'user', now()),
  ('test.student2@sdu.edu.kz', :'student_hash', :'student_salt', 'test_student2', 'user', now()),
  ('test.seed@sdu.edu.kz', '!', '!', 'test_seed', 'user', now());

INSERT INTO users (email, password_hash, salt, display_name, role, email_verified_at)
VALUES ('test.admin@sdu.edu.kz', :'admin_hash', :'admin_salt', 'test_admin', 'admin', now())
ON CONFLICT (email) DO UPDATE SET
  password_hash = EXCLUDED.password_hash, salt = EXCLUDED.salt,
  display_name = 'test_admin', role = 'admin', avatar = '', bio = '', major = '',
  email_verified_at = COALESCE(users.email_verified_at, now()),
  banned_at = NULL, ban_until = NULL, ban_reason = '',
  muted_at = NULL, mute_until = NULL, mute_reason = '',
  -- signs out every open session of the admin account
  password_changed_at = now();

-- 5. Test data, owned by test_seed.
CREATE FUNCTION pg_temp.uid(name text) RETURNS bigint LANGUAGE sql AS
  $$ SELECT id FROM users WHERE display_name = name $$;

-- question(author, title, body, tags, answer 1, answer 2): a question of a
-- student account with two answers from test_seed; returns the question id.
CREATE FUNCTION pg_temp.question(author text, ttl text, bdy text, tgs text[], a1 text, a2 text)
RETURNS bigint LANGUAGE plpgsql AS $f$
DECLARE
  tid bigint;
BEGIN
  INSERT INTO threads (user_id, title, body, created_at)
  VALUES (pg_temp.uid(author), ttl, bdy, now() - interval '2 hours')
  RETURNING id INTO tid;
  INSERT INTO thread_tags (thread_id, tag_id) SELECT tid, id FROM tags WHERE name = ANY(tgs);
  INSERT INTO subscriptions (user_id, thread_id) VALUES (pg_temp.uid(author), tid);
  INSERT INTO comments (thread_id, user_id, body, created_at)
  VALUES (tid, pg_temp.uid('test_seed'), a1, now() - interval '90 minutes'),
         (tid, pg_temp.uid('test_seed'), a2, now() - interval '60 minutes');
  RETURN tid;
END $f$;

-- held(thread, text): an answer published, then hidden by the AI check.
CREATE FUNCTION pg_temp.held(tid bigint, bdy text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  cid bigint;
BEGIN
  INSERT INTO comments (thread_id, user_id, body, moderation_status, created_at)
  VALUES (tid, pg_temp.uid('test_seed'), bdy, 'held', now() - interval '30 minutes')
  RETURNING id INTO cid;
  INSERT INTO moderation_queue (kind, user_id, body, thread_id, decision, categories, reason,
                                policy_version, published_comment_id, hidden_after_publish, created_at)
  VALUES ('comment', pg_temp.uid('test_seed'), bdy, tid, 'block', '{harassment}', 'policy_violation',
          'toxicity-v2', cid, true, now() - interval '30 minutes');
END $f$;

DO $$
DECLARE
  t1 bigint;
  t2 bigint;
  seed bigint := pg_temp.uid('test_seed');
  conv bigint;
  n int;
BEGIN
  t1 := pg_temp.question('test_student1',
    'Where can I print and scan documents on campus?',
    'I need to print my internship documents and scan a signed form. Is there a place for that in the main building?',
    ARRAY['documents', 'campus'],
    'Go to the SDU Copy Centre: 1st floor, right by the entrance on the block G side. They print, copy and scan.',
    'Maybe the library in block B? Its floor 0 has computers, you could ask there.');
  t2 := pg_temp.question('test_student2',
    'Is there a place to rest between classes?',
    'I have a long break between two classes and would like to rest somewhere quiet. Where can I go?',
    ARRAY['campus', 'student-life'],
    'There is a relax zone in block H on the 3rd floor, with separate rooms for men and women.',
    'The library study rooms in block B (floor 1) are quiet, but they are for studying, not for sleeping.');

  PERFORM pg_temp.held(t1, 'Shut up, you moron. Nobody asked you.');
  PERFORM pg_temp.held(t2, 'Only an idiot would ask such a stupid question.');

  -- An AI chat question the assistant could not answer, asked 3 times today,
  -- so it is on the dashboard's "top" and "couldn't answer" lists.
  FOR n IN 1..3 LOOP
    INSERT INTO chat_conversations (user_id, title, created_at, updated_at)
    VALUES (seed, 'Can I bring a guest into the dorm overnight?',
            now() - make_interval(mins => 20 * n), now() - make_interval(mins => 20 * n))
    RETURNING id INTO conv;
    INSERT INTO chat_messages (user_id, conversation_id, role, text, created_at)
    VALUES (seed, conv, 'user', 'Can I bring a guest into the dorm overnight?', now() - make_interval(mins => 20 * n));
    INSERT INTO chat_messages (user_id, conversation_id, role, text, basis, language, created_at)
    VALUES (seed, conv, 'assistant',
            'I could not find this in the SDU information I have. Please ask the dorm administration or on the forum.',
            'none', 'en', now() - make_interval(mins => 20 * n) + interval '8 seconds');
  END LOOP;

  INSERT INTO location_reports (user_id, place_code, place_name, text, created_at)
  VALUES (seed, 'LIBRARY', 'Scientific Library',
          'Please add the library''s opening hours to its card: students ask about them before exams.',
          now() - interval '1 hour');

  -- A third review of INF 381 (it has 2 real ones): the AI summary of the
  -- course's reviews needs 3. Test data like the rest, removed with --remove.
  INSERT INTO course_reviews (course_code, user_id, difficulty, workload, usefulness, interest, practical,
                              beginner, recommend, text, taken_year, taken_term, status, created_at)
  VALUES ('INF 381', seed, 3, 4, 4, 4, 4, 3, true,
          'Useful if you want to lead a team project: planning, estimates, risks and sprint reports. '
          'The workload grows near the end, when the project and the report are due at the same time.',
          2025, 'spring', 'ok', now() - interval '3 days');
END $$;

COMMIT;

SELECT display_name, email, role FROM users
WHERE email LIKE 'test.%@sdu.edu.kz' ORDER BY role, display_name;
