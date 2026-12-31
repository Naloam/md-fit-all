import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { visit } from 'unist-util-visit';

/** A literal remote image destination, with source offsets for lossless rewriting. */
export interface RemoteImageReference {
  url: string;
  start: number;
  end: number;
  style: 'markdown' | 'angle' | 'wiki';
  /** Alias suffix when a serialized wiki autolink wrapper must be removed. */
  suffix?: string;
}

/**
 * Recognize actual Markdown image nodes and Obsidian embeds in prose text.
 * Replacing only destination offsets preserves titles, aliases and all
 * unrelated text (including plain links, code, and math).
 * Reference-style images and nonliteral destinations are left alone.
 */
export function findRemoteImageReferences(markdown: string): RemoteImageReference[] {
  const tree = unified().use(remarkParse).use(remarkGfm).use(remarkMath).parse(markdown);
  const references: RemoteImageReference[] = [];
  const literals: { start: number; end: number }[] = [];
  const linkContainers: { start: number; end: number }[] = [];
  visit(tree, (node) => {
    const offset = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (offset === undefined || end === undefined) return;
    if (['code', 'inlineCode', 'math', 'inlineMath', 'html', 'definition'].includes(node.type)) {
      literals.push({ start: offset, end });
    }
    if (['image', 'imageReference', 'link', 'linkReference'].includes(node.type)) {
      linkContainers.push({ start: offset, end });
    }
    if (node.type === 'image' && /^https?:\/\//i.test(node.url)) {
      const source = markdown.slice(offset, end);
      // Only replace an exact literal destination corresponding to the parsed URL.
      const prefix = /^!\[[\s\S]*?\]\(\s*/.exec(source)?.[0];
      if (!prefix) return;
      const rest = source.slice(prefix.length);
      const angle = rest.startsWith('<' + node.url + '>');
      const bare = rest.startsWith(node.url) && /^[\s)]/.test(rest.slice(node.url.length));
      if (!angle && !bare) return;
      const start = offset + prefix.length + Number(angle);
      references.push({
        url: node.url,
        start,
        end: start + node.url.length,
        style: angle ? 'angle' : 'markdown',
      });
    }
  });

  // Wiki embeds are not CommonMark nodes. GFM may split their URL into an
  // unpositioned autolink, so use raw offsets outside literal syntax and
  // explicit link/image containers rather than relying on text-node offsets.
  for (const match of markdown.matchAll(/!\[\[(<?https?:\/\/[^\]\r\n]+)\]\]/gi)) {
    const begin = match.index ?? 0;
    const finish = begin + match[0].length;
    if (literals.some((range) => range.start < finish && range.end > begin)) continue;
    if (linkContainers.some((range) => range.start <= begin && range.end > begin)) continue;
    let slashes = 0;
    for (let i = begin - 1; i >= 0 && markdown[i] === '\\'; i--) slashes++;
    if (slashes % 2 !== 0) continue;
    const body = match[1];
    if (!body) continue;

    // remark-gfm can stringify an Obsidian embed's URL as an autolink,
    // including all or part of its alias inside the angle brackets.
    const wrapped = body.startsWith('<');
    const closing = wrapped ? body.indexOf('>') : -1;
    if (wrapped && closing < 0) continue;
    const content = wrapped ? body.slice(1, closing) + body.slice(closing + 1) : body;
    const pipe = content.indexOf('|');
    if (wrapped && pipe < 0 && closing !== body.length - 1) continue;
    const url = pipe === -1 ? content : content.slice(0, pipe);
    if (!/^https?:\/\//i.test(url) || /[<>]/.test(url)) continue;
    const start = begin + 3;
    references.push({
      url,
      start,
      end: start + (wrapped ? body.length : url.length),
      style: 'wiki',
      ...(wrapped ? { suffix: pipe < 0 ? '' : content.slice(pipe) } : {}),
    });
  }
  return references.sort((a, b) => a.start - b.start);
}
