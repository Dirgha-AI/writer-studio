/** Writer — Export, Share, and Document-Reference link routes. */
import { Hono } from 'hono';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType } from 'docx';
import { getUser } from '../middleware/auth';
import { neon } from '../services/neon';
import { toBibtex, type ReferenceRow } from '../services/references';
import {
  ExportRefusal,
  KEY_ENV,
  KEY_FILE_ENV,
  MANIFEST_NAME,
  RECEIPT_NAME,
  REASON_INPUT_INVALID,
  REASON_RUN_NOT_FOUND,
  htmlToMarkdown,
  isExportRefusal,
  loadReceiptKey,
  parseHtmlBlocks,
  renderPandoc,
  renderTypstPdf,
  verifyRunDir,
  writeRun,
  zipManuscript,
  type PandocFormat,
} from '../services/export';

export const exportRoutes = new Hono();

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const BRANDING_FOOTER_HTML = `<footer style="margin-top:40px;padding-top:12px;border-top:1px solid #e5e7eb;text-align:center;font-family:Inter,sans-serif;font-size:11px;color:#6b7280">
  Created with <a href="https://dirgha.ai/?ref=artifact&type=doc" style="color:#0F62FE;text-decoration:none;font-weight:600">Dirgha AI</a> · dirgha.ai
</footer>`;

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const PANDOC_MIME: Record<PandocFormat, string> = {
  docx: DOCX_MIME,
  epub: 'application/epub+zip',
  latex: 'application/x-tex',
};

const PANDOC_EXT: Record<PandocFormat, string> = { docx: 'docx', epub: 'epub', latex: 'tex' };

function exportsDir(): string {
  return process.env.EXPORTS_DIR || path.join(tmpdir(), 'writer-exports');
}

function safeRunSegment(value: string | undefined): string | null {
  return value && /^[A-Za-z0-9._-]+$/.test(value) && !value.includes('..') ? value : null;
}

function buildDocx(title: string, content: string): Promise<Buffer> {
  // Parse HTML content into paragraphs
  const paragraphs: Paragraph[] = [];

  // Add title
  paragraphs.push(new Paragraph({
    text: title,
    heading: HeadingLevel.TITLE,
    spacing: { after: 200 },
  }));

  // Simple HTML-to-docx: split by block tags, preserve headings and basic formatting
  const blocks = String(content)
    .replace(/\r\n/g, '\n')
    .split(/(?=<h[1-6][^>]*>)|(?=<p[^>]*>)|(?=<li[^>]*>)|(?=<blockquote[^>]*>)|(?<=<\/h[1-6]>)|(?<=<\/p>)|(?<=<\/li>)|(?<=<\/blockquote>)/)
    .filter(b => b.trim());

  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;

    // Detect heading level
    const headingMatch = trimmed.match(/^<h([1-6])[^>]*>(.*?)<\/h[1-6]>$/is);
    if (headingMatch) {
      const level = parseInt(headingMatch[1]);
      const hText = headingMatch[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      const headingLevels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
      paragraphs.push(new Paragraph({
        text: hText,
        heading: headingLevels[level - 1] || HeadingLevel.HEADING_1,
        spacing: { before: 240, after: 120 },
      }));
      continue;
    }

    // Detect list items
    const liMatch = trimmed.match(/^<li[^>]*>(.*?)<\/li>$/is);
    if (liMatch) {
      const liText = liMatch[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      paragraphs.push(new Paragraph({
        text: `  \u2022  ${liText}`,
        spacing: { before: 40, after: 40 },
      }));
      continue;
    }

    // Regular paragraph: strip tags, handle as TextRun
    const plainText = trimmed.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').trim();
    if (plainText) {
      paragraphs.push(new Paragraph({
        children: [new TextRun({ text: plainText, size: 24 })],
        spacing: { after: 120 },
      }));
    }
  }

  // Add branding footer
  paragraphs.push(new Paragraph({ spacing: { before: 400 } }));
  paragraphs.push(new Paragraph({
    children: [
      new TextRun({ text: 'Created with Dirgha AI', italics: true, size: 18, color: '6b7280' }),
      new TextRun({ text: ' \u2014 dirgha.ai', italics: true, size: 18, color: '6b7280' }),
    ],
    alignment: AlignmentType.CENTER,
  }));

  const doc = new Document({
    sections: [{ properties: {}, children: paragraphs }],
  });

  return Packer.toBuffer(doc);
}

function refusalResponse(c: any, err: ExportRefusal) {
  return c.json(err.toJSON(), err.status as any);
}

exportRoutes.post('/documents/:id/export/:format', async (c) => {
    const user = await getUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const docId = c.req.param('id');
    const format = c.req.param('format') as 'pdf' | 'docx' | 'markdown' | 'html' | 'latex' | 'epub';
    const engine = c.req.query('engine');
    const { rows } = await neon.query(`SELECT title, content FROM writer_documents WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`, [docId, user.id]);
    if (rows.length === 0) return c.json({ error: 'Document not found' }, 404);
    const { title, content } = rows[0];
    const safeTitle = title.replace(/[^a-z0-9\s]/gi, '_').replace(/\s+/g, '_');
    const blocks = () => parseHtmlBlocks(content);
    try {
        if (format === 'markdown') {
            const md = htmlToMarkdown(content, title);
            return c.body(new TextEncoder().encode(md), 200, { 'Content-Type': 'text/markdown', 'Content-Disposition': `attachment; filename="${safeTitle}.md"` });
        }
        if (format === 'html') {
            const safeHtmlTitle = escapeHtml(title);
            const html = `<!DOCTYPE html>\n<html lang="en">\n<head><meta charset="UTF-8"><title>${safeHtmlTitle}</title></head>\n<body>\n<h1>${safeHtmlTitle}</h1>\n${content}\n${BRANDING_FOOTER_HTML}\n</body>\n</html>`;
            return c.body(new TextEncoder().encode(html), 200, { 'Content-Type': 'text/html', 'Content-Disposition': `attachment; filename="${safeTitle}.html"` });
        }
        if (format === 'pdf') {
            const pdf = await renderTypstPdf({ title, blocks: blocks() });
            return c.body(new Uint8Array(pdf), 200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${safeTitle}.pdf"`, 'X-Writer-Export-Engine': 'typst' });
        }
        if (format === 'epub' || format === 'latex') {
            const rendered = await renderPandoc({ title, blocks: blocks() }, format);
            return c.body(new Uint8Array(rendered), 200, {
                'Content-Type': PANDOC_MIME[format],
                'Content-Disposition': `attachment; filename="${safeTitle}.${PANDOC_EXT[format]}"`,
                'X-Writer-Export-Engine': 'pandoc',
            });
        }
        if (format === 'docx') {
            const buffer = engine === 'pandoc'
                ? await renderPandoc({ title, blocks: blocks() }, 'docx')
                : await buildDocx(title, content);
            return c.body(new Uint8Array(buffer), 200, {
                'Content-Type': DOCX_MIME,
                'Content-Disposition': `attachment; filename="${safeTitle}.docx"`,
                'X-Writer-Export-Engine': engine === 'pandoc' ? 'pandoc' : 'docx',
            });
        }
        return c.json({ error: `Unknown format: ${format}` }, 400);
    } catch (err: any) {
        if (isExportRefusal(err)) return refusalResponse(c, err);
        console.error(`[writer/export/${format}] error:`, err);
        return c.json({ error: 'Export failed' }, 500);
    }
});

/**
 * Manuscript-as-repo bundle: ordered markdown chapters, CSL-JSON references,
 * a deterministic zip, and a signed export run beside it.
 */
exportRoutes.post('/bundle', async (c) => {
    const user = await getUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    let body: Record<string, any>;
    try {
        body = await c.req.json();
    } catch {
        return refusalResponse(c, new ExportRefusal('export_input_invalid', REASON_INPUT_INVALID('body must be JSON'), {}, 400));
    }

    const documentIds: string[] = Array.isArray(body.documentIds)
        ? body.documentIds.filter((id: unknown) => typeof id === 'string' && id)
        : body.documentId ? [String(body.documentId)] : [];
    if (documentIds.length === 0) {
        return refusalResponse(c, new ExportRefusal('export_input_invalid', REASON_INPUT_INVALID('documentIds must be a non-empty array of document ids'), {}, 400));
    }

    const key = loadReceiptKey();
    if (!key) {
        return refusalResponse(c, new ExportRefusal('export_receipt_key_missing', `export_receipt_key_missing: set ${KEY_ENV} (base64 Ed25519 seed) or ${KEY_FILE_ENV} (PEM or 32-byte raw key file)`, { envVars: [KEY_ENV, KEY_FILE_ENV] }, 503));
    }

    const documents: Array<{ id: string; title: string; content: string }> = [];
    for (const id of documentIds) {
        const { rows } = await neon.query(`SELECT id, title, content FROM writer_documents WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`, [id, user.id]);
        if (rows.length === 0) return c.json({ error: `Document not found: ${id}` }, 404);
        documents.push({ id: rows[0].id, title: rows[0].title, content: rows[0].content });
    }

    const { rows: referenceRows } = await neon.query(
        `SELECT r.id, r.type, r.title, r.authors, r.year, r.publication, r.volume, r.issue, r.pages, r.url, r.doi
           FROM writer_references r
           JOIN writer_document_references dr ON dr.reference_id = r.id
          WHERE dr.document_id = ANY($1::uuid[]) AND r.user_id = $2
          ORDER BY r.title ASC`,
        [documentIds, user.id],
    );

    const title = String(body.title || documents[0].title || 'Untitled');
    const { zip } = zipManuscript({
        title,
        authors: Array.isArray(body.authors) ? body.authors.map(String) : undefined,
        lang: body.lang ? String(body.lang) : undefined,
        documents,
        references: referenceRows,
    });

    const runId = `export-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(4).toString('hex')}`;
    const archiveName = `${title.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') || 'manuscript'}.zip`;
    const dir = path.join(exportsDir(), runId);

    try {
        const { manifest, receipt } = await writeRun(
            dir,
            [{ file: archiveName, data: zip }],
            { runId, userId: user.id, format: 'bundle', engine: 'manuscript-as-repo', primary: archiveName, documentIds },
            key,
        );
        return c.json({
            runId,
            artifacts: manifest.artifacts,
            manifest,
            receipt: { path: RECEIPT_NAME, key_id: key.keyId, algorithm: receipt.algorithm, public_key: receipt.public_key },
            urls: manifest.artifacts.map(a => `/api/writer/export/runs/${runId}/artifact/${a.file}`),
        }, 201);
    } catch (err: any) {
        if (isExportRefusal(err)) return refusalResponse(c, err);
        console.error('[writer/export/bundle] error:', err);
        return c.json({ error: 'Export failed' }, 500);
    }
});

exportRoutes.get('/runs/:runId/artifact/:name', async (c) => {
    const user = await getUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const runId = safeRunSegment(c.req.param('runId'));
    const name = safeRunSegment(c.req.param('name'));
    if (!runId || !name) return c.json({ error: 'Invalid run or artifact name' }, 400);

    const dir = path.join(exportsDir(), runId);
    let manifest: any;
    try {
        manifest = JSON.parse(await readFile(path.join(dir, MANIFEST_NAME), 'utf8'));
    } catch {
        return c.json({ error: REASON_RUN_NOT_FOUND(runId) }, 404);
    }
    if (manifest?.user_id !== user.id) return c.json({ error: REASON_RUN_NOT_FOUND(runId) }, 404);
    if (!(manifest.artifacts ?? []).some((a: any) => a.file === name)) return c.json({ error: REASON_RUN_NOT_FOUND(runId) }, 404);

    try {
        const data = await readFile(path.join(dir, name));
        const type = name.endsWith('.zip') ? 'application/zip' : 'application/octet-stream';
        return c.body(new Uint8Array(data), 200, { 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"` });
    } catch {
        return c.json({ error: REASON_RUN_NOT_FOUND(runId) }, 404);
    }
});

/** Re-verify a run offline: manifest on disk, signature, artifact hashes. */
exportRoutes.post('/runs/:runId/verify', async (c) => {
    const user = await getUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const runId = safeRunSegment(c.req.param('runId'));
    if (!runId) return c.json({ error: 'Invalid run id' }, 400);

    const dir = path.join(exportsDir(), runId);
    let manifest: any;
    try {
        manifest = JSON.parse(await readFile(path.join(dir, MANIFEST_NAME), 'utf8'));
    } catch {
        return c.json({ error: REASON_RUN_NOT_FOUND(runId) }, 404);
    }
    if (manifest?.user_id !== user.id) return c.json({ error: REASON_RUN_NOT_FOUND(runId) }, 404);

    let publicKey: string | undefined;
    try {
        const body = await c.req.json();
        if (body && typeof body.publicKey === 'string') publicKey = body.publicKey;
    } catch {
        // no body is the normal case: verify against the embedded public key
    }

    const report = await verifyRunDir(dir, { publicKey });
    return c.json(report, report.ok ? 200 : 409);
});

exportRoutes.post('/documents/:id/share', async (c) => {
    const user = await getUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const docId = c.req.param('id');
    const { rows } = await neon.query(`SELECT id, title, metadata FROM writer_documents WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`, [docId, user.id]);
    if (rows.length === 0) return c.json({ error: 'Document not found' }, 404);
    const meta = rows[0].metadata || {};
    if (!meta.shareToken) {
        meta.shareToken = Array.from(crypto.getRandomValues(new Uint8Array(16))).map(b => b.toString(16).padStart(2, '0')).join('');
        meta.shareCreatedAt = new Date().toISOString();
        await neon.query(`UPDATE writer_documents SET metadata = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3`, [JSON.stringify(meta), docId, user.id]);
    }
    return c.json({ shareToken: meta.shareToken, shareUrl: `${process.env.APP_URL || 'https://dirgha.ai/app'}/shared/${meta.shareToken}`, createdAt: meta.shareCreatedAt });
});

exportRoutes.delete('/documents/:id/share', async (c) => {
    const user = await getUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const docId = c.req.param('id');
    const { rows } = await neon.query(`SELECT metadata FROM writer_documents WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`, [docId, user.id]);
    if (rows.length === 0) return c.json({ error: 'Document not found' }, 404);
    const meta = rows[0]?.metadata || {};
    delete meta.shareToken; delete meta.shareCreatedAt;
    await neon.query(`UPDATE writer_documents SET metadata = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3`, [JSON.stringify(meta), docId, user.id]);
    return c.json({ ok: true });
});

exportRoutes.get('/shared/:token', async (c) => {
    const token = c.req.param('token');
    if (!token || token.length < 16) return c.json({ error: 'Invalid token' }, 400);
    const { rows } = await neon.query(
        `SELECT id, title, content, created_at, updated_at FROM writer_documents WHERE metadata->>'shareToken' = $1 AND deleted_at IS NULL LIMIT 1`,
        [token]
    );
    if (rows.length === 0) return c.json({ error: 'Shared document not found' }, 404);
    return c.json(rows[0]);
});

exportRoutes.get('/documents/:id/references', async (c) => {
    const user = await getUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    try {
        const { rows } = await neon.query(
            `SELECT r.* FROM writer_references r JOIN writer_document_references dr ON dr.reference_id = r.id WHERE dr.document_id = $1 AND r.user_id = $2 ORDER BY dr.created_at ASC`,
            [c.req.param('id'), user.id]
        );
        return c.json(rows);
    } catch (err) {
        console.error('[writer/documents/:id/references] GET error:', err);
        return c.json({ error: 'Failed to fetch document references' }, 500);
    }
});

/**
 * GET /documents/:id/references.bib — the linked library as BibTeX.
 *
 * The References section of an export is generated from the library, never from
 * model memory (PORT-PLAN.md M5 step 4): every entry here is a row the user's
 * own citation manager holds.
 */
exportRoutes.get('/documents/:id/references.bib', async (c) => {
    const user = await getUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    try {
        const { rows } = await neon.query(
            `SELECT r.* FROM writer_references r JOIN writer_document_references dr ON dr.reference_id = r.id WHERE dr.document_id = $1 AND r.user_id = $2 ORDER BY dr.created_at ASC`,
            [c.req.param('id'), user.id]
        );
        const bibtex = toBibtex(rows as ReferenceRow[]);
        return c.body(bibtex, 200, {
            'Content-Type': 'application/x-bibtex; charset=utf-8',
            'Content-Disposition': `attachment; filename="references.bib"`,
        });
    } catch (err) {
        console.error('[writer/documents/:id/references.bib] GET error:', err);
        return c.json({ error: 'Failed to export references' }, 500);
    }
});

exportRoutes.post('/documents/:id/references', async (c) => {
    const user = await getUser(c);
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const docId = c.req.param('id');
    const { reference_id } = await c.req.json();
    if (!reference_id) return c.json({ error: 'reference_id is required' }, 400);
    try {
        // Verify the document belongs to the authenticated user
        const { rows: docRows } = await neon.query(
            `SELECT id FROM writer_documents WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
            [docId, user.id]
        );
        if (docRows.length === 0) return c.json({ error: 'Document not found' }, 404);

        // Verify the reference belongs to the authenticated user (IDOR guard)
        const { rows: refRows } = await neon.query(
            `SELECT id FROM writer_references WHERE id = $1 AND user_id = $2`,
            [reference_id, user.id]
        );
        if (refRows.length === 0) return c.json({ error: 'Reference not found' }, 404);

        await neon.query(
            `INSERT INTO writer_document_references (user_id, document_id, reference_id) VALUES ($1,$2,$3) ON CONFLICT (document_id, reference_id) DO UPDATE SET citation_count = writer_document_references.citation_count + 1`,
            [user.id, docId, reference_id]
        );
        return c.json({ ok: true });
    } catch (err) {
        console.error('[writer/documents/:id/references] POST error:', err);
        return c.json({ error: 'Failed to link reference' }, 500);
    }
});
