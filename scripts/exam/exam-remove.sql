-- After the exam: removes every test account of exam-reset.sql and all
-- they made, and what the admin tasks created. Run with
--   bash scripts/exam/exam-reset.sh --remove
\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE exam_old ON COMMIT DROP AS
  SELECT id FROM users WHERE email IN (
    'test.student1@sdu.edu.kz', 'test.student2@sdu.edu.kz', 'test.seed@sdu.edu.kz',
    'test.admin@sdu.edu.kz',
    'exam.student1@sdu.edu.kz', 'exam.student2@sdu.edu.kz', 'exam.student3@sdu.edu.kz',
    'exam.seed@sdu.edu.kz', 'exam.admin@sdu.edu.kz');

-- Likes are running totals on the posts (store.Vote): take these back.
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

DELETE FROM location_photos WHERE uploaded_by IN (SELECT id FROM exam_old) AND status <> 'approved';
DELETE FROM faqs WHERE question IN ('Where can I print documents?',
                                    'Can I bring a guest into the dorm overnight?');
DELETE FROM map_points WHERE name ILIKE 'Exam info desk%';
DELETE FROM users WHERE id IN (SELECT id FROM exam_old);

COMMIT;
