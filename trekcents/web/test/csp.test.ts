import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const headers = readFileSync(join(__dirname, '../public/_headers'), 'utf8');
const csp = /Content-Security-Policy:\s*(.+)/.exec(headers)![1];
const directives = Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([n, ...v]) => [n, v]));

describe('production CSP', () => {
  it('is restrictive and has no unsafe-eval or unsafe-inline anywhere (wasm-unsafe-eval is only for the OCR engine)', () => {
    expect(csp).not.toMatch(/(?<!wasm-)unsafe-eval|unsafe-inline|\*/);
    expect(directives['default-src']).toEqual(["'self'"]);
    expect(directives['script-src']).toEqual(["'self'", "'wasm-unsafe-eval'"]); // WASM compile for Tesseract only; JS eval stays blocked
    expect(directives['style-src']).toEqual(["'self'"]);
    expect(directives['connect-src']).toEqual(["'self'"]);
    expect(directives['object-src']).toEqual(["'none'"]);
    expect(directives['frame-ancestors']).toEqual(["'none'"]);
    expect(directives['base-uri']).toEqual(["'none'"]);
  });

  it('also sends the companion hardening headers', () => {
    expect(headers).toMatch(/X-Content-Type-Options: nosniff/);
    expect(headers).toMatch(/Referrer-Policy: no-referrer/);
    expect(headers).toMatch(/X-Frame-Options: DENY/);
  });

  it('the built page needs no inline script, inline style or third-party origin', () => {
    const html = readFileSync(join(__dirname, '../index.html'), 'utf8');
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
