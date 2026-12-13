#!/usr/bin/env bash
# RSVP overbooking (bug 4): 20 concurrent sessions reply "going" to a capacity-5 event; exactly 5 win and 15
# get messages.errors.eventFull. Round 2 lowers the capacity to 3 while further replies race it.
# Run through `npm run db:concurrency` (DATABASE_URL points at $DM_SLOT). It commits data; the caller resets.
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL is required (run through npm run db:concurrency)}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
fail=0
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"

# psql on the host when present, otherwise inside the slot container (scripts/db-slot.sh psql, needs DM_SLOT)
run_psql() {
  if command -v psql >/dev/null 2>&1; then psql "$DATABASE_URL" -X "$@"; else "$ROOT/scripts/db-slot.sh" psql "$DM_SLOT" "$@"; fi
}
q() { run_psql -v ON_ERROR_STOP=1 -qAt -c "$1"; }

as_user() { # $1 persona key, $2 sql, $3 output file
  run_psql -qAt -v ON_ERROR_STOP=1 >"$3" 2>&1 <<SQL || true
set role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', tests.uid('$1'), 'role', 'authenticated', 'aud', 'authenticated')::text, false) \\gset
select set_config('request.jwt.claim.sub', tests.uid('$1')::text, false) \\gset
$2
SQL
}

check() { # $1 description, $2 actual, $3 expected
  if [ "$2" = "$3" ]; then echo "ok   $1 ($2)"; else echo "FAIL $1: got $2, expected $3"; fail=1; fi
}

# ---- round 1: 20 sessions, capacity 5 ----------------------------------------------------------------
EV_A="$(q "select tests.events_concurrency_setup('a', 5)")"
for n in $(seq 1 20); do
  as_user "events-conc-user-$n" "select public.rsvp_set('$EV_A', 'going');" "$OUT/a$n.txt" &
done
wait
going="$(q "select count(*) from public.rsvps where event_id = '$EV_A' and status = 'going'")"
full="$(grep -l 'messages.errors.eventFull' "$OUT"/a*.txt 2>/dev/null | wc -l | tr -d ' ')"
check "round 1: going rows on a capacity-5 event" "$going" "5"
check "round 1: refused with messages.errors.eventFull" "$full" "15"

# ---- round 2: capacity lowered to 3 while replies race it --------------------------------------------
EV_B="$(q "select tests.events_concurrency_setup('b', 10)")"
as_user "u-s12" "select public.set_event_capacity('$EV_B', 3);" "$OUT/cap.txt" &
for n in $(seq 1 20); do
  as_user "events-conc-user-$n" "select public.rsvp_set('$EV_B', 'going');" "$OUT/b$n.txt" &
done
wait
final_cap="$(q "select capacity from public.events where id = '$EV_B'")"
going_b="$(q "select count(*) from public.rsvps where event_id = '$EV_B' and status = 'going'")"
if [ "$going_b" -le "$final_cap" ]; then
  echo "ok   round 2: going ($going_b) never exceeds the final capacity ($final_cap)"
else
  echo "FAIL round 2: going $going_b exceeds capacity $final_cap"
  fail=1
fi
if [ "$final_cap" = "3" ]; then
  check "round 2: the capacity change was applied and fills exactly" "$going_b" "3"
fi

exit "$fail"
