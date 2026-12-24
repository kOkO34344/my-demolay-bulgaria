# Legal texts

The five legal documents of My DeMolay Bulgaria, one Markdown file per document and language:

| Document                              | Files                            |
| ------------------------------------- | -------------------------------- |
| Privacy notice                        | `privacy.bg.md`, `privacy.en.md` |
| Terms of use                          | `terms.bg.md`, `terms.en.md`     |
| Youth protection and messaging policy | `youth.bg.md`, `youth.en.md`     |
| Photo and video consent               | `photo.bg.md`, `photo.en.md`     |
| Parent consent                        | `parent.bg.md`, `parent.en.md`   |

The Bulgarian text is the binding one. The files are rendered by the app (`/legal`, `/legal/:slug`)
through a small parser for a restricted subset of Markdown (`src/features/legal/markdownParse.ts`).

## File format

The first lines are a front matter fenced by `---`, with `key: value` lines and no other YAML:

```
---
title: The title of the document
version: 2027-01
effective: 2027-01-15
status: final
---
```

- `version` is `YYYY-MM`; `effective` is an ISO date; `status` must be `final` for a release.
- Both languages of a document carry the **same** `version` and `effective`.
- The contact addresses are never written in the text. Write the tokens `{{privacy_contact}}` and
  `{{youth_contact}}`; the app fills them from `VITE_LEGAL_PRIVACY_CONTACT` and
  `VITE_LEGAL_YOUTH_CONTACT` (deployment configuration).
- Allowed: headings 1 to 4, paragraphs, bold, italic, inline code, lists (two levels), quotes,
  horizontal rules, pipe tables, links to `https:`, `mailto:` and `/legal/…`, hard line breaks.
  Everything else (raw HTML, images, other link schemes) shows as literal text.
- No single-brace `{…}` placeholder, no `TODO`, `DRAFT`, `ПРОЕКТ`, `[ЗА ЮРИСТ`, `FOR COUNSEL`,
  `[UNVERIFIED]` or `[ДАТА]`, no phone number and no personal e-mail address.

## How to publish a new version

1. Edit the text in **both** languages.
2. Change `version` and `effective` in **both** languages of every document you changed.
3. Add the next `consent_documents` row with a migration (the versions in the database decide what
   people have to accept again).
4. Update the three bundle versions: `privacy` is the privacy notice; `terms` is the latest of
   terms, youth protection and parent consent; `photo` is the photo consent
   (`consentVersionOf(kind)` in `src/features/legal/legalContent.ts` derives them).
5. Run `npm run check:legal` and the unit tests. The parity test names what disagrees.

Before a production build, `npm run check:legal -- --env` also checks that the two contact
variables are set and are not the example values of `.env.example`.

## Test texts

`__fixtures__/` holds ten **fictional** texts in the same format, for the unit tests. They are
loaded only by test files and are not part of the production bundle. Never put real legal text,
names or addresses there. `npm run check:legal -- --fixtures` checks that folder instead.
