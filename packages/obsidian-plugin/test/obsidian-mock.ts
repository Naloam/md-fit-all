import { vi } from 'vitest';
import type { Editor } from 'obsidian';

// Obsidian provides this runtime API inside the app; its npm package is types only.
export const onPaste =
  vi.fn<(event: string, callback: (evt: ClipboardEvent, editor: Editor) => void) => void>();
export const Notice = vi.fn();

export class Plugin {
  app = { workspace: { on: onPaste } };
  loadData = async () => null;
  saveData = vi.fn(async () => {});
  addCommand = vi.fn();
  registerEvent = vi.fn();
}
