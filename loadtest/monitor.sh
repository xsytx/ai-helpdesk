#!/usr/bin/env bash
# Records the containers' CPU and memory and the database's connections every
# ~2 s while a load test runs, until loadtest/results/STOP exists.
#   bash loadtest/monitor.sh &      ...      touch loadtest/results/STOP
# Output: results/resources.csv (time, container, cpu %, memory MiB) and
#         results/db.csv (time, connections, active queries).
set -u
cd "$(dirname "$0")"
mkdir -p results
rm -f results/STOP
echo "t,container,cpu,mem_mib" > results/resources.csv
echo "t,connections,active" > results/db.csv
start=$(date +%s)
while [ ! -f results/STOP ]; do
  t=$(( $(date +%s) - start ))
  docker stats --no-stream --format '{{.Name}},{{.CPUPerc}},{{.MemUsage}}' 2>/dev/null \
    | grep sdu_ai_helpdesk \
    | while IFS=, read -r name cpu mem; do
        used=${mem%% /*}
        case "$used" in
          *GiB) mib=$(awk -v v="${used%GiB}" 'BEGIN{printf "%.0f", v*1024}') ;;
          *MiB) mib=$(awk -v v="${used%MiB}" 'BEGIN{printf "%.0f", v}') ;;
          *KiB) mib=$(awk -v v="${used%KiB}" 'BEGIN{printf "%.1f", v/1024}') ;;
          *) mib=0 ;;
        esac
        echo "$t,${name#sdu_ai_helpdesk-},${cpu%\%},$mib" >> results/resources.csv
      done
  docker exec sdu_ai_helpdesk-db-1 psql -U campus_forum -d campus_forum -Atc \
    "SELECT count(*), count(*) FILTER (WHERE state = 'active') FROM pg_stat_activity WHERE datname = 'campus_forum'" 2>/dev/null \
    | tr '|' ',' | sed "s/^/$t,/" >> results/db.csv
  sleep 1
done
