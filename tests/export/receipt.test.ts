/**
 * Export receipt — the science engine's Ed25519 dialect.
 *
 * The canonical JSON and the envelope must stay byte-identical to
 * `Dirgha-AI/science` `dirgha_science/labs/receipts.py`: a receipt written
 * here is verified there with no second format (`dirgha science verify`).
 */
import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  KEY_ENV,
  canonicalJson,
  deriveKeyId,
  loadReceiptKey,
  payloadSha256,
  sha256Hex,
  signReceipt,
  verifyReceipt,
} from '../../src/services/export/canonical';
import {
  MANIFEST_NAME,
  RECEIPT_NAME,
  buildManifest,
  verifyRunDir,
  writeRun,
} from '../../src/services/export/receipt';

function freshKey() {
  const key = loadReceiptKey({ [KEY_ENV]: randomBytes(32).toString('base64') } as NodeJS.ProcessEnv);
  if (!key) throw new Error('key should load');
  return key;
}

describe('canonical JSON (science parity)', () => {
  it('sorts keys recursively and omits whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, 1], c: 'x' } })).toBe('{"a":{"c":"x","d":[3,1]},"b":1}');
  });

  it('keeps non-ASCII characters raw (ensure_ascii=False)', () => {
    expect(canonicalJson({ title: 'Über' })).toBe('{"title":"Über"}');
  });

  it('hashes the UTF-8 bytes of canonical JSON', () => {
    const payload = { title: 'On Salt', n: 2 };
    expect(payloadSha256(payload)).toBe(sha256Hex(Buffer.from('{"n":2,"title":"On Salt"}', 'utf8')));
  });
});

describe('Ed25519 receipt envelope', () => {
  it('signs the payload with payload_sha256 and algorithm inside it', () => {
    const key = freshKey();
    const payload = { run_id: 'export-1', artifacts: [{ file: 'a.zip', sha256: 'f'.repeat(64), bytes: 1 }] };
    const receipt = signReceipt(payload, key);

    expect(receipt.algorithm).toBe('Ed25519');
    expect(receipt.payload.algorithm).toBe('Ed25519');
    expect(receipt.payload.payload_sha256).toBe(payloadSha256(payload));
    expect(Buffer.from(receipt.signature, 'base64')).toHaveLength(64);
    expect(Buffer.from(receipt.public_key, 'base64')).toHaveLength(32);
    expect(Object.keys(receipt).sort()).toEqual(['algorithm', 'payload', 'public_key', 'signature']);
  });

  it('rejects a payload that tries to supply signer-owned keys', () => {
    const key = freshKey();
    expect(() => signReceipt({ payload_sha256: 'x' }, key)).toThrow(/reserved keys/);
  });

  it('verifies with the embedded key and with a pinned key', () => {
    const key = freshKey();
    const receipt = signReceipt({ run_id: 'export-1' }, key);
    expect(verifyReceipt(receipt)).toMatchObject({ ok: true, reason: 'ok', keyId: key.keyId });
    expect(verifyReceipt(receipt, key.publicKeyRaw.toString('base64')).ok).toBe(true);
  });

  it('fails closed on a tampered payload, a tampered signature, and a wrong key', () => {
    const key = freshKey();
    const receipt = signReceipt({ run_id: 'export-1', artifact: 'a.zip' }, key);

    const tamperedPayload = { ...receipt, payload: { ...receipt.payload, artifact: 'b.zip' } };
    expect(verifyReceipt(tamperedPayload).ok).toBe(false);

    const signature = Buffer.from(receipt.signature, 'base64');
    signature[0] ^= 0xff;
    expect(verifyReceipt({ ...receipt, signature: signature.toString('base64') }).ok).toBe(false);

    const other = freshKey();
    expect(verifyReceipt(receipt, other.publicKeyRaw.toString('base64')).ok).toBe(false);
  });

  it('derives a science-shaped key id', () => {
    const key = freshKey();
    const raw = key.publicKeyRaw;
    expect(key.keyId).toBe(`ed25519-${sha256Hex(raw).slice(0, 16)}`);
    expect(key.keyId).toBe(deriveKeyId(raw));
  });
});

describe('export run directory', () => {
  it('writes manifest.json and receipt.json and verifies offline', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'w47-receipt-'));
    try {
      const key = freshKey();
      const data = Buffer.from('PK fake archive bytes');
      const { manifest, receipt } = await writeRun(
        dir,
        [{ file: 'manuscript.zip', data }],
        { runId: 'export-1', userId: 'user-1', format: 'bundle', engine: 'manuscript-as-repo', primary: 'manuscript.zip', documentIds: ['doc-1'] },
        key,
      );

      expect(manifest.artifacts).toEqual([{ file: 'manuscript.zip', sha256: sha256Hex(data), bytes: data.length }]);
      expect(receipt.payload.run_id).toBe('export-1');

      const onDisk = JSON.parse(await readFile(path.join(dir, MANIFEST_NAME), 'utf8'));
      expect(onDisk).toEqual(manifest);

      const report = await verifyRunDir(dir);
      expect(report).toMatchObject({ ok: true, reason: 'ok', runId: 'export-1', keyId: key.keyId });
      expect(report.artifacts).toEqual([{ file: 'manuscript.zip', sha256: sha256Hex(data), bytes: data.length, ok: true }]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses a run whose artifact changed after signing', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'w47-receipt-'));
    try {
      const key = freshKey();
      await writeRun(
        dir,
        [{ file: 'manuscript.zip', data: Buffer.from('original') }],
        { runId: 'export-2', userId: 'user-1', format: 'bundle', engine: 'manuscript-as-repo', primary: 'manuscript.zip', documentIds: [] },
        key,
      );
      await writeFile(path.join(dir, 'manuscript.zip'), Buffer.from('tampered'));

      const report = await verifyRunDir(dir);
      expect(report.ok).toBe(false);
      expect(report.reason).toMatch(/^sha256 mismatch: manuscript\.zip hashes to/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses a run whose manifest no longer matches the signed payload', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'w47-receipt-'));
    try {
      const key = freshKey();
      await writeRun(
        dir,
        [{ file: 'manuscript.zip', data: Buffer.from('original') }],
        { runId: 'export-3', userId: 'user-1', format: 'bundle', engine: 'manuscript-as-repo', primary: 'manuscript.zip', documentIds: [] },
        key,
      );
      const manifest = JSON.parse(await readFile(path.join(dir, MANIFEST_NAME), 'utf8'));
      manifest.user_id = 'someone-else';
      await writeFile(path.join(dir, MANIFEST_NAME), JSON.stringify(manifest, null, 2));

      const report = await verifyRunDir(dir);
      expect(report.ok).toBe(false);
      expect(report.reason).toBe(`manifest mismatch: ${MANIFEST_NAME} is not the payload that was signed`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('names a missing receipt', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'w47-receipt-'));
    try {
      const key = freshKey();
      await writeRun(
        dir,
        [{ file: 'manuscript.zip', data: Buffer.from('original') }],
        { runId: 'export-4', userId: 'user-1', format: 'bundle', engine: 'manuscript-as-repo', primary: 'manuscript.zip', documentIds: [] },
        key,
      );
      await rm(path.join(dir, RECEIPT_NAME));

      const report = await verifyRunDir(dir);
      expect(report.ok).toBe(false);
      expect(report.reason).toMatch(/^missing receipt\.json: the run has no signature/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('builds a manifest with pinned, sorted artifacts', () => {
    const manifest = buildManifest(
      { runId: 'r', userId: 'u', format: 'bundle', engine: 'manuscript-as-repo', primary: 'b.zip', documentIds: ['d1'] },
      [
        { file: 'b.zip', data: Buffer.from('b') },
        { file: 'a.pdf', data: Buffer.from('aa') },
      ],
    );
    expect(manifest.artifacts.map(a => a.file)).toEqual(['a.pdf', 'b.zip']);
    expect(manifest.artifacts[0]).toEqual({ file: 'a.pdf', sha256: sha256Hex(Buffer.from('aa')), bytes: 2 });
  });
});
