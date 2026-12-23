/**
 * Real-binary exports: Typst must produce a PDF and Pandoc must produce
 * docx, epub and latex files. These skip when a binary is not installed; CI
 * installs both and sets EXPORT_REQUIRE_BINARIES=1 so a skip cannot hide a
 * broken pipeline.
 */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';

import { parseHtmlBlocks } from '../../src/services/export/blocks';
import { renderPandoc } from '../../src/services/export/pandoc';
import { renderTypstPdf } from '../../src/services/export/typst';

const has = (bin: string) => spawnSync(bin, ['--version'], { encoding: 'utf8' }).status === 0;
const hasTypst = has('typst');
const hasPandoc = has('pandoc');
const required = process.env.EXPORT_REQUIRE_BINARIES === '1';

const HTML = '<h1>On Salt</h1><p>Salt <strong>matters</strong> in <em>every</em> kitchen.</p><ul><li>Trade</li><li>Tax</li></ul><blockquote><p>A quote.</p></blockquote>';

describe('export binaries in this environment', () => {
  it('are installed when the job requires them', () => {
    if (!required) return;
    expect({ typst: hasTypst, pandoc: hasPandoc }).toEqual({ typst: true, pandoc: true });
  });
});

describe.skipIf(!hasTypst)('typst pdf', () => {
  it('produces a PDF file from document blocks', async () => {
    const pdf = await renderTypstPdf({ title: 'On Salt', blocks: parseHtmlBlocks(HTML) });
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  }, 60_000);
});

describe.skipIf(!hasPandoc)('pandoc', () => {
  const blocks = parseHtmlBlocks(HTML);

  it('produces a docx (zip container with word/document.xml)', async () => {
    const docx = await renderPandoc({ title: 'On Salt', blocks }, 'docx');
    expect(docx.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(docx.includes(Buffer.from('word/document.xml'))).toBe(true);
  }, 60_000);

  it('produces an epub (zip container with an epub mimetype)', async () => {
    const epub = await renderPandoc({ title: 'On Salt', blocks, lang: 'en' }, 'epub');
    expect(epub.subarray(0, 2).toString('latin1')).toBe('PK');
    expect(epub.includes(Buffer.from('application/epub+zip'))).toBe(true);
  }, 60_000);

  it('produces a standalone LaTeX document', async () => {
    const tex = (await renderPandoc({ title: 'On Salt', blocks }, 'latex')).toString('utf8');
    expect(tex).toContain('\\begin{document}');
    expect(tex).toMatch(/\\section\*?\{On Salt\}|\\title\{On Salt\}/);
  }, 60_000);
});
