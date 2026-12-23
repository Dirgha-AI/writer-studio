/**
 * Delegated export binaries: Typst for PDF, Pandoc for docx/epub/latex.
 *
 * Resolution order is explicit: `<NAME>_BIN` env var (a path), then the binary
 * on PATH. A binary that is not there is a named refusal — export never falls
 * back to a service that is not in this repository.
 */

import { execFile } from 'node:child_process';
import { REASON_BINARY_FAILED, REASON_BINARY_MISSING, ExportRefusal } from './refusal';

export type ExportBinary = 'typst' | 'pandoc';

export const BINARY_ENV: Record<ExportBinary, string> = {
  typst: 'TYPST_BIN',
  pandoc: 'PANDOC_BIN',
};

export interface RunResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

/** Shared render options: inject a runner or an environment for tests. */
export interface RenderDeps {
  run?: Runner;
  env?: NodeJS.ProcessEnv;
}

/** Runs one binary with arguments (and optional stdin). Injectable for tests. */
export type Runner = (bin: string, args: string[], input?: Buffer) => Promise<RunResult>;

export const defaultRunner: Runner = (bin, args, input) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      bin,
      args,
      { encoding: 'buffer', timeout: 120_000, maxBuffer: 128 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
          reject(Object.assign(new Error(`ENOENT: ${bin}`), { code: 'ENOENT' }));
          return;
        }
        const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1) : 0;
        resolve({
          code,
          stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? ''),
          stderr: Buffer.isBuffer(stderr) ? stderr.toString('utf8') : String(stderr ?? ''),
        });
      },
    );
    if (input) child.stdin?.end(input);
  });

/** The binary to invoke: the env override if set, else the bare name on PATH. */
export function binaryPath(binary: ExportBinary, env: NodeJS.ProcessEnv = process.env): string {
  return env[BINARY_ENV[binary]]?.trim() || binary;
}

/** Probe `<binary> --version`; refuse by name when it is missing. */
export async function requireBinary(
  binary: ExportBinary,
  run: Runner = defaultRunner,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const bin = binaryPath(binary, env);
  try {
    const result = await run(bin, ['--version']);
    if (result.code === 0) return bin;
    throw new ExportRefusal('export_binary_failed', REASON_BINARY_FAILED(binary, result.stderr), {
      binary,
      envVar: BINARY_ENV[binary],
    });
  } catch (err) {
    if (err instanceof ExportRefusal) throw err;
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      throw new ExportRefusal('export_binary_missing', REASON_BINARY_MISSING(binary, BINARY_ENV[binary]), {
        binary,
        envVar: BINARY_ENV[binary],
      });
    }
    throw new ExportRefusal('export_binary_failed', REASON_BINARY_FAILED(binary, (err as Error).message), {
      binary,
      envVar: BINARY_ENV[binary],
    });
  }
}

/** Run a binary that is known to be present; a non-zero exit is a named refusal. */
export async function runChecked(
  binary: ExportBinary,
  bin: string,
  args: string[],
  run: Runner = defaultRunner,
  input?: Buffer,
): Promise<RunResult> {
  const result = await run(bin, args, input);
  if (result.code !== 0) {
    throw new ExportRefusal('export_binary_failed', REASON_BINARY_FAILED(binary, result.stderr), {
      binary,
      envVar: BINARY_ENV[binary],
    });
  }
  return result;
}
