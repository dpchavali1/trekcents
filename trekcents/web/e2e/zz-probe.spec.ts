import { test } from '@playwright/test';

// Temporary CI probe (F1): which CSS stops Linux WebKit's invite select from widening the page.
const candidates = [
  '',
  'select { contain: inline-size; }',
  'select { contain: paint; }',
  'select { appearance: none; }',
  '.field { overflow-x: clip; }',
  'select { min-width: 0; max-width: 100%; } .field { min-width: 0; }',
  'select { font-size: .8rem; }',
];
test('probe: invite select overflow at the largest text step', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 320, height: 640 }, bypassCSP: true });
  const page = await ctx.newPage();
  await page.goto(`/api/v1/auth/google/start?mockEmail=probe-${Date.now().toString(36)}@e2e.test&returnTo=/`);
  await page.getByLabel('Group name').fill('Row layout');
  await page.getByLabel('Your name in this group').fill('Alexandra');
  await page.getByRole('button', { name: 'Create group' }).click();
  await page.getByRole('link', { name: /Row layout/ }).click();
  await page.getByRole('button', { name: 'Add expense' }).waitFor();
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'A+ Larger text' }).click();
  await page.waitForTimeout(500);
  for (const css of candidates) {
    const out = await page.evaluate(async (css) => {
      const tag = document.createElement('style'); tag.textContent = css; document.head.append(tag);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const lab = Array.from(document.querySelectorAll('label.field')).find((l) => l.textContent!.includes('They can'))!;
      const sel = lab.querySelector('select')!; const cs = getComputedStyle(sel); const sr = sel.getBoundingClientRect();
      const opts = Array.from(sel.options).map((o) => { const r = o.getBoundingClientRect(); return `${Math.round(r.x)}+${Math.round(r.width)}`; }).join(',');
      const s = `page=${document.documentElement.scrollWidth} label.sw=${lab.scrollWidth} label.cw=${lab.clientWidth} select x=${Math.round(sr.x)} w=${Math.round(sr.width)} sw=${sel.scrollWidth} ow=${sel.offsetWidth} appearance=${cs.appearance} font=${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily.slice(0, 30)} opts=${opts}`;
      tag.remove();
      return s;
    }, css);
    console.log(`PROBE [${css || 'baseline'}] ${out}`);
  }
  await ctx.close();
});
