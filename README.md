<div align="center">
  <img src="assets/banner.svg" alt="Writer Studio banner: long-form writing studio for manuscripts and research" width="100%">
</div>

# Writer Studio

Self-hostable long-form writing studio for manuscripts, research, screenplays, and AI-assisted drafting.

## What is Writer Studio?

Writer Studio is one self-hostable workspace for long-form writing: papers, novels, screenplays, and research notes. You outline in a nested binder, draft in an editor, consult research and reference material, work with AI assistance from providers you configure, and export finished work to PDF, DOCX, Markdown, LaTeX, or EPUB from a single server you operate.

## Who is it for?

- Authors drafting novels, papers, and screenplays who want one workspace instead of five tools.
- Researchers managing references, research items, and manuscript versions together.
- Small teams that need a self-hosted writing service with role-based access control.
- Builders who want document, evaluation, and export APIs they can compose behind their own interface.

## How it works

1. Create a writing project and outline it in the binder, a nested chapter and scene tree.
2. Draft documents and chapters in the editor, with versions, AI drafts, and backlinks tracked per document.
3. Bring in research: references with citation import, research items, and PDF-grounded question answering.
4. Use configured AI providers for drafting assistance, evaluation, autocomplete, and story or scientist helpers. The router dispatches by model name prefix to Anthropic, OpenAI, Groq, or NVIDIA.
5. Export the finished manuscript to PDF, DOCX, Markdown, LaTeX, or EPUB.

Capability groups include documents, projects, and binder; drafts, evaluations, and versions; export; retrieval, references, and research items; story universes, scenes, and the scientist assistant; OCR, academic search, backlinks, plagiarism similarity, transcription, podcast generation, and film-studio script analysis. Worldbuilding simulation can delegate to the separate MiroFish service over HTTP, and falls back to direct AI simulation when it is not configured.

## Install / quick start

Requires Node.js 20 or newer and a PostgreSQL database.

```bash
git clone https://github.com/Dirgha-AI/writer-studio.git
cd writer-studio
npm ci

# Required
export DATABASE_URL=your_database_url_here

# AI providers (at least one)
export ANTHROPIC_API_KEY=your_anthropic_api_key_here
export OPENAI_API_KEY=your_openai_api_key_here
export GROQ_API_KEY=your_groq_api_key_here
export NVIDIA_API_KEY=your_nvidia_api_key_here

# Auth
export WRITER_API_KEYS=your_api_keys_here
# or, for local development only:
export WRITER_OPEN=true

npm run dev
```

The server starts on port 3011, overridable with the `PORT` variable. Requests carry `Authorization: Bearer your_api_key_here` unless open mode is enabled for local development. Replace the auth middleware with your own identity system when you embed the service.

Optional integrations (object storage, vector search, and text-to-speech providers) are configured by environment variables documented in the configuration section of the source tree; set only the ones you use.

## Trust and limits

- Self-hosted means your data stays in your PostgreSQL database and your storage. Provider API keys are read by the server from its environment and belong only there.
- Never enable `WRITER_OPEN=true` outside local development: it disables authentication.
- Tables are created by the route files on first use. Back up the database like any other production data store.
- MiroFish is a separate AGPL-3.0 service. This repository talks to it over HTTP only and never imports its code; do not merge the two codebases.
- AI assistance depends on the providers you configure. Their availability, pricing, and data terms are yours to manage under your own accounts.

## How it fits the Dirgha suite

Writer Studio is an application workspace built on the open Dirgha stack: long-form creation as a self-hostable service, rather than a hosted-only product.

- [Creator Studio](https://github.com/Dirgha-AI/creator-studio) is the companion workspace for publishing and monetizing what gets written here, with a content bridge between the two.
- [Dirgha](https://github.com/Dirgha-AI/dirgha) provides the local agent runtime that can work against this API from a developer machine.
- [Lokahi](https://github.com/Dirgha-AI/lokahi) provides the policy gate for tool calls when agents act on manuscripts or research stores.
- [Dirgha Skills](https://github.com/Dirgha-AI/dirgha-skills) distributes open agent skills, including the writing and content procedures a studio session can load.

## Frequently asked questions

### Which AI providers does Writer Studio support?

Anthropic, OpenAI, Groq, and NVIDIA models are routed by model name prefix. Configure at least one provider key and request models for that provider.

### Is a database required?

Yes. Writer Studio stores documents, projects, versions, and research items in PostgreSQL, specified by `DATABASE_URL`.

### How does authentication work?

By default, requests must present a bearer token from the `WRITER_API_KEYS` allowlist. The auth middleware is a small replaceable interface if you use an external identity system.

### Can I export a finished manuscript?

Yes. Export supports PDF, DOCX, Markdown, LaTeX, and EPUB from the same workspace, so a draft can move to submission without retyping it.

### Is the worldbuilding simulation service required?

No. Without `MIROFISH_URL`, worldbuilding endpoints fall back to direct AI simulation. MiroFish remains a separate service under its own license.

## Canonical links

- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md)
- [Code of conduct](CODE_OF_CONDUCT.md)
- [Security](SECURITY.md)
- [Support](SUPPORT.md)
- [License](LICENSE)
- [Third-party notices](NOTICE.md)
- [Releases](https://github.com/Dirgha-AI/writer-studio/releases)

Report vulnerabilities privately to [hello@dirgha.ai](mailto:hello@dirgha.ai) with `SECURITY` in the subject. See [SECURITY.md](SECURITY.md).

---

<div align="center">

[Website](https://dirgha.ai) · [GitHub](https://github.com/Dirgha-AI) · [X](https://x.com/salik) · [Sponsor](https://github.com/sponsors/Dirgha-AI) · [Contact](mailto:hello@dirgha.ai)

<sub>Dirgha builds open runtime, security, and payment infrastructure for enterprise agents and robots.</sub>

</div>
