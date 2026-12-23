/**
 * One HTML → block → target renderer for every delegated export.
 *
 * Writer documents are stored as HTML. Every exporter (markdown download,
 * Typst PDF, Pandoc docx/epub/latex, the manuscript bundle) reads the same
 * blocks so a heading is a heading in all of them.
 */

export type BlockType = 'heading' | 'paragraph' | 'listItem' | 'quote' | 'code';

export interface Block {
  type: BlockType;
  level?: number;
  text: string;
}

export function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** Inline HTML → inline markdown (`**bold**`, `*italic*`, `` `code` ``, `[text](href)`). */
export function inlineToMarkdown(html: string): string {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<strong[^>]*>(.*?)<\/strong>/gis, '**$1**')
      .replace(/<b[^>]*>(.*?)<\/b>/gis, '**$1**')
      .replace(/<em[^>]*>(.*?)<\/em>/gis, '*$1*')
      .replace(/<i[^>]*>(.*?)<\/i>/gis, '*$1*')
      .replace(/<code[^>]*>(.*?)<\/code>/gis, '`$1`')
      .replace(/<a[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gis, '[$2]($1)')
      .replace(/<[^>]+>/g, ''),
  ).replace(/[ \t]+\n/g, '\n').trim();
}

const BLOCK_SPLIT =
  /(?=<h[1-6][^>]*>)|(?=<p[^>]*>)|(?=<li[^>]*>)|(?=<blockquote[^>]*>)|(?=<pre[^>]*>)|(?<=<\/h[1-6]>)|(?<=<\/p>)|(?<=<\/li>)|(?<=<\/blockquote>)|(?<=<\/pre>)/;

/** Split stored HTML into ordered blocks. Inline tags become markdown inline. */
export function parseHtmlBlocks(html: string): Block[] {
  const input = String(html ?? '').replace(/\r\n/g, '\n');
  const blocks: Block[] = [];

  for (const chunk of input.split(BLOCK_SPLIT)) {
    const raw = chunk.trim();
    if (!raw) continue;

    const heading = raw.match(/^<h([1-6])[^>]*>([\s\S]*?)<\/h[1-6]>$/i);
    if (heading) {
      blocks.push({ type: 'heading', level: Number(heading[1]), text: inlineToMarkdown(heading[2]) });
      continue;
    }
    const item = raw.match(/^<li[^>]*>([\s\S]*?)<\/li>$/i);
    if (item) {
      blocks.push({ type: 'listItem', text: inlineToMarkdown(item[1]) });
      continue;
    }
    const quote = raw.match(/^<blockquote[^>]*>([\s\S]*?)<\/blockquote>$/i);
    if (quote) {
      blocks.push({ type: 'quote', text: inlineToMarkdown(quote[1]) });
      continue;
    }
    const pre = raw.match(/^<pre[^>]*>([\s\S]*?)<\/pre>$/i);
    if (pre) {
      blocks.push({ type: 'code', text: decodeEntities(pre[1].replace(/<[^>]+>/g, '')) });
      continue;
    }
    const para = raw.match(/^<p[^>]*>([\s\S]*?)<\/p>$/i);
    const text = inlineToMarkdown(para ? para[1] : raw);
    if (text) blocks.push({ type: 'paragraph', text });
  }

  return blocks;
}

export function blocksToMarkdown(blocks: Block[], title?: string): string {
  const parts: string[] = [];
  if (title) parts.push(`# ${title}`, '');

  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        parts.push(`${'#'.repeat(Math.min(Math.max(block.level ?? 1, 1), 6))} ${block.text}`, '');
        break;
      case 'listItem':
        parts.push(`- ${block.text}`, '');
        break;
      case 'quote':
        parts.push(block.text.split('\n').map(line => `> ${line}`).join('\n'), '');
        break;
      case 'code':
        parts.push('```', block.text, '```', '');
        break;
      default:
        parts.push(block.text, '');
    }
  }
  return parts.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

const INLINE_MARKDOWN = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^)]+)\)/g;

/** Inline markdown → Typst inline markup; everything outside a span is escaped. */
export function markdownInlineToTypst(md: string): string {
  let out = '';
  let last = 0;
  for (const match of md.matchAll(INLINE_MARKDOWN)) {
    out += escapeTypstInline(md.slice(last, match.index));
    if (match[1] !== undefined) out += '`' + match[1].replace(/`/g, '') + '`';
    else if (match[2] !== undefined) out += `*${escapeTypstInline(match[2])}*`;
    else if (match[3] !== undefined) out += `_${escapeTypstInline(match[3])}_`;
    else out += `#link("${match[5]}")[${escapeTypstInline(match[4])}]`;
    last = match.index + match[0].length;
  }
  return out + escapeTypstInline(md.slice(last));
}

/** Escape the Typst markup characters that would otherwise start inline syntax. */
export function escapeTypstInline(text: string): string {
  return text.replace(/([\\#$*_@<\[\]=`~])/g, '\\$1');
}

/** Blocks → a standalone Typst document that sets a title and compiled paragraphs. */
export function blocksToTypst(blocks: Block[], title?: string): string {
  const lines: string[] = [
    '#set page(paper: "a4", margin: 2.5cm, numbering: "1")',
    '#set text(font: "New Computer Modern", size: 11pt, lang: "en")',
    '#set par(justify: true, leading: 0.65em)',
    '#set heading(numbering: "1.1")',
    '',
  ];
  if (title) {
    lines.push(`#align(center, text(size: 18pt, weight: "bold")[${escapeTypstInline(title)}])`, '');
  }

  for (const block of blocks) {
    switch (block.type) {
      case 'heading': {
        const level = Math.min(Math.max(block.level ?? 1, 1), 4);
        const inline = markdownInlineToTypst(block.text);
        lines.push(level === 1 ? `= ${inline}` : `== ${inline}`, '');
        break;
      }
      case 'listItem':
        lines.push(`- ${markdownInlineToTypst(block.text)}`);
        break;
      case 'quote':
        lines.push(`#quote(block: true)[${markdownInlineToTypst(block.text)}]`, '');
        break;
      case 'code':
        lines.push('```', block.text, '```', '');
        break;
      default:
        lines.push(markdownInlineToTypst(block.text), '');
    }
  }
  return lines.join('\n');
}

/** The markdown download: title as an H1 followed by the converted body. */
export function htmlToMarkdown(html: string, title?: string): string {
  return blocksToMarkdown(parseHtmlBlocks(html), title);
}
