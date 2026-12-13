# AGENTS.md

Guidance for AI coding agents (Codex, Claude Code) and humans working in this
repository — the one rules file for all of them (`CLAUDE.md` just points
here). Read this first; `README.md` covers setup for users, `backend/AGENTS.md`
and `ai_ml/README.md` go deeper into those parts.

## Two agents on one repo

Codex and Claude Code both work here, one at a time:

- Before starting, read `git log --oneline -10` and `git status`: the other
  agent may have just changed things. Don't build on uncommitted work you
  didn't make without asking.
- One task at a time; the user commits after each task, so the next agent
  sees it in the history. Write commit messages that say what changed and why.
- When a flow, rule or file location changes, update this file in the same
  task, so the other agent knows.
- Claude Code may hand Codex a task from its terminal (the user's ChatGPT
  limits, not Claude's): `codex exec --sandbox read-only --ephemeral -o <file> "<task>"`
  for reviews, explanations and second opinions (`codex exec review` reviews
  the repo). Codex edits files (`--sandbox workspace-write`) only when the
  user agreed to it for that task.

Roles:

- **Claude Code — builder.** Features end to end: database, API, website,
  translations, and checking they work.
- **Codex — tester and reviewer.** For each finished feature: review the diff
  for bugs and for breaking the rules in this file; try edge cases (empty or
  wrong input, long text, Kazakh/Russian text, phone width, dark theme);
  check all three languages are complete and natural; critique screenshots
  (layout, spacing, readability on phones). Codex may add or fix tests only
  (`*_test.go`, `ai_ml/tests/`); it doesn't change feature code.
- Codex reports problems as a list with file and line. Claude fixes the real
  ones and tells the user which were skipped and why; on a disagreement the
  user decides.

## What this is

**SDU Helpdesk** — a help platform for SDU (Kazakhstan) students: an AI
assistant, a student forum with AI moderation, FAQ, an admin panel, and
placeholder pages for campus maps and courses. UI in **three languages:
Kazakh (`kz`), Russian (`ru`), English (`en`)**. Students register with an
`@sdu.edu.kz` email; admins (`ADMIN_EMAILS`) may use any domain.

Roles in practice: **student** (`user` in the DB) and **admin**. The backend
also knows `moderator` (same powers as admin for moderation) but the product
uses only student/admin.

## Layout

```
src/                 React 19 + TS website (Vite, Tailwind v4, React Router 7, TanStack Query)
backend/             Go 1.26 JSON API + PostgreSQL schema   (see backend/AGENTS.md)
ai_ml/               Python FastAPI service: FAQ search + LLM answers + moderation (Ollama)
docker-compose.yml   web (nginx) + app (Go) + db (Postgres 16) + ai_ml
docker-compose.prod.yml + deploy/   a public server: Caddy (HTTPS) in front; steps in deploy/README.md
nginx.conf           serves the site, proxies /api (read timeout 200s for slow AI answers), gzip, caching
.env / .env.example  settings for docker compose (root .env; ai_ml/.env is only for run.bat)
```

Frontend structure (`src/`): `app/` (router, providers, `AuthContext`,
`ProtectedRoute`), `pages/`, `features/<area>/` (`api.ts` = React Query hooks
+ backend adapters, `components/`), `entities/` (shared types), `shared/`
(`ui/` kit, `api/client.ts`, `lib/`), `i18n/` (`translations.ts`,
`LocaleContext`), `styles/globals.css` (design tokens in `@theme`).

## Run and check

```bash
docker compose up -d --build        # everything; site on http://localhost:3000
npx tsc -b                          # frontend type check (there is no lint/test runner yet)
npx vite build                      # production build
npm run dev                         # Vite on :5173, proxies /api to :8080 (backend in Docker)
bash scripts/backup.sh              # database + uploaded files -> ../backups (outside the repo, newest 10 kept)
# demo chats for the admin dashboard (8 demo.chat01..08 students, no password); remove with demo-dashboard-cleanup.sql:
docker exec -i sdu_ai_helpdesk-db-1 psql -U campus_forum -d campus_forum < scripts/demo-dashboard.sql
```

Final exam test accounts (`scripts/exam/`): `bash scripts/exam/exam-reset.sh`
creates `test.admin@` and `test.student1..2@sdu.edu.kz` and puts them and
their test data (a forum question per student, two held answers, an
unanswered chat question, a map report) back to the start; run by hand on the
server (before the exam, or to redo a task), `--remove` afterwards. Passwords come from
`../exam-accounts.env` (outside the repo, never committed). Likes by the test
accounts are taken back from the posts' scores (scores are running totals).

Restoring a backup is described at the top of `scripts/backup.sh`. Backups
hold students' data: never commit them or put them in the repository.

The AI needs **Ollama running on the host** (`ollama serve` / tray app) with
the model from `LLM_MODEL` pulled (default `qwen3.5:4b`). The `ai_ml`
container reaches it at `host.docker.internal:11434`. Without Ollama the site
works; chat says "assistant unavailable" and new posts are held for review.

Tests:

```bash
# Go (vet + unit tests; moderation tests need a SEPARATE test database):
docker exec sdu_ai_helpdesk-db-1 createdb -U campus_forum campus_forum_test   # once
cd backend && docker build -q --target build -t sdu-backend-build . && \
  docker run --rm --network sdu_ai_helpdesk_default \
  -e TEST_DATABASE_URL="postgres://campus_forum:campus_forum@db:5432/campus_forum_test?sslmode=disable" \
  sdu-backend-build sh -c 'cd /src && go vet ./... && go test -count=1 ./...'
# Without TEST_DATABASE_URL the moderation tests are SKIPPED, not passed.

# ai_ml unit tests (no Ollama needed) and the moderation quality eval (needs Ollama):
docker compose run --rm ai_ml python -m unittest discover -s tests
docker compose run --rm ai_ml python scripts/eval_moderation.py            # eval/moderation_cases.jsonl
docker compose run --rm ai_ml python scripts/eval_moderation.py --cases eval/moderation_holdout.jsonl
```

Go is not installed on the dev machine — build/test it through Docker as
above. Docker Hub sometimes times out (`TLS handshake timeout`): just retry.

## How the main flows work

- **Auth.** JWT (7 days) in `localStorage` (`ai_helpdesk_token`), user cache in
  `ai_helpdesk_user`. Login is shared by all tabs of one origin; `AuthContext`
  follows changes from other tabs (`storage` event) and ignores late `/api/me`
  answers for a login that changed. A logged-out visitor sent to /login from
  a page (`ProtectedRoute`) gets back to it (path, query, #answer) after login
  or signup + code (`features/auth/returnTo.ts`, this tab only); a logout
  saves nothing. Every signed-in request also checks the account
  (`middleware.AuthChecked` + `CheckSession` in `handlers/auth.go`, one
  user lookup): a token issued before the last password change or reset
  (`users.password_changed_at`, `034_security.sql`) gets 401
  `{code: "session_ended"}`, a banned account 403 `{code: "banned"}` on
  every route (not only posting); the website then asks `/api/me` again and
  logs out (`SESSION_ENDED_EVENT` in `shared/api/client.ts`). A password
  change answers with a fresh `token` for the tab that made it and drops
  pending reset codes. To be logged in as two accounts at once
  use two origins (`localhost:3000` and `127.0.0.1:3000`) or incognito.
- **Emails** (codes, password reset, follower notices) are sent in the
  background (`sendEmail` in `handlers/auth.go`): the code is saved first,
  the page moves on at once, and each email has a 30 s limit
  (`mailer.go`). Result lines in `docker compose logs app`: `email "…" to
  a***@… sent in 2.1s` or `… failed after …`. The dev stub (no `SMTP_HOST`)
  stays in line and hands the code back as `dev_verification_code` /
  `dev_reset_code`, but only while `BASE_URL` is localhost/127.0.0.1
  (`devMail`); on any other address without SMTP nothing is sent or
  logged ("NOT sent: no SMTP_HOST"), so a server can't leak reset codes.
- **Moderation (asynchronous, Story 10).** `backend/internal/handlers/moderation_queue.go`:
  1. instant word filter (`ai_ml` `/moderate` with `mode: "fast"`, no LLM);
     obvious swearing → never published, `202` + notice, queued;
  2. otherwise published at once with `moderation_status = 'checking'`;
  3. a background goroutine runs the full check (word filter + LLM): allow →
     `ok`; review/block → `held` (hidden) + queue entry
     (`hidden_after_publish = true`);
  4. admin publishes (`ok`) or rejects (`rejected`) in `/admin`.
  Held/rejected posts are visible only to their author (banner "На проверке")
  and staff. Interrupted checks resume at startup. Staff posts are moderated too.
- **AI chat.** `POST /api/chat/ask` (auth + rate limit, one question in
  flight per user) → `ai_ml` `/generate-answer` → answer with `forum_answer`
  (from the FAQ knowledge base or the forum, below) and `ai_explanation`. Separate conversations
  (Story 11, `003_chat.sql`): `/chat` is a new chat; its first answered
  question creates the conversation (title = the question) and the page moves
  to `/chat/:id`. Rename/pin/delete in the list (`ConversationList`; a side
  panel on wide screens, a sheet on phones). Unpinned chats idle for
  `CHAT_RETENTION_DAYS` (30) are deleted hourly.
- **AI daily limit (sprint 7, `030_ai_usage.sql`, `handlers/chat_limit.go`).**
  A student gets `CHAT_DAILY_LIMIT` (30; 0 = off) AI chat answers per day,
  Almaty date (UTC+5): the AI's free quota is shared by everyone. Counted in
  `ai_usage` (user, day, questions), apart from the chat history, so deleting
  chats doesn't reset it: answered questions and stopped answers count; FAQ
  answers, failed questions and stored-text-only answers while the AI was
  down (reason `source_only_…`, `usedAI`) don't. Staff are never limited but are counted
  too (the admin dashboard sums the day). Over the limit `ChatAsk` /
  `ChatAskStream` answer 429 `{code: "daily_limit", limit, used, resets_at}`
  (the per-minute limiter's 429 has no code); `/api/chat/status` and every
  answer carry `daily_left`. `ChatPage` shows "N AI questions left today" at
  5 or fewer and `DailyLimitNotice` (FAQ buttons and "Ask on the forum" stay)
  at 0 with the reset time (`features/chat/dailyReset.ts`: both chats ask
  `/api/chat/status` again just after Almaty midnight and when the tab is
  shown again, so no reload is needed); the corner chat (`MascotAssistant`)
  shows the same line, and at 0 a
  short notice with FAQ / Forum links instead of its box (Barys sleeps,
  "Resting until midnight"); streamed errors keep their JSON body
  (`HttpStatusError.data`).
- **Streaming answers + stop.** The website uses `POST /api/chat/ask/stream`
  (`ChatAskStream`, NDJSON lines: `conversation` → `delta`… / `reset` →
  `done`; `error` only after text was sent; earlier problems are plain HTTP
  errors). The backend proxies `ai_ml` `POST /generate-answer/stream`, which
  streams Ollama tokens (`stream: true`) and extracts the JSON `"answer"`
  string as it grows (`AnswerTextStream`); an invalid reply sends `reset` and
  is retried. Gemini streams too (`OpenAICompatClient.chat_json_stream`,
  Server-Sent Events; retry and fallback model only before the first piece),
  but sends a whole answer in ~0.5 s, so the website's `StreamingBubble`
  types it out (at most ~350 letters/s, the rest at a steady pace once the
  answer is complete) and the page waits for it (`waitForTyping`, max 5 s,
  Stop or reduced motion = at once) before showing the finished answer.
  A new chat is created with the first text. Stop = the browser
  aborts the fetch → Go cancels the ML request → `ai_ml` closes the Ollama
  connection (generation stops) and the backend saves the text so far with
  basis `stopped`. nginx buffering is off via `X-Accel-Buffering: no`.
  `/api/chat/ask` (non-streamed) still exists.
- **Bot answers from the forum (Stories 8-9, `011_forum_answers.sql`,
  `store/forum_answers.go`, `ai_ml/kb/forum.py`).** With every question the
  backend sends `forum` = up to 200 published questions with their best
  answer (accepted, else most-liked with ≥ 1 like, or by staff; `ok` posts
  only). `ai_ml` ranks them (title + start of the text) by meaning (E5, vectors cached in memory,
  `KB_FORUM_FLOOR` 0.75, top `KB_FORUM_TOP_K` 2) next to the FAQ candidates;
  if the model picks one, `source_type: "forum"` + `source.thread_id`. The
  chat shows "Ответ сообщества" + "Открыть обсуждение" (saved as
  `chat_messages.source_type` / `source_thread_id`) with trust badges:
  accepted, by staff, likes (`source_accepted/likes/staff`,
  `013_chat_trust_share.sql`). The answer/reply used travels as
  `comment_id` (`source_comment_id`, `017_chat_source_comment.sql`), so
  "Открыть обсуждение" opens `/forum/<id>#answer-<comment>` and it blinks.
- **Copy and share a chat.** A copy button under each answer
  (`shared/lib/clipboard.ts`). Chat list ⋯ → "Поделиться" creates a
  read-only link `/shared/<token>` (`chat_conversations.share_token`;
  `POST/DELETE /api/chat/conversations/{id}/share`, public
  `GET /api/shared-chats/{token}` without user ids or ratings;
  `SharedChatPage`, no login). Shared chats are not auto-deleted; turning
  the link off makes the old link 404.
- **Suggested next questions (`012_chat_followups.sql`).** The model returns
  `followups` (2-3 short questions in the answer's language) in the same JSON
  as the answer; `clean_followups` drops repeats and wrong alphabets, and a
  reply cut off inside them still keeps the answer (`salvage`;
  `LLM_NUM_PREDICT` is 450 for the extra room). Saved in
  `chat_messages.followups`; shown as buttons under the latest answer only
  (`FollowupQuestions` in `ChatPage`), one tap asks it.
- **Answers in another language than the source (`features/chat/answerLanguage.ts`).**
  Many knowledge-base entries exist in one language only; the search finds
  them from any language and the AI explains them in the student's. When the
  quoted source and the explanation are in different languages (by their
  letters), the chat shows the explanation as the answer and folds the
  original under "Source in the knowledge base (Русский)"; copy takes the
  explanation only. Same language: words are compared by their first 5
  letters (Kazakh/Russian endings change when retold). The explanation only
  restates the source (≥ 70% of its words, at most 1.6× longer:
  `explanationRestatesSource`) = the source is shown once, without the "AI
  explanation" block, and copy takes the source; it retells the source
  (≥ 40%: paraphrases, often with one extra detail, measured on 238 stored
  answers) = shown like another language, the explanation with the source
  folded under "Source in the knowledge base" (`foldedSource`); below that
  both are shown.
- **Follow-up questions.** `ChatAsk` sends the chat's last 6 messages as
  `history` to `/generate-answer`. `ai_ml` (`kb/generation.py`) searches the
  knowledge base with the question alone and with the previous question
  attached, and the prompt gets CONVERSATION SO FAR + PREVIOUS STUDENT
  QUESTION ("А сколько это стоит?" after a dorm question → the dorm price).
  The first question of a chat gets `NO_HISTORY_NOTE` instead: a question that
  points back to something never named ("why do we need that?") is answered
  with "what do you mean?", not guessed (only there: in the system prompt the
  model also refused real follow-ups). A streamed FAQ answer sends only
  `done`, which carries the conversation: `askChatStream` reports it then, or
  the corner chat forgot the chat and its next question lost the context.
- **👍/👎 and AI insights (`006_chat_feedback.sql`).** Answers carry
  `message_id`; `PUT /api/chat/messages/{id}/rating` (1/-1/0). Under each
  answer: 👍/👎 and "ask on the forum" (prominent when the AI had no answer
  or got 👎). Admin panel → "AI chat" (`/admin?section=chat`,
  `GET /api/admin/chat-insights?kind=disliked|unanswered|frequent`, no
  student names): "Make it an FAQ" opens the FAQ editor prefilled.
- **Admin dashboard (sprint 7, story 19; `handlers/dashboard.go`,
  `store/dashboard.go`, `features/admin/`).** The admin panel opens on it
  (`/admin`, tab "Dashboard"; the sidebar link goes to `?section=moderation`
  while posts wait). `GET /api/admin/dashboard?days=7|30|90` (staff): totals
  for the period (chat questions, AI answers counted from `chat_messages`
  like the chart, incl. today, FAQ answers, no answer (outages are basis
  `unavailable`, not counted), 👍/👎, active/new/all students, new forum questions and
  answers, open forum questions all time, new reviews), the chat per Almaty
  day (answered by AI / FAQ / none, zeros included), top questions (same
  wording: `normalizedQuestion`; FAQ-answered left out), the latest
  unanswered (`ChatInsights`), courses asked about (`chat_messages.courses`)
  and the newest open forum questions, the latest 👎 answers, the same totals
  for the period just before (`previous`: "↑ 35% vs the previous 7 days"
  under the tiles) and today's AI calls against `AI_DAILY_QUOTA` (0 = counts
  only; the server's Gemini free tier ≈ 1000). Every call to the AI is
  counted in `ai_calls` (day, kind: chat answers in `countAIQuestion`, full
  moderation checks except the word-filter-only block, review summaries;
  `countAICall`). No student names. "Make it an FAQ" as
  in "AI chat"; the open-questions tile links to `/forum?sort=unanswered`.
  The chart's colours are `--color-chart-ai/faq/none` (light and dark steps,
  checked with the dataviz validator). Grouping questions by meaning with E5
  was measured and rejected: it rates different questions on one topic
  higher than one question in two languages.
- **Liking a question** (`useLikeQuestion`, `POST /api/threads/{id}/vote`,
  toggles): a like button under a published question, like answers have. Its
  score orders the forum's "Top" and is the "^ N" in the lists (before
  2026-12-03 there was no button, so both were frozen at old votes). Which
  questions you liked is kept in the browser with the answer likes (`q:<id>`).
  The forum list cards (`ThreadCard`) have an action row as in Threads or
  Reddit: like and share right in the list (the title's link `::after` covers
  the card, the buttons sit above it at `z-[1]`: no buttons inside a link).
  `ShareButton`: on phones (`pointer: coarse`) the system share sheet, else
  the link is copied; questions, answers and replies (`#answer-<id>`, which
  scrolls there and blinks) have it.
- **Saved questions (`015_saved_restrict.sql`, `saved_threads`).** "Save"
  next to "Follow" under the question (`PUT/DELETE /api/threads/{id}/save`; the
  question page gets `saved`); your own profile has a "Сохранённые" tab
  (`GET /api/me/saved`), visible only to you.
- **Mute and ban (staff, `015_saved_restrict.sql`).** On a student's
  profile (`RestrictionPanel`) or admin panel → "Ограничения"
  (`/admin?section=restrictions`): mute = can read and use the AI chat but
  can't post/edit/upload; ban = can't log in or use the site. Each has a
  required reason and an end (1/3/7/30 days or none:
  `users.mute_until`/`ban_until` NULL), ends on its own
  (`User.Muted/Banned(now)`), and staff can't be restricted
  (`/api/admin/users/{id}/restriction`, `/api/admin/restrictions`). Refusals
  are 403 `{code: "muted"|"banned", until, reason}` (`requireCanPost`);
  `/api/me` refuses a banned account, so the website logs out and the login
  page shows the reason (`features/moderation/restrictions.ts`); a muted
  student sees it above the forms (`MutedNotice`, `user.mute`).
- **Follow a question.** "Следить" on the question page
  (`POST/DELETE /api/threads/{id}/subscribe`); followers get a notification
  for each new answer (asking or answering follows automatically).
- **FAQ (Story 12, `004_faq.sql`).** Each entry has KZ/RU/EN texts
  (`question`/`answer` = English, `_kz`/`_ru` next to them), a category and
  `pinned` = shown as a chat button. Buttons call `POST /api/chat/faq`: the
  answer comes from the table at once (no LLM, works with Ollama off) and is
  saved in the conversation with `basis: "faq"`; a typed question equal to an
  FAQ question is answered the same way. Admins edit, order and pin entries
  in `/admin?section=faq` (`FaqEditor`); the editor requires all three
  languages.
  Students: the home page has a short card (`FaqShortcut`: search box →
  `/faq?q=`, the first 3 questions, pinned first, linking to
  `/faq#faq-<id>`), under "Ask anything" on phones and atop the side column
  on computers. `/faq` (`FaqPanel`) has search (`?q=`, word starts, all three
  languages), category chips (`?cat=`), "Copy link" per answer, and a link
  to one answer opens it, scrolls there and blinks; no match offers the AI
  chat and the forum with the same text.
- **Forum extras.** Search box and tag filter on `/forum` live in the URL
  (`?q=` → `/api/search`; `?tags=dorm,food` → `/api/feed?tags=…` = questions
  with any of them, works with every sort; old `?tag=` links still work;
  chips ordered by `/api/tags/trending`). Tags are chosen (`TagPicker` in `TagInput.tsx`,
  max 5) from a fixed list: `store.ForumTags` in `store/tags.go` and
  `FORUM_TAGS` in `features/forum/tags.ts` must match; labels are the
  `tag*` translation keys. The backend drops unlisted tags; `010_tags.sql`
  mapped the old free-typed tags. Authors edit/delete their own question or answer from
  the "⋯" menu (`PostMenu`, `features/forum/postActions.ts`); admins may
  delete any post. Edits are moderated again: `409` = held post, `422` =
  edit breaks the rules. Editing a question sends its tags too (the backend
  replaces them).
- **Replies to answers** (one level, `comments.parent_comment_id`).
  "Ответить" under an answer or a reply opens a small `ReplyForm`
  (`replyTo`) under that answer, starting with @author; a reply to a reply
  is stored under the same answer (`CreateComment` flattens it). Replies are
  not counted as answers (answer count, unanswered filter, no +1), but a
  correct reply under a wrong answer can still win: replies can be liked and
  marked as the solution (its answer goes on top, the reply is marked), and
  the chat bot uses a reply that is accepted or has ≥ 1 like. The answer's author gets
  `reply_to_comment` and no extra mention notice; a follower who is
  @mentioned gets only `mention`.
- **Edited posts (`014_edits.sql`, `store/edits.go`).** A change of a
  question's title/text or an answer's text sets `edited_at` (tags alone
  don't) and keeps the replaced version in `post_revisions`. Everyone sees
  "· изменено <time>" (`EditedMark`); the earlier versions
  (`GET /api/threads|comments/{id}/revisions`) only the author and staff — an
  edit may have removed something on purpose. A solution edited after
  `threads.accepted_at` shows "Изменено после того, как ответ отметили
  решением".
- **@mentions** (no other formatting: posts are plain text). Questions and
  answers are typed in `PostEditor`: "@" + letters suggests people
  (`GET /api/users/search?q=`); the box shows "@Name", and the saved text
  has `@[Name](u<id>)` (the editor keeps name → id and converts both ways;
  changing a picked name's letters turns it back into plain text).
  `shared/ui/RichText` shows mentions as profile links (React elements,
  never HTML); previews use `plainText`. `store/mentions.go` sends a
  `mention` notification from the store's create/update functions (also when
  a held post is approved; on edit only to newly mentioned people; max 10;
  never yourself). Notification types are listed in the CHECK in
  `001_init.sql` — it is re-created on every start, so widen it there.
- **Search** (`backend/internal/store/search.go`, indexes in `005_search.sql`):
  every typed word is a prefix ("cante" → canteen) over title, text, visible
  answers and tags, plus a trigram near-match on title and text for typos and
  word forms ("kanteen", "столовую"). Results carry `search_match`
  (title/body/answer/tag/similar), ranked in that order. The website marks
  matching words (`shared/lib/highlight.tsx`), shows matching FAQ entries
  above the results, and offers "ask the AI / ask on the forum" with the
  search text.
- **Search everywhere (Ctrl+K / ⌘K, `features/search/`).** A keyboard
  shortcut only: a search box in the header (computers) and a magnifier
  (phones) were tried and removed as out of place; every page keeps its own
  search. `GlobalSearch` (in `AppShell`) listens for the shortcut and loads
  `SearchDialog` on the first opening (its code carries the places list).
  One box for forum questions (`useThreadSearch` → `/api/search`), FAQ
  (`faqMatches`, every language), places and room codes (`searchPlaces` +
  `pointPlaces`, `parseRoomCode`) and courses (`/api/courses?q=`), at most 3
  per group plus "All results" (`/forum?q=`, `/faq?q=`, `/navigation?q=`). A room code
  puts places first, a course code courses first, otherwise FAQ, forum,
  places, courses. ↑/↓ + Enter; "Ask the AI" /
  "Ask on the forum" at the bottom carry the text (short labels on phones).
- **Forum: similar, solved, unanswered, reports (`007_forum_extras.sql`,
  `store/forum_extras.go`).** The new-question dialog shows "maybe this was
  already asked" from `GET /api/threads/similar?q=` (topic words of the
  title, filler/question words dropped, 5-letter prefixes, ≥ half must
  match). The question's author marks one answer as the solution
  (`POST /api/threads/{id}/accept {comment_id|null}`; `accepted_comment_id`
  on threads, only while that answer is visible) → shown first + "Решено" in
  lists. `/api/feed?sort=unanswered` = no visible answers. "Пожаловаться" in
  the ⋯ menu (one open report per student and post); admin panel →
  "Жалобы" (keep = resolve; deleting a post closes all its reports).
- **Reputation and top helpers (`008_reputation.sql`, `store/reputation.go`).**
  Points are counted from existing data, visible posts only: +10 per answer
  marked as the solution (not on your own question; `threads.accepted_at`
  dates it), +2 per like on an answer from someone else, +1 per answer.
  Levels by all-time points: newcomer 0, helper 10, expert 50, master 150
  (`LevelFor`; same thresholds in `features/reputation/api.ts`). Badges next
  to names on the question page (`GET /api/threads/{id}` → `reputation`;
  newcomers get none), "Моя репутация" in Settings (`/api/me/reputation`),
  "Лучшие помощники" on the home page (`/api/leaderboard?period=week|month|all`).
- **Photos on questions.** Up to 10 per question (PNG/JPG/GIF/WEBP, 5 MB,
  type sniffed by the backend). The browser shrinks photos first
  (`shared/lib/image.ts`: longest side 1600 px, JPEG, metadata dropped; GIFs
  untouched), so originals up to 30 MB are fine. They are uploaded after the question is created
  (`POST /api/threads/{id}/attachments`), removed with
  `DELETE /api/attachments/{id}` (author or admin; the file is deleted too).
  Gallery + full-size viewer on the question page (`Photos.tsx`); in edit
  mode photos are added/removed at once. `/uploads/` serves files only, no
  directory listings. Lists (feed, search, profile) carry `photo_count` and
  `preview_photos` (first 3 URLs, from `threadSelect`); `ThreadCard` shows
  them (one photo wide, more as squares with "+N").
- **Avatars and profiles (`009_profiles.sql`).** `users.avatar` = "" (initials),
  a preset id ("avatar3") or an uploaded photo URL (`/uploads/avatars/<id>/…`;
  the browser shrinks it to 512 px). `PUT /api/me/avatar {avatar}` (preset or
  ""), `POST /api/me/avatar` (photo; the old photo file is deleted). Posts,
  top helpers and profiles carry `author_avatar`/`avatar`; `UserAvatar`
  shows it (for yourself: your own account). Avatars that used to live only
  in the browser are moved to the account once (`useMoveLegacyAvatar`).
  Public profile `/users/:id` (`ProfilePage`): `GET /api/users/{id}` (no
  email; level, points, staff flag, question count), its answers
  (`/comments`, with `is_solution`) and questions. Names/avatars on the
  question page, answers, top helpers and the header avatar link to it.
- **Photos in answers.** `attachments.comment_id` (NULL = question photo).
  Up to 4 per answer: `POST /api/comments/{id}/attachments`; delete with
  `DELETE /api/attachments/{id}` (the answer's author). Shown under the
  answer; added in the reply form and edited like question photos
  (`PhotoEditor`, `PhotoPicker max`).
- **Notifications.** Types: new answer (followers), reply, mention, your
  answer liked (`answer_liked`; taking the like back removes the unread
  notice) or marked as the solution (`answer_accepted`); never for your own
  action. **Live:** a trigger (`016_notification_events.sql`) sends
  `pg_notify('notification_events', {user_id, thread_id})` on every
  notification insert/update/delete; the backend listens
  (`ListenNotificationEvents`, reconnects) and an in-memory hub
  (`internal/events`) passes it to that user's open pages over
  `GET /api/notifications/stream` (Server-Sent Events, 25 s keep-alive, no
  write deadline). `useLiveNotifications` (fetch with the token; visible
  tabs only, browsers allow few connections per site) reloads the bell and
  that question within ~0.5 s; polling stays as a fallback (30 s, 120 s
  while live). **The same stream carries site changes** (`033_content_events.sql`:
  triggers on threads, comments (incl. likes via `score`), course_reviews,
  moderation_queue, reports, review_reports, location_reports, faqs, and a
  user's mute/ban → `pg_notify('content_events', {kind, id})`, no text). The
  hub gathers them for 0.5 s and sends `{type:"changes", changes:[…]}` to
  every open page (a mute/ban only to that user, who re-checks `/api/me`);
  `keysFor` in `features/notifications/api.ts` maps each kind to the queries
  to reload (only ones on screen refetch). Measured: another user's new
  question, answer, like, FAQ edit or queue entry shows in ~0.9 s. The timed
  refreshes stay as a fallback. A new table students see live: add a trigger
  and a kind there. The header bell (`NotificationBell`) lists
  `/api/notifications` when opened; a click marks it read and opens
  `/forum/<id>#answer-<comment>` (or `#question`), where
  `HighlightFromAddress` scrolls to that post and `flash()` makes it blink 3 times. Notifications about posts the moderation hid are not shown
  (`notificationVisible` in `postgres.go`) until a moderator publishes them.
- **Campus navigation (Sprint 5, `/navigation`, `MapsPage`).** Places live in
  `features/locations/places.ts` for now (blocks A–I, lecture halls "bochkas",
  canteen, medical point, services; three languages). A room code like `F205`
  is decoded (block · floor · room); `D117` etc. open the bochka they belong to.
  Layout (2026-12-04, "map on top", chosen from mockups): a compact search
  card (on phones no title, subtitle or "Try:" line; categories in one line
  that scrolls sideways), the map right under it, then either the picked
  place's card (`PlaceDetails`: icon coloured by kind `KIND_TONE`, × closes
  it, a "Entrance C → place" bar, the description with "Start from here" and
  "Share" links, then tabs Route / Photos · N / 3D · N (`CardTab`: each shows
  only its part, the steps with "Show on the map", the gallery, or "Open 3D
  tour" + every view; reset to the first tab when the place changes; one
  tab = no tab row), and a small "Something wrong here? Report a mistake"
  link) or, with nothing picked, tiles 2 per row: popular places,
  or a category's places. The Ask-AI button is on computers only; on phones
  the corner Barys is the way to ask. It opens Barys's corner chat as a new
  chat with "Where is " typed in, the cursor after it (the "not found"
  card's Ask-AI adds the search text: the map had no answer)
  (`openAssistant(draft)` in `MascotAssistant`, a window event; returns false
  when Barys is hidden or on /chat, then the chat page opens instead).
  One map at the top ("Campus map", `CampusMap`, see "One campus map" below)
  shows clickable places (a card on the map; × closes only the card, "Clear
  route" clears the pick) and a route from Entrance C, G or I along walkable
  space only (`routePoints` in `campusShapes.ts`):
  the hall just below the wings (`HALL_Y`; the wings' bottom strip is rooms),
  each wing entered through its passage between its two stairwells
  (`WING_DOOR_X`), B and A through the atrium's north glass door; the hall
  continues into the big hall under H and I, whose east wall has Entrance I. The map
  sits above the details card so picking a place never moves it. "Report a mistake" on a place
  → `POST /api/location-reports` (one open report per student and place);
  admin panel → "Map reports" (`/admin?section=map-reports`) marks them
  fixed / rejected (`018_location_reports.sql`, `handlers/location_reports.go`).
- **Route from a room or place (`?from=F205`).** "Start from" sits under
  the Maps search box (the search is "to"): `StartField` = Entrances C/G/I or
  any room/place (room code or place search). The start is kept in the URL
  `from` param, so it stays while you pick other places. On floor 1 the route
  is `routeBetween` in `campusShapes.ts`: out of the start to the walkway
  (`legFromHall`, the same walks `routePoints` takes without the entrance
  part), along it, into the target; A/B/C share the atrium part, which is
  walked once; same block = no line. Its ends are tagged on the map
  (`RouteTag` in `CampusLayer`: start under its point, end above it; "↓" /
  "↑ 3A" when that end is an elevator). Starting upstairs in a wing: the map
  opens on the start's floor with the walk to the wing's elevator
  (`corridorPath`), the floor-1 route begins at that elevator; both upstairs
  in one wing = just the elevator. A start not on the scheme (outside the
  main building) falls back to the entrance with a note. `FloorPlan` takes
  `paths` (several walks per floor). The steps under the map carry their
  floor: when they span several floors each is a button with a floor chip
  ("Floor 3A") that shows that floor (`showFloor` on `CampusMap`, scrolling
  the map into view on phones), and the floor on screen (`onFloorChange`)
  highlights its steps.
  "Start from here" (on the place card and the map's card) makes that place
  the start, clears the destination and focuses the search; the start is
  remembered for the browser session (`ai_helpdesk_map_from` in
  `safeSession`, restored when /navigation opens without `from`; × forgets
  it), and Barys names it ("From F205 to I310, floor 3A!").
- **Link previews (`handlers/preview.go`).** Telegram, WhatsApp and other
  link-preview bots don't run JS, so nginx sends their page requests (by
  User-Agent, `map $link_preview_bot`; real files like `/og-image.png`
  excluded) to `GET /api/preview/<path>`: a small page with og:/twitter: tags.
  Question = title, text start, first question photo (only `ok` posts, never
  held/checking); shared chat = title + first answer; course = code, name,
  ECTS; profile = name only; anything else = the site's card
  (`public/og-image.png`, 1200×630). Image links use `BASE_URL`
  (`PUBLIC_URL`), so set it on the server. `index.html` has default tags too.
- **Floor plans and the map editor (`019_map_points.sql`, `store/map_points.go`,
  `handlers/map_points.go`, `features/locations/mapPoints.ts`).** Rooms,
  stairs, toilets, entrances and services are points on the floor-plan images
  (`public/maps/floor1.png` … `floor4.png`; floor1's palette was darkened so
  pale lines read well; floors 2-4 are the user's redrawn plans of
  2026-11-18, same size and pixel-aligned with the old ones, recoloured from
  navy to floor 1's near-black ink). Floors are `1`,
  `2`, `3` (every 3rd-floor room) and `4` (the right part of each wing, rooms
  4xx): floor4.png itself shows that part dark and the rest faded. History: the old "3" became "4"
  (`024_floor4.sql`, runs only while "3B" rows exist), then "3B" became "3"
  (`025_floor3.sql`). `x`, `y` are pixels of the image (never resize or crop the
  images, or every point shifts). The table is filled once from
  `migrations/map_points_seed.json` while it is empty (519 points with their
  3D tour links: the dev database as of 2026-11-19, elevators and named
  stairs included; existing databases are not re-seeded; refresh it from the
  dev database after big map edits, one point per line, by floor, x, y). `GET /api/map/points` for everyone signed in;
  `POST/PUT/DELETE /api/admin/map/points[/{id}]` for staff (one point per room
  code, any letter case). The Maps page's map pins the place on its floor
  (`CampusMap`; matched by room code or the point's `place` = a `places.ts`
  code; a room not on the plan yet marks its block).
  Admin panel → "Map editor" (`/admin?section=map-editor`, `MapEditorSection`):
  click to edit, drag to move (saved on drop), add, delete, find by code;
  open "Report a mistake" reports are red rings on their points, with Show /
  Mark fixed / Reject. Students refetch the points on every visit.
  Point names are one language (as entered).
- **One campus map (`CampusMap`, `CampusLayer`, `campusShapes.ts`).** The
  Maps page has one map at the top: the real floor plans (`FloorPlan`: zoom,
  drag, floor tabs 1/2/3/4). On floor 1 a campus layer is drawn inside it
  through FloorPlan's `layer` prop: block tints and coloured letters, lecture
  halls, canteen, medical point, the found place outlined, entrances and the
  walking route. These shapes and the walkways are traced in "scheme units"
  (`campusShapes.ts`; plan pixel = `PLAN_SCALE` × unit + (−0.6, 2), i.e.
  `UNIT_TO_PLAN` / `planToUnit`); line widths and letters are scaled by the
  zoom so they keep one size on screen. Clicking a block, hall, the canteen or
  the medical point picks it (`placeAtPlan` via `onPlanClick`; a letter counts
  as its block; pins win). A place on an upper floor opens on floor 1 (the way
  in) with a "Floor N: where it is" button; "Way in: floor 1" goes back. The
  "Blocks" toggle (`ai_helpdesk_map_blocks`) hides the layer. Dark theme:
  the plan picture goes through an SVG colour matrix (navy paper, light
  lines; `FloorPlan`) and the fade around a found place uses
  `--color-surface`, not white. Barys' "This way" stands in the bottom
  corner the route leaves from, so he always points into the map. Floors 2–4 get
  only the blocks (tints, letters, clickable, so a block's card and photos
  open from any floor; `CampusLayer upper`), moved onto their drawing with
  `FLOOR1_TO_UPPER` (clicks back with `upperToFloor1`, `placeAtPlan(…, true)`
  = blocks only); a block picked upstairs stays on that floor and opens that
  floor's own place, `BLOCK_F_2` … (`BLOCK_FLOORS` / `blockOnFloor` /
  `placeByCode` in `places.ts`: not in `PLACES`, so not listed, searched or
  given to the AI), with its own photo gallery; floor 1 is `BLOCK_F`. Floors:
  D–I 1–4, A–C 1–3 (`floorsOfBlock`). A block's card has a floor switch
  (`onPlace` on `PlaceDetails`) that opens that floor's place, and a block's
  upper floor opens the map on that floor (`blockUpstairs` in `CampusMap`). The
  editor's photo place list (`PLACES_WITH_FLOORS`) and bulk upload
  (`BLOCK_F_2.jpg`, `BLOCK_F_2-2.jpg`) take them too. "Nearest toilet /
  stairs" and tapping pins work on every floor. Phones: the map is taller (60vh)
  and opens on the plan's full height around the middle of the building (the
  fit button shows all); pinch, double-tap and trackpad pinch zoom; while
  zoomed out (`DECLUTTER_K`) the students' map draws only the place, marked
  pins and entrances (several pins of one place: no room names, the place's
  tag names it); pin names never overlap (`nameSpot` in `FloorPlan`: above
  the pin, else below, else left out); a full-screen button (portalled to `<body>`); the
  legend folds (its marks are drawn as on the map, `Swatch`: the route,
  rooms and halls share orange and entrances and medical red, the shape
  tells them apart; the how-to-move line under it depends on the pointer:
  two fingers on touch screens); the "zoom in to see rooms" note hides while
  Barys shows the way (`noZoomHint`, same corner); Barys waits while the plan or the pins load. The upstairs part of the
  route is the elevator → room walk (see split-level wings).
- **Map extras (`020_map_extras.sql`).** Students: tapping a pin opens what it
  stands for with its full card (photos, 3D tour, link; `openPoint` in
  `MapsPage`: linked place → room code → `PT_<id>`), staying on the tapped
  floor; toilets, stairs and codeless entrances are just named under the map;
  the card's 3D tour buttons open the official tour (`tours.ts`) in a
  full-screen frame over the page (`TourViewer`; view tabs, "open in a new
  tab", Esc/× close; vrmir3d allows framing — if it ever starts sending
  `X-Frame-Options`, go back to plain links). Admins attach more views to
  any point in the editor ("3D tour": link + optional label, max 10;
  `map_points.tours` JSONB, `026_map_tours.sql`); the server accepts only
  `https://vrmir3d.com/SDU_University_VR/…` (they open in a frame), and the
  card lists `tours.ts` views first, then those of its points; "Nearest toilet / stairs" (closest point of that type on the floor),
  "Share" (copies the link on computers) to a room or place, and in "Report a mistake" an optional tap
  on the plan = the right spot (`location_reports.suggested_floor/x/y`,
  `suggested` in the API). Editor: a new point can be dragged before it is
  saved; after saving, "add next" offers the next code (F201 → F202); arrow
  keys nudge the selected point (Shift = 10 px, saved after 0.5 s); Esc stops
  adding; in add mode a click on an existing point places the new one there
  (never selects/renames the old one); "Apply spot" moves the point to the
  student's spot (or creates it) and marks the report fixed. Every create /
  update / delete is logged in `map_point_changes` (before/after JSON;
  `GET /api/admin/map/changes`) and "Recent changes" can undo any entry.
  Admin tabs "Map reports" / "Map editor" show the open report count.
- **Place photos (`021_location_photos.sql`, `store/location_photos.go`,
  `handlers/location_photos.go`, `features/locations/photos.ts`).** A gallery
  per place code (a `places.ts` code, a room code, or `PT_<point id>`):
  `location_photos` (file under `/uploads/places/`, caption, `sort_order`,
  `uploaded_by`, `status` pending/approved, `report_id`). The place card
  shows it above the 3D tour (`PlacePhotos`, the forum's `PhotoGallery` +
  full-size `Lightbox`, captions); `GET /api/map/photos?codes=A,B` (approved
  only, max 10 codes). Which code a point's/card's photos live under is one
  rule in `photoCodesOf` / `photoCodesOfPoint` (linked place → place the
  room opens → room code → `PT_<id>`); keep the editor and the Maps page on
  it. Map editor (`PhotoManager`): upload (shrunk in the browser like forum
  photos), caption, reorder, delete for the selected point, or a place picked
  from the list when no point is selected; max 12 per code
  (`POST /api/admin/map/photos`, `PATCH|DELETE …/{id}`, `PUT …/order` with
  every photo of the code). "Report a mistake" takes one optional photo
  (`POST /api/location-reports/{id}/photo`, the reporter, open report, not
  muted), shown to admins on the report (`ReportPhoto`): "Add to gallery"
  (`POST /api/admin/map/photos/{id}/approve`) or remove; rejecting the
  report deletes a photo still pending.
  Any student may also send photos from a place card ("Add photos of this
  place": photos wait as previews until "Send", then go one by one; `POST /api/location-photos`,
  pending, up to `store.MaxSuggestionsPerPlace` (5) per student and place,
  max 20 waiting, not muted); admins see them in the editor under "Photos from
  students" (`GET /api/admin/map/photos/suggestions`) and approve/delete
  them the same way. Bulk upload (editor → "Bulk upload", `PhotoBulk.tsx`):
  photos named by room or place code (`F205.jpg`, `F205-2.jpg`,
  `RED_CANTEEN.jpg`; `bulkPhotoTarget`) go to that code's gallery one by one;
  files without a code are listed and skipped.
- **Maps search (`placeSearch.ts`, `pointPlaces.ts`).** Like the forum's:
  every typed word must match a word start; typos (1 slip in 4+ letters, 2 in
  8+, letter swaps), Russian/Kazakh endings and dashed words ("wifi") match;
  filler words ("where", "где", "қайда") are ignored; names rank above
  aliases above descriptions. Map points that aren't rooms or linked to a
  built-in place (advising desk, cloakroom, labs, Senate Hall…) are places
  too (`PT_<id>`, their pin on the floor plan; reports about them sit on that
  point in the editor). Their category chip comes from the point type
  (`kindOf` in `pointPlaces.ts`): "other" with 3D tour links = the "3D tour"
  chip (or Study when its name says "study area"), a shop is Food only when
  it sells food (minimarket), else Services. "Study" is only places anyone
  can sit and study (the library, study areas); rooms, lecture halls and labs
  are kind "room": no chip, found by search and on the map.
  Choosing a chip (nothing picked) marks all its places' pins on the map
  (`marked` on `CampusMap`: rings + names, other pins faded, framed; a floor
  without any switches to the floor with the most; tabs show counts).
  Suggestions under the box while typing (↑/↓, Enter,
  Esc); a category chip clears the search text.
- **Split-level wings.** Students say floors 1, 2, 3A, 3B, 4: 3A is the
  right part of a wing (rooms x06 and up on floor 3, F306–F312), 3B the left
  part (F301–F305), 4 the right part only (`levelOf` in `mapPoints.ts`; the
  texts, floor chip and Barys use it). Every 3xx room is on the 3 plan,
  every 4xx room on the 4 plan (`floorOfRoom`). Each wing has an elevator
  on floors 1–4 (map points, type `elevator`; floors 2–4 at the same pixels,
  floor 1's plan is a different drawing): for an upstairs room in a wing the
  floor-1 route ends at the wing's elevator (`nearWing` in `CampusMap`) and
  the elevator is marked on floor 1 and on the room's floor, with the wing's
  end stairs; on the room's floor a dashed walk goes from the elevator to the
  room (`corridorPath` in `upstairs.ts`). The middle of each wing is a void
  (open to the floors below): the walk uses the corridor on its left or right
  side (offsets measured on the plans, `CORRIDOR`): straight out of the
  elevator to the room's side: 3A and 4 = right (floor 4's rooms 401–407 are
  all on the right), 3B = left, floor 2 by number (01–05 left) (`levelSide`). A
  room not beside the corridor (the strip under a wing, the hall below I,
  floor 2's x12 off to the side) gets no line (`corridorPath` returns null),
  never one through walls. Stairs naming (map points, type `stairs`): no name = goes to
  every floor (the stairs at the far end of each wing); others name their
  floors, lowest first: "Stairs 1-2", "Stairs 2-3A-3B" (near the wing
  entrance), "Stairs 3B-4", "Stairs 1-2-3", and a point on each floor they
  reach. The route steps list which stairs get to the room's floor.
- **The AI knows where places are.** `ai_ml/data/raw/faq.csv` has `LOC_*`
  rows (a "Where is …?" Q&A per place in en/ru/kk, short everyday questions,
  the room code rule with floors 3A/3B, how to get upstairs: elevators and
  stairs) generated from `places.ts` by
  `node scripts/location-faq.mjs` (it replaces only the LOC_* rows; RULE_* and
  the rest stay). After changing a place's location: run it,
  rebuild the index with the real folder mounted
  (`docker compose run --rm -v "<repo>/ai_ml/data:/app/data" ai_ml python -m kb.cli index`;
  the image carries its own copy of `data/`) and `docker compose up -d --build ai_ml`.
- **The AI knows SDU rules.** `RULE_*` rows in `ai_ml/data/raw/faq.csv` (en/ru/kk,
  status verified, each answer ending with its source document, e.g. ДП-SDU-34)
  are written by `ai_ml/scripts/sdu_rules.py` from the official PDFs on
  my.sdu.edu.kz → Rules, the portal's Transcript grading notes and Online
  Services page, and the Student Handbook (2021; facts that may have changed
  say so, no staff names): grading scale and GPA formula, ordering
  certificates and their times, attendance, credits, dorm, payments, the
  psychologist, campus security, transport; academic leave and breaks, Turnitin/plagiarism and the
  AW grade, Moodle, academic mobility, disability adjustments, discrimination
  complaints, vacant grants, foreign students (registration, visa, IIN,
  nostrification). Facts only from the PDFs; common other wordings are extra
  rows (`VARIANTS`). After editing: run the script, rebuild the index (as
  above) and the ai_ml image. Many PDFs (academic integrity, assessment, exam
  rules, scholarships, tuition) failed to download from files.sdu.edu.kz
  (timeouts) and are not in yet. An older student row (R144_Q05) says
  "usually GPA 3.0+" for exchange; the official minimum is 2.75.
- **"Show on map" in the AI chat (`features/locations/mapLinks.ts`, `MapLinks`).**
  Under an answer, buttons for room codes in the question (F205, "F 205")
  and, when the question asks where something is ("where", "где", "қайда"…),
  places by name or alias (one place per alias word; Bochka A–D by letter).
  Matched in the browser; the model is not involved. General words that
  several places deal with ("documents": SSC and the copy centre) are in
  `GENERAL_ALIASES` and count only when nothing more specific matched
  ("where can I print documents?" = `COPY_CENTRE`, linked to its map point
  through the point's place). Multi-word aliases match word forms too.
  Matching (`mentions`): Russian/Kazakh terms match their word forms by a stem
  of at least 5 letters ("студия" → "студи…", never "студ…" = "студент");
  English terms keep all their letters plus an ending (-s/-es/-ed/-ing/-er/-ers:
  "printed"), so "studio" never matches "student" (it once sent "Where is the
  Student Service Center?" to the studio). A name also matches without its
  bracket part ("Student Service Center").
- **Courses (Sprint 6, story 16; `022_courses.sql`, `internal/curricula`,
  `store/courses.go`, `handlers/courses.go`, `features/courses/`).** The data
  comes from the SDU portal's public "Curricula" pages, given to admin panel
  → "Courses" (`CoursesAdminSection`) as saved pages (Ctrl+S on a program's
  track page, several .htm at once) or pasted text (Ctrl+A, Ctrl+C). Either
  way `features/courses/portalPage.ts` runs in the browser first: a saved
  page is read by its structure only (the title block and semesters = the
  form around `#tblMufredatProg`, the "TOTAL ECTS" line, the "ELECTIVE
  COURSES" block), and every line, pasted or saved, must match a strict
  pattern (title, a track: with the word "Track" when pasted, a level word,
  semester number, "Total ects", one of the five elective headings AE / NAE /
  NTE / RC / SA, or a complete row whose code uses a real SDU prefix,
  `PREFIXES`, and whose name has no e-mail, long number or IP). A row-like line
  that fails is shown to the admin locally and blocks the import, never sent.
  So the admin's name, photo, ID, IP, advisor and last login on the portal
  page never reach the server: keep it that way (a new department prefix goes
  into `PREFIXES`). "Check" (`POST
  /api/admin/curricula/preview`) then "Import" (`POST /api/admin/curricula`;
  the same program + entry year + track again replaces it). `curricula.Parse` reads the
  header ("2026-10101 Mathematics (EN)", track, level), semesters (a number on
  its own line, then rows: code, name, theory, practice "2+0", hours, ECTS),
  elective slots ("XXX 1XX * [ NAE ] Foreign language 1 (MDE 190, MDE 192)"
  → kind, label, options; only the number part "1XX" marks a placeholder:
  prefixes like EXT contain an X), and the elective lists (AE, NAE, NTE, RC,
  SA); rows starred on the portal ("2*", or "2 *" in saved pages) keep
  `marked`; placeholders may have four characters ("MDE 1XXX"). The page's
  own totals ("Total ects: 27" per semester, "TOTAL ECTS: 240") are read and
  an import whose rows don't add up is refused (`ImportProblem`:
  unreadable_rows, empty_semester, ects_mismatch), so a row the parser misses
  can never silently replace a good import. `CleanText` turns
  Cyrillic look-alike letters in Latin words into Latin ("Еconomy"). Both parsers (`squeeze` in `portalPage.ts`, `cleanLine` in
  `parse.go`) also drop zero-width characters and turn a reversed placeholder
  ("XXX ECO" → "ECO XXX"); keep them doing the same. Saved pages are imported
  one by one with `paced` (waits on 429), so hundreds at once are fine; pages
  that are blank on the portal ("TOTAL ECTS: 0") are refused (empty_semester). Test samples
  in `internal/curricula/testdata/` (a pasted page and a saved page's
  curriculum lines). Tables:
  `programs` (portal code "10107", title, level B/M/DR/DS, tag DD/MBA/EMBA,
  language, faculty F_ENG/F_PHIL/F_LAW; 103 seeded from the portal lists),
  `courses` (by code "MAT 101"; names from the portal, English only;
  descriptions in 3 languages written by admins and kept on re-import;
  staff also edit them right on the course card, students see none while
  empty; admin → Courses → "Courses without descriptions"
  (`GET /api/admin/courses/missing-descriptions`, `MissingDescriptions.tsx`)
  lists taught courses missing a language, none at all first, then by how many
  programs teach them, with "Write" and a CSV in the import format;
  many at once from a CSV in admin → Courses → "Import descriptions":
  `descriptionsCsv.ts` reads code + description_en/kz/ru, comma or Excel's
  semicolon, BOM ok, empty cell = keep; saved one by one through PUT
  /api/admin/courses/{code}, retrying on 429. SDU has no public course
  descriptions (syllabi are in Moodle after enrolment): the team checks drafts
  against their syllabi before importing),
  `curricula`, `curriculum_items` (a course or a slot with `options`),
  `curriculum_electives`, `user_programs` (a student's program + entry year).
  `/courses` (`CoursesPage`) opens on the student's program and current
  semester (`currentSemester`: autumn odd, spring even; first visit = choose
  program and entry year, `PUT /api/me/program`); the entry year's curriculum
  if imported, else the newest with a note; other programs via
  `?program=`. Programs are picked in `ProgramList` (search by name, language
  or code + a short list that scrolls inside itself, "Courses added" first),
  both on the first visit and in the "Change" sheet (`ProgramSheet`, from the
  bottom on phones: entry year chips, then the program list scrolled to the
  chosen one, and both buttons always in view: "Save as my program" (`PUT
  /api/me/program`) or "Just look" (`?program=&year=`; your own program in
  another year is browsing too, `isMine` needs the year to match)): no native <select>,
  which phones open as a full-screen list of ~100 programs; course search by code or name (`GET /api/courses?q=`,
  typos via trigrams). The top card (2026-12-04, "compact header"): search +
  a "My reviews" icon, the program on one line with "Change", the semesters
  1…N + "All" in one strip (scrolls sideways on phones, kept on the chosen
  one; the current one has an amber dot); the list's heading has the
  semester and an icon menu for the electives' order (`OrderMenu`). A course card `/courses/MAT-101` (`CoursePage`, `GET
  /api/courses/{code}`) shows hours, description and every program/semester
  it is taught in (required, elective slot, or only in an elective list).
  Under the reviews, "Also in semester N" (`SemesterCourses`) lists the
  rest of that semester to move between courses: your own program (and entry
  year) when the course is in it, else its first program with a semester;
  it reuses the cached curriculum query (ratings via `RatingChip`).
  Main tracks first; other tracks and minors are just more imports.
- **Course reviews (stories 17-18; `023_course_reviews.sql`,
  `store/course_reviews.go`, `handlers/course_reviews.go`,
  `CourseReviews.tsx`, `ReviewsAdminSection.tsx`).** On a course card: one
  review per student and course (`PUT/DELETE /api/courses/{code}/review`;
  saving again replaces it and sets `edited_at`): six scores 1-5 about the
  course, not its instructor: difficulty, workload, usefulness, interest,
  practical, beginner (the last three from `027_review_axes.sql`, NULL in
  older reviews and not averaged then), recommend yes/no, text 20-2000, term taken (fall/spring/
  summer + year). `GET /api/courses/{code}/reviews?sort=new|helpful` →
  averages of visible reviews + the list. **Anonymous for students**: the
  store loads the author into `json:"-"` fields and only `ForStaff()` copies
  them out (author, moderation reason, open reports), used for staff only;
  keep it that way. Moderation in its own small flow with the forum's AI
  checks: the instant word filter refuses abuse before saving (422
  `breaks_rules`); otherwise status `checking`, shown at once, and
  `checkReview` runs the full check in the background → `ok` or `held` (it
  only applies while the status is still checking and the text unchanged;
  `ResumeReviewChecks` at startup). Held/rejected reviews are seen by their
  author and staff only and aren't counted; a rejected review saved again
  goes to `held` (never public by itself). "Helpful" (`PUT
  /api/reviews/{id}/helpful`, not on your own) and "Report" (`POST
  /api/reviews/{id}/report`, one open per student); both refused when banned.
  Admin panel → "Reviews" (`GET /api/admin/reviews`: held or reported; `POST
  /api/admin/reviews/{id}/publish|keep|reject {text}`: publish/keep apply only
  to the text the admin read, else 409 `changed`), tab badge = how many wait.
  The viewer's own review is always first in the list (never cut by the limit).
  "Recommend?" starts unanswered (a preset Yes would skew the %); the term
  defaults to the last finished one. The curriculum list shows each course's
  rating (`ratings` in `GET /api/curriculum`: count + recommend % of visible
  reviews, `ReviewBriefs`) as a small "👍 86% · 7" chip.
  "Order electives" (`?order=recommended|easiest|useful`,
  `features/courses/electiveOrder.ts`) sorts the options of elective slots and
  the elective lists by those reviews (`ReviewBrief` also has the average
  difficulty and usefulness); courses without reviews follow in plan order,
  required courses never move.
  The Courses page ends with "My reviews" (a button in its top card jumps
  there; `MyReviews`, `GET /api/me/reviews`: all your reviews, any status,
  with the course name, a small hexagon and a link to the course); only you
  see it, never on a profile, since reviews are anonymous.
  **AI summary of the reviews** (`028_review_ai_summaries.sql`,
  `handlers/review_ai_summary.go`, `store/review_ai_summaries.go`,
  `ai_ml/kb/summary.py`, `AISummary` in `CourseReviews.tsx`): `GET
  /api/courses/{code}/reviews/ai-summary?lang=en|kz|ru` → `ready` (summary,
  liked, warnings, review_count), `too_few` (< 3 published reviews; the card
  shows a note) or `unavailable` (AI off: a short "try later"). The card asks
  only when the student clicks "Summarize reviews with AI" ("Hide" closes it)
  and types the finished summary out word by word (`useTyping`, a display
  effect: the server sends it whole; reduced motion = at once). Made by
  `ai_ml` `POST /summarize-reviews` from `ok` reviews only (never checking or
  held: the text may still be hidden; no author sent), at most 40, most
  helpful first; saved per course and language in `course_review_summaries`
  with a fingerprint of those reviews (ids + edit times) and made again only
  when it changes, one generation at a time per course and language. Works
  for any course, also ones imported later.
  The card shows them as a hexagon (`ReviewHexagon`: averages big with each
  axis's value, a live one in the form, a small one per review); axes are
  "bigger is better", so difficulty and workload are flipped (6 − score) into
  Easy and Light load.
  On phones the hexagon's names would be ~9px, so the averages show a
  nameless hexagon (`labels={false}`) beside `ScoreList` (name, value, bar),
  and the form's live hexagon is hidden; a review's small hexagon (or its
  "Scores" link) opens its `ScoreList`. The form's Publish is never
  disabled for missing input: a "Still needed:" line lists what is left;
  pressing Publish early turns it red, marks the empty groups ("Choose a
  score") and jumps to the first. The AI summary's "unavailable" state has
  Retry and Hide.
- **Course questions in the AI chat (`029_chat_courses.sql`,
  `handlers/chat_courses.go`, `store/chat_courses.go`, `CourseLinks`).** A
  question naming a course by code ("Is CSS 331 hard?", "mat101") or full
  name of two words or more ("Operating Systems", whole words, longest first;
  names are English only, so a Kazakh or Russian name finds nothing; a name
  shared by several codes prefers the student's program, then more reviews,
  then more programs) is sent with that course (`CoursesInText`, at most 2; a follow-up without
  one uses the latest earlier question that named one): catalogue facts,
  where it is taught (program, semester, entry years) and up to 6 published
  (`ok`) reviews, no authors, with the averages and recommend %. `ai_ml`
  puts them in the prompt as COURSE FACTS (reviews = opinions, untrusted).
  The answer saves the courses (`chat_messages.courses`) and shows
  "CSS 331 · Operating Systems" links to the course cards.
- **Auto-refresh.** React Query polling: feed 15 s, thread 10 s (1.5 s while
  a post is `checking`), admin queue 5 s, admin badge 10 s; paused in
  background tabs; never refetches over a like that is still saving.

## Rules and conventions

- **Every UI text in all three languages.** Add keys to `en`, `kz` and `ru`
  in `src/i18n/translations.ts` (TypeScript complains if one is missing).
  Counts use `plural(count, "key")` with `keyOne/Few/Many/Other` forms
  (Russian needs all four). So a key ending in `One`, `Few` or `Many` counts
  as a plural form and needs the other three: don't name a plain key that way. Kazakh is `kk` for `Intl`/`<html lang>`.
  Watch for mixed alphabets in texts (a Cyrillic "С" + Latin letters).
  Dates go through `formatDate` (`shared/lib/dates.ts`), never
  `toLocaleString`: Chrome and Android have no Kazakh month names ("kk"
  prints "2026 M12"), so Kazakh dates are built from our own names.
- **No internal phone extensions** ("ext. 333", "внутр.", "ішкі нөмір") in
  anything students see: places, FAQ entries, the AI's knowledge base. Students
  can't dial them; give e-mails, websites, rooms, or real phone numbers
  (the dorm's mobiles, emergency 101–103).
- **Backend is the source of truth for who may register** — the frontend only
  checks the email format (`isValidEmail`), never the domain.
- **Security rules (audit of 2026-12-04).** Staff powers need a verified
  e-mail: `ADMIN_EMAILS` gives the role in `VerifyEmail` (and at startup only
  to verified accounts), `IsModerator()` is false while unverified. The AI
  chat and course reviews need a verified e-mail (the daily quota is per
  account). Reports only on posts the reporter can see, and the student
  gets `{id, status}`, never the staff view. A background AI verdict
  applies only to the exact text it checked (`FinishPostCheck`; reviews:
  `SetReviewStatus`); re-saving a review with the same text keeps its
  verdict. Mute also blocks avatar photos and profile edits. Deleting a
  question or answer deletes its photo files (`PostAttachmentPaths`).
  Login hashes a dummy password for unknown e-mails (same timing).
  `ByEmail` refuses bodies over 64 KiB (400). Accepted, not changed:
  `/uploads/` files are public by random name (a held post's photo stays
  reachable by someone who already has the link); registration says when
  an e-mail is taken (students need that message).
- **Every public SQL read must hide held posts**: use `threadVisible` /
  `commentVisible` in `backend/internal/store/postgres.go`.
- **Schema changes** are idempotent SQL applied on every start
  (`001_init.sql` + `003_chat.sql` + `004_faq.sql` + `005_search.sql` + `006_chat_feedback.sql` + `007_forum_extras.sql` + `008_reputation.sql` + `009_profiles.sql` + `010_tags.sql` + `011_forum_answers.sql` + `012_chat_followups.sql` + `013_chat_trust_share.sql` + `014_edits.sql` + `015_saved_restrict.sql` + `016_notification_events.sql` + `017_chat_source_comment.sql` + `018_location_reports.sql` + `019_map_points.sql` + `020_map_extras.sql` + `021_location_photos.sql` + `022_courses.sql` + `023_course_reviews.sql` + `024_floor4.sql` + `025_floor3.sql` + `026_map_tours.sql` + `027_review_axes.sql` + `028_review_ai_summaries.sql` + `029_chat_courses.sql` + `030_ai_usage.sql` + `031_ai_calls.sql` + `032_chat_unavailable.sql` + `033_content_events.sql` + `034_security.sql` in `Migrate`, `002_moderation.sql` in
  `MigrateModeration`): `CREATE ... IF NOT EXISTS` /
  `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`.
- **Store interface**: adding a method to `store.Store` also needs a stub on
  `chatTestStore` in `backend/internal/handlers/chat_test.go`.
- **Tap targets (phones).** Every control needs a tap area of at least
  40px (44 is better). Small ones (icon buttons, chips, short links,
  segmented toggles) get the `tap` utility from `styles/globals.css`: an
  invisible 44px layer, so they don't look bigger. It needs a positioned
  element: `tap relative`, or just `tap` when it is already absolute.
  `Button size="sm"` is 40px on phones and 36px from `sm:` up.
  A search box drawn as a bordered wrapper makes its `<input>` fill it
  (`h-11`), so a tap anywhere in the box focuses it; a hint that doesn't
  fit a phone gets a short phone version (`useIsPhone`, e.g.
  `mapsSearchShort`); check it at 320px in all three languages.
- **UI building blocks**: `shared/ui` (`Button`, `Card`, `Input`,
  `PasswordField`, `OtpInput`, `RollingNumber`), tokens like `text-primary`,
  `bg-background-2`, `text-label`, `rounded-2xl`. Loading: `shared/ui/Skeleton`
  (`PageSkeleton` = Barys + "Loading…" + placeholder cards, `SkeletonList`,
  `SkeletonBlock`), not a bare "Loading…" text. A failed load is never shown
  as an empty list: `shared/ui/LoadError` (message + Retry, when
  `query.isError && !query.data`); only a 404 says "not found".
- **Light/dark theme.** Colours come only from the tokens in
  `styles/globals.css`; `:root[data-theme="dark"]` redefines them (and the
  amber/red/green/sky/violet shades in use). Use `bg-surface` (not
  `bg-white`) for cards/inputs/dialogs, `placeholder:text-placeholder` for
  input hints, `bg-danger` (not `bg-error`, pale in dark) for filled delete
  buttons, `bg-brand` (not `bg-primary`) for
  filled buttons/bubbles with white text, `text-primary` for text; `dark:`
  classes follow the theme. The logo (`Logo.tsx`) is navy on light and
  `logo-icon-dark.webp` (white wings, orange diamond, no tile) on dark. The choice (Settings → Оформление:
  system/light/dark; the header's sun/moon `ThemeToggle` switches light/dark)
  is `ai_helpdesk_theme` in `shared/lib/theme.ts`;
  `index.html` sets it before the first paint. Animations go through
  `shared/lib/motion.ts` and must respect `prefers-reduced-motion`.
- **Page code** is split per page (`lazyPage` in `app/router.tsx`); after
  the first page shows, `prefetchPages` (`app/prefetch.ts`, started by
  `AppShell`) downloads the others one by one while the browser is idle
  (not on Save-Data/2G; the admin panel for staff only), and a page already
  downloaded renders without the loading placeholder. A new page passes
  `{ prefetch: "all" }` (or `"staff"`).
- **Tab titles.** Every page calls `usePageTitle` (`shared/lib/pageTitle.ts`)
  with its name ("Forum · SDU Helpdesk"; a question, course, chat or person
  once loaded); a new page must too.
- **Links** use React Router `viewTransition` (page fade; the `main` area is
  `view-transition-name: page`, which makes it its own stacking context —
  full-screen overlays must be portalled to `document.body`). `ScrollRestoration`
  in `AppShell` (keyed by path): a new page opens at the top, back/forward
  returns to the old position, `?q=`/`?tags=` changes don't scroll.
- **Home greeting.** The top card of Home (`AskAnythingSection`) is Barys
  waving once (`Mascot once`) and "Hi, {name}!" with the whole username
  (a first part can be "hello" of "hello_by_me123"; a long name wraps only
  after "_", "." or "-", via <wbr>), then the question box. Only the site's
  own colours: coloured tiles were mocked up and dropped as out of style.
- **Login and sign-up pages** (`AuthLayout`, 2026-12-04, chosen from mockups:
  "wide card" on computers, "heading + one line" on phones). One card: a
  pale `bg-background-2` panel (logo, "Help for SDU students in one place",
  on computers four lines with icons of what the site has, on phones one
  line) and the page's form; language and theme top right. The login
  heading is "Log in to your account", not "Welcome back" (first visitors
  see it too). No photos or extra colours. As in big sites: sign-up
  suggests "Did you mean …@sdu.edu.kz?" for a slip in the domain
  (`suggestSduEmail`, only a hint, never a refusal); login and forgot
  password give no hint, and the reset code page says "if there is an
  account with …" (the server answers the same for any address, so the
  form can't reveal who is registered), with "Wrong address?" back to
  the form. All five pages: the first wrong field gets the cursor
  (`shared/lib/focusField`), an error goes as soon as that field is edited;
  a taken e-mail at sign-up offers "Log in · Forgot password?" with the
  address kept; the code page puts the cursor in the first box, checks the
  code at the sixth digit, clears the boxes after a wrong one, and "Resend
  code" waits 60 s with a countdown and says when a new code went out; an
  expired reset code links to "Request a new code".
- **Keyboard and forms.** The first Tab shows "Skip to content" (`AppShell`;
  it focuses `<main id="main">` without a hash in the address: a hash
  means "jump to a post"). The computer sidebar starts with Home, like the
  phone bar. Forms mark the field that is wrong (red border + its message
  under it, focused), not one line at the end of the form: `Input error=`,
  `PostEditor invalid`.
- **Onboarding tour** (`features/onboarding/tour.ts`) points at elements with
  `data-tour="..."`; keep those attributes when restyling the shell. The
  tour uses the first *visible* match, so phones and computers can mark
  different elements (the "settings" step: the sidebar link on computers,
  the header avatar on phones). Steps: welcome, ask, new chat, forum (on phones the
  bottom bar's tab, `forum-tab`; a step may list several targets, the first
  on screen wins), maps, courses, Barys (`assistant`; skipped when he is
  hidden), language, settings, done. The tour starts at the top of the page,
  the first tip has no Back, and Barys stays in place (not slid away) while it
  runs. Phone bottom bar (`AppShell`): Home, Forum,
  New chat, Maps, Courses; settings are reached through the avatar → your
  profile → Settings.
- **Phones (2026-12-02 check).** Barys floats in the corner on every page but
  the chat (`MascotAssistant`): 76px on laptops with × on hover; on phones a
  48px circle with no × (it stayed up after a tap and was hit by mistake;
  Settings hides him), sliding away while you scroll down and back 0.7 s
  after you stop (`STILL_MS`), on scrolling up or at the bottom. Phone pages end
  with extra room (`pb-40` in `AppShell`, not on /chat) so their last lines
  scroll above him. (Tried and dropped: a half-hidden edge peek looked broken;
  Barys as the bottom bar button looked bad.) The chat scrolls
  only its message list (`scrollRef`), never the page. A Maps search, a picked
  suggestion or a place in the list scrolls the map up under the header on
  phones (`revealMap`). The map in the page is `cooperative` (FloorPlan): on a
  touch screen one finger scrolls the page (a tap still picks), two fingers
  move and zoom it (a non-passive touch listener stops the page for them), and
  a one-finger drag shows "Use two fingers to move the map"; full screen and
  the editor keep one-finger panning. Forum on phones (below `sm`): the author's avatar
  sits small on the name line and the post uses the full width (list cards,
  the question); an answer's like moves from its left column into the action
  row and "Solution"/"Top answer" goes above the author. The forum list's top on
  phones (2026-12-04): title + "New question", the search (44px), the sort
  toggle, then the topics in one line that scrolls sideways. "Share" in the
  list and under answers is an icon on phones (`ShareButton compact`); the
  answer form is the box + one row of a small "Photo" button
  (`PhotoPicker compact`) and Send; `PostEditor`'s "@ to mention" hint
  shows only while writing (it goes 250 ms after the box loses focus: at
  once, the buttons below and the sheet's × moved away mid-tap, so a tap
  missed). On a question's page, phones answer as in
  Reddit or Threads: a "write an answer" box pinned above the bottom bar,
  left of Barys (`AnswerComposer`, portalled); a tap opens the answer form in
  a sheet from the bottom (kept mounted while closed, so a draft survives
  and shows in the pinned box as "Draft: …", `ReplyForm onDraft`;
  closes once published; lifted above the on-screen keyboard with
  `visualViewport`). The form under the answers is for computers only
  (`#answer-form`, `md:block`); the phone's box is `#reply-body-phone`. The question's row under its text is
  like · Follow · Save · share, each named (the bare bell and bookmark at
  the top were unclear). Course rows are clickable as a whole (the name's link
  `::after` covers the row); semester tabs are 40px.
  Profile header on phones: avatar + name (badges on their own line), "Edit
  profile" full width under it. Settings: the account card, then "My
  reputation", "Username", "Profile photo" and "Change password" folded into
  rows (`Fold`; those components take `bare`; a fold's hint, e.g. the
  current username, sits under its title on phones), so "Log out" is in
  reach; the role is translated (`roleStudent/Moderator/Admin`). "Username"
  (`UsernameForm`, `useChangeUsername`) sends `PATCH /api/me` with
  `display_name` alone: fields left out keep their value. The server checks
  the sign-up rule there and at registration (`validUsername` in
  `profile.go` = `isValidUsername` in `shared/lib/format.ts`: 3–20 letters
  of any alphabet, digits, _ . -; 400 `{code: "invalid_username"}`), 409 =
  taken (any letter case), refused while muted. Old @mentions keep the
  name they were written with (the link still goes to the profile). A course's "Where it is
  taught" on phones: program · language · year, one chip per semester (level,
  code and the slot's name from `sm:` up).
  Admin panel on phones: the tabs scroll sideways with a fade on the right
  while more follow, and the open tab is scrolled into view; the queue's
  statuses are one sideways line, dates and order sit behind "Filters", and an
  empty queue shows Barys ("All checked"). The chat's list button is named
  "Chats"; the chat list never scrolls sideways (`overflow-x-hidden`: the ⋯
  buttons' tap layer stuck out). Barys's open corner chat dims the page on
  phones, a tap there closes it. People lists load with `SkeletonRows`.
  Empty admin lists use `shared/ui/EmptyState` (Barys + one line; `done` =
  a queue checked to the end) and load with `SkeletonList`. "Make it an FAQ"
  goes under the question on phones. The map editor on phones: a note that
  it is easier on a computer, "Recent changes" and "Bulk upload" as icons.
  The review form on phones: "low → high" on the score's name line and the
  five buttons across the width. The course card's "Add description" (staff)
  sits beside "Discuss on the forum". Sign-up's name field is a username
  (no spaces), `autoComplete="nickname"` so password managers keep the e-mail
  as the login.
  The Maps map on phones: "Nearest WC / stairs" and "Clear route" sit in a
  "⋯" menu beside Blocks and the floors (one row above the map, not three);
  touch screens get no + / − zoom buttons (they pinch), only full screen and
  fit. Drafts survive a reload of the tab (`safeSession`, keys in
  `shared/lib/drafts.ts` carry the account's id; logging out removes them
  all): an answer per question (shown in the pinned box) and the new question
  (title, text, tags; also kept when the dialog is closed by mistake), removed
  once sent. The question page mounts only one answer form (computers: under
  the answers, from 768px; phones: `AnswerComposer`), keyed by question.
  Our own sheets use `useModalFocus` (`shared/lib/modalFocus.ts`): focus goes
  in, Tab stays inside, and returns on closing. Barys's dimming
  on phones covers the header and bottom bar too.
- **Installable ("Add to Home screen").** `public/manifest.json` (named .json:
  nginx has no type for .webmanifest), icons `icon-192/512/1024.png`,
  `icon-maskable-512/1024.png` (logo at 60% / 50% for round masks) and
  `apple-touch-icon.png`, made from the 1056px logo inside the old
  `logo-icon.svg` (git history). An installed copy opens links in its own
  window and Android shows a splash (the icon on `background_color`, white
  like the icon) while the page loads: the 1024 px icons keep it sharp on
  high-density phones (512 px was blurry). Phones pick up a manifest change
  within about a day, or at once after reinstalling. The first paint is a
  boot screen in `index.html` (`#boot`, outside `#root`: the logo with
  transparent background, `logo-boot.webp` navy / `logo-boot-dark.webp`
  white wings in the dark theme, + the name; styled by `public/boot.css`,
  a file because Vite can't build an inline `<style>` there), like the
  splash, so no empty frame shows while the code loads. A golden shine (the
  diamond's colour) runs over the logo, none with reduced motion; `main.tsx`
  fades it out (0.25 s) once the app has drawn and removes it. It never
  waits longer than the code takes to load. Offline: a small service worker (`public/sw.js`,
  registered in `main.tsx`, production builds only) stores nothing but the
  offline page (`offline.html` + `offline.js`, `theme-init.js`,
  `barys-sad.png`): a page that can't load shows sad Barys, "No internet
  connection" and Try again in the site's language and theme, and reloads
  by itself when the connection returns. Pages, code and API data always
  come from the network (no stale versions after a deploy). Changing the
  offline files = bump `VERSION` in `sw.js`. While the site is open,
  `OfflineBanner` (`shared/ui`, in `AppProviders`) shows "No internet
  connection" under the header and "Back online" for 2 s when it returns. The
  `theme-color` meta (the phone's browser bar) follows the site's theme:
  set in `public/theme-init.js` and `shared/lib/theme.ts` to the header's
  `--color-surface`; keep the two in step if that colour changes.
  `public/robots.txt` keeps crawlers off `/api/`. Lighthouse (mobile, /login,
  2026-12-04): performance ~88, accessibility, best practices and SEO 100.
- **Browser storage** goes through `shared/lib/storage.ts` (`safeStorage`,
  `safeSession`), which never throws.
- **Commit messages** have no AI co-author/attribution lines.

## Gotchas

- **Local load testing (Sprint 7 / Story 20).** The test kit and rerun/cleanup
  instructions live in `loadtest/README.md`; generated evidence is ignored under
  `loadtest/results/` (keep it locally for demos). The override disables SMTP
  and uses a delayed local LLM stub (answering in the prompt's language). Runs per
  level: `run-levels.ps1` + `report-levels.mjs`. CPU caps are per container, not a shared
  two-CPU server budget. Cleanup also needs the day's `ai_calls` rows deleted. Do not test the live server without explicit permission.
  Raw k6 summaries can contain setup JWTs; share sanitized demo outputs only.

- `nginx.conf` compresses text (JS, CSS, JSON, SVG) but must never compress
  the live streams (`text/event-stream`, `application/x-ndjson`): don't add
  those to `gzip_types`. Uploads are cached for a month (every changed file
  gets a new random name: keep it that way); floor plans (`/maps/`)
  for an hour, then refreshed in the background (a redrawn plan shows up
  within about an hour); `index.html` is always
  re-checked so a deploy's new bundles load.

- **Capacity (before the load test, 2026-12-02).** The whole campus reaches
  the server from one public address, so rate limits are per account
  (`middleware/ratelimit.go`): login, registration and password reset ~1/5 s
  per e-mail in the body (`ByEmail`: the first JSON value, like `decodeJSON`;
  longer than 254 = per address; bursts of 5) plus a loose per-address flood
  guard (5/s, bursts of 100); e-mail verification and password change per
  account; every student write (posts, edits, deletes, likes, follows,
  accept) 2/s per account (`ByUserOrIP`, needs `authMw` first); idle buckets
  are dropped after 10 min, at most 50,000 per limiter (new keys then share
  one). The DB pool holds up to 20 connections
  (`defaultMaxConns`; pgx's default was 4 on the 2-CPU server, one taken by
  the notification listener). ai_ml works on `KB_MAX_CONCURRENCY` (4) AI
  answers at once, the rest queue up to 120 s. `HF_HUB_OFFLINE=1` (in `.env`
  once the search model is in `ai_ml/.cache`) stops the startup calls to
  huggingface.co.

- **Security headers (sprint 7).** nginx sends them on every response from
  `nginx-security-headers.conf` (copied into the image as
  `/etc/nginx/snippets/security-headers.conf`): included at the top AND in
  every `location` with its own `add_header` (nginx drops inherited
  add_header lines there: a new such location needs the include too). The
  Content-Security-Policy allows only the site's own scripts (no inline
  ones: the theme script is `public/theme-init.js`), its own API, images
  from itself + data:/blob:, frames of `vrmir3d.com` only, and no framing by
  other sites. A new outside service (image host, analytics, another tour
  site) must be added there, or the browser blocks it (console: "Content
  Security Policy"). `server_tokens off` hides nginx's version; Caddy
  (`deploy/Caddyfile`) adds HSTS and removes every `Server` header. CORS:
  `CORS_ALLOWED_ORIGIN` defaults to `PUBLIC_URL` in docker-compose, so on the
  server only the site itself may call the API from a browser ("*" on a
  laptop without PUBLIC_URL).

- Windows checkout with `core.autocrlf=true`: files are CRLF in the working
  tree (Git stores LF). Editing tools that write LF create mixed endings;
  `gofmt -l` lists every Go file for the same reason — not a real problem.
- `ADMIN_EMAILS` is applied at backend startup (and at registration); after
  changing it run `docker compose up -d`, then log out/in.
- **AI outages.** An answer the AI couldn't give because it was down
  (ai_ml reason `llm_overloaded`/`llm_unavailable`/`llm_timeout`/…) is saved
  with basis `unavailable`, a stored answer shown as it is meanwhile with
  `source_only` (shown like `retrieved`, not counted as an AI answer) (`answerBasis` in `chat_stream.go`; older ones
  moved by `032_chat_unavailable.sql`), not `none`, so the admin's "couldn't
  answer" lists show real gaps only; the latest such answer offers "Ask
  again". While the AI is down, a close knowledge-base answer in another
  language than the question comes with a notice in the student's language
  (`SOURCE_OTHER_LANGUAGE` in `kb/generation.py`; the site folds the
  original). On the laptop, `LLM_BACKUP_MODEL` (e.g. qwen3.5:4b, Ollama at
  `LLM_BACKUP_URL`) answers when Gemini fails (`BackupClient` in
  `kb/llm.py`: overload, limit, no network; never mid-answer, never on a
  bad key); it is loaded at startup and kept for 6 h. Not on the server.
- The live server (no GPU) uses Gemini (`LLM_PROVIDER=gemini` in its `.env`):
  `LLM_MODEL` + `LLM_FALLBACK_MODEL` (`kb/llm.py`: on 503/429/404 one retry, then
  the fallback; each model has its own free limit). Google retires model names
  (`gemini-2.5-flash` stopped working in 2026-11): a 404 in `logs ai_ml` = pick
  a current name in AI Studio. The laptop keeps Ollama.
  Moderation eval on the server with `gemini-3.5-flash-lite` (2026-11-21,
  `--pause 4.5` for the free 15-a-minute limit): 100% recall, 0 false positives
  on the 60 cases, same as qwen3.5:4b.
- The small local model (`qwen3.5:4b`, fits a 4 GB GPU) is weak in Kazakh and
  sometimes picks an odd moderation category; decisions are measured by the
  eval above (last run: 100% recall, 0% false positives on 60 + 24 cases).
- `ai_ml/.cache/` holds the 1.1 GB search model (git-ignored, shared with the
  container) — don't delete it unless you want to download it again.

## State and next steps (as of 2026-10-23)

Done: accounts, forum (likes, best answer, auto-refresh), FAQ, settings,
onboarding tour, AI chat with separate conversations (Story 11: list,
`/chat/:id`, rename/pin/delete, 30-day auto-delete), FAQ in three languages
with categories and instant-answer buttons in the chat (Story 12, admin
editor with order/pin), async AI moderation + admin panel (filters, sort,
log), staff emails, error/404 pages, performance pass (small logo, bundled
font, on-demand tour code).

Also done: forum search (partial words, typos, answers, tags) and tags,
edit/delete own posts, notifications bell, follow a question, follow-up
questions in the AI chat, 👍/👎, "ask on the forum" from an answer, admin
"AI chat" insights → FAQ, "maybe already asked", solved answers,
unanswered filter, reports.

Also done: live notifications and jump-to-post; saved questions; mute/ban with reason and end date; like/solution notifications and edited-post history; replies to answers; @mentions in posts; trust badges, copy and share links in the chat; header theme toggle; suggested next questions in the chat; dark theme; the bot answers from the forum (Stories 8-9: "community answer"
+ AI explanation + link); choosable tags and multi-topic filters;
streaming answers with a stop button; reputation, levels and top
helpers; photos on questions and answers; avatars on the server; public
profile pages.

Courses: story 16 (catalogue) and reviews (17-18) done, with an AI summary
of each course's reviews (2026-11-25). Maps: floors on the site are 1, 2, 3, 4 (students say 3A/3B);
routes go to the wing elevator and on to the room upstairs. Search everywhere (Ctrl+K) done
2026-12-04. Ideas: search suggestions, admin stats page, scheduled backups, CI checks on
GitHub. Optional: stop admins approving their own flagged
posts. The 4B model is weak in Kazakh (a Kazakh follow-up understood the
topic but missed the stored answer).
