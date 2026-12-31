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
