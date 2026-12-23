# Library import

Sysadmin script. Reads a manifest (CSV or JSON) and a folder of documents, then uploads each file to the private
`resources` bucket and writes its row through `service_resource_import` (service role, the actor must hold
`system.manage`). The default is a dry run that contacts nothing. Real files and manifests stay outside the repository
(`*.local.csv`, `scripts/library-import/local/` and `scripts/library-import/*.local.json` are ignored by git).

    node scripts/library-import/index.ts --manifest <file> --files-dir <dir> [--dry-run]

    SUPABASE_URL=<url> SUPABASE_SERVICE_ROLE_KEY=<service key> \
      node scripts/library-import/index.ts --manifest <file> --files-dir <dir> --apply \
         --actor-email <sysadmin email> --confirm-project <project ref>

`--apply` needs migration `20260101930420_resources_import.sql` on the target project. The key is read from the
environment only. `--confirm-project` must equal the first label of the host in `SUPABASE_URL`.

## The manifest

A CSV with a header row (or a JSON array, or `{ "resources": [...] }`, with the same keys). A `.json` extension selects
JSON; anything else is read as CSV. An unknown column is refused. See `fixtures/manifest.sample.csv`.

| column           | required | meaning                                                                                       |
| ---------------- | -------- | --------------------------------------------------------------------------------------------- |
| `import_key`     | yes      | Stable key, up to 200 characters. The same key on a second run updates or skips the resource. |
| `file`           | yes      | Path relative to `--files-dir`, no `..`. Extension picks the file type.                       |
| `title_bg`       | yes\*    | Title in Bulgarian, up to 160 characters.                                                     |
| `title_en`       | yes\*    | Title in English, up to 160 characters. \*At least one of the two titles must be filled.      |
| `category`       | yes      | `new_members`, `meetings`, `events`, `policies`, `leadership`, `rituals`, `forms`, `branding` |
| `description_bg` | no       | Up to 5000 characters.                                                                        |
| `description_en` | no       | Up to 5000 characters.                                                                        |
| `language`       | no       | `en`, `bg` or `both`. Default: `both` when both titles are filled, else the one that is.     |
| `visibility`     | no       | `all_members` (default) or `leadership` (post and event creators only).                       |
| `version`        | no       | `1`, `1.2` or `1.2.3` (up to three digits each). Default `1.0`.                               |

Imported resources are national (no chapter). Audience is `visibility` plus the category rule of the app: the
`rituals` category is readable only by holders of the ritual read right, and is PDF only, up to 15 MiB (the download
function watermarks a ritual per reader).

Allowed files: pdf, docx, xlsx, pptx, png, jpg/jpeg, svg, zip, mp4, txt; 1 byte up to 500 MiB (524288000). The first
bytes must match the type (for example a `.pdf` must start with `%PDF-`).

## What it does

- Dry run: validates every row, reads each file to size and fingerprint it, prints the counts and, per row, the key, the
  title and the target path. It never prints file content. Exit code 1 when there are problems.
- Target path: `national/<resource id>/<first 16 hex of the SHA-256>.<type>`. The resource id is derived from the import
  key, so it never changes. Changed bytes give a new path; the old object stays (see below).
- `--apply`: refuses any problem first. Then for each batch of 25 rows: uploads the files that are not yet in storage,
  and calls `service_resource_import`, which re-reads size and content type from the stored object, validates titles,
  category, language, visibility and version like the app, creates or updates the row, and writes one `resource.imported`
  audit entry per created or changed resource. No notification is sent. Titles with only one language are marked
  `missing` for the other; complete ones are marked `needs_review`.
- Idempotent: a second run with the same manifest and files uploads nothing and reports every row as unchanged.
- A resource that was archived in the app stays archived when the import updates it.

## Safety guard

A file is refused before it is read when its path holds a folder named `4-ritual-restricted` or `5-personal-data`, in
any letter case, with `/` or `\` separators. The check runs on the listed path and again on the real path after links
are resolved, so a link into such a folder is refused too. A `--files-dir` inside such a folder aborts the run.

Problems print the row number, a code and a field name. They never print a cell.

## Known limits

- Replacing a file leaves the previous object in the bucket: the storage sweeper does not clean the `resources`
  bucket for superseded objects. It is small and harmless but it stays until someone removes it.
- Removing a resource from the manifest does not archive or delete it. Archive it in the app.
- Chapter-level resources are not imported; use the app for those.
