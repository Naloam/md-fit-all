import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { convertDetailed } from 'mdfit-core';
import type { RuleConfig } from 'mdfit-core';

const cli = fileURLToPath(new URL('../dist/index.cjs', import.meta.url));
const run = (args: string[], input = 'Copy code\n\n# Note') =>
  spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' });

describe('runtime rule configuration', () => {
  it.each([
    [{ stripArtifacts: 'false' }],
    [{ cjkSpacing: 0 }],
    [{ citations: 'typo' }],
    [{ bullet: 'bogus' }],
    [{ noSuchRule: true }],
    [[]],
    [null],
  ])('rejects invalid core layer %j', (layer) => {
    for (const key of ['rules', 'profile']) {
      expect(() =>
        convertDetailed('Copy code', {
          from: 'generic',
          to: 'github',
          [key]: layer as Partial<RuleConfig>,
        }),
      ).toThrow(/rule|profile/i);
    }
  });

  it.each(['stripArtifacts=False', 'citations=typo', 'cjkSpacing=0'])(
    'rejects CLI typo %s',
    (rule) => {
      const result = run(['convert', '--rule', rule]);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/invalid rule|invalid value/i);
      expect(result.stdout).toBe('');
    },
  );

  it('rejects invalid profile before overwriting output or planning a batch', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdfit-profile-'));
    try {
      const profile = join(dir, 'profile.json');
      const output = join(dir, 'existing.md');
      writeFileSync(profile, JSON.stringify({ stripArtifacts: 'false' }));
      writeFileSync(output, 'previous version');
      const one = run(['convert', '--profile', profile, '-o', output]);
      expect(one.status).toBe(1);
      expect(one.stderr).toContain('stripArtifacts');
      expect(readFileSync(output, 'utf8')).toBe('previous version');
      const batch = run(['convert-dir', dir, '--profile', profile, '--dry-run']);
      expect(batch.status).toBe(1);
      expect(batch.stdout).toBe('');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('retains supported false booleans and profile precedence', () => {
    const result = run([
      'convert',
      '--from',
      'chatgpt',
      '--to',
      'github',
      '--rule',
      'stripArtifacts=false',
    ]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Copy code');
    const core = convertDetailed('Copy code', {
      from: 'chatgpt',
      to: 'github',
      profile: { stripArtifacts: true },
      rules: { stripArtifacts: false },
    });
    expect(core.markdown).toContain('Copy code');
  });
});
