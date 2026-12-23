#!/usr/bin/env bash
# The staging project of My DeMolay Bulgaria (docs/STAGING.md).
#   scripts/staging.sh <check|link|apply|functions|secrets|auth-config|schedules|gate|status> [options]
# Reads .env.staging.local (ignored by git). Never prints a secret.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# The pinned CLI of the repository, after anything already on PATH.
export PATH="$PATH:$ROOT/node_modules/.bin"
exec node "$ROOT/scripts/staging-cli.mjs" "$@"
