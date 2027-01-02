import { visit } from 'unist-util-visit';
import type { Image, Link, Parent, Root } from 'mdast';
import type { AstRule } from '../pipeline/ast.js';
import { spliceTextSegments, textNode } from '../pipeline/inline-nodes.js';

/**
 * wikiLinkify (reverse direction, obsidian targets): local relative links
 * become wikilinks — the natural shape for note-to-note connections:
 *
 *   [笔记](笔记.md)          →  [[笔记]]
 *   [别名](笔记.md)          →  [[笔记|别名]]
 *   [x](folder/note.md#sec)  →  [[folder/note#sec|x]]
 *   ![alt](image.png)        →  ![[image.png]]
 *
 * External links, titles, linked images and ambiguous wiki destinations or
 * labels are left as Markdown. Markdown syntax
 * is written into a text node — the wiki-target finalize step unescapes `[[`.
 */

function decode(s: string): string | undefined {
  try {
    return decodeURIComponent(s);
  } catch {
    return undefined;
  }
}

// Use a conservative subset of wiki syntax. Markdown titles, literal wiki
// delimiters, controls and ambiguous URL syntax must stay in Markdown.
function isSafeWikiPart(s: string): boolean {
  return s.length > 0 && s === s.trim() && !/[[\]|\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s);
}

function decodePath(value: string): string | undefined {
  // Decoding an escaped slash changes the original path segment boundary.
  if (/%2f/i.test(value)) return undefined;
  const decoded = decode(value);
  if (
    decoded === undefined ||
    !isSafeWikiPart(decoded) ||
    /[#?%]/.test(decoded) ||
    !isLocalUrl(decoded)
  )
    return undefined;
  return decoded;
}

function decodeHeading(value: string): string | undefined {
  const decoded = decode(value);
  return decoded !== undefined && isSafeWikiPart(decoded) && !/[#?%]/.test(decoded)
    ? decoded
    : undefined;
}

function isLocalUrl(url: string): boolean {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return false; // scheme (http:, mailto:, data:…)
  return url.length > 0 && !url.startsWith('/') && !url.startsWith('#') && !url.includes('?');
}

function splitHash(url: string): { path: string; hash: string } {
  const idx = url.indexOf('#');
  if (idx === -1) return { path: url, hash: '' };
  return { path: url.slice(0, idx), hash: url.slice(idx + 1) };
}

function labelOf(node: Link): string | undefined {
  let out = '';
  for (const child of node.children) {
    if (child.type === 'text') out += child.value ?? '';
    else return undefined; // rich label — bail, keep the link
  }
  return out;
}

export const wikiLinkifyRule: AstRule = {
  name: 'wikiLinkify',
  description: 'Convert relative .md links and local images into [[wikilinks]].',
  when: (rules) => rules.wikiLinkify && rules.wikilinks === 'wiki',
  apply: (tree: Root): void => {
    // Embedded Markdown images inside a link (including reference links)
    // must remain actual images to preserve the outer clickable link.
    const linkedImages = new WeakSet<Image>();
    visit(tree, ['link', 'linkReference'], (node) => {
      visit(node, 'image', (image: Image) => {
        linkedImages.add(image);
      });
    });

    visit(tree, 'link', (node: Link, index, parent) => {
      if (!parent || index === null || node.title != null) return;
      const url = node.url ?? '';
      if (!isLocalUrl(url)) return;

      const { path, hash } = splitHash(url);
      if (!/\.md$/i.test(path)) return; // only note links — assets keep md-link form

      const decodedPath = decodePath(path.replace(/^\.\//, ''));
      if (decodedPath === undefined) return;
      const clean = decodedPath.replace(/\.md$/i, '');
      if (!isSafeWikiPart(clean)) return;
      const decodedHash = url.includes('#') ? decodeHeading(hash) : '';
      if (decodedHash === undefined) return;

      // The forward wiki rule treats a terminal dot-extension as an existing
      // extension. Retain .md in the note name in that case.
      const target =
        /\.[A-Za-z0-9]+$/.test(clean) || !decodedPath.endsWith('.md') ? decodedPath : clean;
      const name = decodedHash ? `${target}#${decodedHash}` : target;

      const label = labelOf(node);
      if (label === undefined || !isSafeWikiPart(label)) return;
      const wiki = label === name ? `[[${name}]]` : `[[${name}|${label}]]`;
      spliceTextSegments(parent as Parent | undefined, index, [textNode(wiki)]);
    });

    visit(tree, 'image', (node: Image, index, parent) => {
      if (!parent || index === null || node.title != null || linkedImages.has(node)) return;
      const url = node.url ?? '';
      if (!isLocalUrl(url)) return;
      const name = decodePath(url);
      if (name === undefined) return;
      spliceTextSegments(parent as Parent | undefined, index, [textNode(`![[${name}]]`)]);
    });
  },
};
