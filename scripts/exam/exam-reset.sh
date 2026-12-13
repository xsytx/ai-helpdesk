#!/usr/bin/env bash
# Creates the exam's test accounts and puts them and their test data back
# to the starting point (what exactly: the top of exam-reset.sql).
#
#   bash scripts/exam/exam-reset.sh              # the passwords file next to the repo
#   bash scripts/exam/exam-reset.sh other.env    # another passwords file
#   bash scripts/exam/exam-reset.sh --remove     # after the exam: delete every test account and its data
#
# The passwords are never in the repository: they come from a file OUTSIDE
# it (default ../exam-accounts.env, next to the repo folder) with two lines:
#   EXAM_STUDENT_PASSWORD=...
#   EXAM_ADMIN_PASSWORD=...
# (at least 8 characters each). Use test passwords only, never a real one.
#
# Run it once on the server before the exam (again only if a task has to be
# done over); after the exam run it once with --remove.
set -euo pipefail
export MSYS_NO_PATHCONV=1

here="$(cd "$(dirname "$0")/../.." && pwd)"
db="${EXAM_DB_CONTAINER:-sdu_ai_helpdesk-db-1}"
psql_db=(docker exec -i "$db" psql -X -q -U campus_forum -d campus_forum -v ON_ERROR_STOP=1)

if [ "${1:-}" = "--remove" ]; then
  "${psql_db[@]}" -f - < "$here/scripts/exam/exam-remove.sql"
  echo "test accounts removed"
  exit 0
fi

envfile="${1:-$here/../exam-accounts.env}"
if [ ! -f "$envfile" ]; then
  echo "no passwords file: $envfile (see the top of this script)" >&2
  exit 1
fi
# shellcheck disable=SC1090
. "$envfile"
: "${EXAM_STUDENT_PASSWORD:?missing in $envfile}"
: "${EXAM_ADMIN_PASSWORD:?missing in $envfile}"

# The same hash the backend makes (internal/auth/password.go):
# PBKDF2-HMAC-SHA256, 100,000 rounds, 16-byte salt, 32-byte key, base64.
hash_cmd='import base64, hashlib, os, sys
pw = sys.stdin.readline().rstrip("\n")
if len(pw) < 8:
    sys.exit("password shorter than 8 characters")
salt = os.urandom(16)
key = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, 100000, 32)
print(base64.b64encode(key).decode(), base64.b64encode(salt).decode())'
hash() {
  # Python on this computer, else the one in the ai_ml container.
  if command -v python3 >/dev/null 2>&1 && python3 -c 'import hashlib' 2>/dev/null; then
    printf '%s\n' "$1" | python3 -c "$hash_cmd"
  else
    printf '%s\n' "$1" | docker exec -i "${EXAM_ML_CONTAINER:-sdu_ai_helpdesk-ai_ml-1}" python -c "$hash_cmd"
  fi
}
read -r student_hash student_salt < <(hash "$EXAM_STUDENT_PASSWORD")
read -r admin_hash admin_salt < <(hash "$EXAM_ADMIN_PASSWORD")

"${psql_db[@]}" \
  -v student_hash="$student_hash" -v student_salt="$student_salt" \
  -v admin_hash="$admin_hash" -v admin_salt="$admin_salt" \
  -f - < "$here/scripts/exam/exam-reset.sql"
echo "$(date '+%Y-%m-%d %H:%M') test accounts reset"
