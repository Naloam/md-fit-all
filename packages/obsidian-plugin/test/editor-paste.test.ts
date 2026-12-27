import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { App, Editor, PluginManifest } from 'obsidian';
import MdfitPlugin from '../src/main.js';
import { onPaste } from './obsidian-mock.js';

describe('Obsidian editor-paste handler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function paste(defaultPrevented: boolean, text: string) {
    const plugin = new MdfitPlugin({} as App, {} as PluginManifest);
    await plugin.onload();
    expect(onPaste).toHaveBeenCalledWith('editor-paste', expect.any(Function));
    const getData = vi.fn((format: string) => (format === 'text/plain' ? text : ''));
    const preventDefault = vi.fn();
    const replaceSelection = vi.fn();
    const evt = { defaultPrevented, clipboardData: { getData }, preventDefault };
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

  it('leaves empty clipboards to Obsidian', async () => {
    const result = await paste(false, '');
    expect(result.preventDefault).not.toHaveBeenCalled();
    expect(result.replaceSelection).not.toHaveBeenCalled();
  });
});
