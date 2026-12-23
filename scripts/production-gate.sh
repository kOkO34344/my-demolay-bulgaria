#!/usr/bin/env bash
# The read-only production gate. Run it before the first production apply and again after launch.
#   scripts/production-gate.sh                 every check
#   scripts/production-gate.sh --before-apply  only what must hold before the first apply
# Environment:
#   PRODUCTION_DB_URL       postgresql://... (the session pooler)
#   PRODUCTION_PROJECT_URL  https://<ref>.supabase.co     (not with --before-apply)
#   CRON_SECRET             the function secret, for the full health answer (not with --before-apply)
# Neither the password nor the key is put on a command line or printed. Exits 1 on any FAIL.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
die() { echo "production-gate: $*" >&2; exit 2; }

before_apply=false
case "${1:-}" in
  '') ;;
  --before-apply) before_apply=true ;;
  *) echo "usage: production-gate.sh [--before-apply]" >&2; exit 2 ;;
esac

db_url="${PRODUCTION_DB_URL:-}"
[[ "$db_url" =~ ^postgres(ql)?:// ]] || die "PRODUCTION_DB_URL must be a postgresql:// address"
with_password='^(postgres(ql)?://[^:/@]+):([^/@]*)@(.+)$'
if [[ "$db_url" =~ $with_password ]]; then
  password="${BASH_REMATCH[3]}"
  db_url="${BASH_REMATCH[1]}@${BASH_REMATCH[4]}"
  printf -v PGPASSWORD '%b' "${password//%/\\x}"
  export PGPASSWORD
fi
if ! "$before_apply"; then
  [[ "${PRODUCTION_PROJECT_URL:-}" =~ ^https://[a-z0-9]+\.supabase\.co/?$ ]] ||
    die "PRODUCTION_PROJECT_URL must be https://<ref>.supabase.co"
  [ -n "${CRON_SECRET:-}" ] || die "CRON_SECRET is not set"
fi
command -v psql >/dev/null || die "psql is not installed (brew install libpq)"

rows="$(psql -X -q -A -t -v before_apply="$before_apply" -d "$db_url" -f "$ROOT/scripts/production-gate.sql")" ||
  die "the database checks could not run"

failed=0
phone_switch=off
while IFS='|' read -r name result detail; do
  [ -n "$name" ] || continue
  # `set` prints a line of its own in some psql versions.
  [ "$result" = PASS ] || [ "$result" = FAIL ] || continue
  [ "$name" = "phone verification switch" ] && phone_switch="$detail"
  echo "$result  $name ($detail)"
  [ "$result" = PASS ] || failed=1
done <<<"$rows"

if ! "$before_apply"; then
  health="$(printf 'x-dm-cron-key: %s\n' "$CRON_SECRET" |
    curl -sS --max-time 20 -H @- "${PRODUCTION_PROJECT_URL%/}/functions/v1/health")" || health=''
  # SMS provider `none` (email code only) is real only while the database switch says off.
  if printf '%s' "$health" | PHONE_SWITCH="$phone_switch" node -e '
    let text = "";
    process.stdin.on("data", (chunk) => (text += chunk));
    process.stdin.on("end", () => {
      try {
        const h = JSON.parse(text);
        const sms = h.providers?.sms;
        const smsReal = sms === "twilio" || (sms === "none" && process.env.PHONE_SWITCH === "off");
        const real = ["gmail", "resend"].includes(h.providers?.email) && smsReal;
        process.exit(h.ok === true && h.env === "production" && real ? 0 : 1);
      } catch {
        process.exit(1);
      }
    });'; then
    echo "PASS  health ok with real providers"
  else
    echo "FAIL  health ok with real providers"
    failed=1
  fi
fi

[ "$failed" = 0 ] || exit 1
echo "production-gate: every check passed."
