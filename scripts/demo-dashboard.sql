-- Demo data for the admin dashboard and the "AI chat" section: 8 demo
-- students (demo.chat01..08@sdu.edu.kz, no password: they can't log in) and
-- their chats over the last 7 days, so every tile, the daily chart and every
-- list has something to show.
--
--   docker exec -i sdu_ai_helpdesk-db-1 psql -U campus_forum -d campus_forum < scripts/demo-dashboard.sql
--   docker exec -i sdu_ai_helpdesk-db-1 psql -U campus_forum -d campus_forum < scripts/demo-dashboard-cleanup.sql
--
-- Running it again replaces the earlier demo data (times move with "now").
-- Development databases only, never the live server.
--
-- What each case shows:
--   top questions     the same question by several students, typed differently
--   couldn't answer   basis 'none' (one asked twice, one follow-up with its earlier question)
--   👎 answers        rating -1, with the AI's reply
--   👍                rating 1
--   FAQ answers       basis 'faq' (counted as FAQ, left out of top questions)
--   courses asked     answers with courses (CSS 331, MAT 101, INF 202, CSS 105)
--   AI down           basis 'unavailable' (not counted as "couldn't answer")
--   stopped           basis 'stopped' (counted as an AI answer)
--   new students      demo accounts created during the last 7 days

BEGIN;

DELETE FROM users WHERE email LIKE 'demo.chat__@sdu.edu.kz';

INSERT INTO users (email, password_hash, salt, display_name, role, email_verified_at, created_at)
SELECT format('demo.chat%s@sdu.edu.kz', lpad(n::text, 2, '0')), '!', '!',
       format('Demo Chat %s', n), 'user', now(),
       CASE WHEN n <= 5 THEN now() - make_interval(days => 8 - n) ELSE now() - interval '40 days' END
FROM generate_series(1, 8) n;

-- ask(student, question, answer, basis, language, how long ago, rating,
--     courses, earlier question, earlier answer): one conversation.
CREATE FUNCTION pg_temp.ask(who int, q text, a text, b text, lang text, ago interval,
                            rating int DEFAULT NULL, crs jsonb DEFAULT '[]',
                            prev_q text DEFAULT NULL, prev_a text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  uid bigint;
  cid bigint;
  t timestamptz := now() - ago;
BEGIN
  SELECT id INTO uid FROM users WHERE email = format('demo.chat%s@sdu.edu.kz', lpad(who::text, 2, '0'));
  INSERT INTO chat_conversations (user_id, title, created_at, updated_at)
  VALUES (uid, left(COALESCE(prev_q, q), 60), t - interval '3 minutes', t + interval '10 seconds')
  RETURNING id INTO cid;
  IF prev_q IS NOT NULL THEN
    INSERT INTO chat_messages (user_id, conversation_id, role, text, created_at)
    VALUES (uid, cid, 'user', prev_q, t - interval '2 minutes');
    INSERT INTO chat_messages (user_id, conversation_id, role, text, basis, language, created_at)
    VALUES (uid, cid, 'assistant', prev_a, 'retrieved', lang, t - interval '110 seconds');
  END IF;
  INSERT INTO chat_messages (user_id, conversation_id, role, text, created_at)
  VALUES (uid, cid, 'user', q, t);
  INSERT INTO chat_messages (user_id, conversation_id, role, text, basis, language, courses, rating, rated_at, created_at)
  VALUES (uid, cid, 'assistant', a, b, lang, crs, rating,
          CASE WHEN rating IS NULL THEN NULL ELSE t + interval '1 minute' END, t + interval '8 seconds');
END $f$;

-- Top questions: the dormitory by 5 students (case and "?" differ).
SELECT pg_temp.ask(1, 'How do I get a dormitory room?', 'Apply for a dormitory place through the my.sdu.edu.kz portal at the start of the academic year. First-year students and students from other regions are given priority. When your place is confirmed, bring your ID and a medical certificate to the dormitory office.', 'retrieved', 'en', '6 days 3 hours', 1);
SELECT pg_temp.ask(2, 'how do i get a dormitory room', 'Apply for a dormitory place through the my.sdu.edu.kz portal at the start of the academic year. First-year students and students from other regions are given priority.', 'retrieved', 'en', '5 days 1 hour');
SELECT pg_temp.ask(3, 'How do I get a dormitory room??', 'Apply through my.sdu.edu.kz at the start of the academic year; first-year students and students from other regions go first.', 'retrieved', 'en', '3 days 5 hours', 1);
SELECT pg_temp.ask(4, 'How do I get a dormitory room?', 'Apply for a dormitory place through the my.sdu.edu.kz portal. Places are limited, so apply as early as you can.', 'retrieved', 'en', '1 day 2 hours');
SELECT pg_temp.ask(6, 'How do I get a dormitory room', 'Apply for a dormitory place through the my.sdu.edu.kz portal at the start of the academic year.', 'retrieved', 'en', '4 hours', 1);

-- Top questions: add/drop and GPA by 3 students, Russian and Kazakh by 2.
SELECT pg_temp.ask(2, 'When is the add/drop period?', 'Add/drop lasts the first week of each semester. You can add or drop courses in the portal; after that week a change needs your advisor and the Dean''s Office.', 'retrieved', 'en', '6 days 1 hour');
SELECT pg_temp.ask(5, 'When is the add/drop period', 'Add/drop is the first week of the semester, in the portal.', 'retrieved', 'en', '2 days 6 hours', 1);
SELECT pg_temp.ask(7, 'when is the add/drop period?', 'The add/drop period is the first week of each semester.', 'retrieved', 'en', '20 hours');
SELECT pg_temp.ask(1, 'Как считается GPA?', 'GPA — средний балл: каждая оценка переводится в баллы (A = 4.0, A- = 3.67, B+ = 3.33 и т. д.), умножается на кредиты курса, сумма делится на все кредиты.', 'retrieved', 'ru', '5 days 4 hours', 1);
SELECT pg_temp.ask(3, 'Как считается GPA', 'GPA — средний балл по всем курсам с учётом кредитов: A = 4.0, B = 3.0, C = 2.0, D = 1.0.', 'retrieved', 'ru', '2 days 2 hours');
SELECT pg_temp.ask(8, 'как считается gpa?', 'GPA считается как средний балл, взвешенный по кредитам курсов.', 'retrieved', 'ru', '7 hours', 1);
SELECT pg_temp.ask(4, 'Шәкіртақы қашан түседі?', 'Шәкіртақы әр айдың 25-іне дейін студенттің банк картасына аударылады. Кешіксе, Студенттерге қызмет көрсету орталығына хабарласыңыз.', 'retrieved', 'kk', '4 days 3 hours', 1);
SELECT pg_temp.ask(6, 'Шәкіртақы қашан түседі', 'Шәкіртақы әр айдың 25-іне дейін аударылады.', 'retrieved', 'kk', '1 day 6 hours');

-- Couldn't answer (basis 'none'): the AI had no answer. One is asked twice,
-- one is a follow-up shown with the question before it.
SELECT pg_temp.ask(2, 'Can I bring a pet to the dormitory?', 'I couldn''t prepare an answer. Please rephrase the question or contact the Dean''s Office.', 'none', 'en', '5 days 2 hours');
SELECT pg_temp.ask(7, 'Can I bring a pet to the dormitory?', 'I couldn''t prepare an answer. Please rephrase the question or contact the Dean''s Office.', 'none', 'en', '9 hours');
SELECT pg_temp.ask(3, 'Можно ли пересдать экзамен летом бесплатно?', 'Не удалось сформировать ответ. Попробуйте переформулировать вопрос или обратитесь в деканат.', 'none', 'ru', '3 days 1 hour');
SELECT pg_temp.ask(5, 'Спорт залы демалыс күндері ашық па?', 'Жауап дайындау мүмкін болмады. Сұрақты басқаша қойып көріңіз немесе деканатқа хабарласыңыз.', 'none', 'kk', '2 days 4 hours');
SELECT pg_temp.ask(8, 'And is it open on Sundays?', 'I couldn''t prepare an answer. Please rephrase the question or contact the Dean''s Office.', 'none', 'en', '1 day 3 hours',
                   NULL, '[]', 'Where is the library?', 'The Scientific Library is in block B.');
SELECT pg_temp.ask(1, 'Who do I talk to about a parking permit?', 'I couldn''t prepare an answer. Please rephrase the question or contact the Dean''s Office.', 'none', 'en', '2 hours');

-- 👎 answers: the student disliked the AI's reply.
SELECT pg_temp.ask(4, 'How many times can I retake a course?', 'You can retake a course as many times as you need.', 'general', 'en', '4 days 6 hours', -1);
SELECT pg_temp.ask(6, 'Сколько стоит общежитие?', 'Стоимость общежития зависит от комнаты, уточните в Студенческом сервисном центре.', 'general', 'ru', '2 days 7 hours', -1);
SELECT pg_temp.ask(2, 'What is the minimum GPA for academic mobility?', 'Usually a GPA of 3.0 or higher is needed.', 'retrieved', 'en', '1 day 1 hour', -1);
SELECT pg_temp.ask(5, 'Емтиханға кешіксем не болады?', 'Емтиханға кешігуге болмайды.', 'general', 'kk', '5 hours', -1);

-- FAQ buttons: answered from the FAQ table (no AI).
SELECT pg_temp.ask(1, 'How do I reset my portal password?', 'Open my.sdu.edu.kz, press "Forgot password" and follow the link sent to your university e-mail.', 'faq', 'en', '6 days 5 hours');
SELECT pg_temp.ask(3, 'Где получить справку с места учёбы?', 'Справку можно заказать в портале my.sdu.edu.kz → Онлайн-сервисы; она готова за 1-2 рабочих дня в Студенческом сервисном центре.', 'faq', 'ru', '3 days 2 hours');
SELECT pg_temp.ask(7, 'How do I reset my portal password?', 'Open my.sdu.edu.kz, press "Forgot password" and follow the link sent to your university e-mail.', 'faq', 'en', '1 day 5 hours');
SELECT pg_temp.ask(8, 'Wi-Fi құпиясөзі қандай?', 'SDU Wi-Fi желісіне университеттік логин мен құпиясөз арқылы кіресіз.', 'faq', 'kk', '3 hours');

-- Courses asked about.
SELECT pg_temp.ask(2, 'Is CSS 331 hard?', 'Students say Operating Systems (CSS 331) is one of the harder courses: average difficulty 4.1 of 5, but 80% recommend it.', 'context', 'en', '4 days 2 hours', 1, '[{"code": "CSS 331", "name": "Operating Systems"}]');
SELECT pg_temp.ask(5, 'What do we learn in Operating Systems?', 'CSS 331 covers processes, threads, scheduling, memory management and file systems, with weekly labs in C.', 'context', 'en', '1 day 8 hours', NULL, '[{"code": "CSS 331", "name": "Operating Systems"}]');
SELECT pg_temp.ask(8, 'CSS 331 бойынша пікірлер қандай?', 'Студенттер CSS 331 курсын пайдалы деп санайды, бірақ жүктемесі көп дейді.', 'context', 'kk', '6 hours', 1, '[{"code": "CSS 331", "name": "Operating Systems"}]');
SELECT pg_temp.ask(3, 'Сложный ли MAT 101?', 'По отзывам, MAT 101 (Mathematical analysis 1) средней сложности; помогает регулярно решать задачи.', 'context', 'ru', '5 days 6 hours', 1, '[{"code": "MAT 101", "name": "Mathematical analysis 1"}]');
SELECT pg_temp.ask(6, 'mat101 exam tips?', 'Reviewers of MAT 101 advise solving every practice sheet and going to office hours before the midterm.', 'context', 'en', '10 hours', NULL, '[{"code": "MAT 101", "name": "Mathematical analysis 1"}]');
SELECT pg_temp.ask(7, 'Is Database Management Systems 1 useful?', 'Most reviewers of INF 202 say it is very useful: SQL and database design come up in later courses and internships.', 'context', 'en', '2 days 3 hours', 1, '[{"code": "INF 202", "name": "Database Management Systems 1"}]');
SELECT pg_temp.ask(4, 'What language is CSS 105 taught in?', 'Fundamentals of Programming I (CSS 105) teaches programming basics; the course card lists its hours and the programs it is in.', 'context', 'en', '3 days 4 hours', NULL, '[{"code": "CSS 105", "name": "Fundamentals of Programming I"}]');

-- AI down (basis 'unavailable', not counted as "couldn't answer") and an
-- answer the student stopped (counted as an AI answer).
SELECT pg_temp.ask(1, 'When does the winter session start?', 'The AI assistant is temporarily unavailable. Please try again later.', 'unavailable', 'en', '2 days 1 hour');
SELECT pg_temp.ask(5, 'Когда начинаются каникулы?', 'ИИ-помощник временно недоступен. Попробуйте позже.', 'unavailable', 'ru', '30 hours');
SELECT pg_temp.ask(6, 'Tell me everything about scholarships', 'SDU has several kinds of scholarships: the state grant scholarship, which is paid monthly to students', 'stopped', 'en', '3 days 6 hours');

-- More ordinary AI answers, so the daily chart has some height.
SELECT pg_temp.ask(4, 'Where is the canteen?', 'The Red Canteen is on the 1st floor, across the main corridor from blocks F and G.', 'retrieved', 'en', '6 days 2 hours', 1);
SELECT pg_temp.ask(7, 'Где находится медпункт?', 'Медпункт находится в главном коридоре, между блоками G и H.', 'retrieved', 'ru', '5 days 3 hours');
SELECT pg_temp.ask(8, 'How do I contact my advisor?', 'Your advisor''s name and e-mail are in the portal under "My advisor". You can also visit them during office hours.', 'general', 'en', '4 days 1 hour', 1);
SELECT pg_temp.ask(2, 'Кітапхана қашан жабылады?', 'Кітапхананың жұмыс уақытын library@sdu.edu.kz поштасынан немесе кітапхананың өзінен біліңіз.', 'retrieved', 'kk', '3 days 3 hours');
SELECT pg_temp.ask(3, 'What is a syllabus?', 'A syllabus is the course plan: topics by week, assignments, grading and the instructor''s rules. You find it in Moodle.', 'general', 'en', '2 days 5 hours', 1);
SELECT pg_temp.ask(1, 'Как записаться к психологу?', 'Записаться к психологу можно через Студенческий сервисный центр или по e-mail службы поддержки.', 'retrieved', 'ru', '1 day 4 hours', 1);
SELECT pg_temp.ask(5, 'Can I change my major?', 'Yes, usually after the first year: talk to your advisor and the Dean''s Office about the transfer rules and the courses you would need.', 'general', 'en', '8 hours');
SELECT pg_temp.ask(7, 'Where do I print documents?', 'You can print at the SDU Copy Centre: 1st floor, by the entrance on the block G side.', 'retrieved', 'en', '1 hour', 1);

COMMIT;

SELECT basis, count(*) FROM chat_messages m JOIN users u ON u.id = m.user_id
WHERE u.email LIKE 'demo.chat__@sdu.edu.kz' AND m.role = 'assistant'
GROUP BY basis ORDER BY basis;
