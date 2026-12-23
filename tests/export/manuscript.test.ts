import { describe, it, expect } from 'vitest';

import {
  buildManuscriptBundle,
  slugify,
  toCsl,
  zipManuscript,
} from '../../src/services/export/manuscript';
import { readZip } from './helpers/read-zip';

const input = {
  title: 'On Salt',
  authors: ['Salik Shah'],
  lang: 'en',
  date: '2026-12-24',
  documents: [
    { id: 'd1', title: 'Introduction', content: '<h2>Why salt</h2><p>Salt <strong>matters</strong>.</p><ul><li>Trade</li><li>Tax</li></ul>' },
    { id: 'd2', title: 'Methods and Measurements', content: '<p>We weighed it.</p>' },
  ],
  references: [
    { id: 'r1', type: 'article', title: 'Salt in History', authors: ['Jane Doe', 'Roe'], year: '1999', publication: 'Journal of Salt', volume: '4', issue: '2', pages: '1-10', doi: '10.1000/salt' },
  ],
};

describe('manuscript-as-repo layout', () => {
  it('contains the expected repo files', () => {
    const paths = buildManuscriptBundle(input).map(f => f.path);
    expect(paths).toEqual([
      'manuscript/.gitattributes',
      'manuscript/.gitignore',
      'manuscript/README.md',
      'manuscript/Makefile',
      'manuscript/metadata.yaml',
      'manuscript/content/01-introduction.md',
      'manuscript/content/02-methods-and-measurements.md',
      'manuscript/references/csl.json',
    ]);
  });

  it('numbers chapters in order and writes markdown, not HTML', () => {
    const files = buildManuscriptBundle(input);
    const chapter = files.find(f => f.path === 'manuscript/content/01-introduction.md')!;
    const text = chapter.data.toString('utf8');
    expect(text).toContain('# Introduction');
    expect(text).toContain('## Why salt');
    expect(text).toContain('**matters**');
    expect(text).toContain('- Trade');
    expect(text).not.toContain('<p>');
  });

  it('writes CSL-JSON references', () => {
    const files = buildManuscriptBundle(input);
    const csl = JSON.parse(files.find(f => f.path === 'manuscript/references/csl.json')!.data.toString('utf8'));
    expect(csl).toHaveLength(1);
    expect(csl[0]).toMatchObject({
      id: 'r1',
      type: 'article-journal',
      title: 'Salt in History',
      'container-title': 'Journal of Salt',
      volume: '4',
      issue: '2',
      page: '1-10',
      DOI: '10.1000/salt',
      issued: { 'date-parts': [[1999]] },
    });
    expect(csl[0].author).toEqual([{ family: 'Doe', given: 'Jane' }, { literal: 'Roe' }]);
  });

  it('writes YAML metadata and a build README', () => {
    const files = buildManuscriptBundle(input);
    const meta = files.find(f => f.path === 'manuscript/metadata.yaml')!.data.toString('utf8');
    expect(meta).toContain('title: "On Salt"');
    expect(meta).toContain('  - "Salik Shah"');
    const readme = files.find(f => f.path === 'manuscript/README.md')!.data.toString('utf8');
    expect(readme).toMatch(/make epub/);
    expect(readme).toContain('references/csl.json');
  });

  it('zips the same files the builder returns', () => {
    const { zip, files } = zipManuscript(input);
    const entries = readZip(zip);
    expect(entries.map(e => e.path)).toEqual(files.map(f => f.path).sort());
    expect(entries.find(e => e.path === 'manuscript/metadata.yaml')!.data.toString('utf8')).toContain('On Salt');
  });

  it('slugifies titles safely', () => {
    expect(slugify('Methods & Measurements: Part 1')).toBe('methods-measurements-part-1');
    expect(slugify('***')).toBe('untitled');
  });

  it('maps an empty reference list to an empty CSL array', () => {
    const files = buildManuscriptBundle({ ...input, references: [] });
    expect(files.find(f => f.path === 'manuscript/references/csl.json')!.data.toString('utf8')).toBe('[]\n');
  });

  it('maps unknown reference types to misc', () => {
    expect(toCsl({ title: 'Thing', type: 'blogpost' }).type).toBe('misc');
    expect(toCsl({ title: 'Thing', type: 'webpage' }).type).toBe('webpage');
  });
});
