#!/usr/bin/env bash
# Deno for supabase/functions, at the version package.json pins (a `deno` on PATH is not used, so every machine and
# CI check the same way).
#   scripts/deno.sh <check|lint|test|ci> [args...]   type check, lint, unit tests (*.deno.test.ts), or all three
#   scripts/deno.sh --version                        prints the version
#   scripts/deno.sh run|cache|install|...            any other Deno command, with the functions' config
# Tests get no network except this machine, and may read the repository and the environment.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

DIR="supabase/functions"
CONFIG="$DIR/deno.json"
export DENO_JOBS="${DENO_JOBS:-2}" DENO_NO_UPDATE_CHECK=1

deno() { npx --no-install deno "$@"; }

cmd="${1:-}"
[ -n "$cmd" ] || { sed -n '2,7p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2; exit 2; }
shift || true

run_check() { deno check --config "$CONFIG" "${@:-$DIR}"; }
run_lint() { deno lint --config "$CONFIG" "${@:-$DIR}"; }
run_test() {
  deno test --config "$CONFIG" --parallel --no-prompt --permit-no-files \
    --allow-read --allow-env --allow-sys --allow-net=127.0.0.1,localhost "${@:-$DIR}"
}

case "$cmd" in
  check) run_check "$@" ;;
  lint) run_lint "$@" ;;
  test) run_test "$@" ;;
  ci) run_check && run_lint && run_test ;;
  --version | -V) deno --version ;;
  *) deno "$cmd" --config "$CONFIG" "$@" ;;
esac
