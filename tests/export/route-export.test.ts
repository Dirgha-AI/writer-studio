/**
 * Export route contracts: delegated binaries refuse by name, the bundle
 * produces a verifiable run, and every path stays authenticated.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

import { fakeDb, rows } from '../helpers/fake-db';
import { loadApp, auth, type TestApp } from '../helpers/app';

vi.mock('../../src/services/neon', () => ({
  query: (text: string, params: unknown[] = []) => fakeDb.query(text, params),
  neon: { query: (text: string, params: unknown[] = []) => fakeDb.query(text, params) },
  queryAsUser: (_userId: string, text: string, params: unknown[] = []) => fakeDb.query(text, params),
  pool: { query: (text: string, params: unknown[] = []) => fakeDb.query(text, params) },
}));

const EXPORT = '/api/writer/export';
const DOC_ID = '11111111-1111-4111-8111-111111111111';

const DOC_ROW = {
  id: DOC_ID,
  title: 'On Salt',
  content: '<h2>Why salt</h2><p>Salt <strong>matters</strong>.</p><ul><li>Trade</li></ul>',
};

let app: TestApp;
let workDir: string;

beforeEach(async () => {
  app = await loadApp();
  fakeDb.reset();
  workDir = await mkdtemp(path.join(tmpdir(), 'w47-export-'));
});

afterEach(async () => {
  delete process.env.TYPST_BIN;
  delete process.env.PANDOC_BIN;
  delete process.env.EXPORTS_DIR;
  delete process.env.WRITER_RECEIPT_KEY;
  await rm(workDir, { recursive: true, force: true });
});

describe('export route — auth', () => {
  it('answers 401 without credentials and never touches the database', async () => {
    const res = await app.request(`${EXPORT}/documents/${DOC_ID}/export/pdf`, { method: 'POST' });
    expect(res.status).toBe(401);
    expect(fakeDb.calls).toHaveLength(0);
  });
});

describe('export route — delegated binaries refuse by name', () => {
  it('refuses PDF export when typst is missing', async () => {
    fakeDb.on(/FROM writer_documents/, rows(DOC_ROW));
    process.env.TYPST_BIN = path.join(workDir, 'no-such-typst');

    const res = await app.request(`${EXPORT}/documents/${DOC_ID}/export/pdf`, { method: 'POST', headers: auth() });
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toMatchObject({
      code: 'export_binary_missing',
      binary: 'typst',
      envVar: 'TYPST_BIN',
      reason: 'export_binary_missing: typst is not installed and not on PATH (install typst or set TYPST_BIN)',
    });
    expect(fakeDb.issued(/FROM writer_documents/)).toBe(true);
  });

  it('refuses epub export when pandoc is missing', async () => {
    fakeDb.on(/FROM writer_documents/, rows(DOC_ROW));
    process.env.PANDOC_BIN = path.join(workDir, 'no-such-pandoc');

    const res = await app.request(`${EXPORT}/documents/${DOC_ID}/export/epub`, { method: 'POST', headers: auth() });
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.reason).toBe(
      'export_binary_missing: pandoc is not installed and not on PATH (install pandoc or set PANDOC_BIN)',
    );
  });

  it('refuses latex export when pandoc is missing', async () => {
    fakeDb.on(/FROM writer_documents/, rows(DOC_ROW));
    process.env.PANDOC_BIN = path.join(workDir, 'no-such-pandoc');

    const res = await app.request(`${EXPORT}/documents/${DOC_ID}/export/latex`, { method: 'POST', headers: auth() });
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe('export_binary_missing');
  });
});

const posixOnly = process.platform === 'win32' ? describe.skip : describe;

posixOnly('export route — a binary that is present produces a file', () => {
  it('returns PDF bytes from typst', async () => {
    fakeDb.on(/FROM writer_documents/, rows(DOC_ROW));

    const fakeTypst = path.join(workDir, 'typst-fake.sh');
    await writeFile(
      fakeTypst,
      [
        '#!/bin/sh',
        'if [ "$1" = "--version" ]; then echo "typst 0.0-fake"; exit 0; fi',
        'out="$5"',
        'printf "%%PDF-1.4\\nfake typst output\\n" > "$out"',
        'exit 0',
        '',
      ].join('\n'),
    );
    await chmod(fakeTypst, 0o755);
    process.env.TYPST_BIN = fakeTypst;

    const res = await app.request(`${EXPORT}/documents/${DOC_ID}/export/pdf`, { method: 'POST', headers: auth() });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toContain('On_Salt.pdf');
    expect(res.headers.get('x-writer-export-engine')).toBe('typst');
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('export route — manuscript-as-repo bundle', () => {
  it('refuses to sign a bundle when no receipt key is configured', async () => {
    fakeDb.on(/FROM writer_documents/, rows(DOC_ROW));

    const res = await app.request(`${EXPORT}/bundle`, {
      method: 'POST',
      headers: auth({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ documentIds: [DOC_ID] }),
    });
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('export_receipt_key_missing');
    expect(body.reason).toMatch(/^export_receipt_key_missing: set WRITER_RECEIPT_KEY/);
  });

  it('produces a zip, a signed manifest, and a run that verifies offline', async () => {
    process.env.EXPORTS_DIR = path.join(workDir, 'exports');
    process.env.WRITER_RECEIPT_KEY = randomBytes(32).toString('base64');
    fakeDb.on(/FROM writer_documents/, (params: unknown[]) =>
      rows({ id: params[0], title: params[0] === 'doc-a' ? 'First Chapter' : 'Second Chapter', content: '<p>Body text</p>' }));
    fakeDb.on(/FROM writer_references/, rows({
      id: 'ref-1', type: 'article', title: 'Salt in History', authors: ['Jane Doe'], year: '1999',
      publication: 'Journal of Salt', volume: '4', issue: '2', pages: '1-10', url: null, doi: '10.1000/salt',
    }));

    const res = await app.request(`${EXPORT}/bundle`, {
      method: 'POST',
      headers: auth({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ documentIds: ['doc-a', 'doc-b'], title: 'On Salt', authors: ['Salik Shah'] }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();

    expect(body.artifacts).toHaveLength(1);
    expect(body.artifacts[0].file).toBe('On_Salt.zip');
    expect(body.manifest.kind).toBe('dirgha-writer/export-run');
    expect(body.receipt).toMatchObject({ path: 'receipt.json', algorithm: 'Ed25519' });
    expect(body.receipt.key_id).toMatch(/^ed25519-[0-9a-f]{16}$/);
    expect(body.urls[0]).toBe(`/api/writer/export/runs/${body.runId}/artifact/On_Salt.zip`);

    const artifact = await app.request(`${EXPORT}/runs/${body.runId}/artifact/On_Salt.zip`, { headers: auth() });
    expect(artifact.status).toBe(200);
    const zip = Buffer.from(await artifact.arrayBuffer());
    expect(zip.subarray(0, 2).toString()).toBe('PK');

    const verify = await app.request(`${EXPORT}/runs/${body.runId}/verify`, { method: 'POST', headers: auth() });
    expect(verify.status).toBe(200);
    const report = await verify.json();
    expect(report).toMatchObject({ ok: true, reason: 'ok', runId: body.runId });
    expect(report.artifacts).toEqual([
      { file: 'On_Salt.zip', sha256: body.artifacts[0].sha256, bytes: body.artifacts[0].bytes, ok: true },
    ]);

    // A same-size swap after signing is caught by the digest, not only by size.
    await writeFile(
      path.join(process.env.EXPORTS_DIR!, body.runId, 'On_Salt.zip'),
      Buffer.alloc(body.artifacts[0].bytes, 0x41),
    );
    const tampered = await app.request(`${EXPORT}/runs/${body.runId}/verify`, { method: 'POST', headers: auth() });
    expect(tampered.status).toBe(409);
    expect((await tampered.json()).reason).toMatch(/^sha256 mismatch: On_Salt\.zip hashes to/);
  });

  it('scopes a run to its owner', async () => {
    process.env.EXPORTS_DIR = path.join(workDir, 'exports');
    process.env.WRITER_RECEIPT_KEY = randomBytes(32).toString('base64');
    fakeDb.on(/FROM writer_documents/, rows(DOC_ROW));
    fakeDb.on(/FROM writer_references/, rows());

    const res = await app.request(`${EXPORT}/bundle`, {
      method: 'POST',
      headers: auth({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ documentIds: [DOC_ID], title: 'Mine' }),
    });
    expect(res.status).toBe(201);
    const { runId, urls } = await res.json();

    const other = await app.request(urls[0], { headers: { 'x-user-id': 'someone-else' } });
    expect(other.status).toBe(404);
  });

  it('rejects a bundle with no documents', async () => {
    const res = await app.request(`${EXPORT}/bundle`, {
      method: 'POST',
      headers: auth({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ documentIds: [] }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('export_input_invalid');
  });
});
