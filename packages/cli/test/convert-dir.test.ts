import { describe, expect, it, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  existsSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  symlinkSync,
  linkSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const cliDir = dirname(fileURLToPath(import.meta.url));
const roots: string[] = [];

function makeTree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'mdfit-convdir-'));
  roots.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return root;
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function runCli(args: string[]): string {
  return execFileSync(process.execPath, [join(cliDir, '..', 'dist', 'index.cjs'), ...args], {
    encoding: 'utf8',
  });
}

describe('mdfit convert-dir', () => {
  it('converts a tree preserving layout', () => {
    const src = makeTree({
      'a.md': '### 甲\n\n公式 \\(x^2\\) 引用【1†s】',
      'sub/b.md': '见[[笔记]]',
      'sub/deep/c.md': '# 正常笔记',
    });
    const out = join(src, '..', 'out-a');
    const stdout = runCli(['convert-dir', src, '-o', out, '--from', 'chatgpt', '--to', 'github']);
    expect(stdout).toContain('3 file(s) converted');

    const a = readFileSync(join(out, 'a.md'), 'utf8');
    expect(a).toContain('# 甲');
    expect(a).toContain('$x^2$');
    expect(a).not.toContain('【1†');
    const b = readFileSync(join(out, 'sub', 'b.md'), 'utf8');
    expect(b).toContain('[笔记](笔记.md)'); // obsidian wiki → github md link
    const c = readFileSync(join(out, 'sub', 'deep', 'c.md'), 'utf8');
    expect(c).toContain('# 正常笔记');
    rmSync(out, { recursive: true, force: true });
  });

  it('converts remaining notes when a directory link is dangling', () => {
    const src = makeTree({ 'note.md': '# Still here' });
    const out = makeTree({});
    const vanished = join(src, 'removed-target');
    mkdirSync(vanished);
    symlinkSync(vanished, join(src, 'old-shortcut'), 'junction');
    rmSync(vanished, { recursive: true });

    expect(runCli(['convert-dir', src, '-o', out])).toContain('1 file(s) converted');
    expect(readFileSync(join(out, 'note.md'), 'utf8')).toContain('# Still here');
  });

  it.skipIf(process.platform === 'win32')('does not queue non-regular Markdown files', () => {
    const src = makeTree({ 'note.md': '# Still here' });
    execFileSync('mkfifo', [join(src, 'pipe.md')]);
    const plan = runCli(['convert-dir', src, '--dry-run']);
    expect(plan).toContain('note.md');
    expect(plan).not.toContain('pipe.md');
    expect(plan).toContain('1 file(s) would be converted');
  });

  it.each(['same path', 'directory alias'] as const)(
    'refuses to write into the source directory via %s',
    (mode) => {
      const original = '### Original\n\nA citation 【1†source】';
      const src = makeTree({ 'nested/note.md': original });
      let out = src;
      if (mode === 'directory alias') {
        out = join(makeTree({}), 'alias');
        symlinkSync(src, out, 'junction');
      }

      expect(() =>
        runCli(['convert-dir', src, '-o', out, '--from', 'chatgpt', '--to', 'github']),
      ).toThrow('output directory must differ from source directory');
      expect(readFileSync(join(src, 'nested', 'note.md'), 'utf8')).toBe(original);
    },
  );

  it.each(['hard link', 'directory junction'] as const)(
    'refuses a destination that aliases a source note via %s',
    (mode) => {
      const original = '### Original\n\nA citation 【1†source】';
      const src = makeTree({ 'a.md': '# A', 'nested/note.md': original });
      const out = makeTree({});
      if (mode === 'hard link') {
        mkdirSync(join(out, 'nested'));
        linkSync(join(src, 'nested', 'note.md'), join(out, 'nested', 'note.md'));
      } else {
        symlinkSync(join(src, 'nested'), join(out, 'nested'), 'junction');
      }
      expect(() =>
        runCli(['convert-dir', src, '-o', out, '--from', 'chatgpt', '--to', 'github']),
      ).toThrow('output file aliases a source file');
      expect(readFileSync(join(src, 'nested', 'note.md'), 'utf8')).toBe(original);
      expect(() => readFileSync(join(out, 'a.md'))).toThrow();
    },
  );

  it.each(['hard link', 'directory junction'] as const)(
    'rejects two batch outputs that alias each other via %s before writing',
    (mode) => {
      const src = makeTree({
        'a.md': '# A',
        'left/nested/note.md': '# Left',
        'right/nested/note.md': '# Right',
      });
      const out = makeTree(mode === 'hard link' ? { 'left/nested/note.md': '# Existing' } : {});
      if (mode === 'hard link') {
        mkdirSync(join(out, 'right', 'nested'), { recursive: true });
        linkSync(join(out, 'left', 'nested', 'note.md'), join(out, 'right', 'nested', 'note.md'));
      } else {
        mkdirSync(join(out, 'left'));
        symlinkSync(join(out, 'left'), join(out, 'right'), 'junction');
      }

      expect(() => runCli(['convert-dir', src, '-o', out, '--to', 'github'])).toThrow(
        'batch outputs alias each other',
      );
      expect(() => readFileSync(join(out, 'a.md'))).toThrow();
      const left = join(out, 'left', 'nested', 'note.md');
      if (mode === 'hard link') expect(readFileSync(left, 'utf8')).toBe('# Existing');
      else expect(() => readFileSync(left)).toThrow();
    },
  );

  it.each(['directory', 'directory junction'] as const)(
    'rejects an output that is a %s before overwriting any notes',
    (mode) => {
      const src = makeTree({ 'a.md': '# New', 'z.md': '# Conflicting note' });
      const out = makeTree({ 'a.md': '# Keep existing output' });
      const conflict = join(out, 'z.md');
      if (mode === 'directory') mkdirSync(conflict);
      else symlinkSync(makeTree({}), conflict, 'junction');

      expect(() => runCli(['convert-dir', src, '-o', out])).toThrow('not a regular file');
      expect(readFileSync(join(out, 'a.md'), 'utf8')).toBe('# Keep existing output');
    },
  );

  it('can safely refresh existing independent output files', () => {
    const src = makeTree({ 'a.md': '# A' });
    const out = makeTree({ 'a.md': '# Stale' });
    const stdout = runCli(['convert-dir', src, '-o', out, '--to', 'github']);
    expect(stdout).toContain('1 file(s) converted');
    expect(readFileSync(join(out, 'a.md'), 'utf8')).toContain('# A');
  });

  it('skips directory link cycles while converting ordinary notes', () => {
    const src = makeTree({ 'a.md': '# A', 'sub/b.md': '# B' });
    symlinkSync(src, join(src, 'sub', 'back'), 'junction');
    const out = makeTree({});
    const stdout = runCli(['convert-dir', src, '-o', out, '--to', 'github']);
    expect(stdout).toContain('2 file(s) converted');
    expect(readFileSync(join(out, 'a.md'), 'utf8')).toContain('# A');
    expect(readFileSync(join(out, 'sub', 'b.md'), 'utf8')).toContain('# B');
  });

  it.skipIf(process.platform === 'win32')(
    'skips a symlink chain that loops before reaching a file',
    () => {
      const src = makeTree({ 'note.md': '# Still here' });
      const out = makeTree({});
      symlinkSync('second.md', join(src, 'first.md'));
      symlinkSync('first.md', join(src, 'second.md'));

      expect(runCli(['convert-dir', src, '-o', out])).toContain('1 file(s) converted');
      expect(readFileSync(join(out, 'note.md'), 'utf8')).toContain('# Still here');
      expect(existsSync(join(out, 'first.md'))).toBe(false);
      expect(existsSync(join(out, 'second.md'))).toBe(false);
    },
  );

  it('still converts a non-cyclic directory alias', () => {
    const src = makeTree({ 'regular/a.md': '# A' });
    symlinkSync(join(src, 'regular'), join(src, 'alias'), 'junction');
    const out = makeTree({});
    const stdout = runCli(['convert-dir', src, '-o', out, '--to', 'github']);
    expect(stdout).toContain('2 file(s) converted');
    expect(readFileSync(join(out, 'alias', 'a.md'), 'utf8')).toContain('# A');
  });

  it.each(['nested directory', 'junction to the output directory'] as const)(
    'refreshes the same output without picking it up as input: %s',
    (mode) => {
      const original = '# Original';
      const src = makeTree({ 'a.md': original, 'sub/b.md': '# B' });
      const out = join(mode === 'nested directory' ? src : makeTree({}), 'published');
      const args = ['convert-dir', src, '-o', out, '--to', 'github'];
      expect(runCli(args)).toContain('2 file(s) converted');
      if (mode === 'junction to the output directory') {
        symlinkSync(out, join(src, 'published'), 'junction');
      }

      const listing = runCli([...args, '--dry-run']);
      expect(listing).toContain('2 file(s) would be converted');
      expect(listing).not.toContain('published/a.md');

      writeFileSync(join(src, 'a.md'), '# Updated', 'utf8');
      expect(runCli(args)).toContain('2 file(s) converted');
      expect(readFileSync(join(out, 'a.md'), 'utf8')).toContain('# Updated');
      expect(readFileSync(join(src, 'a.md'), 'utf8')).toBe('# Updated');
      expect(existsSync(join(out, 'published'))).toBe(false);
    },
  );

  it('still protects source notes linked into the nested output', () => {
    const original = '# Keep this original';
    const src = makeTree({ 'a.md': original });
    const out = join(src, 'published');
    mkdirSync(out);
    linkSync(join(src, 'a.md'), join(out, 'a.md'));

    expect(() => runCli(['convert-dir', src, '-o', out, '--to', 'github'])).toThrow(
      'output file aliases a source file',
    );
    expect(readFileSync(join(src, 'a.md'), 'utf8')).toBe(original);
  });

  it('dry-run lists files without writing', () => {
    const src = makeTree({ 'x.md': '# x', 'y.md': '# y' });
    const stdout = runCli(['convert-dir', src, '--dry-run', '--to', 'github']);
    expect(stdout).toContain('x.md');
    expect(stdout).toContain('y.md');
    expect(stdout).toContain('2 file(s) would be converted');
  });
});
