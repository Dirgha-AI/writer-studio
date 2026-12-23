/**
 * Contract test — scientist (verified deep research) and the BibTeX export.
 *
 * What this covers that nothing else does:
 *   - `mode: "deep"` runs the science engine binary (faked here by a script that
 *     writes the run directory the real engine writes) and returns a run id, an
 *     evidence map and the archived sources with citable ids.
 *   - a draft drawn from that run is checked before it is accepted: an invented
 *     citation is rejected with the offending span, and no `done` event follows.
 *   - a draft that quotes a span the run verified passes.
 *   - `.bib` contains every reference linked to the document.
 *
 * The fake binary speaks the same contract as `dirgha-science research`: argv,
 * `--out <dir>`, `run.json` written, exit 0. Running a real binary here would
 * mean a network call and a Python toolchain in CI, neither of which a contract
 * test may depend on.
 */
import { describe, it, expect, beforeEach, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { fakeDb, rows, noRows } from '../helpers/fake-db';
import { loadApp, auth, json, USER, type TestApp } from '../helpers/app';
import { verifyDraftCitations, type CitationSource } from '../../src/services/citations';

vi.mock('../../src/services/neon', () => ({
  query: (text: string, params: unknown[] = []) => fakeDb.query(text, params),
  neon: { query: (text: string, params: unknown[] = []) => fakeDb.query(text, params) },
  queryAsUser: (_userId: string, text: string, params: unknown[] = []) => fakeDb.query(text, params),
  pool: { query: (text: string, params: unknown[] = []) => fakeDb.query(text, params) },
}));

/** The model is a double: the test decides what the "model wrote". */
const model = vi.hoisted(() => ({ draft: '' }));

vi.mock('../../src/services/ai-router', () => ({
  streamChat: async function* () {
    for (const piece of model.draft.match(/[\s\S]{1,40}/g) || []) {
      yield { type: 'text', content: piece };
    }
    yield { type: 'done' };
  },
}));

const SCIENTIST = '/api/writer/scientist/scientist';
const EXPORT = '/api/writer/export/documents';

const URL_A = 'https://europepmc.org/article/MED/1';
const URL_B = 'https://arxiv.org/abs/1706.03762';
const TEXT_A =
  'Graphene is a single layer of carbon atoms arranged in a hexagonal lattice and it conducts heat and electricity exceptionally well.';
const TEXT_B =
  'The Transformer is a model architecture eschewing recurrence and relying entirely on an attention mechanism.';
const QUOTE_A = 'it conducts heat and electricity exceptionally well';
const QUOTE_B = 'relying entirely on an attention mechanism';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const sourceId = (url: string) => `src-${sha256(url).slice(0, 12)}`;

const FAKE_SCIENCE = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const argv = process.argv.slice(2);
const outIndex = argv.indexOf('--out');
if (outIndex === -1) {
  console.error('--out is required');
  process.exit(1);
}
const out = argv[outIndex + 1];
const question = argv[0] === 'research' ? argv[1] : argv[0];
const subquestions = [];
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === '--subquestion') subquestions.push(argv[i + 1]);
}

const URL_A = ${JSON.stringify(URL_A)};
const URL_B = ${JSON.stringify(URL_B)};
const TEXT_A = ${JSON.stringify(TEXT_A)};
const TEXT_B = ${JSON.stringify(TEXT_B)};
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const sourceId = (url) => 'src-' + sha256(url).slice(0, 12);

const run = {
  question: question,
  subquestions: subquestions.length ? subquestions : [question],
  connectors: ['europepmc', 'arxiv'],
  collection: { queries: 2, returned: 2, unique: 2, duplicates_collapsed: 0, errors: [], excluded: [] },
  status: 'synthesized',
  archived_sources: [
    { url: URL_A, title: 'Graphene thermal and electrical transport', sha256: sha256(TEXT_A), chars: TEXT_A.length, sources: ['europepmc'] },
    { url: URL_B, title: 'Attention Is All You Need', sha256: sha256(TEXT_B), chars: TEXT_B.length, sources: ['arxiv'] }
  ],
  evidence_map: {
    explanations: [{ explanation_id: 'exp-0', text: 'the question, answered' }],
    evidence_items: [
      { evidence_id: 'ev-0', explanation_id: 'exp-0', paper_id: sourceId(URL_A), record_id: 'rec-0', section: 'abstract', quote: ${JSON.stringify(QUOTE_A)} },
      { evidence_id: 'ev-1', explanation_id: 'exp-0', paper_id: sourceId(URL_B), record_id: 'rec-1', section: 'abstract', quote: ${JSON.stringify(QUOTE_B)} }
    ],
    cross_document_conflicts: [],
    gaps: []
  },
  verify_report: { passed: true, evidence_items_in: 2, kept: 2, corrected: 0, dropped: 0, unresolved_after: 0, verdicts: [] },
  schema_errors: [],
  summary: { sources_retrieved: 2, sources_unique: 2, duplicates_collapsed: 0, connector_errors: 0, evidence_items_in: 2, kept: 2, corrected: 0, dropped: 0, unresolved_after: 0 }
};

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'run.json'), JSON.stringify(run, null, 2));
fs.writeFileSync(path.join(out, 'prompt.md'), 'prompt for a deferred synthesizer');
process.exit(0);
`;

let app: TestApp;
let tempRoot: string;
let runsDir: string;

beforeAll(async () => {
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'writer-w41-scientist-'));
  runsDir = path.join(tempRoot, 'runs');
  await fs.mkdir(runsDir, { recursive: true });

  const binary = path.join(tempRoot, 'fake-science.js');
  await fs.writeFile(binary, FAKE_SCIENCE, 'utf8');
  await fs.chmod(binary, 0o755);

  process.env.SCIENCE_BIN = binary;
  process.env.WRITER_RUNS_DIR = runsDir;
});

afterAll(async () => {
  delete process.env.SCIENCE_BIN;
  delete process.env.WRITER_RUNS_DIR;
  await fs.rm(tempRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  app = await loadApp();
  fakeDb.reset();
  // Later registrations win: the catch-all is first, so a test can narrow it.
  fakeDb.on(/.*/, () => noRows());
  model.draft = '';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Parse the SSE body into the JSON events a client would see. */
function sseEvents(body: string): any[] {
  return body
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice(6)));
}

async function deepResearch(topic = 'Does graphene conduct heat?'): Promise<any> {
  const res = await app.request(`${SCIENTIST}/research`, json({ topic, mode: 'deep' }));
  expect(res.status).toBe(200);
  return res.json();
}

describe('scientist deep research', () => {
  it('401 without credentials', async () => {
    const res = await app.request(`${SCIENTIST}/research`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: 'x', mode: 'deep' }),
    });

    expect(res.status).toBe(401);
    expect(fakeDb.calls).toHaveLength(0);
  });

  it('runs the science binary and returns the run, not a hardcoded empty webContext', async () => {
    const body = await deepResearch();

    expect(body.mode).toBe('deep');
    expect(body.runId).toMatch(/^rr-\d{4}-\d{2}-\d{2}T/);
    expect(body.status).toBe('synthesized');
    expect(body.question).toBe('Does graphene conduct heat?');
    expect(body.warning).toBeNull();

    // The stub this replaces: `webContext: []` was returned unconditionally.
    expect(body).not.toHaveProperty('webContext');

    expect(body.sources).toHaveLength(2);
    expect(body.sources.map((s: any) => s.id).sort()).toEqual([sourceId(URL_A), sourceId(URL_B)].sort());
    expect(body.evidenceMap.evidence_items).toHaveLength(2);
    expect(body.verifyReport.kept).toBe(2);
    expect(body.papers[0]).toMatchObject({ id: sourceId(URL_A), title: 'Graphene thermal and electrical transport' });

    // The artifacts are on disk where a later draft can find them.
    const run = JSON.parse(await fs.readFile(path.join(runsDir, body.runId, 'run.json'), 'utf8'));
    expect(run.question).toBe('Does graphene conduct heat?');
  });

  it('leaves OpenAlex mode as a plain paper search', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ results: [] }), { status: 200 })));

    const res = await app.request(`${SCIENTIST}/research`, json({ topic: 'graphene' }));
    const body: any = await res.json();

    expect(res.status).toBe(200);
    expect(body.mode).toBe('openalex');
    expect(body.papers).toEqual([]);
    expect(body).not.toHaveProperty('webContext');
  });
});

describe('scientist draft citation verification', () => {
  it('rejects a draft that invents a citation, naming the offending span', async () => {
    const run = await deepResearch();
    model.draft = '## Findings\n\nGraphene conducts extremely well [src-0000deadbeef].\n';

    const res = await app.request(`${SCIENTIST}/draft`, json({ runId: run.runId, outline: '- Findings' }));
    expect(res.status).toBe(200);

    const events = sseEvents(await res.text());
    const rejected = events.find((event) => event.type === 'rejected');
    const verification = events.find((event) => event.type === 'verification');

    expect(verification.ok).toBe(false);
    expect(rejected).toBeDefined();
    expect(rejected.code).toBe('citation_contract_failed');
    expect(rejected.rejected[0]).toMatchObject({
      span: 'src-0000deadbeef',
      reason: 'unresolvable_citation',
    });
    expect(rejected.errors[0]).toBe(
      `citation [src-0000deadbeef] does not resolve to an archived source in run ${run.runId} ` +
        `(known ids: ${[sourceId(URL_A), sourceId(URL_B)].sort().join(', ')})`,
    );
    // Streamed text is not an accepted draft: there is no `done` after a rejection.
    expect(events.some((event) => event.type === 'done')).toBe(false);
  });

  it('rejects a quote the run cannot support, naming the span and the source', async () => {
    const run = await deepResearch();
    const id = sourceId(URL_A);
    model.draft = `## Findings\n\nGraphene "is the strongest material ever measured" [${id}].\n`;

    const res = await app.request(`${SCIENTIST}/draft`, json({ runId: run.runId, outline: '- Findings' }));
    const events = sseEvents(await res.text());
    const rejected = events.find((event) => event.type === 'rejected');

    expect(rejected.rejected[0]).toMatchObject({ span: 'is the strongest material ever measured', reason: 'unsupported_quote' });
    expect(rejected.errors[0]).toBe(
      `quoted span "is the strongest material ever measured" is not a verbatim span of ${id} after whitespace normalisation`,
    );
    expect(events.some((event) => event.type === 'done')).toBe(false);
  });

  it('accepts a draft that quotes a span the run verified', async () => {
    const run = await deepResearch();
    const id = sourceId(URL_A);
    model.draft =
      '## Findings\n\nGraphene conducts heat well [' + id + ']. The authors report that "' + QUOTE_A + '" [' + id + '].\n';

    const res = await app.request(`${SCIENTIST}/draft`, json({ runId: run.runId, outline: '- Findings' }));
    const events = sseEvents(await res.text());
    const verification = events.find((event) => event.type === 'verification');

    expect(verification).toMatchObject({
      ok: true,
      basis: 'verified_quotes_only',
      citations: 2,
      sourcesCited: 1,
      quotesChecked: 1,
    });
    expect(verification.errors).toEqual([]);
    expect(events.some((event) => event.type === 'rejected')).toBe(false);
    expect(events[events.length - 1]).toEqual({ type: 'done' });
  });

  it('404s on an unknown run and 409s on a run with no evidence map', async () => {
    const missing = await app.request(`${SCIENTIST}/draft`, json({ runId: 'rr-nope', outline: '- x' }));
    expect(missing.status).toBe(404);
    expect((await missing.json() as any).code).toBe('run_not_found');

    await fs.mkdir(path.join(runsDir, 'rr-awaiting'), { recursive: true });
    await fs.writeFile(
      path.join(runsDir, 'rr-awaiting', 'run.json'),
      JSON.stringify({ question: 'q', status: 'awaiting_synthesis', archived_sources: [], evidence_map: null }),
      'utf8',
    );

    const awaiting = await app.request(`${SCIENTIST}/draft`, json({ runId: 'rr-awaiting', outline: '- x' }));
    expect(awaiting.status).toBe(409);
    expect((await awaiting.json() as any).code).toBe('run_not_synthesized');
  });

  it('refuses a runId that could escape the runs directory', async () => {
    const res = await app.request(`${SCIENTIST}/draft`, json({ runId: '../etc', outline: '- x' }));

    expect(res.status).toBe(400);
    expect((await res.json() as any).code).toBe('invalid_run_id');
  });
});

describe('citation verifier', () => {
  const sources: CitationSource[] = [
    {
      id: 'src-aaaaaaaaaaaa',
      url: 'https://example.org/a',
      title: 'A',
      text: TEXT_A,
      verified_quotes: [],
    },
  ];

  it('accepts any verbatim span when the run carried source text', () => {
    const result = verifyDraftCitations('Heat travels: "conducts heat and electricity" [src-aaaaaaaaaaaa].', sources);

    expect(result.ok).toBe(true);
    expect(result.basis).toBe('archived_text');
  });

  it('normalises whitespace so a quote may span a line break', () => {
    const result = verifyDraftCitations('As reported, "conducts heat and\n   electricity" [src-aaaaaaaaaaaa].', sources);

    expect(result.ok).toBe(true);
  });

  it('reports a quote over 300 characters instead of accepting it', () => {
    const long = `${TEXT_A} ${'x'.repeat(300)}`;
    const result = verifyDraftCitations(`"${long}" [src-aaaaaaaaaaaa].`, sources);

    expect(result.ok).toBe(false);
    expect(result.rejected.map((r) => r.reason)).toContain('quote_too_long');
  });

  it('reports a quote with no citation in its paragraph', () => {
    const result = verifyDraftCitations('Some say "conducts heat and electricity" without a source.', sources);

    expect(result.ok).toBe(false);
    expect(result.rejected[0].reason).toBe('uncited_quote');
  });
});

const REF_A = {
  id: '33333333-3333-4333-8333-333333333333',
  type: 'article',
  title: 'Graphene thermal and electrical transport',
  authors: ['Ada Lovelace', 'Grace Hopper'],
  year: '2020',
  publication: 'Journal of Carbon',
  volume: '12',
  issue: '3',
  pages: '1-9',
  url: URL_A,
  doi: '10.1000/graphene.2020',
  notes: 'research run rr-1; sha256 abc',
  citation_count: 0,
  tags: ['research-run'],
};

const REF_B = {
  id: '44444444-4444-4444-8444-444444444444',
  type: 'article',
  title: 'Attention Is All You Need',
  authors: ['Ashish Vaswani', 'Noam Shazeer'],
  year: '2017',
  publication: 'NeurIPS',
  volume: null,
  issue: null,
  pages: '5998-6008',
  url: URL_B,
  doi: '10.48550/arXiv.1706.03762',
  notes: null,
  citation_count: 2,
  tags: [],
};

describe('references.bib export', () => {
  it('401 without credentials', async () => {
    const res = await app.request(`${EXPORT}/11111111-1111-4111-8111-111111111111/references.bib`);

    expect(res.status).toBe(401);
    expect(fakeDb.calls).toHaveLength(0);
  });

  it('contains every reference linked to the document', async () => {
    fakeDb.on(/FROM writer_references r JOIN writer_document_references dr/, () => rows(REF_A, REF_B));

    const res = await app.request(`${EXPORT}/11111111-1111-4111-8111-111111111111/references.bib`, {
      headers: auth(),
    });
    const bib = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/x-bibtex');
    expect(bib.match(/^@article\{/gm)).toHaveLength(2);
    expect(bib).toContain('title = {Graphene thermal and electrical transport}');
    expect(bib).toContain('title = {Attention Is All You Need}');
    expect(bib).toContain('author = {Ada Lovelace and Grace Hopper}');
    expect(bib).toContain('doi = {10.48550/arXiv.1706.03762}');
    expect(bib).toContain('url = {' + URL_B + '}');
    // Keys are derived from author, year and title, and do not collide.
    expect(bib).toContain('@article{lovelace2020graphene,');
    expect(bib).toContain('@article{vaswani2017attention,');

    const select = fakeDb.callsMatching(/FROM writer_references r JOIN writer_document_references dr/).pop();
    expect(select?.params).toEqual(['11111111-1111-4111-8111-111111111111', USER.id]);
  });

  it('returns an empty bibliography rather than failing when nothing is linked', async () => {
    fakeDb.on(/FROM writer_references r JOIN writer_document_references dr/, () => noRows());

    const res = await app.request(`${EXPORT}/11111111-1111-4111-8111-111111111111/references.bib`, {
      headers: auth(),
    });

    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
  });
});
