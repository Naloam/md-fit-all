import { createHash } from 'node:crypto';
import { writeFileSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { findRemoteImageReferences } from 'mdfit-core';

/**
 * Remote-image download & rewrite for --download-images.
 *
 * Chat hosts (ChatGPT/Claude/Gemini) serve images from URLs that expire.
 * This module downloads them next to your notes and rewrites the Markdown
 * to point at the local copies.
 */

const MAX_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 8000;

/** Markdown image refs with remote (http/https) URLs, wikilink embeds included. */
export function collectRemoteImages(md: string): string[] {
  return [...new Set(findRemoteImageReferences(md).map((reference) => reference.url))];
}

/** Stable local filename for a remote URL: sanitized basename + short hash. */
export function localFileName(url: string): string {
  let base = '';
  let ext = '';
  try {
    const u = new URL(url);
    // %20 and friends decode back to readable characters before sanitizing.
    const rawName = u.pathname.split('/').pop() ?? 'image';
    const decoded = (() => {
      try {
        return decodeURIComponent(rawName);
      } catch {
        return rawName;
      }
    })();
    base = decoded.replace(/[^A-Za-z0-9._-]+/g, '-');
    const dot = base.lastIndexOf('.');
    if (dot > 0) {
      ext = base.slice(dot);
      base = base.slice(0, dot);
    }
  } catch {
    base = 'image';
  }
  if (!/^\.[A-Za-z0-9]{1,5}$/.test(ext)) ext = '.png';
  const hash = createHash('sha1').update(url).digest('hex').slice(0, 8);
  return `${base || 'image'}-${hash}${ext}`;
}

/** Rewrite remote image refs to local paths according to the url→path map. */
export function rewriteImageLinks(md: string, map: Map<string, string>): string {
  let out = '';
  let last = 0;
  for (const reference of findRemoteImageReferences(md)) {
    const localPath = map.get(reference.url);
    if (localPath === undefined) continue;
    out += md.slice(last, reference.start);
    // Bare Markdown destinations containing spaces or parentheses need an
    // angle-bracket wrapper. Keep an existing wrapper and wiki syntax intact.
    out +=
      reference.style === 'markdown' && /[\s()]/.test(localPath) ? `<${localPath}>` : localPath;
    out += reference.suffix ?? '';
    last = reference.end;
  }
  return out + md.slice(last);
}

interface FetchedImage {
  url: string;
  name: string;
  buf: Buffer;
}

interface FetchError {
  url: string;
  reason: string;
}

export interface DownloadResult {
  map: Map<string, string>;
  failed: FetchError[];
}

const MAX_CONCURRENCY = 4;

/** Do not wait on an underlying stream's potentially stalled cancellation. */
function cancelRead(cancel: () => Promise<void>): void {
  try {
    void cancel().catch(() => {});
  } catch {
    // Aborting fetch below also closes an unfinished network response.
  }
}

async function fetchOne(url: string): Promise<FetchedImage> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('timeout')), FETCH_TIMEOUT_MS);
  let complete = false;
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) {
      if (res.body) cancelRead(() => res.body!.cancel());
      throw new Error(`HTTP ${res.status}`);
    }

    // Content-Length is only an early rejection hint for an unencoded body.
    // Always count actual decoded bytes; compressed wire size is not decoded size.
    const declared = Number(res.headers.get('content-length'));
    const encoding = res.headers.get('content-encoding');
    if (
      (!encoding || encoding.toLowerCase() === 'identity') &&
      Number.isFinite(declared) &&
      declared > MAX_BYTES
    ) {
      if (res.body) cancelRead(() => res.body!.cancel());
      throw new Error(`too large (${declared} bytes)`);
    }

    const name = localFileName(url);
    if (!res.body) {
      complete = true;
      return { url, name, buf: Buffer.alloc(0) };
    }

    const reader = res.body.getReader();
    // One bounded buffer avoids retaining an arbitrary number of tiny chunks.
    const buf = Buffer.allocUnsafe(MAX_BYTES);
    let received = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value.byteLength > MAX_BYTES - received) {
          throw new Error(`too large (>${MAX_BYTES} bytes)`);
        }
        buf.set(value, received);
        received += value.byteLength;
      }
      complete = true;
    } finally {
      if (!complete) cancelRead(() => reader.cancel());
      reader.releaseLock();
    }
    return { url, name, buf: buf.subarray(0, received) };
  } finally {
    clearTimeout(timer);
    if (!complete) ctrl.abort();
  }
}

/** Publish a completely written file in the destination directory. */
function saveImage(dir: string, image: FetchedImage): void {
  const staging = mkdtempSync(join(dir, '.mdfit-image-'));
  try {
    const temp = join(staging, 'image');
    writeFileSync(temp, image.buf);
    renameSync(temp, join(dir, image.name));
  } finally {
    // Do not mask the result of a successful rename with a cleanup error.
    try {
      rmSync(staging, { recursive: true, force: true });
    } catch {
      // A stale staging directory is preferable to reporting a successful file as failed.
    }
  }
}

/** Download remote images into `dir`; returns the url→relative-path map. */
export async function downloadImages(urls: string[], dir: string): Promise<DownloadResult> {
  const map = new Map<string, string>();
  const failed: FetchError[] = [];
  mkdirSync(dir, { recursive: true });
  const slashDir = dir.replace(/\\/g, '/');

  // Process and release each bounded batch before starting the next. This
  // preserves input/write order without keeping all downloaded buffers alive.
  for (let start = 0; start < urls.length; start += MAX_CONCURRENCY) {
    const results = await Promise.all(
      urls
        .slice(start, start + MAX_CONCURRENCY)
        .map(async (url): Promise<FetchedImage | FetchError> => {
          try {
            return await fetchOne(url);
          } catch (err) {
            return { url, reason: err instanceof Error ? err.message : String(err) };
          }
        }),
    );
    for (const r of results) {
      if ('reason' in r) {
        failed.push(r);
        continue;
      }
      try {
        saveImage(dir, r);
        map.set(r.url, `${slashDir}/${r.name}`);
      } catch (err) {
        failed.push({ url: r.url, reason: err instanceof Error ? err.message : String(err) });
      }
    }
  }
  return { map, failed };
}
