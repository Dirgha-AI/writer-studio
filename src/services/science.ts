/**
 * Science engine client — one research run, and the run directory it writes.
 *
 * The research plane lives in `Dirgha-AI/science` (`dirgha-science research`)
 * and the join between the two products is a file contract, not a shared
 * database (PORT-PLAN.md C1). A run directory holds `run.json`, `prompt.md`,
 * `evidence-map.json`, `verify-report.json`, `manifest.json` and — when the run
 * was signed — `receipt.json`.
 *
 * Two rules this module keeps:
 *
 *   - The binary is invoked with an argv array, never a shell string, so a
 *     question containing quotes or a Windows path cannot become extra
 *     arguments (PORT-PLAN.md §5, "Python/TS subprocess boundary is fragile").
 *   - A run that stopped before synthesis is a state, not a failure:
 *     `status: "awaiting_synthesis"` is returned as it is, with no evidence map
 *     invented for it.
 *
 * @module writer/services/science
 */

import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

/** Schema this client understands. A run that says anything else is refused. */
export const RESEARCH_RUN_SCHEMA = 'dirgha.research-run/1';

/** Exit codes of `dirgha-science research`, from the engine's own contract. */
export const SCIENCE_EXIT = {
  ok: 0,
  input: 1,
  awaitingSynthesis: 2,
  unverifiable: 3,
} as const;

/** `archived_sources[]` as the engine serialises it (text is not included). */
export interface ArchivedSource {
  url: string;
  title: string;
  sha256: string;
  chars: number;
  sources?: string[];
  doi?: string;
  correction?: string;
  licence?: string;
  /** Only present when a run was written with text included. */
  text?: string;
}

export interface EvidenceItem {
  evidence_id?: string;
  explanation_id?: string;
  paper_id?: string;
  record_id?: string;
  section?: string;
  quote?: string;
}

export interface EvidenceMap {
  explanations?: unknown[];
  evidence_items?: EvidenceItem[];
  cross_document_conflicts?: unknown[];
  gaps?: unknown[];
}

export interface ResearchRunPayload {
  schema?: string;
  question?: string;
  subquestions?: string[];
  connectors?: string[];
  status?: string;
  collection?: Record<string, unknown>;
  archived_sources?: ArchivedSource[];
  evidence_map?: EvidenceMap | null;
  verify_report?: Record<string, unknown> | null;
  schema_errors?: string[];
  summary?: Record<string, unknown>;
  next_step?: string;
  outputs?: Record<string, string>;
  error?: string;
}

export interface ScienceRequest {
  question: string;
  out: string;
  subquestions?: string[];
  connectors?: string[];
  synthesisJson?: string;
  maxResults?: number;
  timeoutMs?: number;
}

export interface ScienceExecution {
  exitCode: number;
  stdout: string;
  stderr: string;
  payload: ResearchRunPayload | null;
  runDir: string;
  /** Set when the run is readable but stopped short of a verified evidence map. */
  warning?: string;
}

/** Directory holding every run: `WRITER_RUNS_DIR`, else `<cwd>/runs`. */
export function runsRoot(): string {
  return process.env.WRITER_RUNS_DIR || path.join(process.cwd(), 'runs');
}

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** A run id becomes a directory name, so it is validated, not sanitised. */
export function isSafeRunId(id: unknown): id is string {
  return typeof id === 'string' && RUN_ID.test(id) && !id.includes('..');
}

export function runDirFor(runId: string, root = runsRoot()): string {
  if (!isSafeRunId(runId)) throw new Error(`invalid run id ${JSON.stringify(runId)}`);
  return path.join(root, runId);
}

/** `rr-2026-12-23T04-10-22-000Z-1a2b3c4d`, matching the engine's convention. */
export function newRunId(now = new Date()): string {
  return `rr-${now.toISOString().replace(/[:.]/g, '-')}-${randomBytes(4).toString('hex')}`;
}

export function scienceBinary(): string {
  return process.env.SCIENCE_BIN || 'dirgha-science';
}

/** The argv this client passes to `dirgha-science`. */
export function scienceArgs(request: ScienceRequest): string[] {
  const args = ['research', request.question, '--out', request.out];
  for (const subquestion of request.subquestions || []) {
    args.push('--subquestion', subquestion);
  }
  for (const connector of request.connectors || []) {
    args.push('--connector', connector);
  }
  if (request.synthesisJson) args.push('--synthesis-json', request.synthesisJson);
  args.push('--max-results', String(request.maxResults ?? 5));
  return args;
}

function execFileRaw(
  file: string,
  args: string[],
  timeoutMs: number,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        const raw = (error as any)?.code;
        const code = error ? (typeof raw === 'number' ? raw : 127) : 0;
        resolve({
          code,
          stdout: String(stdout ?? ''),
          stderr: String(stderr || (error as any)?.message || ''),
        });
      },
    );
  });
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/**
 * Run one research question.
 *
 * Never throws for an engine failure: the caller gets an exit code and whatever
 * artifacts exist, so a partial run can be reported honestly instead of as a
 * 500 with no detail.
 */
export async function runScienceResearch(request: ScienceRequest): Promise<ScienceExecution> {
  const runDir = request.out;
  await fs.mkdir(runDir, { recursive: true });

  const { code, stdout, stderr } = await execFileRaw(
    scienceBinary(),
    scienceArgs(request),
    request.timeoutMs ?? 300_000,
  );

  const fromDir = await readJson<ResearchRunPayload>(path.join(runDir, 'run.json'));
  let payload = fromDir;
  if (!payload) {
    try {
      const parsed = JSON.parse(stdout.trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        payload = parsed as ResearchRunPayload;
      }
    } catch {
      payload = null;
    }
  }

  const warning =
    payload && payload.status && payload.status !== 'synthesized'
      ? `research run ${path.basename(runDir)} is ${payload.status}: no verified evidence map`
      : undefined;

  return { exitCode: code, stdout, stderr, payload, runDir, warning };
}

/** Load a finished run from disk; `null` when the directory holds no `run.json`. */
export async function readResearchRun(runId: string): Promise<{
  payload: ResearchRunPayload;
  runDir: string;
} | null> {
  const runDir = runDirFor(runId);
  const payload = await readJson<ResearchRunPayload>(path.join(runDir, 'run.json'));
  if (!payload) return null;
  return { payload, runDir };
}

/** Write a synthesizer answer into the run directory so the engine can read it. */
export async function writeSynthesis(runDir: string, synthesis: unknown): Promise<string> {
  await fs.mkdir(runDir, { recursive: true });
  const file = path.join(runDir, 'synthesis.json');
  await writeJson(file, synthesis);
  return file;
}

/** `src-<12 hex>` of the sha256 of the url — the engine's `paper_id_for_url`. */
export function sourceIdForUrl(url: string): string {
  return `src-${createHash('sha256').update(String(url)).digest('hex').slice(0, 12)}`;
}

export async function readArtifact(runDir: string, name: string): Promise<string | null> {
  try {
    return await fs.readFile(path.join(runDir, name), 'utf8');
  } catch {
    return null;
  }
}
