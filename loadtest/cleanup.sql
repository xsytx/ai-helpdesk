-- Removes the load test's students and everything they wrote (answers, likes,
-- follows, chats, reports: all cascade from users), then recounts the like
-- totals, which are stored on threads/comments and would keep the test's votes.
-- Only for the database the test ran against.
BEGIN;
DELETE FROM users WHERE email ~ '^loadtest[0-9]{3}@sdu[.]edu[.]kz$';
UPDATE threads t SET score = COALESCE((SELECT sum(v.value) FROM votes v WHERE v.target_type = 'thread' AND v.target_id = t.id), 0);
UPDATE comments c SET score = COALESCE((SELECT sum(v.value) FROM votes v WHERE v.target_type = 'comment' AND v.target_id = c.id), 0);
COMMIT;
