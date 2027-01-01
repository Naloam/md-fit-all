import { assertRuleConfig } from 'mdfit-core';
import type { RuleConfig } from 'mdfit-core';

/** Parse and validate `--rule k=v` before any conversion or clipboard I/O. */
export function parseRuleOverrides(pairs: string[]): Partial<RuleConfig> {
  const overrides: Record<string, unknown> = Object.create(null);
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    if (eq === -1) throw new Error(`Invalid --rule "${pair}" — expected key=value`);
    const key = pair.slice(0, eq);
    const raw = pair.slice(eq + 1);
    const value = raw === 'true' ? true : raw === 'false' ? false : raw;
    // Validate each occurrence, including overrides later replaced by another.
    assertRuleConfig({ [key]: value }, '--rule');
    overrides[key] = value;
  }
  return overrides as Partial<RuleConfig>;
}
