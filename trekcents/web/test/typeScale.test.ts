// Design review DR-6: one web type scale, and form controls at 16px or more so iOS Safari does not zoom on focus.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TEXT, tokensCss } from '../src/theme/cssVars';

const styles = readFileSync(join(__dirname, '../src/styles.css'), 'utf8');

describe('web type scale', () => {
  it('emits every --text-* step once, on :root', () => {
    const css = tokensCss();
    for (const key of Object.keys(TEXT)) expect(css.match(new RegExp(`--text-${key}:`, 'g')), key).toHaveLength(1);
  });

  it('form controls are at least 16px', () => {
    expect(TEXT.input).toMatch(/^max\(16px,/);
    expect(styles).toMatch(/input, select \{[^}]*font-size: var\(--text-input\)/);
    expect(styles).toMatch(/textarea \{[^}]*font-size: var\(--text-input\)/);
  });

  it('font sizes come from the scale (no ad-hoc rem sizes left)', () => {
    expect(styles.match(/font-size: \d*\.?\d+rem/g) ?? []).toEqual([]);
  });
});
