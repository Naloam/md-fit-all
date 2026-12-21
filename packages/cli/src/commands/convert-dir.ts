import type { Command } from 'commander';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { convertDetailed } from 'mdfit-core';
import type { SourceFlavor, TargetFlavor } from 'mdfit-core';
import { parseRuleOverrides } from '../rule-override.js';
import { loadProfileFile } from './convert.js';

function collectMarkdownFiles(root: string, ext: string, output: string | undefined): string[] {
  const out: string[] = [];
  // Track only the current ancestry: distinct non-cyclic aliases still
  // produce their own relative output paths.
  const ancestors = new Set<string>();
  const walk = (dir: string): void => {
    const realDir = realpathSync.native(dir);
    if (realDir === output || ancestors.has(realDir)) return;
    ancestors.add(realDir);
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry.startsWith('.')) continue;
      const full = join(dir, entry);
      // A broken link, including a loop in the link chain, is not an input.
      const st = (() => {
        try {
          return statSync(full, { throwIfNoEntry: false });
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'ELOOP') return undefined;
          throw err;
        }
      })();
      if (!st) continue;
      if (st.isDirectory()) walk(full);
      else if (st.isFile() && entry.endsWith(ext)) out.push(full);
    }
    ancestors.delete(realDir);
  };
  walk(root);
  return out.sort();
}

// Device and inode together identify an existing file even through hard links.
function fileIdentity(file: string): string {
  const st = statSync(file, { bigint: true });
  if (!st.isFile()) throw new Error(`not a regular file — ${file}`);
  return st.ino === 0n ? realpathSync.native(file) : `${st.dev}:${st.ino}`;
}

// Resolve the existing prefix even when the output and some parent directories
// do not exist yet. Do not treat a dangling link as an ordinary missing path.
function prospectivePath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch (err) {
    const parent = dirname(path);
    if (
      (err as NodeJS.ErrnoException).code !== 'ENOENT' ||
      parent === path ||
      lstatSync(path, { throwIfNoEntry: false })
    ) {
      throw err;
    }
    return join(prospectivePath(parent), basename(path));
  }
}

/**
 * mdfit convert-dir — batch-convert a whole directory tree, preserving the
 * relative layout. The workhorse for "publish my Obsidian vault on GitHub":
 *
 *   mdfit convert-dir vault/ -o vault-github/ --to github
 */
export function registerConvertDirCommand(program: Command): void {
  program
    .command('convert-dir')
    .description('batch-convert every Markdown file in a directory tree')
    .argument('<src>', 'source directory')
    .option('-o, --output <dir>', 'output directory (default: <src>-<target>)')
    .option('--from <source>', 'source flavor: auto|chatgpt|claude|gemini|generic', 'auto')
    .option('--to <target>', 'target flavor: obsidian|typora|github|commonmark', 'obsidian')
    .option('--rule <k=v...>', 'rule overrides')
    .option('--profile <file>', 'custom profile JSON')
    .option('--ext <ext>', 'file extension to convert (default: .md)', '.md')
    .option('--dry-run', 'list what would be converted without writing')
    .action((src: string, opts: Record<string, unknown>) => {
      const to = (opts.to as TargetFlavor) ?? 'obsidian';
      const from = (opts.from as SourceFlavor | 'auto') ?? 'auto';
      const rules = parseRuleOverrides((opts.rule as string[] | undefined) ?? []);
      const profile = opts.profile ? loadProfileFile(opts.profile as string) : undefined;
      const ext = (opts.ext as string) ?? '.md';
      const outDir = (opts.output as string) ?? `${src.replace(/[\\/]+$/, '')}-${to}`;

      let files: string[];
      try {
        const realOutput = existsSync(outDir) ? realpathSync.native(outDir) : undefined;
        const sameDirectory = realOutput !== undefined && realpathSync.native(src) === realOutput;
        if (!opts.dryRun && sameDirectory) {
          console.error('mdfit: output directory must differ from source directory');
          process.exitCode = 1;
          return;
        }
        // A nested output directory is not part of the inputs on subsequent runs.
        files = collectMarkdownFiles(src, ext, sameDirectory ? undefined : realOutput);
      } catch (err) {
        console.error(
          `mdfit: cannot read ${src} — ${err instanceof Error ? err.message : String(err)}`,
        );
        process.exitCode = 1;
        return;
      }
      if (files.length === 0) {
        console.error(`mdfit: no ${ext} files found under ${src}`);
        process.exitCode = 1;
        return;
      }

      if (opts.dryRun) {
        for (const f of files) console.log(relative(src, f).split(sep).join('/'));
        console.log(`${files.length} file(s) would be converted → ${outDir}`);
        return;
      }

      // Check every destination before writing anything. Junctions and hard
      // links can make outputs alias a source file or another batch output.
      try {
        const sources = new Set(files.map(fileIdentity));
        const destinations = new Map<string, string>();
        for (const file of files) {
          const dest = join(outDir, relative(src, file));
          let key: string;
          if (existsSync(dest)) {
            const identity = fileIdentity(dest);
            if (sources.has(identity)) {
              console.error(`mdfit: output file aliases a source file — ${dest}`);
              process.exitCode = 1;
              return;
            }
            key = `existing:${identity}`;
          } else {
            key = `missing:${prospectivePath(resolve(dest))}`;
          }
          const previous = destinations.get(key);
          if (previous !== undefined) {
            console.error(`mdfit: batch outputs alias each other — ${previous} and ${dest}`);
            process.exitCode = 1;
            return;
          }
          destinations.set(key, dest);
        }
      } catch (err) {
        console.error(
          `mdfit: cannot check output files — ${err instanceof Error ? err.message : String(err)}`,
        );
        process.exitCode = 1;
        return;
      }

      let converted = 0;
      let failed = 0;
      for (const file of files) {
        const rel = relative(src, file);
        try {
          const input = readFileSync(file, 'utf8');
          const result = convertDetailed(input, { from, to, rules, profile });
          const dest = join(outDir, rel);
          mkdirSync(join(dest, '..'), { recursive: true });
          writeFileSync(dest, result.markdown, 'utf8');
          converted++;
        } catch (err) {
          failed++;
          console.error(
            `mdfit: failed on ${rel} — ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      console.log(
        `mdfit: ${converted} file(s) converted → ${outDir}${failed > 0 ? ` (${failed} failed)` : ''}`,
      );
      if (failed > 0) process.exitCode = 1;
    });
}
