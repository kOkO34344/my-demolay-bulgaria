# Past-events import

Sysadmin script. Reads the old-app CSV from a local path and writes past events and their photos through
`service_event_import`. The default is a dry run that contacts nothing. Real files stay outside the repository
(`*.local.csv` and `scripts/events-import/local/` are ignored by git).

    node scripts/events-import/index.ts --csv <file> [--photos-dir <dir>] [--dry-run]
    node scripts/events-import/index.ts --csv <file> --photos-dir <dir> --apply --actor-email <sysadmin> \
         --organizer-user-id <member uuid> --confirm-project <ref>

## The `restricted` column

- `yes` means participants only. The event stays visible; its participants and its summary do not.
- A restricted row may list no photos. A gallery would show the people the restriction protects.
- The importer reports `restricted_with_photos` (row number and field only) and blocks `--apply` until the photos
  cell of that row is empty.
- The summary of a restricted row is dropped on import.

Problems print the row number, a code and a field name. They never print a cell.
