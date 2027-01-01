import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkStringify from 'remark-stringify';
import type { Root } from 'mdast';
import { visit } from 'unist-util-visit';
import type { ConvertOptions, ConvertResult } from './types.js';
import { detect } from './detect.js';
import { resolveRules } from './profiles/index.js';
import { runPreRules } from './pipeline/pre.js';
import { runAstRules } from './pipeline/ast.js';
import { stringifyOptions } from './pipeline/serialize.js';
import { protectedTransform } from './pipeline/protected.js';
import { htmlToMarkdown } from './rules/html-input.js';

/**
 * Convert Markdown (or clipboard HTML) between dialects.
 *
 * Pipeline: [html→md] → pre-rules (protected string transforms) → parse →
 * ast-rules → stringify with target style → final newline hygiene.
 */
export function convertDetailed(input: string, opts: ConvertOptions): ConvertResult {
  let detection: DetectionResultLike | undefined;
  let source = opts.from;
  if (source === 'auto') {
    detection = detect(input);
    source = detection.source;
  }

  const rules = resolveRules(source, opts.to, opts.rules, opts.profile);

  let md = source === 'html' ? htmlToMarkdown(input) : input;
  md = runPreRules(md, rules);

  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
  const tree = processor.parse(md) as Root;

  runAstRules(tree, rules);

  const out = unified()
    .use(remarkStringify, stringifyOptions(rules))
    .use(remarkGfm)
    .use(remarkMath)
    .stringify(tree) as string;

  return {
    markdown: finalize(out, rules),
    source,
    rules,
    detection,
  };
}

/** Convenience wrapper returning just the Markdown string. */
export function convert(input: string, opts: ConvertOptions): string {
  return convertDetailed(input, opts).markdown;
}

/**
 * Single trailing newline, no unnecessary trailing spaces. For wiki/callout targets, undo
 * the serializer's escaping of `[[` and `[!` so Obsidian still sees real
 * wikilinks and callout markers.
 */
function finalize(md: string, rules: ConvertResult['rules']): string {
  // Trailing-space hygiene runs on unprotected text only: fenced code, inline
  // code, math and hard-break markers must not be stripped as whitespace.
  let out = protectedTransform(md, (text) => text.replace(/[ \t]+\n/g, '\n'), { hardBreaks: true }).trimEnd() + '\n';
  if (rules.wikilinks === 'wiki' || rules.calloutize) {
    // Undo only serializer escapes within parsed text nodes. Global replacement
    // corrupts literal backslashes in code and math, including multi-backtick
    // spans and fences that contain another fence.
    const tree = unified().use(remarkParse).use(remarkGfm).use(remarkMath).parse(out);
    const edits: Array<{ start: number; end: number; value: string }> = [];
    visit(tree, 'text', (node) => {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start === undefined || end === undefined) return;
      const original = out.slice(start, end);
      let value = original;
      if (rules.wikilinks === 'wiki') value = value.replaceAll('\\[\\[', '[[');
      if (rules.calloutize) value = value.replaceAll('\\[!', '[!');
      if (value !== original) edits.push({ start, end, value });
    });
    if (edits.length) {
      const parts: string[] = [];
      let cursor = 0;
      for (const { start, end, value } of edits) {
        parts.push(out.slice(cursor, start), value);
        cursor = end;
      }
      parts.push(out.slice(cursor));
      out = parts.join('');
    }
  }
  return out;
}

type DetectionResultLike = ConvertResult['detection'];
