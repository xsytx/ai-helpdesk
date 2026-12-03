param([string]$Run = ('followup-' + (Get-Date -Format 'yyyyMMdd-HHmmss')))
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$out = Join-Path $PSScriptRoot "results/$Run"
New-Item -ItemType Directory -Path $out -ErrorAction Stop | Out-Null
$start = (Get-Date).ToUniversalTime().ToString('o')
$names = @('sdu_ai_helpdesk-web-1','sdu_ai_helpdesk-app-1','sdu_ai_helpdesk-db-1','sdu_ai_helpdesk-ai_ml-1','sdu_ai_helpdesk-llmstub-1')
# Check only the settings needed for local safety; never save environment secrets.
$app = docker inspect sdu_ai_helpdesk-app-1 | ConvertFrom-Json
$ml = docker inspect sdu_ai_helpdesk-ai_ml-1 | ConvertFrom-Json
if ($app.Config.Env -notcontains 'SMTP_HOST=') { throw 'SMTP must be disabled' }
if ($ml.Config.Env -notcontains 'LLM_BASE_URL=http://llmstub:8000/v1') { throw 'LLM must point to local stub' }
git rev-parse HEAD | Set-Content "$out/commit.txt"
docker version --format '{{.Server.Version}}' | Set-Content "$out/docker-version.txt"
docker image inspect grafana/k6:latest --format '{{.Id}} {{json .RepoDigests}}' | Set-Content "$out/k6-image.txt"
docker inspect @names --format '{{.Name}} image={{.Image}} cpu={{.HostConfig.NanoCpus}} memory={{.HostConfig.Memory}} oom={{.State.OOMKilled}} restarts={{.RestartCount}}' | Set-Content "$out/containers-before.txt"
@{start_utc=$start; run=$Run; profile='10 -> 50 -> 100 -> 200; 2m hold; 30s ramp down'; client_timeout_s=190; cpu_scope='per container; NOT a shared 2 CPU cap'; llm='local 1-3s stub'; smtp='disabled'} | ConvertTo-Json | Set-Content "$out/manifest.json"
'utc,elapsed_s,container,cpu_pct,memory' | Set-Content "$out/resources.csv"
'utc,elapsed_s,connections,active' | Set-Content "$out/db.csv"
$clock = [Diagnostics.Stopwatch]::StartNew()
$cid = docker run -d --name "k6-$Run" --network sdu_ai_helpdesk_default -p 127.0.0.1:5665:5665 -v "${PSScriptRoot}:/scripts:ro" -v "${out}:/results" -e K6_WEB_DASHBOARD=true -e K6_WEB_DASHBOARD_EXPORT=/results/k6-report.html -e K6_WEB_DASHBOARD_PERIOD=5s grafana/k6:latest run --out json=/results/requests.json.gz /scripts/followup.js
if ($LASTEXITCODE -ne 0) { throw 'k6 did not start' }
Write-Output "RUN=$Run OUTPUT=$out CONTAINER=$cid"
while ((docker inspect $cid --format '{{.State.Running}}') -eq 'true') {
  $t = [math]::Round($clock.Elapsed.TotalSeconds, 2)
  $utc = (Get-Date).ToUniversalTime().ToString('o')
  docker stats --no-stream --format '{{.Name}},{{.CPUPerc}},{{.MemUsage}}' @names | ForEach-Object { "$utc,$t,$($_ -replace '%','')" } | Add-Content "$out/resources.csv"
  $db = docker exec sdu_ai_helpdesk-db-1 psql -U campus_forum -d campus_forum -Atc "SELECT count(*),count(*) FILTER (WHERE state='active') FROM pg_stat_activity WHERE datname='campus_forum'"
  "$utc,$t,$($db -replace '\|',',')" | Add-Content "$out/db.csv"
  Start-Sleep -Seconds 1
}
$ErrorActionPreference = 'Continue' # k6 emits threshold failures on stderr; preserve them as evidence.
docker logs $cid 2>&1 | Out-File "$out/k6-output.txt" -Encoding utf8
docker inspect $cid --format '{{.State.ExitCode}}' | Set-Content "$out/exit-code.txt"
docker compose -f docker-compose.yml -f loadtest/docker-compose.loadtest.yml logs --no-color --since $start app ai_ml web llmstub 2>&1 | Out-File "$out/container-logs.txt" -Encoding utf8
docker inspect @names --format '{{.Name}} oom={{.State.OOMKilled}} restarts={{.RestartCount}}' | Set-Content "$out/containers-after.txt"
$ErrorActionPreference = 'Stop'
Write-Output "FINISHED $Run exit=$(Get-Content "$out/exit-code.txt")"
