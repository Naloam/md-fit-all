import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerClipCommand } from '../src/commands/clip.js';
import { localFileName } from '../src/images.js';

const clipboard = vi.hoisted(() => ({
  readText: vi.fn<() => Promise<string>>(),
  readHtml: vi.fn<() => Promise<string | undefined>>(),
  writeText: vi.fn<(text: string) => Promise<void>>(),
}));

vi.mock('../src/clipboard/index.js', () => ({
  getClipboardAdapter: () => clipboard,
}));
vi.mock('../src/config.js', () => ({ loadConfig: () => ({}) }));

const image = 'https://example.invalid/pic.png';
const brokenImage = 'https://example.invalid/broken.png';
const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const daemonCalls: string[] = [];
let directory: string;

beforeEach(() => {
  vi.clearAllMocks();
  daemonCalls.length = 0;
  directory = mkdtempSync(join(tmpdir(), 'mdfit-clip-'));
  clipboard.readText.mockResolvedValue(`![picture](${image})\n\n![broken](${brokenImage})`);
  clipboard.writeText.mockResolvedValue(undefined);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input.startsWith('http://127.0.0.1:')) {
        daemonCalls.push(input);
        return Response.json({ ok: true, source: 'generic', added: 0, removed: 0 });
      }
      if (input === image) return new Response(bytes);
      if (input === brokenImage) return new Response(null, { status: 404 });
      throw new Error('Unexpected request in test');
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

async function clip(...args: string[]): Promise<void> {
  const program = new Command();
  registerClipCommand(program);
  await program.parseAsync(['clip', '--from', 'generic', '--to', 'github', ...args], {
    from: 'user',
  });
}

describe('clip command daemon routing', () => {
  it('downloads images and rewrites clipboard links even when a daemon is available', async () => {
    const target = join(directory, 'images');
    await clip('--download-images', '--images-dir', target);

    expect(daemonCalls).toEqual([]);
    expect(clipboard.readText).toHaveBeenCalledOnce();
    const filename = localFileName(image);
    expect(readFileSync(join(target, filename))).toEqual(Buffer.from(bytes));
    expect(clipboard.writeText).toHaveBeenCalledOnce();
    const written = clipboard.writeText.mock.calls[0]?.[0];
    expect(written).toContain(`![picture](${target.replace(/\\/g, '/')}/${filename})`);
    expect(written).toContain(`![broken](${brokenImage})`);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('1/2 image(s) failed'));
  });

  it('leaves ordinary links and code examples untouched in the clipboard entry point', async () => {
    const codeUrl = 'https://example.invalid/code-only.png';
    clipboard.readText.mockResolvedValue(
      [
        `![picture](${image})`,
        '',
        `[source](${image})`,
        '',
        `\`![example](${codeUrl})\``,
        '',
        '```md',
        `![example](${codeUrl})`,
        '```',
      ].join('\n'),
    );
    const target = join(directory, 'images with spaces');
    await clip('--download-images', '--images-dir', target);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(image);
    const written = clipboard.writeText.mock.calls[0]?.[0];
    const path = `${target.replace(/\\/g, '/')}/${localFileName(image)}`;
    expect(written).toContain(`![picture](<${path}>)`);
    expect(written).toContain(`[source](${image})`);
    expect(written).toContain(`![example](${codeUrl})`);
  });

  it('downloads serialized Obsidian embeds and retains a multiword alias', async () => {
    clipboard.readText.mockResolvedValue(`![[${image}|large image]]\n\n![[${image}|200]]`);
    const target = join(directory, 'images');
    await clip('--to', 'obsidian', '--download-images', '--images-dir', target);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    const path = `${target.replace(/\\/g, '/')}/${localFileName(image)}`;
    const written = clipboard.writeText.mock.calls[0]?.[0];
    expect(written).toContain(`![[${path}|large image]]`);
    expect(written).toContain(`![[${path}|200]]`);
  });

  it('still uses the daemon fast path without a download request', async () => {
    await clip('--images-dir', join(directory, 'unused'));

    expect(daemonCalls.map((url) => new URL(url).pathname)).toEqual(['/health', '/clip']);
    expect(clipboard.readText).not.toHaveBeenCalled();
    expect(clipboard.writeText).not.toHaveBeenCalled();
    expect(existsSync(join(directory, 'unused'))).toBe(false);
  });
});
