# Contributing to Writer Studio

Thanks for helping. Writer Studio is open-source writing infrastructure.

## Before your first PR

Run `npm run typecheck` and make sure it reports zero TypeScript errors.

## What belongs here

- New route files (new writing domains, export formats, integrations)
- AI provider adapters in `src/services/ai-router.ts`
- Database schema improvements
- Auth middleware implementations (Supabase, Better-auth, Clerk, etc.)
- Export format improvements (LaTeX, EPUB, HTML)

## Pull requests

- Branch from `main`
- `npm run typecheck` — zero TypeScript errors
- One PR per concern
- Document new environment variables in README

## Questions

- Issues: https://github.com/Dirgha-AI/writer-studio/issues
- Security: hello@dirgha.ai
- General: hello@dirgha.ai
