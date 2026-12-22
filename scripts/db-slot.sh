#!/usr/bin/env bash
# Database slots: one Postgres-only Supabase stack per slot, so parallel builders never share a DB.
#   scripts/db-slot.sh <up|down|reset|test|psql|url|status|env|api-url|down-all> [N] [args...]
# N resolves from the argument, then $DM_SLOT; with neither the script exits with an error.
# Slot 0 uses the committed supabase/ directory; slots >= 1 use .db-slots/<N> (render-slot-config.mjs).
# Slots: 0 foundation, 1 content ... 7 integration, 8 M2b/M2c/M4a/M2d database items (M2e to M2g one after another), 9 to 11 full stacks.
# DM_STACK=full (slots 1 to 11) starts the services the member app needs (auth, REST, storage, mail)
# with the e2e overrides of render-slot-config.mjs; the default is a database-only stack.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

EXCLUDE_DB="gotrue,realtime,storage-api,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor"
EXCLUDE_FULL="realtime,imgproxy,studio,edge-runtime,logflare,vector,supavisor,postgres-meta"
FULL=0
[ "${DM_STACK:-}" = "full" ] && FULL=1
EXCLUDE="$EXCLUDE_DB"
[ "$FULL" = "1" ] && EXCLUDE="$EXCLUDE_FULL"
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/dmapp"
NOISE='new version|regularly|new local stack|Coding agents|Steps and|To switch|faster, lighter|^\{"(DB_URL|version)"'

usage() {
  sed -n '2,7p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2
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
  echo "db-slot: no slot given. Pass N or export DM_SLOT (0 foundation, 1 content ... 7 integration, 8 M2b/M2c/M4a/M2d database items (M2e to M2g one after another), 9 to 11 full stacks)." >&2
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
  if [ "$FULL" = "1" ]; then
    node scripts/render-slot-config.mjs "$1" --stack full >/dev/null
  else
    node scripts/render-slot-config.mjs "$1" >/dev/null
  fi
}

# The ports and keys of a running full stack, as KEY=value lines.
status_env() {
  supa "$1" status -o env 2>/dev/null | grep -v -E "$NOISE" || true
}

env_value() { # env_value <status output> <KEY>
  printf '%s\n' "$1" | sed -n "s/^$2=\"\{0,1\}\([^\"]*\)\"\{0,1\}\$/\1/p" | head -n 1
}

api_url() {
  echo "http://127.0.0.1:$((54321 + 1000 * $1))"
}

auth_container_running() {
  [ "$(docker inspect -f '{{.State.Running}}' "supabase_auth_$(project_id "$1")" 2>/dev/null || echo false)" = "true" ]
}

# Polls the three service endpoints of a full stack for at most 120 s; prints the logs of a failing one.
wait_for_services() {
  local n="$1" env_out url key
  env_out="$(status_env "$n")"
  url="$(env_value "$env_out" API_URL)"
  key="$(env_value "$env_out" PUBLISHABLE_KEY)"
  [ -n "$key" ] || key="$(env_value "$env_out" ANON_KEY)"
  [ -n "$url" ] || url="$(api_url "$n")"
  local deadline=$((SECONDS + 120)) failing=""
  local probes=("auth|auth/v1/health" "rest|rest/v1/" "storage|storage/v1/status")
  for probe in "${probes[@]}"; do
    local svc="${probe%%|*}" path="${probe#*|}"
    while :; do
      local code
      code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -H "apikey: $key" -H "Authorization: Bearer $key" "$url/$path" || true)"
      if [[ "$code" =~ ^2 ]]; then break; fi
      if [ "$SECONDS" -ge "$deadline" ]; then
        failing="$svc"
        break 2
      fi
      sleep 2
    done
  done
  if [ -n "$failing" ]; then
    echo "db-slot: the $failing service of slot $n did not become healthy within 120 s." >&2
    docker logs --tail 80 "supabase_${failing}_$(project_id "$n")" >&2 2>&1 || true
    return 1
  fi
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

if [ "$FULL" = "1" ] && [ "$cmd" != "down" ] && [ "$cmd" != "down-all" ]; then
  if [ "$N" = "0" ]; then
    echo "db-slot: DM_STACK=full needs a slot from 1 to 11 (the committed config of slot 0 carries no e2e overrides)." >&2
    exit 2
  fi
fi

case "$cmd" in
  up)
    claim_owner "$N"
    prepare "$N"
    if container_running "$N"; then
      if [ "$FULL" = "1" ] && ! auth_container_running "$N"; then
        echo "db-slot: slot $N runs as a database-only stack; run 'scripts/db-slot.sh down $N' first." >&2
        exit 1
      fi
      echo "slot $N already running"
    else
      supa "$N" start -x "$EXCLUDE" 2>&1 | grep -v -E "$NOISE" || true
      container_running "$N" || { echo "db-slot: slot $N failed to start" >&2; exit 1; }
    fi
    if [ "$FULL" = "1" ]; then
      wait_for_services "$N" || exit 1
    fi
    ;;
  env)
    out="$(status_env "$N")"
    [ -n "$out" ] || { echo "db-slot: slot $N is not running" >&2; exit 1; }
    url="$(env_value "$out" API_URL)"
    anon="$(env_value "$out" PUBLISHABLE_KEY)"; [ -n "$anon" ] || anon="$(env_value "$out" ANON_KEY)"
    service="$(env_value "$out" SECRET_KEY)"; [ -n "$service" ] || service="$(env_value "$out" SERVICE_ROLE_KEY)"
    mail="$(env_value "$out" MAILPIT_URL)"; [ -n "$mail" ] || mail="$(env_value "$out" INBUCKET_URL)"
    printf 'SUPABASE_URL=%s\nSUPABASE_ANON_KEY=%s\nSUPABASE_SERVICE_ROLE_KEY=%s\nMAIL_URL=%s\n' "$url" "$anon" "$service" "$mail"
    ;;
  api-url)
    api_url "$N"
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
