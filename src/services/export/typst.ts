/**
 * PDF export through Typst (`typst compile`).
 *
 * Writer HTML → blocks → a standalone `.typ` document → `typst compile` → PDF
 * bytes. A missing binary refuses with `export_binary_missing: typst ...`.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { blocksToTypst, type Block } from './blocks';
import { requireBinary, runChecked, type RenderDeps } from './binaries';

export interface PdfInput {
  title: string;
  blocks: Block[];
}

export async function renderTypstPdf(input: PdfInput, deps: RenderDeps = {}): Promise<Buffer> {
  const bin = await requireBinary('typst', deps.run, deps.env);
  const dir = await mkdtemp(path.join(tmpdir(), 'writer-typst-'));
  try {
    const source = path.join(dir, 'main.typ');
    const target = path.join(dir, 'out.pdf');
    await writeFile(source, blocksToTypst(input.blocks, input.title), 'utf8');
    await runChecked('typst', bin, ['compile', '--root', dir, source, target], deps.run);
    return await readFile(target);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
