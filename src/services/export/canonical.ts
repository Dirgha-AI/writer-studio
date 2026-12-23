/**
 * Canonical JSON, hashing and the Ed25519 receipt envelope.
 *
 * This is a byte-for-byte mirror of the science engine's `labs/receipts.py`
 * (`Dirgha-AI/science`, `dirgha_science/labs/receipts.py`): the same canonical
 * JSON (sorted keys, compact separators, UTF-8), the same `payload_sha256`
 * binding inside the signed payload, the same envelope `{payload, signature,
 * public_key, algorithm}`, the same base64 raw 32-byte public key. A receipt
 * written here verifies under `dirgha_science.receipts.verify_receipt` with no
 * second format to maintain.
 *
 * Key order is sorted by UTF-16 code unit, which matches Python's code-point
 * order for every ASCII key; payload keys are ASCII by contract.
 */

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto';
import { readFileSync } from 'node:fs';

export const RECEIPT_ALGORITHM = 'Ed25519';
export const KEY_ENV = 'WRITER_RECEIPT_KEY';
export const KEY_FILE_ENV = 'WRITER_RECEIPT_KEY_FILE';

/** Keys the signer owns inside the signed payload (science: `_RESERVED_KEYS`). */
const RESERVED_KEYS = new Set(['payload_sha256', 'algorithm']);

export interface ReceiptEnvelope {
  payload: Record<string, unknown> & { payload_sha256: string; algorithm: string };
  signature: string;
  public_key: string;
  algorithm: string;
}

export interface ReceiptKey {
  privateKey: KeyObject;
  publicKeyRaw: Buffer;
  keyId: string;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

/** `json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)`. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function payloadSha256(payload: unknown): string {
  return sha256Hex(Buffer.from(canonicalJson(payload), 'utf8'));
}

/** Raw 32-byte Ed25519 public key from any accepted public-key form. */
export function rawPublicKey(key: KeyObject | Buffer | string): Buffer {
  if (Buffer.isBuffer(key)) return key.subarray(key.length - 32);
  if (typeof key === 'string') return Buffer.from(key, 'base64');
  const spki = key.export({ format: 'der', type: 'spki' }) as Buffer;
  return spki.subarray(spki.length - 32);
}

/** Deterministic short key id: `ed25519-<first 16 hex of sha256(raw public key)>`. */
export function deriveKeyId(publicKey: KeyObject | Buffer | string, prefix = 'ed25519'): string {
  return `${prefix}-${sha256Hex(rawPublicKey(publicKey)).slice(0, 16)}`;
}

const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function privateKeyFromSeed(seed: Buffer): KeyObject {
  if (seed.length !== 32) {
    throw new Error(`Ed25519 seed must be 32 bytes, got ${seed.length}`);
  }
  return createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8',
  });
}

export function publicKeyFromRaw(raw: Buffer): KeyObject {
  return createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
    format: 'der',
    type: 'spki',
  });
}

/** Read the writing side's key: `WRITER_RECEIPT_KEY` (base64 seed) or `WRITER_RECEIPT_KEY_FILE`. */
export function loadReceiptKey(
  env: NodeJS.ProcessEnv = process.env,
): ReceiptKey | null {
  const inline = env[KEY_ENV]?.trim();
  const file = env[KEY_FILE_ENV]?.trim();
  let privateKey: KeyObject | null = null;

  if (inline) {
    const raw = Buffer.from(inline, 'base64');
    privateKey = raw.length === 32
      ? privateKeyFromSeed(raw)
      : createPrivateKey(raw.toString('utf8'));
  } else if (file) {
    const raw = readFileSync(file);
    if (raw.toString('utf8').includes('-----BEGIN')) {
      privateKey = createPrivateKey(raw.toString('utf8'));
    } else {
      privateKey = privateKeyFromSeed(raw);
    }
  }

  if (!privateKey) return null;
  const publicKeyRaw = rawPublicKey(createPublicKey(privateKey));
  return { privateKey, publicKeyRaw, keyId: deriveKeyId(publicKeyRaw) };
}

/**
 * Sign `payload` into the science-engine receipt envelope.
 *
 * The signed payload carries `payload_sha256` (hash of the unsigned body) and
 * `algorithm`, exactly as `labs/receipts.sign_receipt` writes it.
 */
export function signReceipt(payload: Record<string, unknown>, key: ReceiptKey): ReceiptEnvelope {
  const reserved = Object.keys(payload).filter(k => RESERVED_KEYS.has(k));
  if (reserved.length > 0) {
    throw new Error(`payload contains reserved keys managed by the signer: ${reserved.sort().join(', ')}`);
  }
  const signedPayload = {
    ...payload,
    payload_sha256: payloadSha256(payload),
    algorithm: RECEIPT_ALGORITHM,
  };
  const message = Buffer.from(canonicalJson(signedPayload), 'utf8');
  return {
    payload: signedPayload,
    signature: sign(null, message, key.privateKey).toString('base64'),
    public_key: key.publicKeyRaw.toString('base64'),
    algorithm: RECEIPT_ALGORITHM,
  };
}

export interface VerifyResult {
  ok: boolean;
  reason: string;
  keyId?: string;
}

/**
 * Verify an envelope offline. Fail-closed: any malformed field, a broken
 * `payload_sha256` binding, or a bad signature is `ok: false`.
 *
 * `publicKeyB64` pins the key the caller trusts. Without it the key embedded
 * in the receipt is used, which proves integrity but not who signed.
 */
export function verifyReceipt(envelope: unknown, publicKeyB64?: string): VerifyResult {
  try {
    const r = envelope as ReceiptEnvelope;
    if (!r || typeof r !== 'object' || typeof r.payload !== 'object' || r.payload === null) {
      return { ok: false, reason: 'receipt has no signed payload' };
    }
    const { payload_sha256: stored, algorithm, ...unsigned } = r.payload as Record<string, unknown>;
    if (typeof stored !== 'string' || stored !== payloadSha256(unsigned)) {
      return { ok: false, reason: 'receipt payload_sha256 does not match the payload fields' };
    }
    if (algorithm !== RECEIPT_ALGORITHM || r.algorithm !== RECEIPT_ALGORITHM) {
      return { ok: false, reason: `unsupported receipt algorithm: ${String(r.algorithm)}` };
    }
    const raw = Buffer.from(publicKeyB64 ?? r.public_key, 'base64');
    const signature = Buffer.from(r.signature, 'base64');
    if (raw.length !== 32 || signature.length !== 64) {
      return { ok: false, reason: 'malformed public_key or signature' };
    }
    const message = Buffer.from(canonicalJson(r.payload), 'utf8');
    const ok = verify(null, message, publicKeyFromRaw(raw), signature);
    return ok
      ? { ok: true, reason: 'ok', keyId: deriveKeyId(raw) }
      : { ok: false, reason: 'signature invalid: Ed25519 verification failed for the signed payload' };
  } catch (err) {
    return { ok: false, reason: `malformed receipt: ${(err as Error).message}` };
  }
}
