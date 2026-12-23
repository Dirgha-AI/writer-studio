/**
 * References — turn a research run's archived sources into library entries, and
 * render the library as BibTeX.
 *
 * The writer keeps citations in `writer_references` (0003_writer_references.sql);
 * the research plane keeps them as `archived_sources` with a sha256 of the exact
 * retrieved text. This module joins the two: one library entry per archived
 * source, deduped the way the schema already dedupes (the partial unique index on
 * `(user_id, doi)`), with the digest kept in `notes` so a published reference can
 * still be traced to the bytes it was read from (PORT-PLAN.md M5 step 3).
 *
 * @module writer/services/references
 */

import { query } from './neon';
import type { ResearchRunPayload } from './science';

export interface ReferenceRow {
  id: string;
  user_id?: string;
  type?: string;
  title: string;
  authors?: string[];
  year?: string | null;
  publication?: string | null;
  volume?: string | null;
  issue?: string | null;
  pages?: string | null;
  url?: string | null;
  doi?: string | null;
  abstract?: string | null;
  citation_count?: number;
  notes?: string | null;
  tags?: string[];
  source?: string;
  created_at?: string;
  updated_at?: string;
}

/** `https://doi.org/10.1/x`, `doi:10.1/x`, `dx.doi.org/10.1/x` → `10.1/x`. */
export function doiFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = String(url)
    .trim()
    .match(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\/(10\.[^\s?#]+)$/i) || String(url).trim().match(/^doi:(10\.[^\s]+)$/i);
  return match ? decodeURIComponent(match[1]).replace(/[.,;]+$/, '') : null;
}

const BIBTEX_ESCAPES: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  '&': '\\&',
  '%': '\\%',
  '$': '\\$',
  '#': '\\#',
  '_': '\\_',
};

function field(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .replace(/[\\{}&%$#_]/g, (character) => BIBTEX_ESCAPES[character])
    .trim();
}

const BIBTEX_TYPES: Record<string, string> = { article: 'article', book: 'book' };

/** `vaswani2017attention`, then `vaswani2017attentionb`, … for collisions. */
export function citeKey(reference: ReferenceRow, used: Set<string>): string {
  const firstAuthor = (reference.authors || [])[0] || '';
  const family = firstAuthor.split(/\s+/).pop() || '';
  const titleWord = String(reference.title || '')
    .split(/\s+/)
    .map((word) => word.replace(/[^A-Za-z0-9]/g, ''))
    .find(Boolean);
  const stem =
    [family, reference.year || '', titleWord || '']
      .join('')
      .replace(/[^A-Za-z0-9]/g, '')
      .toLowerCase() || `ref${String(reference.id || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 8)}`;

  let key = stem;
  let suffix = 0;
  while (used.has(key)) {
    suffix += 1;
    key = `${stem}${String.fromCharCode(96 + suffix)}`;
  }
  used.add(key);
  return key;
}

/** One BibTeX entry per reference, in the order given. */
export function toBibtex(references: ReferenceRow[]): string {
  const used = new Set<string>();
  const entries = references.map((reference) => {
    const type = BIBTEX_TYPES[String(reference.type || '').toLowerCase()] || 'misc';
    const key = citeKey(reference, used);
    const fields: Array<[string, string | null | undefined]> = [
      ['title', reference.title],
      ['author', (reference.authors || []).filter(Boolean).join(' and ')],
      ['year', reference.year],
      ['journal', reference.publication],
      ['volume', reference.volume],
      ['number', reference.issue],
      ['pages', reference.pages],
      ['doi', reference.doi],
      ['url', reference.url],
      ['note', reference.notes],
    ];
    const body = fields
      .filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== '')
      .map(([name, value]) => `  ${name} = {${field(value)}},`)
      .join('\n');
    return `@${type}{${key},\n${body}\n}`;
  });
  return entries.length === 0 ? '' : `${entries.join('\n\n')}\n`;
}

export interface MaterialiseResult {
  inserted: number;
  linked: number;
  references: ReferenceRow[];
}

const INSERT_WITH_DOI = `INSERT INTO writer_references
       (user_id, type, title, authors, year, publication, volume, issue, pages, url, doi, abstract, notes, tags, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (user_id, doi) WHERE doi IS NOT NULL AND doi <> ''
       DO UPDATE SET title = EXCLUDED.title, url = EXCLUDED.url, notes = EXCLUDED.notes, updated_at = NOW()
       RETURNING *`;

const INSERT_WITHOUT_DOI = `INSERT INTO writer_references
       (user_id, type, title, authors, year, publication, volume, issue, pages, url, doi, abstract, notes, tags, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       RETURNING *`;

const LINK_DOCUMENT = `INSERT INTO writer_document_references (user_id, document_id, reference_id)
       VALUES ($1,$2,$3)
       ON CONFLICT (document_id, reference_id)
       DO UPDATE SET citation_count = writer_document_references.citation_count + 1`;

/**
 * Materialise a run's `archived_sources` into `writer_references`.
 *
 * Returns what actually landed: a DOI already in the library is updated, not
 * duplicated (the same contract references.ts:147 relies on), so `inserted`
 * counts rows this call created or refreshed and `references` holds their ids.
 */
export async function materialiseReferences(options: {
  userId: string;
  runId: string;
  run: ResearchRunPayload;
  documentId?: string | null;
}): Promise<MaterialiseResult> {
  const { userId, runId, run, documentId } = options;
  const seen = new Set<string>();
  const references: ReferenceRow[] = [];

  for (const source of run?.archived_sources || []) {
    const url = String(source?.url || '').trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);

    const doi = doiFromUrl(source.doi || url);
    const title = String(source?.title || url).trim();
    const notes = [
      `research run ${runId}`,
      `sha256 ${source.sha256}`,
      `licence ${source.licence || 'UNKNOWN'}`,
      'publish at most a 300-character quote from this source',
    ].join('; ');

    const params = [
      userId,
      'article',
      title,
      [],
      null,
      null,
      null,
      null,
      null,
      url,
      doi,
      null,
      notes,
      ['research-run'],
      'research-run',
    ];

    const { rows } = doi
      ? await query(INSERT_WITH_DOI, params)
      : await query(INSERT_WITHOUT_DOI, params);

    if (rows?.[0]) references.push(rows[0] as ReferenceRow);
  }

  let linked = 0;
  if (documentId) {
    for (const reference of references) {
      if (!reference?.id) continue;
      await query(LINK_DOCUMENT, [userId, documentId, reference.id]);
      linked += 1;
    }
  }

  return { inserted: references.length, linked, references };
}
