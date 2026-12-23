import { Hono } from 'hono';
import { logger } from 'hono/logger';
import { cors } from 'hono/cors';

import { documentsRoutes } from './routes/documents';
import { projectRoutes } from './routes/projects';
import { binderItemRoutes } from './routes/binder-items';
import { draftRoutes } from './routes/drafts';
import { evaluationRoutes } from './routes/evaluations';
import { versionsRoutes } from './routes/versions';
import { exportRoutes } from './routes/export';
import { ragRoutes } from './routes/rag';
import { referencesRoutes } from './routes/references';
import { researchItemRoutes } from './routes/research-items';
import { autocompleteRoutes } from './routes/autocomplete';
import { worldbuildingRoutes } from './routes/worldbuilding';
import { storyUniverseRoutes } from './routes/story-universes';
import { storyScenesRoutes } from './routes/story-scenes';
import { storyAiRoutes } from './routes/story-ai';
import { scientistRoutes } from './routes/scientist';
import { ocrRoutes } from './routes/ocr';
import { openAlexRoutes } from './routes/openalex';
import { backlinksRoutes } from './routes/backlinks';
import { rbacRoutes } from './routes/rbac';
import { plagiarismRoutes } from './routes/plagiarism';
import { transcribeRoutes } from './routes/transcribe';
import { podcastRoutes } from './routes/podcast';
import { filmStudioRoutes } from './routes/film-studio';

/**
 * Every router declares its own leading segment (`/documents`, `/references`,
 * `/story/universes`), so the prefix it is mounted under decides the URL.
 *
 * Each router is mounted twice:
 *
 *   canonical  `/api/writer`            → GET /api/writer/documents
 *   legacy     `/api/writer/documents`  → GET /api/writer/documents/documents
 *
 * The legacy prefix is the mount this server shipped with in 0.1.x, which
 * doubled the segment; it stays for one release so an existing caller keeps
 * working. Hono matches a literal path before a `:param` route, and the legacy
 * mounts are registered first, so `GET /api/writer/documents/documents` still
 * reaches the list handler instead of being read as a detail request for a
 * document whose id is "documents".
 *
 * tests/contract/routing.contract.test.ts pins both shapes and this ordering.
 *
 * `versions.ts` is the exception (see LEGACY_ONLY below).
 */
const ROUTERS: Array<[legacyPrefix: string, router: Hono]> = [
  ['/api/writer/documents', documentsRoutes],
  ['/api/writer/projects', projectRoutes],
  ['/api/writer/binder-items', binderItemRoutes],
  ['/api/writer/drafts', draftRoutes],
  ['/api/writer/evaluations', evaluationRoutes],
  ['/api/writer/export', exportRoutes],
  ['/api/writer/rag', ragRoutes],
  ['/api/writer/references', referencesRoutes],
  ['/api/writer/research-items', researchItemRoutes],
  ['/api/writer/autocomplete', autocompleteRoutes],
  ['/api/writer/worldbuilding', worldbuildingRoutes],
  ['/api/writer/story-universes', storyUniverseRoutes],
  ['/api/writer/story-scenes', storyScenesRoutes],
  ['/api/writer/story-ai', storyAiRoutes],
  ['/api/writer/scientist', scientistRoutes],
  ['/api/writer/ocr', ocrRoutes],
  ['/api/writer/openalex', openAlexRoutes],
  ['/api/writer/backlinks', backlinksRoutes],
  ['/api/writer/rbac', rbacRoutes],
  ['/api/writer/plagiarism', plagiarismRoutes],
  ['/api/writer/transcribe', transcribeRoutes],
  ['/api/writer/podcast', podcastRoutes],
  ['/api/writer/film-studio', filmStudioRoutes],
];

/**
 * `versions.ts` keeps its own prefix and is not aliased.
 *
 * It registers `GET|POST /documents/:id/versions`, and `documents.ts` already
 * serves that exact method+path from `writer_versions` (the block-store
 * multi-model drafts). Mounting both at `/api/writer` would register the same
 * route twice, so the version-history routes stay where they are:
 * `/api/writer/versions/documents/:id/versions`. `GET /api/writer/documents/:id/versions`
 * still answers — from `documents.ts`.
 */
const LEGACY_ONLY: Array<[legacyPrefix: string, router: Hono]> = [
  ['/api/writer/versions', versionsRoutes],
];

/**
 * Build the Writer Studio HTTP app without binding a port.
 *
 * Tests import this so handlers run in-process; `server.ts` calls it and serves.
 */
export function createApp() {
  const app = new Hono();

  if (process.env.NODE_ENV !== 'test') {
    app.use('*', logger());
  }
  app.use('*', cors({
    origin: process.env.CORS_ORIGIN || '*',
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-User-Id'],
  }));

  app.get('/api/health', (c) => c.json({ status: 'ok', service: 'writer-studio', version: '0.1.0' }));

  for (const [legacyPrefix, router] of [...ROUTERS, ...LEGACY_ONLY]) app.route(legacyPrefix, router);
  for (const [, router] of ROUTERS) app.route('/api/writer', router);

  return app;
}
