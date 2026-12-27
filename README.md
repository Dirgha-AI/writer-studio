<div align="center">
  <img src="assets/banner.png" alt="Writer Studio for long-form drafting, research, citations, revision, and export" width="100%">

# Writer Studio

**One workspace for the long form: outline, draft, research, voice, export.**

[![License: Apache 2.0](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square)](./LICENSE)

</div>

Dirgha is security, control and payment infrastructure for enterprise agents and robots. Writer Studio is an application built on Dirgha: a writing workspace where the agent does the reading and the revision work, and the writer keeps the file. It is not a module of the product.

## What it is

Writer Studio is for work that takes months: papers, novels, screenplays, long research notes. It combines a nested manuscript binder, a real editor, a research agent with citations, and clean export to the formats a publisher or a journal will accept.

It is self-hostable, stores its data in your own PostgreSQL, and talks to whichever model provider you configure. No account is required.

## What it does

- **Structure the book.** Projects, a nested Binder of chapters and scenes, and a backlink graph between documents.
- **Draft with help you can refuse.** Ghost-text completion, saved drafts per document, manuscript evaluation with revision suggestions, and version history so a bad suggestion is one undo away.
- **Do the research inside the manuscript.** PDF upload with vector search over your own corpus, a citation manager with BibTeX import and DOI lookup, OpenAlex search, and web research items that keep their sources.
- **Handle the physical page.** Export to PDF, DOCX, Markdown, LaTeX and EPUB; math OCR from a photo; document OCR for scanned sources.
- **Keep the rest of the pipeline.** Audio transcription for dictation, document-to-podcast narration, worldbuilding with entity extraction, and a film studio surface for script analysis and shot breakdown.
- **Control access.** Per-project role-based access and an API key allowlist.

## How it works

```text
documents ──▶ binder ──▶ drafts ──▶ evaluation ──▶ export
     │                        ▲
     ├──▶ research (RAG, references, OpenAlex)
     └──▶ voice (transcribe, podcast)
```

The server is a TypeScript API in front of PostgreSQL, with one module per surface under `src/`. Model calls are routed by provider and configured by environment variable, so a local model or a different vendor can be swapped in without touching the interface.

## Quick start

Node.js 22 or newer and PostgreSQL.

```bash
git clone https://github.com/Dirgha-AI/writer-studio.git
cd writer-studio
npm install

export DATABASE_URL=postgres://user:pass@host:5432/writer
export ANTHROPIC_API_KEY=...        # at least one provider
export WRITER_API_KEYS=key1,key2    # or WRITER_OPEN=true for local development

npm run dev
```

The server listens on port 3011 by default; set `PORT` to change it.

## Deployment notes

- **Self-hosted application.** You run the server, the database and the storage.
- **`WRITER_OPEN=true` disables auth.** It exists for local development and should never be set on a reachable host.
- **Model output is a suggestion for author review.** Evaluation scores and revision suggestions are suggestions; nothing here is a fact-checker or a plagiarism ruling.
- **Provider keys are yours.** Cost and rate limits are between you and the provider.
- **Each surface is independent.** Disabling one does not affect the others.

## Links

- **API reference:** [README §What it does](README.md#what-it-does) lists every endpoint prefix
- **Sibling application:** [Creator Studio](https://github.com/Dirgha-AI/creator-studio) shares the same workspace model for publishing and audience work
- **Dirgha:** [github.com/Dirgha-AI/dirgha](https://github.com/Dirgha-AI/dirgha)
- **Security:** email [hello@dirgha.ai](mailto:hello@dirgha.ai) with `SECURITY` in the subject

Apache-2.0.
