/**
 * Writer Scientist — research, outline, draft pipeline
 *
 * POST /scientist/research  — papers by topic (OpenAlex), or a verified deep-research run
 * POST /scientist/outline   — generate a structured academic outline from papers
 * POST /scientist/draft     — stream a full draft via SSE; a draft drawn from a
 *                             research run is checked against it before it is accepted
 *
 * Two modes, one promise. `mode: "openalex"` is a literature search and nothing
 * more. `mode: "deep"` runs `dirgha-science research` (env `SCIENCE_BIN`) and
 * returns a run id; a draft made from that run may not show a citation the run
 * cannot resolve (PORT-PLAN.md M5). The verifier is services/citations.ts, a
 * port of the science engine's `citations.citation_errors` semantics.
 *
 * @module writer/scientist
 */
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import path from 'node:path';
import { getUser, type AuthUser } from '../middleware/auth';
import { checkBilling } from '../middleware/billing-guard';
import { streamChat, type ChatMessage, type StreamChunk } from '../services/ai-router';
import { buildWriterContext } from '../services/writer-context-builder';
import { sourcesFromRun, verifyDraftCitations } from '../services/citations';
import { materialiseReferences } from '../services/references';
import {
  SCIENCE_EXIT,
  isSafeRunId,
  newRunId,
  readResearchRun,
  runDirFor,
  runScienceResearch,
  runsRoot,
  sourceIdForUrl,
  writeSynthesis,
  type ResearchRunPayload,
} from '../services/science';

export const scientistRoutes = new Hono();

// Use groq as default — it is the most reliably available provider on this server.
// claude-sonnet-4-6 can be used as an override via body.model once an Anthropic key is live.
const DEFAULT_MODEL = 'groq/llama-3.3-70b-versatile';

// ── Provider: Paper Search (swap to Semantic Scholar, Tavily, etc.) ──────────

interface Paper {
  id: string;
  title: string;
  authors: string[];
  year: number | null;
  abstract: string;
  doi: string | null;
  cited_by_count: number;
}

type ResearchMode = 'openalex' | 'deep';

interface ResearchBody {
  topic?: string;
  mode?: ResearchMode;
  subquestions?: string[];
  connectors?: string[];
  /** Synthesizer answer as JSON — written into the run directory for the engine. */
  synthesis?: unknown;
  /** Path to a synthesizer answer already on disk, inside the runs directory. */
  synthesisJson?: string;
  maxResults?: number;
  documentId?: string;
}

/**
 * Reconstruct an abstract from OpenAlex's inverted index format.
 * The API stores abstracts as `{ "word": [pos1, pos2], ... }`.
 * We rebuild the original text by placing each word at its positions.
 */
function reconstructAbstract(
  invertedIndex: Record<string, number[]> | null | undefined,
  maxChars = 300,
): string {
  if (!invertedIndex || typeof invertedIndex !== 'object') return '';

  const words: Array<[number, string]> = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      words.push([pos, word]);
    }
  }
  words.sort((a, b) => a[0] - b[0]);

  const full = words.map(([, w]) => w).join(' ');
  if (full.length <= maxChars) return full;
  return full.slice(0, maxChars).replace(/\s+\S*$/, '') + '…';
}

async function searchPapers(topic: string): Promise<Paper[]> {
  const url = new URL('https://api.openalex.org/works');
  url.searchParams.set('search', topic);
  url.searchParams.set('per_page', '10');
  url.searchParams.set('sort', 'relevance_score:desc');
  url.searchParams.set('mailto', 'hello@dirgha.ai');

  const res = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    console.error('[scientist/research] OpenAlex error:', res.status, await res.text().catch(() => ''));
    return [];
  }

  const data = await res.json() as { results?: any[] };
  if (!Array.isArray(data.results)) return [];

  return data.results.map((work: any) => ({
    id: work.id ?? '',
    title: work.title ?? 'Untitled',
    authors: (work.authorships ?? [])
      .slice(0, 3)
      .map((a: any) => a.author?.display_name ?? 'Unknown'),
    year: work.publication_year ?? null,
    abstract: reconstructAbstract(work.abstract_inverted_index),
    doi: work.doi ?? null,
    cited_by_count: work.cited_by_count ?? 0,
  }));
}

// ── Provider: Outline Generation (swap model via streamChat) ─────────────────

function buildPaperContext(papers: Paper[]): string {
  if (!papers || papers.length === 0) return 'No papers provided.';
  return papers
    .map((p, i) => {
      const authors = p.authors.join(', ') || 'Unknown';
      const year = p.year ?? 'n.d.';
      const cite = p.cited_by_count > 0 ? ` [cited ${p.cited_by_count}×]` : '';
      const abs = p.abstract ? `\n    ${p.abstract}` : '';
      return `${i + 1}. "${p.title}" (${year}) by ${authors}${cite}${abs}`;
    })
    .join('\n');
}

/** Collect a streamChat generator into a plain string. */
async function collectStream(gen: AsyncGenerator<StreamChunk>): Promise<string> {
  let text = '';
  for await (const chunk of gen) {
    if (chunk.type === 'text' || chunk.type === 'content_block_delta') {
      text += chunk.content || (chunk as any).delta?.text || '';
    }
    if (chunk.type === 'error') throw new Error(chunk.content);
  }
  return text;
}

async function generateOutline(
  topic: string,
  papers: Paper[],
  model = DEFAULT_MODEL,
  additionalContext?: string,
): Promise<string> {
  const paperContext = buildPaperContext(papers);

  const messages: ChatMessage[] = [
    {
      role: 'user',
      content: [
        `Generate a detailed academic paper outline for: ${topic}`,
        '',
        'Relevant papers:',
        paperContext,
        '',
        'Output a structured outline with the following sections:',
        '- Abstract (brief summary of scope and contribution)',
        '- 1. Introduction (problem statement, motivation, research questions)',
        '- 2. Literature Review (key themes from the papers above)',
        '- 3. Methods (proposed methodology)',
        '- 4. Results (expected results structure)',
        '- 5. Discussion (interpretation, implications, limitations)',
        '- 6. Conclusion (summary and future work)',
        '- References (list the papers cited above)',
        '',
        'Under each section include 2-4 bullet points describing what to cover.',
      ].join('\n'),
    },
  ];

  const gen = streamChat(messages, model, additionalContext, {
    systemPrompt:
      'You are a scientific writing assistant. Generate clear, structured academic paper outlines. Be specific and actionable — each bullet should tell the writer exactly what to write.',
    temperature: 0.4,
  });

  return collectStream(gen);
}

// ── Deep research: the science engine's run, read back ───────────────────────

/** Archived sources as a client (and the outline path) wants them as papers. */
function papersFromRun(run: ResearchRunPayload): Paper[] {
  return (run.archived_sources || []).map((source) => ({
    id: sourceIdForUrl(source.url),
    title: source.title || source.url,
    authors: [],
    year: null,
    abstract: '',
    doi: source.doi || null,
    cited_by_count: 0,
  }));
}

/** Archived sources with the id a draft must cite them by. */
function sourcesFromPayload(run: ResearchRunPayload) {
  return (run.archived_sources || []).map((source) => ({
    id: sourceIdForUrl(source.url),
    url: source.url,
    title: source.title,
    sha256: source.sha256,
    chars: source.chars,
    doi: source.doi || null,
    sources: source.sources || [],
    correction: source.correction || null,
  }));
}

async function handleDeepResearch(c: any, user: AuthUser, body: ResearchBody, topic: string) {
  const runId = newRunId();
  const runDir = runDirFor(runId);

  let synthesisPath: string | undefined;
  if (body.synthesis !== undefined && body.synthesis !== null) {
    synthesisPath = await writeSynthesis(runDir, body.synthesis);
  } else if (typeof body.synthesisJson === 'string' && body.synthesisJson.trim()) {
    const resolved = path.resolve(body.synthesisJson.trim());
    const root = path.resolve(runsRoot()) + path.sep;
    if (!resolved.startsWith(root)) {
      return c.json(
        {
          error: 'synthesisJson must live inside the runs directory',
          code: 'synthesis_path_outside_runs',
          hint: 'pass the answer as `synthesis` instead and it is written into the run',
        },
        400,
      );
    }
    synthesisPath = resolved;
  }

  const execution = await runScienceResearch({
    question: topic,
    out: runDir,
    subquestions: Array.isArray(body.subquestions) ? body.subquestions : undefined,
    connectors: Array.isArray(body.connectors) ? body.connectors : undefined,
    synthesisJson: synthesisPath,
    maxResults: typeof body.maxResults === 'number' ? body.maxResults : undefined,
  });

  if (!execution.payload) {
    return c.json(
      {
        error: 'Research run produced no run.json',
        code: 'science_run_missing',
        exitCode: execution.exitCode,
        detail: execution.stderr.trim().slice(-600) || null,
      },
      502,
    );
  }

  if (execution.exitCode === SCIENCE_EXIT.input) {
    return c.json(
      {
        error: 'Research run rejected its input',
        code: 'science_bad_input',
        runId,
        detail: execution.stderr.trim().slice(-600) || null,
      },
      400,
    );
  }

  const run = execution.payload;

  let references: Awaited<ReturnType<typeof materialiseReferences>> | undefined;
  let referenceError: string | undefined;
  if (body.documentId && (run.archived_sources || []).length > 0) {
    try {
      references = await materialiseReferences({
        userId: user.id,
        runId,
        run,
        documentId: body.documentId,
      });
    } catch (err: any) {
      // The run itself is sound; failing to file the references must not hide it.
      referenceError = err?.message || 'Failed to materialise references';
      console.error('[scientist/research] reference materialisation failed:', err);
    }
  }

  return c.json({
    mode: 'deep',
    runId,
    status: run.status || 'unknown',
    question: run.question || topic,
    subquestions: run.subquestions || [],
    papers: papersFromRun(run),
    sources: sourcesFromPayload(run),
    evidenceMap: run.evidence_map ?? null,
    verifyReport: run.verify_report ?? null,
    summary: run.summary ?? null,
    collection: run.collection ?? null,
    warning: execution.warning ?? null,
    nextStep: run.next_step ?? null,
    references: references ?? null,
    referenceError: referenceError ?? null,
  });
}

// ── Route 1: POST /scientist/research ────────────────────────────────────────

scientistRoutes.post('/scientist/research', async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  let body: ResearchBody;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const topic = body.topic?.trim();
  if (!topic) {
    return c.json({ error: 'topic is required' }, 400);
  }

  const mode: ResearchMode = body.mode ?? 'openalex';
  if (mode !== 'openalex' && mode !== 'deep') {
    return c.json({ error: `unknown mode: ${String(body.mode)}`, code: 'unknown_mode' }, 400);
  }

  try {
    if (mode === 'deep') return await handleDeepResearch(c, user, body, topic);

    const papers = await searchPapers(topic);
    return c.json({ mode, papers });
  } catch (err: any) {
    console.error('[scientist/research] Error:', err);
    return c.json({ error: 'Paper search failed', detail: err.message }, 502);
  }
});

// ── Route 2: POST /scientist/outline ─────────────────────────────────────────

scientistRoutes.post('/scientist/outline', async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  let body: { topic?: string; papers?: Paper[]; model?: string; documentId?: string; projectId?: string; manuscriptId?: string; universeId?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const topic = body.topic?.trim();
  if (!topic) {
    return c.json({ error: 'topic is required' }, 400);
  }

  const papers: Paper[] = Array.isArray(body.papers) ? body.papers : [];
  const model = body.model || DEFAULT_MODEL;

  const billing = await checkBilling(user.id, model);
  if (!billing.allowed) return c.json({ error: billing.error, code: billing.code }, 402);

  const writerContext = await buildWriterContext({
    userId: user.id,
    prompt: topic,
    documentId: body.documentId,
    projectId: body.projectId,
    manuscriptId: body.manuscriptId,
    universeId: body.universeId,
  });

  try {
    const outline = await generateOutline(topic, papers, model, writerContext || undefined);
    return c.json({ outline });
  } catch (err: any) {
    console.error('[scientist/outline] Error:', err);
    return c.json({ error: 'Outline generation failed', detail: err.message }, 502);
  }
});

// ── Route 3: POST /scientist/draft (SSE streaming, verified) ────────────────

scientistRoutes.post('/scientist/draft', async (c) => {
  const user = await getUser(c);
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  let body: {
    topic?: string;
    outline?: string;
    papers?: Paper[];
    model?: string;
    runId?: string;
    documentId?: string;
    projectId?: string;
    manuscriptId?: string;
    universeId?: string;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const runId = typeof body.runId === 'string' ? body.runId.trim() : '';
  let run: ResearchRunPayload | null = null;

  if (runId) {
    if (!isSafeRunId(runId)) {
      return c.json({ error: 'invalid runId', code: 'invalid_run_id' }, 400);
    }
    const loaded = await readResearchRun(runId);
    if (!loaded) {
      return c.json({ error: `Research run ${runId} not found`, code: 'run_not_found' }, 404);
    }
    if (!loaded.payload.evidence_map) {
      return c.json(
        {
          error: `Research run ${runId} has no verified evidence map (status: ${loaded.payload.status || 'unknown'})`,
          code: 'run_not_synthesized',
          status: loaded.payload.status || null,
        },
        409,
      );
    }
    run = loaded.payload;
  }

  const topic = body.topic?.trim() || run?.question?.trim() || '';
  const outline = body.outline?.trim();
  if (!topic) return c.json({ error: 'topic is required' }, 400);
  if (!outline) return c.json({ error: 'outline is required' }, 400);

  const papers: Paper[] = Array.isArray(body.papers) ? body.papers : run ? papersFromRun(run) : [];
  const model = body.model || DEFAULT_MODEL;
  const paperContext = buildPaperContext(papers);

  const billing = await checkBilling(user.id, model);
  if (!billing.allowed) return c.json({ error: billing.error, code: billing.code }, 402);

  const writerContext = await buildWriterContext({
    userId: user.id,
    prompt: topic,
    documentId: body.documentId,
    projectId: body.projectId,
    manuscriptId: body.manuscriptId,
    universeId: body.universeId,
  });

  const citationRule = run
    ? [
        '',
        '## Citation contract (enforced, not advisory):',
        '- Cite a source only as `[<source-id>]`, using these exact ids:',
        ...papers.map((p) => `  - [${p.id}] ${p.title}`),
        '- Put a quotation inside double quotes and cite the id it came from after it.',
        '- Never quote text you cannot see in the sources above; paraphrase instead.',
        '- A quotation may not exceed 300 characters.',
        '- A draft that cites an id outside this list, or quotes text that is not in that source, is rejected.',
      ]
    : [];

  const messages: ChatMessage[] = [
    {
      role: 'user',
      content: [
        `Write a complete academic paper draft on: ${topic}`,
        '',
        '## Outline to follow:',
        outline,
        '',
        '## Reference papers:',
        paperContext,
        ...citationRule,
        '',
        '## Instructions:',
        '- Write in formal academic prose with clear topic sentences.',
        run
          ? '- Cite the sources above by their id token, never by author and year alone.'
          : '- Cite the reference papers inline where relevant (Author, Year).',
        '- Include a References section at the end.',
        '- Use Markdown formatting (## for sections, **bold** for emphasis).',
        '- Target 2000-3000 words for the full draft.',
        '- Each section should flow logically from the outline.',
      ].join('\n'),
    },
  ];

  return streamSSE(c, async (stream) => {
    let draft = '';
    try {
      const gen = streamChat(messages, model, writerContext || undefined, {
        systemPrompt:
          'You are a scientific writing assistant producing a complete academic paper draft. Write clearly, cite sources, use formal tone. Output in Markdown.',
        temperature: 0.5,
      });

      for await (const chunk of gen) {
        if (chunk.type === 'text' || chunk.type === 'content_block_delta') {
          const text = chunk.content || (chunk as any).delta?.text || '';
          if (text) {
            draft += text;
            await stream.writeSSE({
              data: JSON.stringify({ type: 'text', content: text }),
              event: 'message',
            });
          }
        } else if (chunk.type === 'error') {
          await stream.writeSSE({
            data: JSON.stringify({ type: 'error', content: chunk.content }),
            event: 'message',
          });
          break;
        } else if (chunk.type === 'done') {
          break;
        }
      }

      if (run) {
        const verification = verifyDraftCitations(draft, sourcesFromRun(run), { runId });
        await stream.writeSSE({
          data: JSON.stringify({
            type: 'verification',
            ok: verification.ok,
            basis: verification.basis,
            citations: verification.citations,
            sourcesCited: verification.sources_cited,
            quotesChecked: verification.quotes_checked,
            errors: verification.errors,
            rejected: verification.rejected,
          }),
          event: 'message',
        });

        if (!verification.ok) {
          // No `done`: an unverified draft is not an accepted draft.
          await stream.writeSSE({
            data: JSON.stringify({
              type: 'rejected',
              code: 'citation_contract_failed',
              runId,
              errors: verification.errors,
              rejected: verification.rejected,
            }),
            event: 'message',
          });
          return;
        }
      }

      await stream.writeSSE({
        data: JSON.stringify({ type: 'done' }),
        event: 'message',
      });
    } catch (err: any) {
      console.error('[scientist/draft] Stream error:', err);
      await stream.writeSSE({
        data: JSON.stringify({ type: 'error', content: err.message || 'Draft generation failed' }),
        event: 'message',
      });
    }
  });
});
