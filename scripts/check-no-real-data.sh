#!/usr/bin/env bash
# Guard against real member data in the repository (M2d.0 edit (i)). Fails when
#  - a path that must stay local is tracked by git, or
#  - a tracked file under the importer fixtures holds an email outside the fictional domains, or
#  - a tracked importer fixture or seed holds a six-digit number starting 43, 44 or 45 that reads as a DeM ID, or
#  - a tracked importer fixture or seed holds a Bulgarian mobile number that is not one of the fictional patterns
#    (+359 000 000 xxx, +359 888 000 xxx).
# Run from the repo root: npm run check:no-real-data
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

fail=0
err() { echo "check-no-real-data: $*" >&2; fail=1; }

# Local-only paths (the same patterns as .gitignore).
while IFS= read -r f; do
  [ -n "$f" ] || continue
  case "$f" in
    private-data/* | .people-import-out/* | scripts/people-import/out/* | scripts/people-import/*.local.json | scripts/events-import/local/* | *.local.csv)
      err "$f is tracked: real data stays on the sysadmin's machine and is never committed" ;;
  esac
done < <(git ls-files)

# Emails in the fixtures: only example.test, example.org and *.invalid.
for fixtures in scripts/people-import/fixtures scripts/events-import/fixtures; do
  [ -d "$fixtures" ] || continue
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
done

# DeM-like IDs and Bulgarian mobile numbers in fixtures and seeds. The importer fixtures carry fictional IDs from 99xxxx.
scan_paths=(scripts/people-import/fixtures scripts/events-import/fixtures supabase/seeds supabase/fixtures)
while IFS= read -r f; do
  [ -f "$f" ] || continue
  if grep -E -q '(^|[^0-9A-Za-z])4[345][0-9]{4}([^0-9A-Za-z]|$)' "$f"; then
    err "$f: a six-digit number starting 43, 44 or 45 (looks like a DeM ID)"
  fi
  while IFS= read -r phone; do
    [ -n "$phone" ] || continue
    digits="$(printf '%s' "$phone" | tr -cd '0-9')"
    case "$digits" in
      359888000[0-9][0-9][0-9] | 00359888000[0-9][0-9][0-9] | 0888000[0-9][0-9][0-9]) ;;
      *) err "$f: a Bulgarian mobile number that is not a fictional pattern" ;;
    esac
  done < <(grep -E -o '(\+359|00359|(^|[^0-9])0)[ -]?8[0-9]([ -]?[0-9]){7}' "$f" | sed -E 's/^[^+0-9]//' || true)
done < <(git ls-files "${scan_paths[@]}")

if [ "$fail" -ne 0 ]; then exit 1; fi
echo "check-no-real-data: ok"
