/**
 * Named refusals for export.
 *
 * Every refusal carries a stable, greppable reason string: an operator reads it
 * in the response, a test asserts on it, and a rewording is a contract change.
 * Export never falls back to a service that is not in this repo — if a binary
 * or a signing key is missing, the request fails and says which one.
 */

export type ExportRefusalCode =
  | 'export_binary_missing'
  | 'export_binary_failed'
  | 'export_receipt_key_missing'
  | 'export_input_invalid'
  | 'export_run_not_found';

export const REASON_BINARY_MISSING = (binary: string, envVar: string): string =>
  `export_binary_missing: ${binary} is not installed and not on PATH (install ${binary} or set ${envVar})`;

export const REASON_BINARY_FAILED = (binary: string, stderr: string): string =>
  `export_binary_failed: ${binary} exited non-zero: ${firstLine(stderr) || 'no stderr'}`;

export const REASON_KEY_MISSING = (envVars: string[]): string =>
  `export_receipt_key_missing: set ${envVars[0]} (base64 Ed25519 seed) or ${envVars[1]} (PEM or 32-byte raw key file)`;

export const REASON_INPUT_INVALID = (message: string): string =>
  `export_input_invalid: ${message}`;

export const REASON_RUN_NOT_FOUND = (runId: string): string =>
  `export_run_not_found: ${runId}`;

function firstLine(text: string): string {
  return (text || '').trim().split(/\r?\n/)[0]?.slice(0, 300) ?? '';
}

export class ExportRefusal extends Error {
  readonly code: ExportRefusalCode;
  readonly reason: string;
  readonly status: number;
  readonly detail: Record<string, unknown>;

  constructor(
    code: ExportRefusalCode,
    reason: string,
    detail: Record<string, unknown> = {},
    status = 503,
  ) {
    super(reason);
    this.name = 'ExportRefusal';
    this.code = code;
    this.reason = reason;
    this.detail = detail;
    this.status = status;
  }

  toJSON(): Record<string, unknown> {
    return { error: this.reason, code: this.code, reason: this.reason, ...this.detail };
  }
}

export function isExportRefusal(err: unknown): err is ExportRefusal {
  return err instanceof ExportRefusal;
}
