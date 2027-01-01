import { visit } from 'unist-util-visit';
import type { Blockquote, Paragraph, PhrasingContent, Root, Strong } from 'mdast';
import type { AstRule } from '../pipeline/ast.js';

/**
 * callouts: when the target is not Obsidian, `> [!note] Title` callouts are
 * rewritten as a plain blockquote whose first line is a bold title:
 *
 *   > [!tip] 小贴士   →   > **小贴士**
 *   > [!note]         →   > **Note**
 *
 * The title is real AST (a strong node), because `**` written into a text
 * node would be escaped on serialization.
 */

const CALLOUT_MARKER_RE = /^\[!([\w-]+)\][+-]?[ \t]*/;

function isParagraph(node: Blockquote['children'][number] | undefined): node is Paragraph {
  return node?.type === 'paragraph';
}

// Split at the first top-level line boundary, not just the first text node.
// Keep the delimiter in the body: a newline followed by inline code/strong/
// link is still a real line boundary, even if the text slice is whitespace-only.
function splitTitle(nodes: PhrasingContent[]): [PhrasingContent[], PhrasingContent[]] {
  const title: PhrasingContent[] = [];
  for (const [index, node] of nodes.entries()) {
    if (node.type === 'break') return [title, nodes.slice(index)];
    if (node.type === 'text') {
      const newline = /\r\n|\r|\n/.exec(node.value);
      if (newline) {
        const before = node.value.slice(0, newline.index);
        if (before) title.push({ type: 'text', value: before });
        return [title, [{ type: 'text', value: node.value.slice(newline.index) }, ...nodes.slice(index + 1)]];
      }
    }
    title.push(node);
  }
  return [title, []];
}

// The surrounding strong node already supplies bold. Remove redundant nested
// strong markup while preserving inline code, links, emphasis and their data.
function withoutNestedStrong(nodes: PhrasingContent[]): PhrasingContent[] {
  return nodes.flatMap((node): PhrasingContent[] => {
    if (node.type === 'strong') return withoutNestedStrong(node.children);
    if ('children' in node) return [{ ...node, children: withoutNestedStrong(node.children) }];
    return [node];
  });
}

function trimTitle(nodes: PhrasingContent[]): PhrasingContent[] {
  const title = nodes.slice();
  while (title[0]?.type === 'text') {
    const value = title[0].value.trimStart();
    if (value) {
      title[0] = { type: 'text', value };
      break;
    }
    title.shift();
  }
  while (title.at(-1)?.type === 'text') {
    const last = title.at(-1);
    if (last?.type !== 'text') break;
    const value = last.value.trimEnd();
    if (value) {
      title[title.length - 1] = { type: 'text', value };
      break;
    }
    title.pop();
  }
  return title;
}

export const calloutsRule: AstRule = {
  name: 'callouts',
  description: 'Rewrite Obsidian > [!note] Title callouts as plain blockquotes with a bold title.',
  when: (rules) => rules.callouts === 'blockquote',
  apply: (tree: Root): void => {
    visit(tree, 'blockquote', (bq: Blockquote) => {
      const first = bq.children[0];
      if (!isParagraph(first)) return;
      const firstInline = first.children[0];
      if (firstInline?.type !== 'text') return;

      const match = CALLOUT_MARKER_RE.exec(firstInline.value);
      if (!match) return;

      const afterMarker = firstInline.value.slice(match[0].length);
      const [titleNodes, body] = splitTitle([
        { type: 'text', value: afterMarker },
        ...first.children.slice(1),
      ]);
      const type = match[1] ?? '';
      const title = trimTitle(withoutNestedStrong(titleNodes));
      const strong: Strong = {
        type: 'strong',
        children: title.length > 0 ? title : [{ type: 'text', value: type.charAt(0).toUpperCase() + type.slice(1) }],
      };
      first.children = [strong, ...body];
    });
  },
};
