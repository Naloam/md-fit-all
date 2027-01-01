import { BASE_RULES } from '../types.js';
import type { RuleConfig, SourceFlavor, TargetFlavor } from '../types.js';
import { SOURCE_PROFILES } from './sources.js';
import { TARGET_PROFILES } from './targets.js';

export { SOURCE_PROFILES } from './sources.js';
export { TARGET_PROFILES } from './targets.js';

export function listSourceNames(): SourceFlavor[] {
  return Object.keys(SOURCE_PROFILES) as SourceFlavor[];
}

export function listTargetNames(): TargetFlavor[] {
  return Object.keys(TARGET_PROFILES) as TargetFlavor[];
}

// TypeScript types alone cannot validate JSON profiles or CLI strings.
const RULE_VALUES = {
  mathDelimiters: ['convert', 'keep'],
  citations: ['strip', 'footnote', 'keep'],
  headings: ['top-level', 'keep'],
  codeFence: ['normalize', 'keep'],
  bullet: ['-', '*', '+'],
  emphasis: ['*', '_'],
  emphasisFix: [true, false],
  cjkSpacing: [true, false],
  callouts: ['obsidian', 'blockquote'],
  wikilinks: ['wiki', 'markdown'],
  wikiLinkify: [true, false],
  calloutize: [true, false],
  stripArtifacts: [true, false],
  wrapLatexEnv: [true, false],
} satisfies { [K in keyof RuleConfig]: RuleConfig[K][] };

export function assertRuleConfig(
  value: unknown,
  label = 'rules',
): asserts value is Partial<RuleConfig> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Invalid ${label}: expected an object of rule values`);
  }
  for (const [key, entry] of Object.entries(value)) {
    if (!Object.prototype.hasOwnProperty.call(RULE_VALUES, key)) {
      throw new Error(`Invalid rule key "${key}" in ${label}`);
    }
    const allowed: readonly unknown[] = RULE_VALUES[key as keyof RuleConfig];
    if (!allowed.includes(entry)) {
      throw new Error(
        `Invalid rule value for "${key}" in ${label}: expected ${allowed.map(String).join(' | ')}`,
      );
    }
  }
}

/**
 * Layered rule resolution: base ← source cleanup ← target style ← custom
 * profile ← user overrides. Later layers win key by key.
 */
export function resolveRules(
  source: SourceFlavor,
  target: TargetFlavor,
  overrides?: Partial<RuleConfig>,
  customProfile?: Partial<RuleConfig>,
): RuleConfig {
  if (customProfile !== undefined) assertRuleConfig(customProfile, 'profile');
  if (overrides !== undefined) assertRuleConfig(overrides, 'rules');
  return {
    ...BASE_RULES,
    ...SOURCE_PROFILES[source].cleanup,
    ...TARGET_PROFILES[target].style,
    ...customProfile,
    ...overrides,
  };
}
