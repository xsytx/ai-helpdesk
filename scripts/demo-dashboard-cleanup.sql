-- Removes the demo data of scripts/demo-dashboard.sql: the 8 demo students
-- (demo.chat01..08@sdu.edu.kz); their chats go with them (ON DELETE CASCADE).
--
--   docker exec -i sdu_ai_helpdesk-db-1 psql -U campus_forum -d campus_forum < scripts/demo-dashboard-cleanup.sql

DELETE FROM users WHERE email LIKE 'demo.chat__@sdu.edu.kz';
