# Changelog

All notable changes to this project are documented here. This format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

Honesty pass over the HTTP surface: everything below was a claim in the README,
or a route, that the code did not honour.

### Added

- **Canonical single-segment API paths.** Every router is now also mounted at
  `/api/writer`, so `GET /api/writer/documents` is real (it was
  `/api/writer/documents/documents`). The doubled 0.1.x paths stay mounted and
  keep working for one release.
- **LaTeX and EPUB export.** `POST /documents/:id/export/latex` returns a
  standalone `article` `.tex`; `export/epub` returns an EPUB 3 package. Both were
  in the README and in the accepted format list with no branch behind them.
- **`WRITER_BILLING_ENABLED` / `WRITER_CREDIT_COST_PER_CALL`.** With billing on,
  each AI route debits `profiles.ai_credits` atomically and refuses with
  `insufficient_credits` (402) when the balance cannot pay.
- **`WRITER_TRUST_PROXY`.** `X-User-Id` is honoured only when this is `true`.
- **`PDF_RENDER_URL`.** PDF export proxies to a renderer you name.

### Changed

- `GET /api/writer/documents/search` is reachable — it was shadowed by
  `/documents/:id`, so `search` was read as a document id.
- `GET /api/writer/workspaces/:id/documents` selects `item_type` and `title`
  (was `type` and `name`, columns that do not exist; the route returned 500).
- `GET /api/writer/documents` answers **500 with a reason** when the database
  fails, instead of an empty list. The legacy `/documents/drafts` list does too.
- CORS now allows `PATCH`, which most routes use.

### Removed

- `src/services/qdrant.ts` — it searched the `user_docs` collection with a
  zero vector, duplicating `services/user-docs.ts`, which embeds the query
  properly. Context assembly now uses the real search only.

### Not a change

- PDF still needs an external renderer. Without `PDF_RENDER_URL` the route
  answers 501 and names the setting; it no longer calls a hard-coded
  `localhost:3001` service that is not in this repo.
