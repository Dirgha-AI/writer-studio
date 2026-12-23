/**
 * 410 Gone shims for the surfaces that left this repo.
 *
 * Film studio, podcast, OCR and transcription moved to their own repositories
 * on 2026-12-23, and plagiarism was removed outright (see
 * docs/live-surface-ledger.md for the evidence behind each decision). The
 * routers are gone from the tree; the URLs are not, for one week of access logs.
 *
 * Every request that still lands on one of these prefixes answers 410 and names
 * the successor repository, so the log can answer the one question a code
 * search cannot: is anyone out there calling it. A 410 in the log is the signal
 * to restore the route from the successor repo; a week of silence is the signal
 * to delete this file.
 *
 * Shims are mounted by default. Set WRITER_LEGACY_SHIMS=off to unmount them, in
 * which case the URLs answer 404 like any unknown path.
 */
import type { Context, Hono } from 'hono';

export interface ExtractedSurface {
  /** Prefix the router was mounted under in 0.1.x. */
  mount: string;
  /** Repository that now holds the code, or null when it was deleted. */
  successor: string | null;
  /** One line on where it went or why it is gone. */
  reason: string;
}

export const EXTRACTED_SURFACES: ExtractedSurface[] = [
  {
    mount: '/api/writer/film-studio',
    successor: 'Dirgha-AI/writer-studio-film',
    reason: 'Extracted to its own repository; the code is preserved there unchanged.',
  },
  {
    mount: '/api/writer/podcast',
    successor: 'Dirgha-AI/writer-studio-podcast',
    reason: 'Extracted to its own repository; the code is preserved there unchanged.',
  },
  {
    mount: '/api/writer/ocr',
    successor: 'Dirgha-AI/writer-studio-ocr',
    reason: 'Extracted to its own repository; the code is preserved there unchanged.',
  },
  {
    mount: '/api/writer/transcribe',
    successor: 'Dirgha-AI/writer-studio-transcribe',
    reason: 'Extracted to its own repository; the code is preserved there unchanged.',
  },
  {
    mount: '/api/writer/plagiarism',
    successor: null,
    reason: 'Removed: the route returned a language model opinion as a plagiarism score. There is no successor.',
  },
];

export function successorUrl(name: string): string {
  return `https://github.com/${name}`;
}

export function mountExtractedSurfaceGone(
  app: Hono,
  surfaces: ExtractedSurface[] = EXTRACTED_SURFACES,
): void {
  if (process.env.WRITER_LEGACY_SHIMS === 'off') return;

  for (const surface of surfaces) {
    const handler = (c: Context) => {
      c.header('Deprecation', 'true');
      if (surface.successor) {
        c.header('Link', `<${successorUrl(surface.successor)}>; rel="successor-version"`);
      }
      return c.json({
        error: 'gone',
        code: 'surface_extracted',
        mount: surface.mount,
        successor: surface.successor ? successorUrl(surface.successor) : null,
        reason: surface.reason,
      }, 410);
    };

    app.all(surface.mount, handler);
    app.all(`${surface.mount}/*`, handler);
  }
}
