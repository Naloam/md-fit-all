import { describe, expect, it } from 'vitest';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { visit } from 'unist-util-visit';
import { convert, convertDetailed } from '../src/convert.js';

function countHardBreaks(markdown: string): number {
  const tree = unified().use(remarkParse).use(remarkGfm).use(remarkMath).parse(markdown);
  let count = 0;
  visit(tree, 'break', () => { count += 1; });
  return count;
}

describe('convert (framework end-to-end)', () => {
  it('passes through a simple document and finalizes the trailing newline', () => {
    const out = convert('# Title\n\nsome text\n\n\n', { from: 'generic', to: 'obsidian' });
    expect(out).toBe('# Title\n\nsome text\n');
  });

  it('runs stripArtifacts end to end', () => {
    const out = convert('a\n\n\n\n\nb\nCopy code\n', { from: 'chatgpt', to: 'obsidian' });
    expect(out).toBe('a\n\nb\n');
  });

  it('finalizes trailing spaces without touching fenced code interiors', () => {
    const md = 'para with trailing   \n\n```ts\nconst x = 1;   \n```\n';
    const out = convert(md, { from: 'generic', to: 'obsidian' });
    // Protected segment stays byte-identical (protectedTransform contract)...
    expect(out).toContain('const x = 1;   \n');
    // ...while unprotected prose still gets trailing-space hygiene.
    expect(out).not.toContain('trailing   \n');
  });

  it.each(['obsidian', 'typora', 'github', 'commonmark'] as const)(
    'preserves explicit Markdown hard breaks for %s',
    (to) => {
      const input = 'first  \nsecond\\\nthird \nsoft\n\n> Quote  \n> Next\n\n- Item  \n  continued\n\n```txt\ncode  \nnext\n```\n';
      expect(countHardBreaks(input)).toBe(4);
      const out = convert(input, { from: 'chatgpt', to });
      expect(countHardBreaks(out)).toBe(4);
      expect(out).toContain('third\nsoft');
      expect(out).toContain('code  \nnext');
      expect(convert(out, { from: 'chatgpt', to })).toBe(out);
    },
  );

  it.each(['generic', 'claude', 'gemini', 'auto'] as const)(
    'preserves a hard break with CRLF for %s input',
    (from) => {
      const input = 'first   \r\nsecond\r\n';
      expect(countHardBreaks(convert(input, { from, to: 'github' }))).toBe(1);
    },
  );

  it('preserves HTML clipboard br elements as Markdown hard breaks', () => {
    const out = convert('<p>First<br>Second<br/>Third</p>', { from: 'html', to: 'obsidian' });
    expect(countHardBreaks(out)).toBe(2);
    expect(convert(out, { from: 'generic', to: 'obsidian' })).toBe(out);
  });

  it('is idempotent on the framework pipeline', () => {
    const input = '# T\n\ntext with **bold** and `code`\n\n\n\nmore\n';
    const once = convert(input, { from: 'chatgpt', to: 'obsidian' });
    const twice = convert(once, { from: 'chatgpt', to: 'obsidian' });
    expect(twice).toBe(once);
  });

  it('returns detection info when from is auto', () => {
    const result = convertDetailed('查看 \\(x^2\\) 的结果\n\n【1†source】', {
      from: 'auto',
      to: 'obsidian',
    });
    expect(result.source).toBe('chatgpt');
    expect(result.detection?.signals.length).toBeGreaterThan(0);
  });

  it('applies user rule overrides', () => {
    // Override the emphasis marker for output styling.
    const out = convert('this is **bold** and *italic*', {
      from: 'generic',
      to: 'obsidian',
      rules: { emphasis: '_' },
    });
    expect(out).toContain('__bold__');
    expect(out).toContain('_italic_');
  });
});
