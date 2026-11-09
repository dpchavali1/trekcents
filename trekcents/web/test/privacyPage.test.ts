// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { renderPrivacyHtml } from '../build/privacyPage';

const policy = readFileSync(new URL('../../PRIVACY_POLICY.md', import.meta.url), 'utf8');

test('the published policy carries every section of PRIVACY_POLICY.md', () => {
  const html = renderPrivacyHtml(policy);
  expect(html).toContain('<title>Privacy Policy for MoniSplit</title>');
  for (const [, heading] of policy.matchAll(/^## (.+)$/gm)) expect(html).toContain(`<h2>${heading}</h2>`);
  expect(html).toContain('<a href="mailto:support@monisplit.com">support@monisplit.com</a>');
  expect(html).toContain('<link rel="stylesheet" href="/privacy.css">');
  expect(html).not.toMatch(/style=|<script/); // CSP: style-src 'self', script-src 'self'
  expect(html).not.toMatch(/\*\*|^- /m);
});

test('the support page carries the contact address and links to the policy', () => {
  const support = readFileSync(new URL('../../SUPPORT.md', import.meta.url), 'utf8');
  const html = renderPrivacyHtml(support, 'https://monisplit.com/support');
  expect(html).toContain('<title>MoniSplit Support</title>');
  expect(html).toContain('<link rel="canonical" href="https://monisplit.com/support">');
  expect(html).toContain('<a href="mailto:support@monisplit.com">support@monisplit.com</a>');
  expect(html).toContain('<a href="/privacy">privacy policy</a>');
  expect(html).not.toMatch(/style=|<script|\]\(/);
});

test('markdown is escaped, bold and lists convert', () => {
  const html = renderPrivacyHtml('# T\n\nA <b>x</b> & **y**\nwraps.\n\n- one\n- two\n  more\n\nEnd');
  expect(html).toContain('<p>A &lt;b&gt;x&lt;/b&gt; &amp; <strong>y</strong> wraps.</p>');
  expect(html).toContain('<ul>\n<li>one</li>\n<li>two more</li>\n</ul>\n<p>End</p>');
});
