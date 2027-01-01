/**
 * Protected-segment transformer — use the same Markdown grammar as the
 * converter, then copy the original source ranges instead of reserializing.
 * Regex-only fence matching corrupts longer fences, multi-backtick spans,
 * indented code and inline math.
 */
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { visit } from 'unist-util-visit';

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);

interface ProtectionOptions { hardBreaks?: boolean }

function protectedRanges(md: string, options: ProtectionOptions): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  visit(parser.parse(md), (node) => {
    if (!['code', 'inlineCode', 'math', 'inlineMath'].includes(node.type) &&
        !(options.hardBreaks && node.type === 'break')) return;
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start !== undefined && end !== undefined && end > start) {
      ranges.push({ start, end });
    }
  });
  return ranges.sort((a, b) => a.start - b.start);
}

interface SegmentRange { start: number; end: number }

/**
 * Apply fn to non-protected parts, preserving code and math source bytes.
 * Whitespace cleanup can also preserve parsed hard-break source ranges.
 */
export function protectedTransform(
  md: string,
  fn: (text: string, range: SegmentRange) => string,
  options: ProtectionOptions = {},
): string {
  return walkSegments(md, (segment, protected_, range) => protected_ ? segment : fn(segment, range), options);
}

/**
 * Map over source segments, telling the callback whether each is protected.
 */
export function walkSegments(
  md: string,
  fn: (segment: string, protected_: boolean, range: SegmentRange) => string,
  options: ProtectionOptions = {},
): string {
  let out = '';
  let last = 0;
  for (const { start, end } of protectedRanges(md, options)) {
    out += fn(md.slice(last, start), false, { start: last, end: start });
    out += fn(md.slice(start, end), true, { start, end });
    last = end;
  }
  out += fn(md.slice(last), false, { start: last, end: md.length });
  return out;
}
