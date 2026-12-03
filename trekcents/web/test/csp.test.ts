import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { printableHtml } from '../../src/domain/printableHtml';

const headers = readFileSync(join(__dirname, '../public/_headers'), 'utf8');
const csp = /Content-Security-Policy:\s*(.+)/.exec(headers)![1];
const printCss = /<style>([\s\S]*?)<\/style>/.exec(printableHtml({ title: '', subtitle: '', facts: [], sections: [], footer: '' }))![1];
const printStyleHash = `'sha256-${createHash('sha256').update(printCss, 'utf8').digest('base64')}'`;
const directives =Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([n, ...v]) => [n, v]));

describe('production CSP', () => {
  it('is restrictive and has no unsafe-eval or unsafe-inline anywhere (wasm-unsafe-eval is only for the OCR engine)', () => {
    expect(csp).not.toMatch(/(?<!wasm-)unsafe-eval|unsafe-inline|\*/);
    expect(directives['default-src']).toEqual(["'self'"]);
    expect(directives['script-src']).toEqual(["'self'", "'wasm-unsafe-eval'", 'https://challenges.cloudflare.com']); // WASM compile for Tesseract only; JS eval stays blocked; Cloudflare Turnstile script
    expect(directives['frame-src']).toEqual(['https://challenges.cloudflare.com']); // the Turnstile widget frame, nothing else
    expect(directives['style-src']).toEqual(["'self'", printStyleHash]); // plus the one static report style, by hash
    expect(directives['connect-src']).toEqual(["'self'"]);
    expect(directives['object-src']).toEqual(["'none'"]);
    expect(directives['frame-ancestors']).toEqual(["'none'"]);
    expect(directives['base-uri']).toEqual(["'none'"]);
  });

  // The PDF/print iframe (srcdoc) inherits this policy, so its inline <style> only applies if the CSP lists its hash.
  // Editing the report CSS changes the hash: update public/_headers to the value this test prints.
  it('authorizes the printable report <style> by its exact hash, and that is its only inline style', () => {
    const html = printableHtml({ title: 'T', subtitle: 'S', facts: [['k', 'v']], sections: [{ heading: 'H', head: ['a', 'b'], rows: [['1', '2']] }], footer: 'F' });
    expect(html.match(/<style/g)).toHaveLength(1);
    expect(html).not.toMatch(/style="|<script|<link/);
    expect(directives['style-src']).toContain(printStyleHash);
  });

  it('also sends the companion hardening headers', () => {
    expect(headers).toMatch(/X-Content-Type-Options: nosniff/);
    expect(headers).toMatch(/Referrer-Policy: no-referrer/);
    expect(headers).toMatch(/X-Frame-Options: DENY/);
  });

  it('the built page needs no inline script, inline style or third-party origin', () => {
    const page = readFileSync(join(__dirname, '../index.html'), 'utf8');
    // The one JSON-LD block is search-result data the browser never runs; it must parse, and is set aside for the checks below.
    const ldJson = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
    const blocks = [...page.matchAll(ldJson)];
    expect(blocks).toHaveLength(1);
    // WebSite + Organization name the brand for Google (site name), so "monisplit" is not corrected to "mini split".
    const graph = JSON.parse(blocks[0][1])['@graph'] as { '@type': string; name: string }[];
    expect(graph.map((node) => node['@type'])).toEqual(['WebSite', 'Organization', 'SoftwareApplication']);
    expect(graph.every((node) => node.name === 'MoniSplit')).toBe(true);
    const html = page.replace(ldJson, '');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>\s*\S/);
    expect(html).not.toMatch(/<style|style="|\son\w+=/);
    // Link-preview tags must be absolute (chat apps drop a relative og:image); the page itself never loads them.
    const previews = /<meta (?:property|name)="(?:og|twitter):[a-z:]+" content="https:\/\/monisplit\.com\/[^"]*" \/>/g;
    expect(html.match(previews)?.length).toBe(2);
    expect(html.replace(previews, '')).not.toMatch(/https?:\/\//);
  });

  it('source never uses eval, Function() or dangerouslySetInnerHTML', () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));
    const bad = walk(join(__dirname, '../src')).filter((f) => /\beval\(|new Function\(|dangerouslySetInnerHTML|\.innerHTML\s*=/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
