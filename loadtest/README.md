# Sprint 7 / Story 20: local load testing

Open **[the offline demo report](results/demo/index.html)** after running
`node loadtest/report.mjs`. It contains graphs, endpoint results, interpretation
limits, original-run screenshots and links to k6's own HTML reports. Everything
works without a CDN or an internet connection. Use the browser's Print command
if a paper copy is needed. Raw evidence stays in the ignored `results/` folder;
keep that folder for the demo, since Git will not preserve it.

## What was measured

- Original run: `students.js`, 200 distinct local test accounts, six-minute
  load ramp plus setup and drain; 60-second chat timeout. Original outputs are
  directly in `results/`. Do not overwrite them when repeating the experiment.
- Instrumented follow-up: `followup.js`, 10 → 50 → 100 → 200 virtual users,
  two minutes at 200, 30-second ramp down, up to 190 seconds to finish in-flight
  work. Setup logs all 200 users in before starting the ramp. A failed login
  aborts the test rather than sharing accounts.
- Each action randomly selects browsing (70%), chat (15%) or writing (15%),
  with 1–5 seconds of think time and extra reading pauses in some flows.
  These are action-selection probabilities, not percentages of concurrent users.
- Requests run through nginx and the Go backend to the real local database and
  AI retrieval service. The language model is a local stub: chat 1–3 seconds,
  moderation 0.3–0.8 seconds, always allow. This does not measure Gemini quotas,
  model quality, token streaming cadence or external network delays.
- CPU limits are **per container**, not a shared two-CPU budget. The four main
  services can collectively use seven CPUs and have 3.625 GiB in memory limits.
  The stub, k6, Docker and the host use additional resources. This is not an
  Azure B2s capacity certification, nor proof that deployed images match.
- k6 measures APIs, not browser rendering. SSE fan-out, uploads, static assets,
  registration bursts and long-term stability are not covered by this script.

## Run again (local only)

1. Use the repository's Docker CLI configuration. Check `git status` and that no
   other agent is operating the stack. Never run this against production without
   explicit permission. The original script supports `BASE`; the follow-up
   runner deliberately uses the local Docker network.
2. Create the synthetic accounts with `users.py` and import its SQL into the
   **local** database. Account passwords are intentionally known; remove these
   accounts after testing. Do not import these accounts into a public server.
3. Start the test configuration:

   ```powershell
   docker compose -f docker-compose.yml -f loadtest/docker-compose.loadtest.yml up -d
   node loadtest/prepare-followup.mjs
   powershell -NoProfile -ExecutionPolicy Bypass -File loadtest/run-local.ps1
   node loadtest/report.mjs
   ```

   The runner refuses to start unless SMTP is disabled and the model points to
   `http://llmstub:8000/v1`. It does not change feature code, queue size or daily
   quotas. It records the current image IDs and commit. Keep an eye on disk space
   if extending the run: raw k6 points and logs can grow large.
4. Each `results/followup-<timestamp>/` holds:
   `requests.json.gz` (timestamped k6 points and tags), `summary.json`, the k6 HTML
   dashboard, console output, `resources.csv`, `db.csv`, container logs, image
   IDs, limits, OOM/restart state and the manifest. Samples are roughly every
   3–5 seconds because Docker commands take time; use their recorded timestamps.
5. `node loadtest/report.mjs` generates the offline report, sanitized summaries,
   endpoint/timeline CSV files and `analysis.json`. Quantiles in derived graphs
   use linear interpolation; HTTP requests are grouped in 30-second buckets by
   estimated request start (completion timestamp minus measured duration).
   Setup is excluded from derived endpoint tables, but included in k6's headline
   request total. Completed-chat latency excludes failed/unfinished requests.
   The original mixed-chat median is dominated by instant FAQ answers.
6. Wait for background moderation to drain, save final counts and logs, then
   clean the generated students with `cleanup.sql` against the local database
   only. This cascades through their content and recounts votes. It does not
   restore a database backup, reverse unrelated changes, or erase aggregate
   `ai_calls` history (that table has no per-account attribution).
7. Restore the ordinary local stack with `docker compose up -d`, then stop the
   standalone `llmstub` service using the override. Do not use `down -v`.

## Load levels (100 / 250 / 500)

`levels.js` runs one level per run (`-e TARGET=N`): ramp up in 90 s, hold
3 minutes, ramp down in 30 s. `run-levels.ps1` runs several levels in a row
(default `100,250,500`), each into `results/<batch>/<level>/`: before each run it
resets the test students' `ai_usage` (so `CHAT_DAILY_LIMIT` can't cut a run
short) and warms up the AI service; it records docker stats (CPU, memory, net,
block I/O, PIDs), DB connections and lock waits, `pg_stat_database` and row
counts before/after, the stub's call counts, and how long moderation takes to
drain after the load. A variant: `-Levels 500 -Suffix -gate16` after
restarting `ai_ml` with `KB_MAX_CONCURRENCY=16`.

```powershell
python loadtest/users.py 500 > loadtest/results/users.sql   # then import it as above
powershell -NoProfile -ExecutionPolicy Bypass -File loadtest/run-levels.ps1 -Batch levels-<date>
node loadtest/report-levels.mjs levels-<date>    # results/<batch>/report/index.html + CSV/JSON/SVG
```

An optional `results/<batch>/findings.html` is put at the top of the report.
The stub answers in the prompt's `LANGUAGE:` (en/ru/kk): with English-only
answers ai_ml rejected Russian/Kazakh replies and retried, which doubled the AI
queue (a first run, `results/invalid-stub-english-*`, was discarded for that).
After testing: `cleanup.sql`, and delete that day's `ai_calls` rows if every
call that day was test traffic (the admin dashboard's quota figure reads them).

## Evidence handling

Original k6 `summary.json` includes setup JWTs; original SQL has password hashes,
and container logs can contain student text or email notices. Keep raw outputs
local and ignored. Share the generated `results/demo/` report and its sanitized
data, rather than the whole raw directory. The demo folder contains portable
copies of the k6 reports and standalone SVG plots. The generator omits setup
tokens and never embeds environment settings or database content.

Do not silently relax a threshold to make the demo green. A nonzero k6 exit
code (99 for crossed thresholds) is a measured result. Report both successful
API timings and chat failures. The follow-up's changed timeout/profile and
reused dataset mean it is diagnostic evidence, not an application speedup.
