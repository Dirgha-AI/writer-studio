/**
 * docx / epub / latex export through Pandoc (`pandoc -f markdown -t <fmt>`).
 *
 * Writer HTML → blocks → markdown → pandoc. A missing binary refuses with
 * `export_binary_missing: pandoc ...`.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { blocksToMarkdown, type Block } from './blocks';
import { requireBinary, runChecked, type RenderDeps } from './binaries';

export type PandocFormat = 'docx' | 'epub' | 'latex';

export const PANDOC_EXTENSION: Record<PandocFormat, string> = {
  docx: 'docx',
  epub: 'epub',
  latex: 'tex',
};

export interface PandocInput {
  title: string;
  blocks: Block[];
  authors?: string[];
  lang?: string;
}

export async function renderPandoc(
  input: PandocInput,
  format: PandocFormat,
  deps: RenderDeps = {},
): Promise<Buffer> {
  const bin = await requireBinary('pandoc', deps.run, deps.env);
  const dir = await mkdtemp(path.join(tmpdir(), 'writer-pandoc-'));
  try {
    const source = path.join(dir, 'in.md');
    const target = path.join(dir, `out.${PANDOC_EXTENSION[format]}`);
    await writeFile(source, blocksToMarkdown(input.blocks), 'utf8');

    const args = [
      source,
      '-f', 'markdown',
      '-t', format,
      '--standalone',
      '--metadata', `title=${input.title}`,
      '-o', target,
    ];
    if (input.lang) args.push('--metadata', `lang=${input.lang}`);
    for (const author of input.authors ?? []) args.push('--metadata', `author=${author}`);

    await runChecked('pandoc', bin, args, deps.run);
    return await readFile(target);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
