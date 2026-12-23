# Changelog

All notable changes to this project are documented here. This format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Removed

- **Film studio** (`/api/writer/film-studio`) — extracted unchanged to
  [Dirgha-AI/writer-studio-film](https://github.com/Dirgha-AI/writer-studio-film)
  at `55f56fb`. The old path answers `410 Gone` with the successor until one
  week of access logs shows no caller.
- **Podcast** (`/api/writer/podcast`) — extracted unchanged to
  [Dirgha-AI/writer-studio-podcast](https://github.com/Dirgha-AI/writer-studio-podcast)
  at `30a2f67`; the `tts` block in `src/config.ts` went with it.
- **OCR** (`/api/writer/ocr`) — extracted unchanged to
  [Dirgha-AI/writer-studio-ocr](https://github.com/Dirgha-AI/writer-studio-ocr)
  at `7b846d5`. Only `POST /ocr/math` ever existed; the README's "document OCR"
  was never implemented.
- **Transcribe** (`/api/writer/transcribe`) — extracted unchanged to
  [Dirgha-AI/writer-studio-transcribe](https://github.com/Dirgha-AI/writer-studio-transcribe)
  at `1eab5ce`.
- **MiroFish bridge** (`src/routes/worldbuilding-mirofish.ts`) — extracted to
  [Dirgha-AI/writer-studio-mirofish](https://github.com/Dirgha-AI/writer-studio-mirofish)
  at `378084b`. It was imported by `worldbuilding.ts` and never called;
  worldbuilding is AI simulation only.
- **Plagiarism** (`/api/writer/plagiarism`) — deleted. The route returned a
  language model's opinion as a plagiarism score; there is no successor.
- **`src/services/qdrant.ts`** — deleted. It searched the user collection with a
  zero vector; context assembly now uses `services/user-docs.ts` only.

### Added

- `src/legacy/extracted-surfaces.ts` — `410 Gone` shims on the removed prefixes
  naming the successor repository, mounted by default (`WRITER_LEGACY_SHIMS=off`
  unmounts them). They exist so `/api/writer/*` access logs can still record a
  caller for one week; delete the file when that week is silent.
- `docs/live-surface-ledger.md` — what was extracted to where, what was deleted
  and on what evidence, and what the access-log check still has to show.
- Contract test `tests/contract/extracted-surfaces.contract.test.ts`.
