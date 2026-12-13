#!/usr/bin/env bash
# Database slots: one Postgres-only Supabase stack per slot, so parallel builders never share a DB.
#   scripts/db-slot.sh <up|down|reset|test|psql|url|status|down-all> [N] [args...]
# N resolves from the argument, then $DM_SLOT; with neither the script exits with an error.
# Slot 0 uses the committed supabase/ directory; slots >= 1 use .db-slots/<N> (render-slot-config.mjs).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

EXCLUDE="gotrue,realtime,storage-api,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor"
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/dmapp"
NOISE='new version|regularly|new local stack|Coding agents|Steps and|To switch|faster, lighter'

usage() {
  sed -n '2,5p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

cmd="${1:-}"
[ -n "$cmd" ] || usage
shift || true

if [ "$cmd" = "down-all" ]; then
  N=""
elif [[ "${1:-}" =~ ^[0-9]+$ ]]; then
  N="$1"
  shift
else
  N="${DM_SLOT:-}"
fi
if [ "$cmd" != "down-all" ] && [ -z "$N" ]; then
  echo "db-slot: no slot given. Pass N or export DM_SLOT (0 foundation, 1 content ... 7 integration, 8 M2b/M2c database items)." >&2
  exit 2
fi

project_id() { if [ "$1" = "0" ]; then echo dmapp; else echo "dm-slot$1"; fi; }
db_port() { echo $((54322 + 1000 * $1)); }

supa() {
  local n="$1"
  shift
  if [ "$n" = "0" ]; then
    npx --no-install supabase "$@"
  else
    npx --no-install supabase --workdir ".db-slots/$n" "$@"
  fi
}

prepare() {
  [ "$1" = "0" ] && return 0
  node scripts/render-slot-config.mjs "$1" >/dev/null
}

container_running() {
  [ "$(docker inspect -f '{{.State.Running}}' "supabase_db_$(project_id "$1")" 2>/dev/null || echo false)" = "true" ]
}

claim_owner() {
  local f="$CACHE/slot-$1.owner"
  mkdir -p "$CACHE"
  if [ -f "$f" ]; then
    local owner
    owner="$(cat "$f")"
    if [ "$owner" != "$ROOT" ] && [ -d "$owner" ] && [ -z "${DM_SLOT_TAKEOVER:-}" ]; then
      echo "db-slot: slot $1 is owned by another worktree ($owner). Set DM_SLOT_TAKEOVER=1 to take it over." >&2
      exit 3
    fi
  fi
  echo "$ROOT" >"$f"
}

case "$cmd" in
  up)
    claim_owner "$N"
    prepare "$N"
    if container_running "$N"; then
      echo "slot $N already running"
    else
      supa "$N" start -x "$EXCLUDE" 2>&1 | grep -v -E "$NOISE" || true
      container_running "$N" || { echo "db-slot: slot $N failed to start" >&2; exit 1; }
    fi
    ;;
  down)
    supa "$N" stop --no-backup 2>&1 | grep -v -E "$NOISE" || true
    rm -f "$CACHE/slot-$N.owner"
    ;;
  down-all)
    for d in .db-slots/*/; do
      [ -d "$d" ] || continue
      n="$(basename "$d")"
      supa "$n" stop --no-backup >/dev/null 2>&1 || true
      rm -f "$CACHE/slot-$n.owner"
    done
    supa 0 stop --no-backup >/dev/null 2>&1 || true
    rm -f "$CACHE/slot-0.owner"
    ;;
  reset)
    prepare "$N"
    supa "$N" db reset 2>&1 | grep -v -E "$NOISE"
    exit "${PIPESTATUS[0]}"
    ;;
  test)
    prepare "$N"
    args=()
    for a in "$@"; do
      case "$a" in /*) args+=("$a") ;; *) args+=("$ROOT/$a") ;; esac
    done
    supa "$N" test db ${args[@]+"${args[@]}"} 2>&1 | grep -v -E "$NOISE"
    exit "${PIPESTATUS[0]}"
    ;;
  psql)
    exec docker exec -i "supabase_db_$(project_id "$N")" psql -U postgres -X "$@"
    ;;
  url)
    echo "postgresql://postgres:postgres@127.0.0.1:$(db_port "$N")/postgres"
    ;;
  status)
    if container_running "$N"; then
      echo "slot $N: running on port $(db_port "$N")"
    else
      echo "slot $N: stopped"
      exit 1
    fi
    ;;
  *)
    usage
    ;;
esac
