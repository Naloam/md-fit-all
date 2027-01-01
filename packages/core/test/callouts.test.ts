import { describe, expect, it } from 'vitest';
import { convert } from '../src/convert.js';

describe('callouts rule', () => {
  it('converts titled callouts to bold-title blockquote for non-obsidian targets', () => {
    const md = '> [!tip] 小贴士\n> 内容行';
    const out = convert(md, { from: 'generic', to: 'github' });
    expect(out).toContain('> **小贴士**');
    expect(out).not.toContain('[!tip]');
  });

  it('uses capitalized type when callout has no title', () => {
    const out = convert('> [!note]\n> 内容', { from: 'generic', to: 'typora' });
    expect(out).toContain('> **Note**');
  });

  it('keeps callouts for obsidian target', () => {
    const md = '> [!note] 标题\n> 内容';
    const out = convert(md, { from: 'generic', to: 'obsidian' });
    expect(out).toContain('[!note] 标题');
  });
});

describe('callout title/body boundaries', () => {
  const convertQuote = (md: string): string => convert(md, { from: 'generic', to: 'github' });

  it.each([
    ['> [!note]\n> `code`', '> **Note**\n> `code`\n'],
    ['> [!tip] Read\n> **body**', '> **Read**\n> **body**\n'],
    ['> [!note]\n> [body](https://example.com)', '> **Note**\n> [body](https://example.com)\n'],
    ['> [!note] `Title`\n> `body`', '> **`Title`**\n> `body`\n'],
    ['> [!note] **Title** and `code`\n> text', '> **Title and `code`**\n> text\n'],
    ['> [!tip]+ [Title](https://example.com)\n> body', '> **[Title](https://example.com)**\n> body\n'],
    ['> [!note]  \n> [body](https://example.com)', '> **Note**\\\n> [body](https://example.com)\n'],
    ['> [!warning]- Title\n>\n> - one\n> - two', '> **Title**\n>\n> - one\n> - two\n'],
    ['> > [!tip]\n> > `nested`', '> > **Tip**\n> > `nested`\n'],
    ['> [!note]\r\n> **body**', '> **Note**\r\n> **body**\n'],
    ['> [!note] [**Bold** link](https://example.com) and *em*\n> `body`', '> **[Bold link](https://example.com) and *em***\n> `body`\n'],
    ['> [!note] **Title**  \n> `body`', '> **Title**\\\n> `body`\n'],
    ['> [!note] $x^2$\n> $y$', '> **$x^2$**\n> $y$\n'],
  ])('preserves title and body for %s', (input, expected) => {
    expect(convertQuote(input)).toBe(expected);
  });
});
