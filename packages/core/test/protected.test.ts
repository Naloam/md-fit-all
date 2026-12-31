import { describe, expect, it } from 'vitest';
import { protectedTransform, walkSegments } from '../src/pipeline/protected.js';
import { convert } from '../src/convert.js';

describe('protectedTransform', () => {
  it('applies fn to plain text and leaves fenced code untouched', () => {
    const md = 'hello world\n```js\nconst x = 1;\n```\nbye';
    const out = protectedTransform(md, (t) => t.toUpperCase());
    expect(out).toBe('HELLO WORLD\n```js\nconst x = 1;\n```\nBYE');
  });

  it('leaves inline code untouched', () => {
    const md = 'keep `a * b * c` intact';
    const out = protectedTransform(md, (t) => t.replace(/\*/g, 'STAR'));
    expect(out).toBe('keep `a * b * c` intact');
  });

  it('leaves $$ math blocks untouched', () => {
    const md = 'text $$E = mc^2$$ more';
    const out = protectedTransform(md, (t) => t.toUpperCase());
    expect(out).toBe('TEXT $$E = mc^2$$ MORE');
  });

  it('protects an unclosed fence to end of document', () => {
    const md = 'before\n```\nnever transform this';
    const out = protectedTransform(md, (t) => t.toUpperCase());
    expect(out).toBe('BEFORE\n```\nnever transform this');
  });

  it.each([
    ['multi-backtick inline code', '``a ` sample``'],
    ['nested fence example', '````md\n```\nsample\n```\n````'],
    ['indented code', '    sample\n    second line'],
    ['inline math', '$sample [3]$'],
  ])('protects %s based on Markdown syntax', (_name, code) => {
    const md = 'before\n\n' + code + '\n\nafter';
    expect(protectedTransform(md, t => t.toUpperCase())).toBe('BEFORE\n\n' + code + '\n\nAFTER');
  });

  it('leaves escaped literal backticks as ordinary text', () => {
    const md = String.raw`before \`sample\` after`;
    expect(protectedTransform(md, t => t.toUpperCase())).toBe(md.toUpperCase());
  });

  it('still cleans prose while preserving pre-rule code and math examples', () => {
    const sample = String.raw`【3†source】 \(x^2\) [7]`;
    const md = '【1†source】 Outside \\(x^2\\)\n\n````md\n```\n' + sample +
      '\n```\n````\n\n    ' + sample + '\n\n``a ` ' + sample + '``\n\n$x [7]$';
    const out = convert(md, { from: 'chatgpt', to: 'github' });
    expect(out).not.toContain('【1†source】');
    expect(out.split(sample)).toHaveLength(4);
    expect(out).toContain('$x [7]$');
  });

  it('handles text with no protected segments', () => {
    expect(protectedTransform('abc', (t) => t + '!')).toBe('abc!');
  });

  it('walkSegments reports protection flags', () => {
    const md = 'a `b` c';
    const seen: Array<[string, boolean]> = [];
    walkSegments(md, (seg, p) => {
      seen.push([seg, p]);
      return seg;
    });
    expect(seen).toEqual([
      ['a ', false],
      ['`b`', true],
      [' c', false],
    ]);
  });
});


describe('Obsidian final output', () => {
  const options = { from: 'generic', to: 'obsidian' } as const;
  const literal = String.raw`\[\[fixture]] \[!note]`;
  it.each([
    ['inline code', '`' + literal + '`'],
    ['multi-backtick inline code', '``a ` ' + literal + '``'],
    ['fenced code', '```text\n' + literal + '\n```'],
    ['nested fence example', '````md\n```\n' + literal + '\n```\n````'],
    ['inline math', '$' + literal + '$'],
    ['display math', '$$\n' + literal + '\n$$'],
  ])('keeps literal escaped wiki and callout syntax in %s', (_name, md) => {
    const out = convert(md, options);
    expect(out).toContain(literal);
  });

  it('still produces actual wikilinks and callouts alongside protected examples', () => {
    const out = convert('[[Note]]\n\n> [!note] Actual callout\n> Text\n\n`' + literal + '`', options);
    expect(out).toContain('[[Note]]');
    expect(out).toContain('> [!note] Actual callout');
    expect(out).toContain('`' + literal + '`');
  });
});
