#!/usr/bin/env bash
# Runs every supabase/tests/concurrency/<domain>_*.sh against $DM_SLOT.
# The scripts commit data, so the caller rebuilds the database afterwards (scripts/db-slot.sh reset).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
: "${DM_SLOT:?export DM_SLOT first}"
shopt -s nullglob
status=0
for f in "$ROOT"/supabase/tests/concurrency/*_*.sh; do
  echo "== $(basename "$f")"
  DATABASE_URL="$("$ROOT/scripts/db-slot.sh" url "$DM_SLOT")" bash "$f" || status=1
done
exit "$status"
