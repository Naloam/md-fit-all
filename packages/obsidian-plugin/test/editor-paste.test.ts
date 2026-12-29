import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { App, Editor, PluginManifest } from 'obsidian';
import MdfitPlugin from '../src/main.js';
import { onPaste } from './obsidian-mock.js';

describe('Obsidian editor-paste handler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function paste(
    defaultPrevented: boolean,
    text: string,
    attachments: { files?: Array<{ name: string }>; items?: Array<{ kind: string }> } = {},
  ) {
    const plugin = new MdfitPlugin({} as App, {} as PluginManifest);
    await plugin.onload();
    expect(onPaste).toHaveBeenCalledWith('editor-paste', expect.any(Function));
    const getData = vi.fn((format: string) => (format === 'text/plain' ? text : ''));
    const preventDefault = vi.fn();
    const replaceSelection = vi.fn();
    const evt = { defaultPrevented, clipboardData: { getData, ...attachments }, preventDefault };
    onPaste.mock.calls[0]![1](
      evt as unknown as ClipboardEvent,
      { replaceSelection } as unknown as Editor,
    );
    return { getData, preventDefault, replaceSelection };
  }

  it('ignores pastes already handled by another listener', async () => {
    const result = await paste(true, '### Example');
    expect(result.getData).not.toHaveBeenCalled();
    expect(result.preventDefault).not.toHaveBeenCalled();
    expect(result.replaceSelection).not.toHaveBeenCalled();
  });

  it('still converts and inserts ordinary unhandled text once', async () => {
    const result = await paste(false, '### Example');
    expect(result.preventDefault).toHaveBeenCalledTimes(1);
    expect(result.replaceSelection).toHaveBeenCalledTimes(1);
    expect(result.replaceSelection).toHaveBeenCalledWith('### Example\n');
  });

  it('does not intercept an attachment accompanied by plain text', async () => {
    const result = await paste(false, 'screenshot.png', { files: [{ name: 'screenshot.png' }] });
    expect(result.getData).not.toHaveBeenCalled();
    expect(result.preventDefault).not.toHaveBeenCalled();
    expect(result.replaceSelection).not.toHaveBeenCalled();
  });

  it('does not intercept file-kind clipboard items even when the file list is empty', async () => {
    const result = await paste(false, 'Image', { files: [], items: [{ kind: 'file' }] });
    expect(result.getData).not.toHaveBeenCalled();
    expect(result.preventDefault).not.toHaveBeenCalled();
    expect(result.replaceSelection).not.toHaveBeenCalled();
  });

  it('still converts string-only clipboard items', async () => {
    const result = await paste(false, '### Example', { files: [], items: [{ kind: 'string' }] });
    expect(result.preventDefault).toHaveBeenCalledTimes(1);
    expect(result.replaceSelection).toHaveBeenCalledWith('### Example\n');
  });

  it('leaves empty clipboards to Obsidian', async () => {
    const result = await paste(false, '');
    expect(result.preventDefault).not.toHaveBeenCalled();
    expect(result.replaceSelection).not.toHaveBeenCalled();
  });
});
