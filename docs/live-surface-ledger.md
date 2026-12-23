# Live-surface ledger — writer-studio, 23 December 2026

WR-07 was ruled as **extract first, delete only what is provably unused**. This
file is the ledger that ruling asks for: what was live, what was provably not,
where each piece of code went, and what the deletion rests on.

## What the evidence says, and what it does not

Read-only survey (SANC-59, pinned at writer-studio `352403a3`):

- `rg 'api/writer'` and `rg 'writer/(film|podcast|plagiarism|ocr|transcribe)'`
  across `salikshah/dirgha-web` — source, `dist/`, `dist-ssr/`, `backend/` —
  **zero hits**.
- `rg 'api/writer'` across `Dirgha-AI/dirgha` `src/` at `merge-224`: **zero
  hits**.
- On dirgha-server: nothing listening on 3011 (writer-studio) or 3001 (the PDF
  renderer it used to proxy to); `pm2 ls` empty.

That is enough to move code. It is **not** proof that nobody calls these routes:
traffic on any host we did not inspect — another deployment, a script, a
customer — is unknown, and the server itself was unreachable from 05:52 UTC on
23 December, so no access log could be read. Every extracted route therefore
keeps answering, under its old URL, with `410 Gone` and the name of its
successor (`src/legacy/extracted-surfaces.ts`), so the first week of
`/api/writer/*` access logs can still count callers.

| Check | Recorded | Result |
|---|---|---|
| Code references in web + CLI repos | 2026-12-23, SANC-59 | zero |
| Listening ports 3011 / 3001 on dirgha-server | 2026-12-23, SANC-59 | nothing listening; `pm2 ls` empty |
| `/api/writer/*` access logs after deploy | **not yet run** | 410 shims live; read the log on 2026-12-30 |
| A 410 logged in that week | — | restore the route from the successor repo instead of keeping the shim |

## The ledger

Sizes are bytes at `352403a3`; full sha256 for each file is in the successor
repo's `PROVENANCE.md`.

| Surface | File(s) | Size | In-repo callers | Decision | Successor |
|---|---|---|---|---|---|
| Film studio (`/api/writer/film-studio`) | `routes/film-studio.ts` | 22,392 | `app.ts` mount only | **extract** | `Dirgha-AI/writer-studio-film` @ `55f56fb` |
| Podcast (`/api/writer/podcast`) | `routes/podcast.ts`, `config.ts` `tts` block | 5,418 | `app.ts` mount only | **extract** | `Dirgha-AI/writer-studio-podcast` @ `30a2f67` |
| OCR (`/api/writer/ocr`) | `routes/ocr.ts` | 4,074 | `app.ts` mount only | **extract** | `Dirgha-AI/writer-studio-ocr` @ `7b846d5` |
| Transcribe (`/api/writer/transcribe`) | `routes/transcribe.ts` | 4,186 | `app.ts` mount only | **extract** | `Dirgha-AI/writer-studio-transcribe` @ `1eab5ce` |
| MiroFish bridge | `routes/worldbuilding-mirofish.ts` | 2,184 | imported at `worldbuilding.ts:13-18`, **no call site** | **extract** | `Dirgha-AI/writer-studio-mirofish` @ `378084b` |
| Plagiarism (`/api/writer/plagiarism`) | `routes/plagiarism.ts` | — | `app.ts` mount only | **delete** | none |
| Zero-vector vector search | `services/qdrant.ts` | 1,556 | `writer-context-builder.ts:20` | **delete** | none (real search is `services/user-docs.ts`) |
| Always-allow billing | `middleware/billing-guard.ts` | 544 | 8 routes | **not deleted here** — see below | `writer-studio#2` |

### Why plagiarism is a deletion and not an extraction

`POST /plagiarism/check` embeds the text, searches the caller's own Qdrant
collection, and then asks a model (`kimi-k2`) to return a 0–100 "unoriginality"
score. That is a model's opinion presented as a similarity measure — the repo's
README claimed "Similarity detection" and the code cannot do it. There is
nothing to preserve: extracting it would preserve a false claim in a new place.
It is deleted and the URL answers 410 with `successor: null`.

### Why `services/qdrant.ts` is a deletion

`searchDocuments()` posted `new Array(1536).fill(0)` as the query vector, so
every hit was a fixed, arbitrary neighbour file; `user-docs.ts` already embeds
the query properly and filters by `user_id`. `writer-context-builder.ts` now
calls `searchUserDocs` only. This is the same deletion `writer-studio#2` makes.

### `middleware/billing-guard.ts` — deliberately not deleted

The ruling named the always-allow stub for deletion. It is **not** deleted in
this PR, because `writer-studio#2` (`fix/honesty`, open, same base) replaces
that file with a real `WRITER_BILLING_ENABLED` / `WRITER_CREDIT_COST_PER_CALL`
implementation that debits `profiles.ai_credits` and refuses with 402, and adds
`tests/contract/billing-guard.contract.test.ts`. Deleting it here would delete
that work and its tests on rebase, and would break the imports of eight
surviving routes. Once #2 lands there is no always-allow stub left in the tree:
the honest outcome the ruling asked for. If #2 is abandoned, deleting the file
is a mechanical follow-up (eight import sites, no replacement seam).

## What this PR does not do, named for the follow-up

The rest of WR-07 is deferred to **WR-07b** (follow-up PR against `main`), so
that the extraction and the deletions the ruling gates are not held behind a
database rewrite:

- pgvector + Postgres FTS hybrid (RRF) replacing Qdrant and the three embedding
  paths (`services/user-docs.ts`, `routes/rag.ts`, the plagiarism embedder now
  gone);
- `services/ai/` registry (tier → model → price) and one streaming helper that
  returns usage, so **per-call usage is recorded** — the one gate item in the
  brief that is not met by this PR;
- merging `worldbuilding.ts` + `story-universes.ts` + the `manuscript_*`
  tables into one canon model;
- CSL-JSON references.

## Gate status for this PR

| Gate | Status |
|---|---|
| suite green (CI: typecheck, contract, migrate-from-empty, integration) | run on the PR head |
| migrate-from-empty | untouched by this PR; CI re-runs it |
| per-call usage recorded | **deferred to WR-07b** |
| removal changelog | `CHANGELOG.md` — one line per removed surface naming its successor |
| access-log check recorded | above: logs unreadable while the server is down; 410 shims keep the signal alive until 2026-12-30 |
