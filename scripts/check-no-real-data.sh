#!/usr/bin/env bash
# Guard against real member data in the repository (M2d.0 edit (i)). Fails when
#  - a path that must stay local is tracked by git, or
#  - a tracked file under scripts/people-import/fixtures holds an email outside the fictional domains.
# Run from the repo root: npm run check:no-real-data
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

fail=0
err() { echo "check-no-real-data: $*" >&2; fail=1; }

# Local-only paths (the same patterns as .gitignore).
while IFS= read -r f; do
  [ -n "$f" ] || continue
  case "$f" in
    private-data/* | .people-import-out/* | scripts/people-import/out/* | scripts/people-import/*.local.json | *.local.csv)
      err "$f is tracked: real data stays on the sysadmin's machine and is never committed" ;;
  esac
done < <(git ls-files)

# Emails in the fixtures: only example.test, example.org and *.invalid.
fixtures=scripts/people-import/fixtures
if [ -d "$fixtures" ]; then
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    [ -f "$f" ] || continue
    while IFS= read -r email; do
      domain="${email##*@}"
      domain="$(printf '%s' "$domain" | tr '[:upper:]' '[:lower:]')"
      case "$domain" in
        example.test | example.org | *.invalid) ;;
        *) err "$f: email with a non-fictional domain ($domain)" ;;
      esac
    done < <(grep -E -o '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' "$f" || true)
  done < <(git ls-files "$fixtures")
fi

if [ "$fail" -ne 0 ]; then exit 1; fi
echo "check-no-real-data: ok"
