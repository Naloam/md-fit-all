import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, readFileSync, existsSync, rmSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import {
  collectRemoteImages,
  localFileName,
  rewriteImageLinks,
  downloadImages,
} from '../src/images.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

let server: Server;
let base = '';
const tmpDirs: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/img/pic.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(PNG);
      return;
    }
    if (req.url === '/compressed-oversize.png') {
      const compressed = gzipSync(Buffer.alloc(6 * 1024 * 1024, 1));
      res.writeHead(200, {
        'content-type': 'image/png',
        'content-encoding': 'gzip',
        'content-length': compressed.length,
      });
      res.end(compressed);
      return;
    }
    if (req.url === '/broken') {
      res.writeHead(500);
      res.end('nope');
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
});

describe('collectRemoteImages', () => {
  it('collects markdown and wikilink remote images, unique', () => {
    const md = `![a](https://x/1.png) and ![[https://x/2.jpg]] and again ![b](https://x/1.png) and local ![c](local.png)`;
    expect(collectRemoteImages(md)).toEqual(['https://x/1.png', 'https://x/2.jpg']);
  });
});

describe('image reference boundaries', () => {
  const url = 'https://example.invalid/actual.png';
  const other = 'https://example.invalid/not-an-image.png';

  it('never collects image examples inside code, math, HTML, or escaped markup', () => {
    const md = [
      '![actual](' + url + ')',
      '[ordinary link](' + other + ')',
      '`![inline](' + other + ')`',
      '`` longer ` ![[' + other + ']] ``',
      '',
      '````markdown',
      '```',
      '![fenced](' + other + ')',
      '````',
      '',
      '    ![indented](' + other + ')',
      '',
      '$$',
      '![math](' + other + ')',
      '$$',
      '',
      '<!-- ![[' + other + ']] -->',
      '',
      '\\![escaped](' + other + ')',
      '\\![[' + other + ']]',
    ].join('\n');
    expect(collectRemoteImages(md)).toEqual([url]);
  });

  it('rewrites only actual images, preserving titles, aliases, ordinary links and code', () => {
    const md = [
      '![plain](' + url + ')',
      '![with title](' + url + ' "caption")',
      '![angle](<' + url + '>)',
      '!\\[not an image](' + url + ')', // escaped label bracket
      '[ordinary link](' + url + ')',
      '`![code](' + url + ')`',
      '![[' + url + '|200]]',
      '![[' + url + ']]',
      '![failed](' + other + ')',
    ].join('\n');
    const path = 'assets/local.png';
    const expected = [
      '![plain](' + path + ')',
      '![with title](' + path + ' "caption")',
      '![angle](<' + path + '>)',
      '!\\[not an image](' + url + ')',
      '[ordinary link](' + url + ')',
      '`![code](' + url + ')`',
      '![[' + path + '|200]]',
      '![[' + path + ']]',
      '![failed](' + other + ')',
    ].join('\n');
    expect(rewriteImageLinks(md, new Map([[url, path]]))).toBe(expected);
  });

  it('does not take wiki-like strings from ordinary link titles or reference definitions', () => {
    const md = [
      '[link](https://example.invalid/page "![[' + other + ']]")',
      '',
      '[reference]: https://example.invalid/page "![[' + other + ']]"',
      '',
      '[reference]',
      '',
      '![actual](' + url + ')',
    ].join('\n');
    expect(collectRemoteImages(md)).toEqual([url]);
  });

  it('collects titled and angle destinations and balanced parentheses without losing URL suffixes', () => {
    const paren = 'https://example.invalid/my(picture).png';
    const md = '![`alt`](' + url + ' "title") ![angle](<' + other + '>) ![p](' + paren + ')';
    expect(collectRemoteImages(md)).toEqual([url, other, paren]);
    expect(rewriteImageLinks(md, new Map([[paren, 'assets/p.png']]))).toContain(
      '![p](assets/p.png)',
    );
  });
});

describe('localFileName', () => {
  it('keeps a sanitized basename with extension and adds a stable hash', () => {
    const a = localFileName('https://host/files/my picture.PNG?sig=1');
    expect(a).toMatch(/^my-picture-[0-9a-f]{8}\.PNG$/);
    expect(localFileName('https://host/files/my picture.PNG?sig=1')).toBe(a);
    expect(localFileName('https://host/noext')).toMatch(/\.png$/);
  });
});

describe('rewriteImageLinks', () => {
  it('rewrites both markdown and wikilink forms', () => {
    const md = '![a](https://x/1.png) ![[https://x/2.jpg]] ![keep](local.png)';
    const out = rewriteImageLinks(
      md,
      new Map([
        ['https://x/1.png', 'img/a.png'],
        ['https://x/2.jpg', 'img/b.jpg'],
      ]),
    );
    expect(out).toBe('![a](img/a.png) ![[img/b.jpg]] ![keep](local.png)');
  });
});

describe('downloadImages (against a local HTTP server)', () => {
  it('downloads good images and reports failures separately', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdfit-img-'));
    tmpDirs.push(dir);
    const { map, failed } = await downloadImages([`${base}/img/pic.png`, `${base}/broken`], dir);

    expect(map.size).toBe(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]?.reason).toContain('500');

    const saved = map.get(`${base}/img/pic.png`);
    expect(saved).toBeTruthy();
    const localName = saved?.split('/').pop() ?? '';
    const onDisk = readFileSync(join(dir, localName));
    expect(onDisk.equals(PNG)).toBe(true);
  });

  it('checks actual decoded bytes of a gzip response from the HTTP server', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdfit-gzip-'));
    tmpDirs.push(dir);
    const oversized = `${base}/compressed-oversize.png`;
    const good = `${base}/img/pic.png`;
    const result = await downloadImages([oversized, good], dir);
    expect(result.failed[0]?.url).toBe(oversized);
    expect(result.failed[0]?.reason).toContain('too large');
    expect([...result.map.keys()]).toEqual([good]);
    expect(readdirSync(dir)).toEqual([localFileName(good)]);
  });

  it('creates the directory when missing', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'mdfit-img2-')), 'sub', 'dir');
    tmpDirs.push(dir);
    const { map } = await downloadImages([`${base}/img/pic.png`], dir);
    expect(map.size).toBe(1);
    expect(existsSync(join(dir, map.get(`${base}/img/pic.png`)?.split('/').pop() ?? ''))).toBe(
      true,
    );
  });
});

describe('downloadImages bounded reads and failure isolation', () => {
  const MiB = 1024 * 1024;
  const url = (i: number) => `https://example.invalid/image-${i}.png`;
  function directory() {
    const dir = mkdtempSync(join(tmpdir(), 'mdfit-bounded-'));
    tmpDirs.push(dir);
    return dir;
  }
  afterEach(() => vi.unstubAllGlobals());

  it('cancels an oversized decoded stream without pulling all chunks or writing a file', async () => {
    const dir = directory();
    let pulls = 0,
      cancelled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulls++;
          if (pulls > 10) controller.close();
          else controller.enqueue(new Uint8Array(MiB));
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(body, {
            headers: { 'content-length': '5' }, // small advertised length must not bypass the actual bound
          }),
      ),
    );
    const result = await downloadImages([url(1)], dir);
    expect(result.map.size).toBe(0);
    expect(result.failed[0]?.reason).toContain('too large');
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThan(10);
    expect(existsSync(join(dir, localFileName(url(1))))).toBe(false);
  });

  it('does not hang on an unfinished cancellation and preserves any preexisting file', async () => {
    const dir = directory();
    const file = join(dir, localFileName(url(1)));
    const original = Buffer.from('original');
    const { writeFileSync } = await import('node:fs');
    writeFileSync(file, original);
    const cancelled = vi.fn(() => new Promise<void>(() => {}));
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(6 * MiB));
              },
              cancel: cancelled,
            }),
          ),
      ),
    );
    const result = await downloadImages([url(1)], dir);
    expect(cancelled).toHaveBeenCalledOnce();
    expect(result.failed[0]?.reason).toContain('too large');
    expect(readFileSync(file)).toEqual(original);
    expect(readdirSync(dir)).toEqual([localFileName(url(1))]);
  });

  it('rejects an oversized advertised response without reading and cancels a failed HTTP body', async () => {
    const dir = directory();
    const cancels: number[] = [];
    let pulls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (address: string) => {
        const n = address === url(1) ? 1 : 2;
        const body = new ReadableStream<Uint8Array>(
          {
            pull(controller) {
              pulls++;
              controller.enqueue(new Uint8Array([1]));
              controller.close();
            },
            cancel() {
              cancels.push(n);
            },
          },
          { highWaterMark: 0 },
        );
        return n === 1
          ? new Response(body, { headers: { 'content-length': String(6 * MiB) } })
          : new Response(body, { status: 503 });
      }),
    );
    const result = await downloadImages([url(1), url(2)], dir);
    expect(result.failed.map((r) => r.url)).toEqual([url(1), url(2)]);
    expect(result.failed[0]?.reason).toContain('too large');
    expect(result.failed[1]?.reason).toContain('503');
    expect(cancels.sort()).toEqual([1, 2]);
    expect(pulls).toBe(0);
  });

  it('accepts the exact limit and empty bodies, rejects a stream failure without writing', async () => {
    const dir = directory();
    const exact = new Uint8Array(5 * MiB);
    exact[exact.length - 1] = 37;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (address: string) => {
        if (address === url(1)) return new Response(exact);
        if (address === url(2)) return new Response(null);
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array([1]));
              controller.error(new Error('truncated'));
            },
          }),
        );
      }),
    );
    const result = await downloadImages([url(1), url(2), url(3)], dir);
    expect([...result.map.keys()]).toEqual([url(1), url(2)]);
    expect(readFileSync(join(dir, localFileName(url(1)))).equals(Buffer.from(exact))).toBe(true);
    expect(readFileSync(join(dir, localFileName(url(2)))).length).toBe(0);
    expect(result.failed.map((r) => r.url)).toEqual([url(3)]);
    expect(existsSync(join(dir, localFileName(url(3))))).toBe(false);
  });

  it('limits active fetches and response bodies, keeps original order despite completion order', async () => {
    const dir = directory();
    let active = 0,
      peak = 0;
    const urls = Array.from({ length: 11 }, (_, i) => url(i));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (address: string) => {
        active++;
        peak = Math.max(active, peak);
        const i = urls.indexOf(address);
        const body = new ReadableStream<Uint8Array>(
          {
            async pull(controller) {
              await new Promise((r) => setTimeout(r, 12 - i));
              active--;
              controller.enqueue(new Uint8Array([i]));
              controller.close();
            },
            cancel() {
              active--;
            },
          },
          { highWaterMark: 0 },
        );
        return new Response(body);
      }),
    );
    const result = await downloadImages(urls, dir);
    expect(peak).toBeLessThanOrEqual(4);
    expect(active).toBe(0);
    expect([...result.map.keys()]).toEqual(urls);
    expect(result.failed).toEqual([]);
  });

  it('writes completed groups before fetching an unbounded number of subsequent images', async () => {
    const dir = directory();
    const urls = Array.from({ length: 9 }, (_, i) => url(i));
    const savedBeforeFifth: boolean[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (address: string) => {
        if (address === urls[4]) {
          savedBeforeFifth.push(existsSync(join(dir, localFileName(urls[0]!))));
        }
        return new Response(PNG);
      }),
    );
    const result = await downloadImages(urls, dir);
    expect(result.map.size).toBe(9);
    expect(savedBeforeFifth).toEqual([true]);
  });

  it('reports HTTP status before size and cancels an error body even with large content-length', async () => {
    const dir = directory();
    const cancelled = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(new ReadableStream({ cancel: cancelled }), {
            status: 503,
            headers: { 'content-length': String(8 * MiB) },
          }),
      ),
    );
    const result = await downloadImages([url(1)], dir);
    expect(result.failed[0]?.reason).toContain('HTTP 503');
    expect(cancelled).toHaveBeenCalledOnce();
  });

  it('reports a per-image write error and saves the other images', async () => {
    const dir = directory();
    mkdirSync(join(dir, localFileName(url(2))));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(PNG)),
    );
    const result = await downloadImages([url(1), url(2), url(3)], dir);
    expect([...result.map.keys()]).toEqual([url(1), url(3)]);
    expect(result.failed.map((r) => r.url)).toEqual([url(2)]);
    expect(readFileSync(join(dir, localFileName(url(3))))).toEqual(PNG);
    expect(readdirSync(dir).filter((name) => name.startsWith('.mdfit-image-'))).toEqual([]);
  });
});
