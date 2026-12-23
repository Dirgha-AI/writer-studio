/**
 * An export run is a directory: the artifact, `manifest.json` pinning it by
 * sha256 and byte count, and `receipt.json` — the science engine's Ed25519
 * envelope over that manifest (`labs/receipts.sign_receipt`).
 *
 * A second machine verifies with three checks, the same three
 * `labs/research_receipt.verify_run` makes: the manifest on disk is the
 * manifest that was signed, the signature checks out, and every pinned
 * artifact still hashes to its pinned digest. No network, no database.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  RECEIPT_ALGORITHM,
  payloadSha256,
  sha256Hex,
  signReceipt,
  verifyReceipt,
  type ReceiptEnvelope,
  type ReceiptKey,
} from './canonical';

export const MANIFEST_SCHEMA = 'dirgha-writer/export-manifest/1';
export const MANIFEST_KIND = 'dirgha-writer/export-run';
export const MANIFEST_NAME = 'manifest.json';
export const RECEIPT_NAME = 'receipt.json';

export interface RunArtifact {
  file: string;
  sha256: string;
  bytes: number;
}

export interface ExportManifest {
  schema: string;
  kind: string;
  run_id: string;
  status: string;
  primary: string;
  writer_studio_version: string;
  created_at: string;
  user_id: string;
  format: string;
  engine: string;
  document_ids: string[];
  artifacts: RunArtifact[];
}

export interface RunInput {
  runId: string;
  userId: string;
  format: string;
  engine: string;
  primary: string;
  documentIds: string[];
  createdAt?: string;
  status?: string;
  version?: string;
}

export interface RunFile {
  file: string;
  data: Buffer;
}

export interface VerifyReport {
  ok: boolean;
  reason: string;
  runId: string | null;
  keyId: string | null;
  artifacts: Array<{ file: string; sha256?: string; bytes?: number; ok: boolean }>;
}

function safeName(name: string): string {
  if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) {
    throw new Error(`unsafe artifact name: ${JSON.stringify(name)}`);
  }
  return name;
}

export function buildManifest(input: RunInput, files: RunFile[]): ExportManifest {
  return {
    schema: MANIFEST_SCHEMA,
    kind: MANIFEST_KIND,
    run_id: input.runId,
    status: input.status ?? 'complete',
    primary: input.primary,
    writer_studio_version: input.version ?? '0.1.0',
    created_at: input.createdAt ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    user_id: input.userId,
    format: input.format,
    engine: input.engine,
    document_ids: input.documentIds,
    artifacts: files
      .map(({ file, data }) => ({ file: safeName(file), sha256: sha256Hex(data), bytes: data.length }))
      .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)),
  };
}

/** Write the artifact files, then `manifest.json`, then the signed `receipt.json`. */
export async function writeRun(
  dir: string,
  files: RunFile[],
  input: RunInput,
  key: ReceiptKey,
): Promise<{ manifest: ExportManifest; receipt: ReceiptEnvelope }> {
  await mkdir(dir, { recursive: true });
  for (const { file, data } of files) {
    await writeFile(path.join(dir, safeName(file)), data);
  }
  const manifest = buildManifest(input, files);
  await writeFile(path.join(dir, MANIFEST_NAME), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  const receipt = signReceipt(manifest as unknown as Record<string, unknown>, key);
  await writeFile(path.join(dir, RECEIPT_NAME), JSON.stringify(sortKeysDeep(receipt), null, 2) + '\n', 'utf8');
  return { manifest, receipt };
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortKeysDeep((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

async function readJson(file: string): Promise<{ value: unknown; error: string | null }> {
  try {
    return { value: JSON.parse(await readFile(file, 'utf8')), error: null };
  } catch (err) {
    const message = (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : (err as Error).message;
    return { value: null, error: message };
  }
}

/** The offline check a second machine runs: manifest, signature, artifact hashes. */
export async function verifyRunDir(dir: string, opts: { publicKey?: string } = {}): Promise<VerifyReport> {
  const report: VerifyReport = { ok: false, reason: 'ok', runId: null, keyId: null, artifacts: [] };
  const fail = (reason: string): VerifyReport => ({ ...report, ok: false, reason });

  const manifestRead = await readJson(path.join(dir, MANIFEST_NAME));
  if (manifestRead.error === 'missing') return fail(`missing ${MANIFEST_NAME}: nothing to bind the artifacts to`);
  if (manifestRead.error) return fail(`malformed ${MANIFEST_NAME}: ${manifestRead.error}`);

  const manifest = manifestRead.value as Partial<ExportManifest>;
  if (!manifest || typeof manifest !== 'object' || manifest.kind !== MANIFEST_KIND) {
    return fail(`not an export run: ${MANIFEST_NAME} kind is not ${MANIFEST_KIND}`);
  }
  report.runId = (manifest.run_id as string) ?? null;

  const receiptRead = await readJson(path.join(dir, RECEIPT_NAME));
  if (receiptRead.error === 'missing') {
    return fail(`missing ${RECEIPT_NAME}: the run has no signature (export with a receipt key to sign it)`);
  }
  if (receiptRead.error) return fail(`malformed ${RECEIPT_NAME}: ${receiptRead.error}`);
  const receipt = receiptRead.value as ReceiptEnvelope;

  const signed = { ...(receipt?.payload as Record<string, unknown>) };
  delete signed.payload_sha256;
  delete signed.algorithm;
  if (payloadSha256(signed) !== payloadSha256(manifest)) {
    return fail(`manifest mismatch: ${MANIFEST_NAME} is not the payload that was signed`);
  }

  const verified = verifyReceipt(receipt, opts.publicKey);
  report.keyId = verified.keyId ?? null;
  if (!verified.ok) return fail(verified.reason);

  for (const entry of manifest.artifacts ?? []) {
    const name = String(entry.file);
    if (name.includes('/') || name.includes('\\') || name.includes('..')) {
      return fail(`malformed ${MANIFEST_NAME}: unsafe artifact name ${JSON.stringify(name)}`);
    }
    let data: Buffer;
    try {
      data = await readFile(path.join(dir, name));
    } catch {
      report.artifacts.push({ file: name, ok: false });
      return fail(`missing artifact: ${name} is pinned by the manifest but absent`);
    }
    const digest = sha256Hex(data);
    const entryOk = digest === entry.sha256 && data.length === entry.bytes;
    report.artifacts.push({ file: name, sha256: digest, bytes: data.length, ok: entryOk });
    if (data.length !== entry.bytes) {
      return fail(`size mismatch: ${name} is ${data.length} bytes, the signed manifest pins ${entry.bytes}`);
    }
    if (digest !== entry.sha256) {
      return fail(`sha256 mismatch: ${name} hashes to ${digest}, the signed manifest pins ${entry.sha256}`);
    }
  }

  return { ...report, ok: true, reason: 'ok' };
}

export const RECEIPT_DIALECT = RECEIPT_ALGORITHM;
