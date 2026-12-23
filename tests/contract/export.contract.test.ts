/**
 * Contract test — export formats.
 *
 * The README claimed PDF, DOCX, Markdown, LaTeX and EPUB. The route handled
 * pdf/docx/markdown/html, cast the format to a union that included `latex`,
 * then fell through to "Unknown format" — and PDF called a renderer on
 * localhost:3001 that is not in this repo. Each format now has a branch that
 * either produces a document or says, in the response, what is missing.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { fakeDb, rows, noRows } from '../helpers/fake-db';
import { loadApp, auth, type TestApp } from '../helpers/app';

vi.mock('../../src/services/neon', () => ({
  query: (text: string, params: unknown[] = []) => fakeDb.query(text, params),
  neon: { query: (text: string, params: unknown[] = []) => fakeDb.query(text, params) },
  queryAsUser: (_userId: string, text: string, params: unknown[] = []) => fakeDb.query(text, params),
  pool: { query: (text: string, params: unknown[] = []) => fakeDb.query(text, params) },
}));

const DOC_ID = '44444444-4444-4444-8444-444444444444';
const exportPath = (format: string) => `/api/writer/documents/${DOC_ID}/export/${format}`;
// The route is POST — a GET on the same path is a 404, which is what the
// "not routed" test below would otherwise assert by accident.
const exportInit = (extra: Record<string, string> = {}) => ({ method: 'POST', headers: auth(extra) });

const DOC = {
  title: 'On % Salt & Sea',
  content: '<h2>Why salt</h2><p>Because <strong>salt</strong> is 100% cheap.</p><ul><li>one</li><li>two</li></ul>',
};

let app: TestApp;

beforeEach(async () => {
  app = await loadApp();
  fakeDb.reset();
  fakeDb.on(/FROM writer_documents WHERE id = \$1 AND user_id = \$2/, () => rows(DOC));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('export contract', () => {
  it('returns 401 without credentials', async () => {
    const res = await app.request(exportPath('latex'), { method: 'POST' });

    expect(res.status).toBe(401);
    expect(fakeDb.calls).toHaveLength(0);
  });

  it('renders LaTeX with escaped text and mapped headings', async () => {
    const res = await app.request(exportPath('latex'), exportInit());
    const tex = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/x-tex');
    expect(res.headers.get('content-disposition')).toContain('On___Salt___Sea.tex');

    expect(tex.startsWith('\\documentclass')).toBe(true);
    expect(tex).toContain('\\title{On \\% Salt \\& Sea}');
    expect(tex).toContain('\\subsection{Why salt}');
    expect(tex).toContain('\\textbf{salt}');
    expect(tex).toContain('100\\% cheap');
    expect(tex).toContain('\\begin{itemize}');
    expect(tex).toContain('\\item one');
    expect(tex.trimEnd().endsWith('\\end{document}')).toBe(true);
  });

  it('builds an EPUB whose first entry is the stored mimetype', async () => {
    const res = await app.request(exportPath('epub'), exportInit());
    const bytes = new Uint8Array(await res.arrayBuffer());
    const asText = Buffer.from(bytes).toString('latin1');

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/epub+zip');
    // ZIP local file header, then the uncompressed mimetype entry the spec requires.
    expect(asText.startsWith('PK\u0003\u0004')).toBe(true);
    expect(asText).toContain('mimetypeapplication/epub+zip');
    expect(asText).toContain('META-INF/container.xml');
    expect(asText).toContain('OEBPS/chapter1.xhtml');
    expect(asText).toContain('OEBPS/content.opf');
  });

  it('answers 501 and names the missing setting when PDF has no renderer', async () => {
    vi.stubEnv('PDF_RENDER_URL', '');

    const res = await app.request(exportPath('pdf'), exportInit());
    const body: any = await res.json();

    expect(res.status).toBe(501);
    expect(body.error).toBe('PDF export is not configured');
    expect(body.detail).toContain('PDF_RENDER_URL');
  });

  it('proxies PDF to PDF_RENDER_URL when one is configured', async () => {
    vi.stubEnv('PDF_RENDER_URL', 'https://renderer.invalid/pdf');
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const fetchMock = vi.fn(async () => new Response(pdfBytes, {
      status: 200,
      headers: { 'Content-Type': 'application/pdf' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await app.request(exportPath('pdf'), exportInit());

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(pdfBytes);
    expect(fetchMock).toHaveBeenCalledWith('https://renderer.invalid/pdf', expect.objectContaining({ method: 'POST' }));
  });

  it('refuses a format with no branch and lists the ones that work', async () => {
    const res = await app.request(exportPath('rtf'), exportInit());
    const body: any = await res.json();

    expect(res.status).toBe(400);
    expect(body.error).toBe('Unknown format: rtf');
    expect(body.supported).toEqual(['pdf', 'docx', 'markdown', 'html', 'latex', 'epub']);
  });

  it('returns 404 for a document the caller does not own', async () => {
    fakeDb.on(/FROM writer_documents WHERE id = \$1 AND user_id = \$2/, () => noRows());

    const res = await app.request(exportPath('markdown'), exportInit());

    expect(res.status).toBe(404);
  });
});
