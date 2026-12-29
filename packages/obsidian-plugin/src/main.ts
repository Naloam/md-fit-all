import { Notice, Plugin, type Editor, type MarkdownFileInfo } from 'obsidian';
import {
  DEFAULT_SETTINGS,
  mergeSettings,
  transformPaste,
  type PasteSettings,
} from './paste-transform.js';

/**
 * mdfit for Obsidian — intercepts editor paste and runs the clipboard through
 * the mdfit-core pipeline (math delimiters, headings, citations, tables, …)
 * before it lands in the note. The heavy lifting lives in paste-transform.ts.
 */
export default class MdfitPlugin extends Plugin {
  settings: PasteSettings = { ...DEFAULT_SETTINGS };

  async onload(): Promise<void> {
    await this.loadSettings();

    this.addCommand({
      id: 'toggle-enabled',
      name: 'Toggle paste conversion on/off',
      callback: () => {
        this.settings.enabled = !this.settings.enabled;
        // Persistence must not block the toggle UI; failures land in the console.
        this.saveSettings().catch((err) => {
          console.error('mdfit: failed to persist settings', err);
        });
        new Notice(`mdfit: paste conversion ${this.settings.enabled ? 'enabled' : 'disabled'}`);
      },
    });

    this.registerEvent(
      this.app.workspace.on(
        'editor-paste',
        (evt: ClipboardEvent, editor: Editor, _info: MarkdownFileInfo) => {
          // Another paste listener may already have consumed this event.
          if (evt.defaultPrevented) return;
          try {
            const clipboard = evt.clipboardData;
            // Let Obsidian handle native file/image attachments, even when the
            // clipboard also offers a text or HTML representation.
            if (
              clipboard?.files?.length ||
              Array.from(clipboard?.items ?? []).some((item) => item.kind === 'file')
            ) {
              return;
            }
            const text = clipboard?.getData('text/plain') ?? '';
            const html = clipboard?.getData('text/html') ?? '';
            const out = transformPaste({ markdown: null, text, html }, this.settings);
            if (out === null) return;
            evt.preventDefault();
            editor.replaceSelection(out);
          } catch (err) {
            new Notice(
              `mdfit: conversion failed — ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        },
      ),
    );
  }

  /** Load from Obsidian's data.json; a missing or corrupt file falls back to defaults. */
  private async loadSettings(): Promise<void> {
    try {
      this.settings = mergeSettings(await this.loadData());
    } catch (err) {
      // A rejected read must not prevent command and paste-handler registration.
      // Do not replace the saved file automatically: the read may have failed
      // temporarily, or the user may want to recover its contents.
      this.settings = { ...DEFAULT_SETTINGS };
      console.warn('mdfit: failed to read settings', err);
      new Notice('mdfit: could not read settings — using defaults for this session');
    }
  }

  private async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
