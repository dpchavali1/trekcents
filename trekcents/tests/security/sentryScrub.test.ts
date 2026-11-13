import { dropBreadcrumb, scrubEvent, scrubText, scrubUrl } from '../../src/security/sentryScrub';

const TOKEN = 'aB3dE5gH7jK9mN1pQ3sT5vX7zC9eF1h';

describe('scrubUrl', () => {
  it('removes invite, guest and receipt tokens, query and fragment', () => {
    expect(scrubUrl(`https://monisplit.com/join/${TOKEN}?web=1#frag`)).toBe('https://monisplit.com/join/:token');
    expect(scrubUrl(`/g/${TOKEN}`)).toBe('/g/:token');
    expect(scrubUrl(`https://x.dev/v1/receipts/upload/${TOKEN}`)).toBe('https://x.dev/v1/receipts/:token/:token');
    expect(scrubUrl('https://u:p@x.dev/a?token=abc')).toBe('https://x.dev/a');
  });
  it('masks opaque ids anywhere in the path', () => {
    expect(scrubUrl('/v1/groups/3f2a9c1e-1111-4222-8333-444455556666/expenses')).toBe('/v1/groups/:token/:token');
  });
});

describe('scrubText', () => {
  it('removes e-mails, amounts, urls and long tokens', () => {
    const out = scrubText(`Failed for jane.doe@example.com paying $12.50 and 1,234.00 EUR at https://monisplit.com/join/${TOKEN}?x=1 key ${TOKEN}`);
    expect(out).not.toMatch(/jane|example\.com|12\.50|1,234|EUR|aB3dE5|x=1/);
    expect(out).toContain('[email]');
    expect(out).toContain('[amount]');
  });

  it('removes UPI handles and account/phone numbers, as the OCR log redaction does', () => {
    const sms = 'Rs.450.00 debited from A/c XX1234567890 to asha.k@okhdfcbank UPI Ref 412345678901. Call 98765 43210';
    const out = scrubText(`Parse failed: ${sms} and pay bob@ybl`);
    expect(out).not.toMatch(/asha|okhdfcbank|bob@|ybl|1234567890|412345678901|98765 43210|450/);
    expect(out).toContain('[handle]');
    expect(out).toContain('[number]');
    expect(scrubText('Error code 404 at step 12')).toBe('Error code 404 at step 12'); // short numbers stay readable
  });
});

describe('scrubEvent', () => {
  const event = {
    event_id: 'abc', level: 'error', release: 'monisplit@1.0.0', platform: 'javascript',
    message: 'bad jane@example.com',
    user: { email: 'jane@example.com', ip_address: '1.2.3.4', username: 'Jane' },
    request: { url: `https://monisplit.com/join/${TOKEN}`, headers: { cookie: 'sid=1' }, data: { amount: '12.50' }, cookies: { a: 'b' } },
    extra: { groupName: 'Goa trip', amount: 12.5 }, tags: { x: 'y' }, contexts: { device: { name: "Jane's iPhone" } },
    breadcrumbs: [{ category: 'ui.click', message: 'Pay Jane $12.50' }], server_name: 'host',
    exception: { values: [{ type: 'Error', value: `Token ${TOKEN} for bob@x.io`, stacktrace: { frames: [{ filename: `app:///join/${TOKEN}/index.js`, function: 'f', lineno: 3, vars: { amount: 5 } }] } }] },
  };
  it('drops user, request, extra, contexts, tags and breadcrumbs, and scrubs what remains', () => {
    const out = scrubEvent(event) as Record<string, any>;
    for (const k of ['user', 'request', 'extra', 'contexts', 'tags', 'breadcrumbs', 'server_name']) expect(out[k]).toBeUndefined();
    const json = JSON.stringify(out);
    expect(json).not.toMatch(/jane|example\.com|bob@|12\.50|aB3dE5|Goa|cookie|1\.2\.3\.4|"vars"/i);
    expect(out.exception.values[0].type).toBe('Error');
    expect(out.exception.values[0].stacktrace.frames[0].lineno).toBe(3);
    expect(out.release).toBe('monisplit@1.0.0');
  });
  it('drops every breadcrumb', () => expect(dropBreadcrumb()).toBeNull());
});
