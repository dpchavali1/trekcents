import axe from 'axe-core';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../src/i18n';
import { Preferences } from '../src/components/Preferences';

afterEach(cleanup);
describe('text-size buttons', () => {
  for (const lang of ['en', 'hi', 'te'] as const) {
    it(`accessible names contain the visible text (${lang})`, async () => {
      setLanguage(lang);
      const { container } = render(<MemoryRouter><Preferences /></MemoryRouter>);
      for (const b of container.querySelectorAll('.font-steps button')) expect(b.getAttribute('aria-label'), b.textContent!).toContain(b.textContent!);
      const res = await axe.run(container, { runOnly: ['label-content-name-mismatch'] });
      expect(res.violations.map((v) => v.id)).toEqual([]);
    });
  }
  it('keeps explanatory wording in the name', () => {
    setLanguage('en');
    render(<MemoryRouter><Preferences /></MemoryRouter>);
    expect(screen.getByRole('button', { name: 'A− Smaller text' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'A+ Larger text' })).toBeTruthy();
  });
});
