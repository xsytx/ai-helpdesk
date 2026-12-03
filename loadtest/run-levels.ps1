# Runs levels.js once per load level (default 100, 250, 500 students) against
# the LOCAL load-test stack and keeps everything each run produces in
# results/<Batch>/<label>/. See README.md ("Load levels").
#   powershell -NoProfile -ExecutionPolicy Bypass -File loadtest/run-levels.ps1
#   ... -Levels 500 -Suffix gate16 -Batch levels-<same batch>   (a variant run)
param(
  [string]$Levels = '100,250,500',
  [string]$Batch = ('levels-' + (Get-Date -Format 'yyyyMMdd-HHmmss')),
  [string]$Suffix = '',
  [int]$CoolDown = 60
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$compose = @('-f', 'docker-compose.yml', '-f', 'loadtest/docker-compose.loadtest.yml')
$names = @('sdu_ai_helpdesk-web-1','sdu_ai_helpdesk-app-1','sdu_ai_helpdesk-db-1','sdu_ai_helpdesk-ai_ml-1','sdu_ai_helpdesk-llmstub-1')
$db = 'sdu_ai_helpdesk-db-1'
function Invoke-Sql([string]$sql) { docker exec $db psql -U campus_forum -d campus_forum -Atc $sql }
function Get-StubStats { docker exec sdu_ai_helpdesk-llmstub-1 python -c "import urllib.request;print(urllib.request.urlopen('http://localhost:8000/stats').read().decode())" }

# Local safety: no real e-mail, the AI is the stub. Never save environment secrets.
$app = docker inspect sdu_ai_helpdesk-app-1 | ConvertFrom-Json
$ml = docker inspect sdu_ai_helpdesk-ai_ml-1 | ConvertFrom-Json
if ($app.Config.Env -notcontains 'SMTP_HOST=') { throw 'SMTP must be disabled' }
if ($ml.Config.Env -notcontains 'LLM_BASE_URL=http://llmstub:8000/v1') { throw 'LLM must point to local stub' }
$gate = ($ml.Config.Env | Where-Object { $_ -like 'KB_MAX_CONCURRENCY=*' }) -replace 'KB_MAX_CONCURRENCY=', ''
$dailyLimit = ($app.Config.Env | Where-Object { $_ -like 'CHAT_DAILY_LIMIT=*' }) -replace 'CHAT_DAILY_LIMIT=', ''

$countsSql = @"
SELECT json_build_object(
  'comments', (SELECT count(*) FROM comments),
  'comments_checking', (SELECT count(*) FROM comments WHERE moderation_status = 'checking'),
  'comments_held', (SELECT count(*) FROM comments WHERE moderation_status = 'held'),
  'chat_messages', (SELECT count(*) FROM chat_messages),
  'chat_conversations', (SELECT count(*) FROM chat_conversations),
  'votes', (SELECT count(*) FROM votes),
  'subscriptions', (SELECT count(*) FROM subscriptions),
  'notifications', (SELECT count(*) FROM notifications),
  'db_size_bytes', pg_database_size('campus_forum'))
"@
$pgSql = @"
SELECT json_build_object('xact_commit', xact_commit, 'xact_rollback', xact_rollback,
  'blks_read', blks_read, 'blks_hit', blks_hit, 'tup_returned', tup_returned,
  'tup_fetched', tup_fetched, 'tup_inserted', tup_inserted, 'tup_updated', tup_updated,
  'deadlocks', deadlocks, 'temp_files', temp_files, 'temp_bytes', temp_bytes)
FROM pg_stat_database WHERE datname = 'campus_forum'
"@

$levelList = $Levels -split ',' | ForEach-Object { [int]$_.Trim() }
$batchDir = Join-Path $PSScriptRoot "results/$Batch"
New-Item -ItemType Directory -Force -Path $batchDir | Out-Null
$first = $true
foreach ($target in $levelList) {
  if (-not $first) { Write-Output "cool-down $CoolDown s"; Start-Sleep -Seconds $CoolDown }
  $first = $false
  $label = "$target$Suffix"
  $out = Join-Path $batchDir $label
  New-Item -ItemType Directory -Path $out -ErrorAction Stop | Out-Null

  $have = [int](Invoke-Sql "SELECT count(*) FROM users WHERE email ~ '^loadtest[0-9]{3}@sdu[.]edu[.]kz$'")
  if ($have -lt $target) { throw "only $have test students exist; create $target with users.py" }
  # A fresh day for the test students' AI counter, so CHAT_DAILY_LIMIT can't cut a run short.
  Invoke-Sql "DELETE FROM ai_usage WHERE user_id IN (SELECT id FROM users WHERE email ~ '^loadtest[0-9]{3}@sdu[.]edu[.]kz$')" | Out-Null

  # Warm-up: the first question loads the search model (tens of seconds); not part of any level.
  $login = Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/login' -ContentType 'application/json' -Body '{"email":"loadtest001@sdu.edu.kz","password":"LoadTest-2026!"}'
  $warm = [Diagnostics.Stopwatch]::StartNew()
  Invoke-WebRequest -UseBasicParsing -Method Post -Uri 'http://localhost:3000/api/chat/ask/stream' -Headers @{ Authorization = "Bearer $($login.token)" } -ContentType 'application/json' -Body '{"question":"How many credits is a semester?"}' -TimeoutSec 180 | Out-Null
  Write-Output "level $label warm-up chat $([math]::Round($warm.Elapsed.TotalSeconds,1)) s"

  $start = (Get-Date).ToUniversalTime().ToString('o')
  git rev-parse HEAD | Set-Content "$out/commit.txt"
  docker inspect @names --format '{{.Name}} image={{.Image}} cpu={{.HostConfig.NanoCpus}} memory={{.HostConfig.Memory}} oom={{.State.OOMKilled}} restarts={{.RestartCount}}' | Set-Content "$out/containers-before.txt"
  Invoke-Sql $countsSql | Set-Content "$out/counts-before.json"
  Invoke-Sql $pgSql | Set-Content "$out/pg-before.json"
  Get-StubStats | Set-Content "$out/stub-before.json"
  @{ start_utc = $start; batch = $Batch; label = $label; target_students = $target
     profile = "ramp 0 -> $target in 90 s, hold 3 min, ramp down 30 s"; client_timeout_s = 190
     ai_gate_kb_max_concurrency = $gate; chat_daily_limit = $dailyLimit
     cpu_scope = 'per container; NOT a shared 2 CPU cap'; llm = 'local stub: chat 1-3 s, moderation 0.3-0.8 s'; smtp = 'disabled' } |
    ConvertTo-Json | Set-Content "$out/manifest.json"
  'utc,elapsed_s,container,cpu_pct,memory,net_io,block_io,pids' | Set-Content "$out/resources.csv"
  'utc,elapsed_s,connections,active,waiting_on_lock' | Set-Content "$out/db.csv"

  $clock = [Diagnostics.Stopwatch]::StartNew()
  $cid = docker run -d --name "k6-$Batch-$label" --network sdu_ai_helpdesk_default -p 127.0.0.1:5665:5665 `
    -v "${PSScriptRoot}:/scripts:ro" -v "${out}:/results" `
    -e K6_WEB_DASHBOARD=true -e K6_WEB_DASHBOARD_EXPORT=/results/k6-report.html -e K6_WEB_DASHBOARD_PERIOD=5s `
    grafana/k6:latest run -e TARGET=$target --out json=/results/requests.json.gz /scripts/levels.js
  if ($LASTEXITCODE -ne 0) { throw 'k6 did not start' }
  Write-Output "LEVEL $label started $start OUTPUT=$out"
  while ((docker inspect $cid --format '{{.State.Running}}') -eq 'true') {
    $t = [math]::Round($clock.Elapsed.TotalSeconds, 2)
    $utc = (Get-Date).ToUniversalTime().ToString('o')
    docker stats --no-stream --format '{{.Name}},{{.CPUPerc}},{{.MemUsage}},{{.NetIO}},{{.BlockIO}},{{.PIDs}}' @names |
      ForEach-Object { "$utc,$t,$($_ -replace '%','')" } | Add-Content "$out/resources.csv"
    $d = Invoke-Sql "SELECT count(*), count(*) FILTER (WHERE state = 'active'), count(*) FILTER (WHERE wait_event_type = 'Lock') FROM pg_stat_activity WHERE datname = 'campus_forum'"
    "$utc,$t,$($d -replace '\|',',')" | Add-Content "$out/db.csv"
    Start-Sleep -Seconds 1
  }
  $k6End = (Get-Date).ToUniversalTime().ToString('o')
  $ErrorActionPreference = 'Continue' # k6 reports crossed thresholds on stderr: keep them as evidence.
  docker logs $cid 2>&1 | Out-File "$out/k6-output.txt" -Encoding utf8
  docker inspect $cid --format '{{.State.ExitCode}}' | Set-Content "$out/exit-code.txt"
  docker rm $cid | Out-Null

  # Background moderation still running after the load stops: how long until it drains.
  $drain = [Diagnostics.Stopwatch]::StartNew()
  do { $left = [int](Invoke-Sql "SELECT count(*) FROM comments WHERE moderation_status = 'checking'"); if ($left -gt 0) { Start-Sleep -Seconds 2 } }
  while ($left -gt 0 -and $drain.Elapsed.TotalSeconds -lt 600)
  "{`"moderation_drain_s`": $([math]::Round($drain.Elapsed.TotalSeconds,1)), `"still_checking`": $left}" | Set-Content "$out/drain.json"

  Invoke-Sql $countsSql | Set-Content "$out/counts-after.json"
  Invoke-Sql $pgSql | Set-Content "$out/pg-after.json"
  Get-StubStats | Set-Content "$out/stub-after.json"
  docker compose @compose logs --no-color --since $start app ai_ml web llmstub 2>&1 | Out-File "$out/container-logs.txt" -Encoding utf8
  docker inspect @names --format '{{.Name}} oom={{.State.OOMKilled}} restarts={{.RestartCount}}' | Set-Content "$out/containers-after.txt"
  $ErrorActionPreference = 'Stop'
  Write-Output "LEVEL $label finished k6_end=$k6End exit=$(Get-Content "$out/exit-code.txt") drain=$(Get-Content "$out/drain.json")"
}
Write-Output "BATCH DONE $batchDir"
