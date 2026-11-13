// The only privacy filter for crash reports, shared by the app, the web build and the Worker (pure TypeScript, no
// imports). Sentry is configured with sendDefaultPii off and no breadcrumbs, request data or replay; this is the second
// line: anything that still reaches `beforeSend` is reduced to error type, message (scrubbed), stack frames and release.
// Names, e-mails, UPI handles, account/phone numbers, amounts, invite tokens, guest-link tokens and receipt
// capability URLs must never leave the device.

const EMAIL = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
// A money-looking value: currency symbol/code next to digits, or digits with a 2-decimal tail.
const AMOUNT = /(?:[$€£¥₹]\s?\d[\d,]*(?:\.\d+)?|\b(?:USD|EUR|GBP|INR|CAD|AUD|JPY)\s?\d[\d,]*(?:\.\d+)?|\b\d[\d,]*\.\d{2}\b(?:\s?(?:USD|EUR|GBP|INR|CAD|AUD|JPY))?)/g;
// Six or more digits in a row (single spaces allowed, as on a card number) that are not part of an amount:
// account, card, phone, UTR and transaction-reference numbers. Also used by diagnostics.ts for OCR logs.
export const LONG_NUMBER = /(?<![\d.,])\d(?: ?\d){5,}(?!\d|[.,]\d)/g;
// UPI handles and email addresses, including a domain without a dot (name@okhdfcbank). OCR often splits one around
// the @ ("vyapar.100000000001 @hdfcbank"), so spaces or tabs (not line breaks) may sit on either side of it.
export const HANDLE = /[\w.+-]+[ \t]*@[ \t]*[\w-]+(?:\.[\w-]+)*/g;
const URL_IN_TEXT = /\b(?:https?|file|monisplit):\/\/[^\s"'<>)]+/gi;
const SECRET_SEGMENT = /^(?:[A-Za-z0-9_-]{16,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const TOKEN_PREFIXES = new Set(['join', 'g', 'invite', 'invites', 'upload', 'receipts', 'groups', 'guest', 'r', 'i']);

/** Path only: no query, no fragment, no credentials; opaque segments and anything after a token prefix become `:token`. */
export function scrubUrl(input: string): string {
  let rest = input.trim();
  let origin = '';
  const m = /^([a-z][a-z0-9+.-]*:\/\/)(?:[^/?#@]*@)?([^/?#]*)(.*)$/i.exec(rest);
  if (m) { origin = `${m[1]}${m[2]}`; rest = m[3]; }
  rest = rest.split(/[?#]/)[0];
  const segs = rest.split('/');
  let afterPrefix = false;
  const out = segs.map((s, i) => {
    if (i === 0 || s === '') return s;
    if (afterPrefix || SECRET_SEGMENT.test(s)) return ':token';
    afterPrefix = TOKEN_PREFIXES.has(s.toLowerCase());
    return s;
  });
  return origin + out.join('/');
}

/** Free text (error messages, frame paths): e-mails, URLs and amounts removed, long opaque strings masked. */
export function scrubText(input: string): string {
  return input
    .replace(URL_IN_TEXT, (u) => scrubUrl(u))
    .replace(EMAIL, '[email]')
    .replace(HANDLE, '[handle]')
    .replace(AMOUNT, '[amount]')
    .replace(LONG_NUMBER, '[number]')
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, '[token]');
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null;

/** Sentry `beforeSend` for every platform. Returns a copy that keeps only what is needed to group and read a crash. */
export function scrubEvent<T>(event: T): T {
  if (!isObj(event)) return event;
  const e = event as Obj;
  const out: Obj = {};
  for (const k of ['event_id', 'timestamp', 'platform', 'level', 'release', 'dist', 'environment', 'sdk', 'fingerprint', 'type'] as const) {
    if (k in e) out[k] = e[k];
  }
  if (typeof e.message === 'string') out.message = scrubText(e.message);
  if (typeof e.transaction === 'string') out.transaction = scrubUrl(e.transaction);
  const ex = isObj(e.exception) && Array.isArray(e.exception.values) ? e.exception.values : [];
  out.exception = {
    values: ex.filter(isObj).map((v) => ({
      type: v.type,
      value: typeof v.value === 'string' ? scrubText(v.value) : undefined,
      mechanism: v.mechanism,
      stacktrace: isObj(v.stacktrace) && Array.isArray(v.stacktrace.frames)
        ? { frames: v.stacktrace.frames.filter(isObj).map((f) => ({
            function: f.function, lineno: f.lineno, colno: f.colno, in_app: f.in_app, module: f.module, debug_id: f.debug_id,
            filename: typeof f.filename === 'string' ? scrubUrl(f.filename) : undefined,
            abs_path: typeof f.abs_path === 'string' ? scrubUrl(f.abs_path) : undefined,
          })) }
        : undefined,
    })),
  };
  // Dropped on purpose: user, request, extra, contexts (device name, locale), breadcrumbs, tags, server_name, modules.
  // `debug_meta` is kept only for symbolication.
  if (isObj(e.debug_meta)) out.debug_meta = e.debug_meta;
  return out as T;
}

/** Sentry `beforeBreadcrumb`: every breadcrumb is dropped (console, fetch, UI text and navigation all carry user data). */
export const dropBreadcrumb = (): null => null;

/** `dataCollection` for @sentry/browser and @sentry/cloudflare (v11 replaced sendDefaultPii; its defaults collect headers, cookies, query strings and bodies). */
export const NO_DATA_COLLECTION = {
  userInfo: false, cookies: false, httpHeaders: false, httpBodies: [] as never[], urlQueryParams: false,
  graphQL: { document: false, variables: false }, genAI: { inputs: false, outputs: false },
  databaseQueryData: false, queues: false, stackFrameVariables: false, frameContextLines: 0,
};
