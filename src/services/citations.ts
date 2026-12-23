/**
 * Citation contract for drafts — a port of the science engine's
 * `citations.citation_errors` semantics (PORT-PLAN.md M5 step 2).
 *
 * The engineering rule is the same one the Python verifier enforces: **an
 * identifier must resolve, and a quoted span must be verbatim in the archived
 * source after whitespace normalisation, and no quote may exceed 300 characters**
 * (`labs/contextdesk/citations.py`). The difference is the input: the science
 * engine checks a structured evidence map, this checks prose a model wrote.
 *
 * Where the text comes from
 * ------------------------
 * `run.json` lists archived sources as `{url, title, sha256, chars}` and does
 * not carry the retrieved text, so two bases are possible and the result says
 * which one was used:
 *
 *   - `archived_text` — the run carried source text; any span can be checked.
 *   - `verified_quotes_only` — the run carries only the evidence map, whose
 *     quotes the science engine already proved against the archived bytes. A
 *     draft quote is accepted when it is a span of one of those verified quotes,
 *     so this base can confirm what the run already proved and nothing more.
 *     It never widens the set of checkable claims, and `basis` reports it.
 *
 * @module writer/services/citations
 */

import type { ArchivedSource, ResearchRunPayload } from './science';
import { sourceIdForUrl } from './science';

/** Mirrors the engine's cap: a published quote may not exceed 300 characters. */
export const MAX_QUOTE_CHARS = 300;

/** `[src-<hex>]` in a draft; the id is validated against the run, not the shape. */
const CITATION_TOKEN = /\[(src-[A-Za-z0-9]{1,64})\]/g;

/** Straight and typographic double quotes. Single quotes are left alone: they
 *  are apostrophes in ordinary prose far more often than they are quotations. */
const QUOTE_PATTERNS = [/"([^"]{4,})"/g, /“([^”]{4,})”/g];

export interface CitationSource {
  /** `src-<12 hex>` — the engine's `paper_id_for_url`, derived from the url. */
  id: string;
  url?: string;
  title?: string;
  licence?: string;
  /** Archived text, when the run carried it. */
  text?: string | null;
  /** Quotes the science verifier already proved verbatim against the archive. */
  verified_quotes: string[];
}

export interface DraftRejection {
  span: string;
  reason: 'unresolvable_citation' | 'unsupported_quote' | 'quote_too_long' | 'uncited_quote';
  source_id?: string;
}

export type VerificationBasis = 'archived_text' | 'verified_quotes_only' | 'mixed';

export interface CitationVerification {
  ok: boolean;
  basis: VerificationBasis;
  /** Citation tokens found in the draft. */
  citations: number;
  /** Distinct archived sources the draft cites. */
  sources_cited: number;
  /** Quoted spans that were checked against a source. */
  quotes_checked: number;
  errors: string[];
  rejected: DraftRejection[];
}

/** Collapse whitespace so a quote may span a line break, exactly as Python does. */
export function normaliseWhitespace(text: string): string {
  return String(text ?? '').split(/\s+/).filter(Boolean).join(' ');
}

/**
 * The sources a run can be checked against, keyed the way a draft cites them.
 *
 * `evidence_map.evidence_items[].paper_id` is the same id a draft must write in
 * `[src-…]`, so an archived source and its verified quotes meet on one key.
 */
export function sourcesFromRun(run: ResearchRunPayload | null | undefined): CitationSource[] {
  const quotesByPaper = new Map<string, string[]>();
  for (const item of run?.evidence_map?.evidence_items || []) {
    const paperId = item?.paper_id;
    const quote = item?.quote;
    if (typeof paperId !== 'string' || typeof quote !== 'string' || !quote.trim()) continue;
    const existing = quotesByPaper.get(paperId) || [];
    if (!existing.includes(quote)) existing.push(quote);
    quotesByPaper.set(paperId, existing);
  }

  return (run?.archived_sources || []).map((source: ArchivedSource) => {
    const id = sourceIdForUrl(source.url);
    return {
      id,
      url: source.url,
      title: source.title,
      licence: source.licence,
      text: typeof source.text === 'string' ? source.text : null,
      verified_quotes: quotesByPaper.get(id) || [],
    };
  });
}

interface Hit {
  start: number;
  end: number;
  value: string;
}

function findHits(text: string, pattern: RegExp): Hit[] {
  const hits: Hit[] = [];
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    hits.push({ start: match.index, end: match.index + match[0].length, value: match[1] });
  }
  return hits;
}

function quoteHits(paragraph: string): Hit[] {
  const hits = QUOTE_PATTERNS.flatMap((pattern) => findHits(paragraph, pattern));
  return hits.sort((a, b) => a.start - b.start);
}

function shorten(text: string, max = 160): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

function supports(source: CitationSource, quote: string): boolean {
  const needle = normaliseWhitespace(quote);
  if (!needle) return false;
  if (source.text && normaliseWhitespace(source.text).includes(needle)) return true;
  return source.verified_quotes.some((verified) => normaliseWhitespace(verified).includes(needle));
}

export interface VerifyOptions {
  /** Named in the error a reader sees, e.g. the run id. */
  runId?: string;
}

/**
 * Verify every citation in a draft against a run's archived sources.
 *
 * Returns all violations rather than the first: a writer fixing a draft needs
 * the whole list, and a caller deciding whether to accept a draft needs to know
 * there is nothing left.
 */
export function verifyDraftCitations(
  draft: string,
  sources: CitationSource[],
  options: VerifyOptions = {},
): CitationVerification {
  const byId = new Map(sources.map((source) => [source.id, source]));
  const knownIds = [...byId.keys()].sort();
  const knownLabel =
    knownIds.length === 0
      ? 'none archived'
      : `${knownIds.slice(0, 5).join(', ')}${knownIds.length > 5 ? ', …' : ''}`;
  const runLabel = options.runId ? `run ${options.runId}` : 'this run';

  const errors: string[] = [];
  const rejected: DraftRejection[] = [];
  const cited = new Set<string>();
  let citations = 0;
  let quotesChecked = 0;
  let withText = 0;
  let withoutText = 0;

  const paragraphs = String(draft ?? '').split(/\n{2,}/);

  for (const paragraph of paragraphs) {
    const tokens = findHits(paragraph, CITATION_TOKEN);
    const quotes = quoteHits(paragraph);

    for (const token of tokens) {
      citations += 1;
      if (!byId.has(token.value)) {
        const reason = `citation [${token.value}] does not resolve to an archived source in ${runLabel} (known ids: ${knownLabel})`;
        errors.push(reason);
        rejected.push({ span: token.value, reason: 'unresolvable_citation' });
        continue;
      }
      cited.add(token.value);
    }

    for (const quote of quotes) {
      const attributed = tokens.find((token) => token.start >= quote.end);
      if (!attributed) {
        const reason = `quoted span "${shorten(quote.value)}" has no citation token in its paragraph`;
        errors.push(reason);
        rejected.push({ span: quote.value, reason: 'uncited_quote' });
        continue;
      }

      const source = byId.get(attributed.value);
      if (!source) {
        // The unresolvable token above already explains this citation; pointing
        // at the quote again would report the same fault twice.
        continue;
      }

      quotesChecked += 1;
      if (source.text) withText += 1;
      else withoutText += 1;

      if (quote.value.length > MAX_QUOTE_CHARS) {
        const reason = `quoted span "${shorten(quote.value)}" is ${quote.value.length} chars (max ${MAX_QUOTE_CHARS})`;
        errors.push(reason);
        rejected.push({ span: quote.value, reason: 'quote_too_long', source_id: source.id });
      }
      if (!supports(source, quote.value)) {
        const reason = `quoted span "${shorten(quote.value)}" is not a verbatim span of ${source.id} after whitespace normalisation`;
        errors.push(reason);
        rejected.push({ span: quote.value, reason: 'unsupported_quote', source_id: source.id });
      }
    }
  }

  const basis: VerificationBasis =
    withText > 0 && withoutText === 0
      ? 'archived_text'
      : withText > 0
        ? 'mixed'
        : 'verified_quotes_only';

  return {
    ok: errors.length === 0,
    basis,
    citations,
    sources_cited: cited.size,
    quotes_checked: quotesChecked,
    errors,
    rejected,
  };
}
