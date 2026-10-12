import { isSafeImageUri, MAX_SHARED_TEXT_INPUT, sniffImageMime, validateSharedPayloads } from '../../src/share/sanitize';
import { parseSharedText } from '../../src/share/parser';
import { reportShareEvent } from '../../src/data/diagnostics';

const ROOTS = ['file:///data/user/0/app/cache/'];
const text = (value: string, shareType = 'text') => [{ value, shareType, mimeType: 'text/plain' }];
const image = (value: string, mimeType = 'image/png') => [{ value, shareType: 'image', mimeType }];

describe('untrusted share input', () => {
  test('exactly one item', () => {
    expect(validateSharedPayloads([], ROOTS)).toEqual({ ok: false, failure: 'NONE' });
    expect(validateSharedPayloads([...text('a'), ...text('b')], ROOTS)).toEqual({ ok: false, failure: 'MULTIPLE' });
  });
  test('oversized text is rejected, large text is accepted for bounded parsing', () => {
    expect(validateSharedPayloads(text('x'.repeat(MAX_SHARED_TEXT_INPUT + 1)), ROOTS)).toEqual({ ok: false, failure: 'TOO_LARGE' });
    expect(validateSharedPayloads(text('x'.repeat(MAX_SHARED_TEXT_INPUT)), ROOTS).ok).toBe(true);
  });
  test('script, data and file URLs are never accepted as shared text', () => {
    for (const v of ['javascript:alert(1)', 'data:text/html,<script>1</script>', 'file:///etc/passwd', 'content://x/y', 'intent://x#Intent;end']) {
      expect(validateSharedPayloads(text(v, 'url'), ROOTS)).toEqual({ ok: false, failure: 'UNSAFE' });
    }
    expect(validateSharedPayloads(text('https://example.com/pay', 'url'), ROOTS)).toMatchObject({ ok: true, isUrl: true });
  });
  test('HTML stays inert text with no amount', () => {
    const v = validateSharedPayloads(text('<img src=x onerror=alert(1)>'), ROOTS);
    expect(v).toMatchObject({ ok: true, kind: 'text' });
    expect(parseSharedText('<img src=x onerror=alert(1)>', 'c').amountMinor).toBeUndefined();
  });
  test('odd mime types are unsupported', () => {
    expect(validateSharedPayloads([{ value: 'content://a/b', shareType: 'file', mimeType: 'application/pdf' }], ROOTS)).toEqual({ ok: false, failure: 'UNSUPPORTED' });
    expect(validateSharedPayloads(image('content://a/b', 'image/svg+xml'), ROOTS)).toEqual({ ok: false, failure: 'UNSUPPORTED' });
  });
  test('path traversal and odd URIs are blocked', () => {
    const bad = [
      'file:///data/user/0/app/cache/../databases/x.db',
      'file:///data/user/0/app/cache/%2e%2e/databases/x.db',
      'file:///data/user/0/app/cache/%252e%252e/x',
      'file:///etc/passwd',
      'file:///data/user/0/app/cache/',
      'content://auth/a/../b',
      'http://example.com/a.png',
      'file:///data/user/0/app/cache/a\\b.png',
      'file:///data/user/0/app/cache/a%00.png',
      'content://',
      `content://auth/${'a'.repeat(3000)}`,
    ];
    for (const u of bad) expect(isSafeImageUri(u, ROOTS)).toBe(false);
    expect(isSafeImageUri('file:///data/user/0/app/cache/shared/abc.png', ROOTS)).toBe(true);
    expect(isSafeImageUri('content://media/external/images/media/42', ROOTS)).toBe(true);
    expect(validateSharedPayloads(image('file:///etc/passwd'), ROOTS)).toEqual({ ok: false, failure: 'UNSAFE' });
  });
  test('the sender MIME claim is not trusted; magic bytes decide', () => {
    expect(sniffImageMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageMime(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(sniffImageMime(Uint8Array.from([0x3c, 0x73, 0x76, 0x67]))).toBeNull(); // "<svg"
    expect(sniffImageMime(Uint8Array.from([0x25, 0x50, 0x44, 0x46]))).toBeNull(); // PDF
    expect(sniffImageMime(new Uint8Array())).toBeNull();
  });
  test('card and reference numbers never reach the default description', () => {
    const c = parseSharedText('INR 1,850 spent on HDFC Card xx1234 at UBER. Ref 987654321.', 'c');
    expect(JSON.stringify(c)).not.toMatch(/1234|987654321/);
  });
});

describe('share diagnostics', () => {
  test('log only the fixed event, platform and allowlisted dimensions', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      reportShareEvent('share_parse_success', {
        sourceKind: 'TEXT', confidenceBucket: 'HIGH',
        amount: 'INR 1850', merchant: 'UBER', uri: 'file:///secret', failureCode: 'bad value with spaces',
      } as never);
      reportShareEvent('share_made_up' as never, {});
      const logged = JSON.stringify(warn.mock.calls);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(logged).toContain('share_parse_success');
      expect(logged).toContain('TEXT');
      expect(logged).not.toMatch(/1850|UBER|secret|spaces/);
    } finally {
      warn.mockRestore();
    }
  });
});
