#!/usr/bin/env bash
# Applies supabase/ops/schedules.sql with psql (supabase/ops/README.md).
#   scripts/apply-schedules.sh             apply
#   scripts/apply-schedules.sh --dry-run   print the SQL with both values masked; needs no database
# Environment:
#   SCHEDULE_PROJECT_URL  https://<ref>.supabase.co, or the http address of a local stack
#   SCHEDULE_DB_URL       postgresql://... (hosted: the session pooler)
#   SCHEDULER_KEY         the function secret of the same name; no other key is ever used here
# Neither the key nor the database password is put on a command line or printed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SQL="$ROOT/supabase/ops/schedules.sql"
# Only the scheduler's key belongs on this path.
unset CRON_SECRET

die() { echo "apply-schedules: $*" >&2; exit 1; }

dry_run=false
case "${1:-}" in
  '') ;;
  --dry-run) dry_run=true ;;
  *) echo "usage: apply-schedules.sh [--dry-run]" >&2; exit 2 ;;
esac
[ "$#" -le 1 ] || { echo "usage: apply-schedules.sh [--dry-run]" >&2; exit 2; }

project_url="${SCHEDULE_PROJECT_URL:-}"
project_url="${project_url%/}"
check_url() {
  local hosted='^https://[a-z0-9]+\.supabase\.co$'
  local local_stack='^http://(localhost|127\.0\.0\.1|host\.docker\.internal|kong|supabase_kong_[A-Za-z0-9_.-]+)(:[0-9]+)?$'
  [[ "$project_url" =~ $hosted || "$project_url" =~ $local_stack ]] ||
    die "SCHEDULE_PROJECT_URL must be https://<ref>.supabase.co or the http address of a local stack"
}

reminder() {
  echo "apply-schedules: a paused project runs no cron; open the dashboard if a Free project has been idle." >&2
}

if "$dry_run"; then
  [ -z "$project_url" ] || check_url
  # Plain SQL, so it can also be pasted into the dashboard's SQL editor after filling in the two values.
  sed -e "s|:'project_url'|'<project_url>'|g" -e "s|:'scheduler_key'|'<scheduler_key>'|g" "$SQL"
  reminder
  exit 0
fi

check_url
key="${SCHEDULER_KEY:-}"
unset SCHEDULER_KEY
# The characters of a generated key; anything else could not be passed to psql safely.
[[ "$key" =~ ^[A-Za-z0-9._~+/=-]{16,}$ ]] ||
  die "SCHEDULER_KEY must be set: at least 16 characters of A-Z a-z 0-9 . _ ~ + / = -"
db_url="${SCHEDULE_DB_URL:-}"
[[ "$db_url" =~ ^postgres(ql)?:// ]] || die "SCHEDULE_DB_URL must be a postgresql:// address"
# A password inside the address moves to PGPASSWORD (percent-decoded), out of the process list.
with_password='^(postgres(ql)?://[^:/@]+):([^/@]*)@(.+)$'
if [[ "$db_url" =~ $with_password ]]; then
  password="${BASH_REMATCH[3]}"
  db_url="${BASH_REMATCH[1]}@${BASH_REMATCH[4]}"
  printf -v PGPASSWORD '%b' "${password//%/\\x}"
  export PGPASSWORD
fi
command -v psql >/dev/null || die "psql is not installed (brew install libpq), or use --dry-run and the SQL editor"

# The values travel on standard input. Terse errors do not echo the statement that holds them.
{
  printf '%s\n' '\set VERBOSITY terse' "\\set project_url '$project_url'" "\\set scheduler_key '$key'"
  cat "$SQL"
} | psql -X -q -v ON_ERROR_STOP=1 -d "$db_url" -f - >/dev/null

echo "apply-schedules: schedules applied."
reminder
