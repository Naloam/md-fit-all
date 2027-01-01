import { request } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClipboardAdapter } from '../src/clipboard/index.js';
import { startServer } from '../src/server.js';

class FakeClipboard implements ClipboardAdapter {
  text = '';
  reads = 0;
  writes = 0;
  async readText(): Promise<string> {
    this.reads++;
    return this.text;
  }
  async readHtml(): Promise<string | undefined> {
    return undefined;
  }
  async writeText(text: string): Promise<void> {
    this.writes++;
    this.text = text;
  }
}

const fake = new FakeClipboard();
let base = '';
let close: (() => Promise<void>) | undefined;

beforeAll(async () => {
  const { server, port } = await startServer({ clipboard: fake }, 0);
  base = `http://127.0.0.1:${port}`;
  close = () => new Promise((resolve) => server.close(() => resolve(undefined)));
});

afterAll(async () => {
  await close?.();
});

describe('mdfit serve daemon', () => {
  it('answers /health', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });

  it('converts via /convert with profile layer', async () => {
    const res = await fetch(`${base}/convert`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        markdown: '### H\n\n公式 \\(x^2\\)',
        from: 'chatgpt',
        to: 'github',
        profile: { headings: 'keep' },
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { markdown: string; source: string };
    expect(body.source).toBe('chatgpt');
    expect(body.markdown).toContain('### H'); // profile kept the heading depth
    expect(body.markdown).toContain('$x^2$');
  });

  it('rejects /convert without markdown', async () => {
    const res = await fetch(`${base}/convert`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(400);
  });

  it('transforms the clipboard via /clip end to end', async () => {
    fake.text = '### 标题\n\n公式 \\(a^2\\) 与引用【1†s】';
    const res = await fetch(`${base}/clip`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to: 'obsidian' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { source: string; added: number };
    expect(body.source).toBe('chatgpt');
    expect(fake.reads).toBe(1);
    expect(fake.writes).toBe(1);
    expect(fake.text).toContain('# 标题');
    expect(fake.text).toContain('$a^2$');
    expect(fake.text).not.toContain('【1†');
  });

  it('returns 400 for an empty clipboard', async () => {
    fake.text = '   ';
    const res = await fetch(`${base}/clip`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to: 'obsidian' }),
    });
    expect(res.status).toBe(400);
  });

  it.each([
    [
      'cross-origin simple POST',
      { origin: 'https://example.invalid', 'content-type': 'text/plain' },
      403,
    ],
    [
      'cross-origin JSON',
      { origin: 'https://example.invalid', 'content-type': 'application/json' },
      403,
    ],
    ['opaque origin', { origin: 'null', 'content-type': 'application/json' }, 403],
    ['non-loopback Host', { host: 'example.invalid', 'content-type': 'application/json' }, 403],
    ['plain text', { 'content-type': 'text/plain' }, 415],
    ['missing content type', {}, 415],
  ] as const)('rejects %s without clipboard I/O', async (_name, headers, status) => {
    fake.text = 'synthetic clipboard';
    const before = [fake.reads, fake.writes];
    const actual = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(`${base}/clip`, { method: 'POST', headers }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.end('{}');
    });
    expect(actual).toBe(status);
    expect([fake.reads, fake.writes]).toEqual(before);
    expect(fake.text).toBe('synthetic clipboard');
  });

  it.each(['{', 'null', '[]', '1'])(
    'rejects malformed or non-object JSON %s before I/O',
    async (body) => {
      const before = [fake.reads, fake.writes];
      const res = await fetch(`${base}/clip`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      });
      expect(res.status).toBe(400);
      expect([fake.reads, fake.writes]).toEqual(before);
    },
  );

  it.each([
    { rules: { stripArtifacts: 'false' } },
    { profile: { citations: 'typo' } },
    { rules: null },
  ])('rejects invalid rules on conversion and clipboard before any I/O: %j', async (options) => {
    fake.text = 'Copy code';
    const before = [fake.reads, fake.writes];
    for (const route of ['convert', 'clip']) {
      const res = await fetch(`${base}/${route}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ markdown: fake.text, ...options }),
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toHaveProperty('error');
    }
    expect([fake.reads, fake.writes]).toEqual(before);
    expect(fake.text).toBe('Copy code');
  });

  it('accepts local JSON with an explicit charset and matching loopback origin', async () => {
    fake.text = '### Fixture';
    const before = [fake.reads, fake.writes];
    const res = await fetch(`${base}/clip`, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=UTF-8', origin: base },
      body: '{}',
    });
    expect(res.status).toBe(200);
    expect([fake.reads, fake.writes]).toEqual([before[0]! + 1, before[1]! + 1]);
  });

  it('404s unknown routes', async () => {
    const res = await fetch(`${base}/nope`);
    expect(res.status).toBe(404);
  });
});
