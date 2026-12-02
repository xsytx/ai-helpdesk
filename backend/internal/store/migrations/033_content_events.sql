-- Live updates for everyone: a change to forum posts, likes (the score
-- columns), reviews, the moderation queue, reports, the FAQ or a student's
-- mute/ban announces itself on the "content_events" channel. The backend
-- gathers them for half a second and tells every open page what changed
-- (GET /api/notifications/stream), so pages reload it at once instead of
-- waiting for their timed refresh. Only the kind of change and an id go out,
-- never the text. Safe to run again.
CREATE OR REPLACE FUNCTION notify_content_change() RETURNS trigger AS $$
DECLARE
    payload json;
BEGIN
    IF TG_TABLE_NAME = 'threads' THEN
        payload := json_build_object('kind', 'thread', 'thread_id', COALESCE(NEW.id, OLD.id));
    ELSIF TG_TABLE_NAME = 'comments' THEN
        payload := json_build_object('kind', 'thread', 'thread_id', COALESCE(NEW.thread_id, OLD.thread_id));
    ELSIF TG_TABLE_NAME = 'course_reviews' THEN
        payload := json_build_object('kind', 'review', 'course', COALESCE(NEW.course_code, OLD.course_code));
    ELSIF TG_TABLE_NAME = 'users' THEN
        payload := json_build_object('kind', 'account', 'user_id', COALESCE(NEW.id, OLD.id));
    ELSIF TG_TABLE_NAME = 'moderation_queue' THEN
        payload := json_build_object('kind', 'moderation');
    ELSIF TG_TABLE_NAME IN ('reports', 'review_reports') THEN
        payload := json_build_object('kind', 'report');
    ELSIF TG_TABLE_NAME = 'location_reports' THEN
        payload := json_build_object('kind', 'map_report');
    ELSIF TG_TABLE_NAME = 'faqs' THEN
        payload := json_build_object('kind', 'faq');
    ELSE
        RETURN NULL;
    END IF;
    PERFORM pg_notify('content_events', payload::text);
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS threads_content_changed ON threads;
CREATE TRIGGER threads_content_changed AFTER INSERT OR UPDATE OR DELETE ON threads
    FOR EACH ROW EXECUTE FUNCTION notify_content_change();
DROP TRIGGER IF EXISTS comments_content_changed ON comments;
CREATE TRIGGER comments_content_changed AFTER INSERT OR UPDATE OR DELETE ON comments
    FOR EACH ROW EXECUTE FUNCTION notify_content_change();
DROP TRIGGER IF EXISTS course_reviews_content_changed ON course_reviews;
CREATE TRIGGER course_reviews_content_changed AFTER INSERT OR UPDATE OR DELETE ON course_reviews
    FOR EACH ROW EXECUTE FUNCTION notify_content_change();
DROP TRIGGER IF EXISTS moderation_queue_content_changed ON moderation_queue;
CREATE TRIGGER moderation_queue_content_changed AFTER INSERT OR UPDATE OR DELETE ON moderation_queue
    FOR EACH ROW EXECUTE FUNCTION notify_content_change();
DROP TRIGGER IF EXISTS reports_content_changed ON reports;
CREATE TRIGGER reports_content_changed AFTER INSERT OR UPDATE OR DELETE ON reports
    FOR EACH ROW EXECUTE FUNCTION notify_content_change();
DROP TRIGGER IF EXISTS review_reports_content_changed ON review_reports;
CREATE TRIGGER review_reports_content_changed AFTER INSERT OR UPDATE OR DELETE ON review_reports
    FOR EACH ROW EXECUTE FUNCTION notify_content_change();
DROP TRIGGER IF EXISTS location_reports_content_changed ON location_reports;
CREATE TRIGGER location_reports_content_changed AFTER INSERT OR UPDATE OR DELETE ON location_reports
    FOR EACH ROW EXECUTE FUNCTION notify_content_change();
DROP TRIGGER IF EXISTS faqs_content_changed ON faqs;
CREATE TRIGGER faqs_content_changed AFTER INSERT OR UPDATE OR DELETE ON faqs
    FOR EACH ROW EXECUTE FUNCTION notify_content_change();
-- Only a mute or ban changing (not every login or profile edit).
DROP TRIGGER IF EXISTS users_restriction_changed ON users;
CREATE TRIGGER users_restriction_changed AFTER UPDATE OF mute_until, ban_until ON users
    FOR EACH ROW
    WHEN (OLD.mute_until IS DISTINCT FROM NEW.mute_until OR OLD.ban_until IS DISTINCT FROM NEW.ban_until)
    EXECUTE FUNCTION notify_content_change();
