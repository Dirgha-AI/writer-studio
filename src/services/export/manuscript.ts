/**
 * Manuscript-as-repo export.
 *
 * A zip that is a valid, diffable repository the moment someone runs
 * `git init`: ordered markdown chapters, CSL-JSON references, YAML metadata,
 * a Makefile that builds with Pandoc/Typst, and no binary blobs. The archive
 * is deterministic (see `zip.ts`) so the receipt digest is reproducible.
 */

import { htmlToMarkdown } from './blocks';
import { createZip, type ZipEntry } from './zip';

export interface ManuscriptDocument {
  id: string;
  title: string;
  content: string;
}

export interface ReferenceRow {
  id?: string;
  type?: string;
  title?: string;
  authors?: string[] | string;
  year?: string | number | null;
  publication?: string | null;
  volume?: string | null;
  issue?: string | null;
  pages?: string | null;
  url?: string | null;
  doi?: string | null;
}

export interface ManuscriptInput {
  title: string;
  authors?: string[];
  lang?: string;
  date?: string;
  documents: ManuscriptDocument[];
  references?: ReferenceRow[];
}

export const BUNDLE_ROOT = 'manuscript';

export function slugify(text: string, fallback = 'untitled'): string {
  const slug = String(text ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '');
  return slug || fallback;
}

function cslType(type: string | undefined): string {
  const value = (type || '').toLowerCase();
  const known = new Set([
    'article-journal', 'article', 'book', 'chapter', 'thesis', 'report', 'webpage',
    'paper-conference', 'manuscript', 'dataset', 'misc',
  ]);
  if (known.has(value)) return value === 'article' ? 'article-journal' : value;
  if (value === 'conference' || value === 'proceedings') return 'paper-conference';
  if (value === 'website' || value === 'web') return 'webpage';
  return 'misc';
}

/** One `writer_references` row as a CSL-JSON item (the canonical reference shape). */
export function toCsl(reference: ReferenceRow): Record<string, unknown> {
  const authors = Array.isArray(reference.authors)
    ? reference.authors
    : String(reference.authors ?? '').split(';');

  const item: Record<string, unknown> = {
    id: reference.id ?? slugify(reference.title ?? 'reference'),
    type: cslType(reference.type),
    title: reference.title ?? '',
  };

  const author = authors
    .map(name => name.trim())
    .filter(Boolean)
    .map(name => {
      const parts = name.split(/\s+/);
      return parts.length > 1
        ? { family: parts.slice(-1)[0], given: parts.slice(0, -1).join(' ') }
        : { literal: name };
    });
  if (author.length > 0) item.author = author;

  const year = reference.year === null || reference.year === undefined ? '' : String(reference.year);
  if (/^\d{4}$/.test(year)) item.issued = { 'date-parts': [[Number(year)]] };

  if (reference.publication) item['container-title'] = reference.publication;
  if (reference.volume) item.volume = String(reference.volume);
  if (reference.issue) item.issue = String(reference.issue);
  if (reference.pages) item.page = String(reference.pages);
  if (reference.url) item.URL = reference.url;
  if (reference.doi) item.DOI = reference.doi;

  return item;
}

function yamlScalar(value: string): string {
  return JSON.stringify(value);
}

function readme(title: string, lang: string): string {
  return `# ${title}

This manuscript is a repository: plain-text chapters, CSL-JSON references and
one build command per format. Nothing here is proprietary and everything diffs.

## Layout

    content/            ordered chapters, one markdown file each (01-, 02-, ...)
    references/csl.json CSL-JSON bibliography — every citation resolves against it
    metadata.yaml       title, authors, language, date

## Build

Requires [pandoc](https://pandoc.org) (3.1.6 or newer), and for PDF a Typst
binary or a LaTeX engine.

    make epub      # pandoc -> epub
    make docx      # pandoc -> docx
    make pdf       # pandoc --pdf-engine=typst -> pdf
    make latex     # pandoc -> standalone .tex

Language: ${lang}
`;
}

function makefile(): string {
  return `# Build the manuscript. Requires pandoc >= 3.1.6; PDF also needs typst or a LaTeX engine.
CHAPTERS := $(sort $(wildcard content/*.md))
BIB := references/csl.json
META := metadata.yaml
FLAGS := --from markdown --standalone --citeproc --bibliography $(BIB) --metadata-file $(META) --resource-dir .

all: pdf epub docx

pdf: $(CHAPTERS)
\tpandoc $(FLAGS) --pdf-engine=typst -o manuscript.pdf $(CHAPTERS)

epub: $(CHAPTERS)
\tpandoc $(FLAGS) -t epub -o manuscript.epub $(CHAPTERS)

docx: $(CHAPTERS)
\tpandoc $(FLAGS) -t docx -o manuscript.docx $(CHAPTERS)

latex: $(CHAPTERS)
\tpandoc $(FLAGS) -t latex -o manuscript.tex $(CHAPTERS)

clean:
\trm -f manuscript.pdf manuscript.epub manuscript.docx manuscript.tex

.PHONY: all pdf epub docx latex clean
`;
}

/** Build the bundle as repo-relative files (`manuscript/...`). */
export function buildManuscriptBundle(input: ManuscriptInput): ZipEntry[] {
  const lang = input.lang || 'en';
  const date = input.date || new Date().toISOString().slice(0, 10);
  const authors = input.authors ?? [];

  const files: ZipEntry[] = [];
  const add = (rel: string, text: string) =>
    files.push({ path: `${BUNDLE_ROOT}/${rel}`, data: Buffer.from(text, 'utf8') });

  add('.gitattributes', [
    '* text=auto eol=lf',
    '*.md text',
    '*.json text',
    '*.yaml text',
    '',
  ].join('\n'));

  add('.gitignore', ['build/', '*.pdf', '*.docx', '*.epub', '*.tex', '.DS_Store', ''].join('\n'));

  add('README.md', readme(input.title, lang));

  add('Makefile', makefile());

  add('metadata.yaml', [
    `title: ${yamlScalar(input.title)}`,
    `lang: ${yamlScalar(lang)}`,
    `date: ${yamlScalar(date)}`,
    ...(authors.length > 0
      ? ['authors:', ...authors.map(author => `  - ${yamlScalar(author)}`)]
      : ['authors: []']),
    '',
  ].join('\n'));

  input.documents.forEach((doc, index) => {
    const number = String(index + 1).padStart(2, '0');
    add(`content/${number}-${slugify(doc.title)}.md`, htmlToMarkdown(doc.content, doc.title));
  });

  const csl = (input.references ?? []).map(toCsl);
  add('references/csl.json', JSON.stringify(csl, null, 2) + '\n');

  return files;
}

export function zipManuscript(input: ManuscriptInput): { zip: Buffer; files: ZipEntry[] } {
  const files = buildManuscriptBundle(input);
  return { zip: createZip(files), files };
}
