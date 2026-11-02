// Splits OCR or pasted text that lists several transactions (a banking-app screenshot) into one
// candidate per transaction. Pure and text-only: the raw lines are parsed here and never returned.
// A date header applies to the rows under it; "Today"/"Yesterday" are never turned into a date.
import { chooseAmount } from './amounts';
import { normalizeMerchant } from './merchants';
import { cleanMerchant, NOT_MERCHANT, parseSharedText, type ShareSourceKind, type SharedExpenseCandidate } from './parser';
import { looksLikeReceipt } from './receipt';

export const MAX_SEGMENTS = 20;
// Long bank histories: segment the whole OCR output, then parse each bounded block on its own.
export const MAX_SEGMENT_TEXT = 32_000;

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const WEEK = '(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*';
const TIME = '(?:\\s+(?:at\\s+)?\\d{1,2}:\\d{2}(?:\\s*[ap]\\.?m\\.?)?)?';
const DATE_LINE = new RegExp(
  `^(?:(?:today|yesterday|tomorrow|earlier|this week|last week|this month|last month)|${WEEK}|(?:${WEEK},?\\s+)?(?:${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s*\\d{4})?|\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\.?(?:,?\\s*\\d{4})?|\\d{1,2}[/.-]\\d{1,2}(?:[/.-]\\d{2,4})?|\\d{4}[-/]\\d{2}[-/]\\d{2})${TIME})$`,
  'i',
);
const STATUS_LINE = /^(?:pending|posted|completed|successful|processing|declined|failed|authori[sz]ed|in progress)\.?$/i;
const CREDIT = /\+\s*(?:[₹€£$]|rs\b|[a-z]{3}\s*\d)|\d\s*cr\b/i;
const BREAKDOWN = /^\s*(?:grand\s+)?(?:sub\s?total|total|tax|vat|gst|tip|gratuity)\b/i;
// Labels only a single payment's detail view has (PhonePe/GPay/Paytm receipt screens): the amount there
// repeats under "Debited from", which is not a second transaction.
const DETAIL_VIEW = /^(?:debited from|paid from|paid to|sent to)$|^utr\b|\btransaction id\b/i;
const AMOUNT_TOKENS = /[-+−–]?\s*(?:\b[A-Z]{3}\b\s*)?[₹€£$]\s*[0-9][0-9,.]*|\bRs\.?\s*[0-9][0-9,.]*|[0-9][0-9,.]*\s*\b(?:INR|USD|EUR|GBP|AED|SGD|CAD|AUD|JPY|KWD)\b|\b(?:INR|USD|EUR|GBP|AED|SGD|CAD|AUD|JPY|KWD)\s*[0-9][0-9,.]*/gi;

type Tag = 'amount' | 'date' | 'status' | 'text';
interface Block { lines: string[]; amountLine: string; carry: string | null }

const hasAmount = (l: string) => !!chooseAmount(l).amountText;
const tagOf = (l: string): Tag => (hasAmount(l) ? 'amount' : DATE_LINE.test(l) ? 'date' : STATUS_LINE.test(l) ? 'status' : 'text');
const inlineText = (l: string) => l.replace(AMOUNT_TOKENS, ' ').replace(/\s{2,}/g, ' ').trim();

function buildBlocks(lines: string[], now: number): Block[] {
  const tags = lines.map(tagOf);
  const firstAmount = tags.indexOf('amount');
  if (firstAmount < 0) return [];
  const header = tags.slice(0, firstAmount).includes('date');
  // Amount-first lists put the merchant under the amount; otherwise the merchant is above or beside it.
  const amountFirst = !tags.slice(0, firstAmount).includes('text') && inlineText(lines[firstAmount]).length < 2;
  // A resolvable header date is carried as a line the parser reads; "Today" or a day with no year is left empty.
  const carryOf = (l: string) => (parseSharedText(l, 'd', now).transactionDate ? l : null);

  const blocks: Block[] = [];
  let carry: string | null = null;
  let pending: string[] = [];
  let current: Block | null = null;
  lines.forEach((line, i) => {
    const tag = tags[i];
    if (tag === 'date' && header) {
      carry = carryOf(line);
      pending = [];
      current = null;
    } else if (tag === 'amount') {
      current = { lines: [...pending, line], amountLine: line, carry };
      blocks.push(current);
      pending = [];
      if (!amountFirst) current = null;
    } else if (amountFirst) {
      if (current) current.lines.push(line);
    } else if (tag === 'date' || tag === 'status') {
      const last: Block | undefined = blocks[blocks.length - 1];
      if (last && pending.length === 0) last.lines.push(line);
    } else {
      pending.push(line);
    }
  });
  return blocks;
}

function merchantFromBlock(block: Block): string | undefined {
  const candidates = block.lines.map((l) => (l === block.amountLine ? inlineText(l) : tagOf(l) === 'text' ? l : ''));
  for (const c of candidates) {
    if (!c || NOT_MERCHANT.some((r) => r.test(c))) continue;
    const v = cleanMerchant(c.replace(/#\s*\d*/g, ' '));
    if (v) return v;
  }
  return undefined;
}

export function segmentTransactions(
  raw: string,
  baseId: string,
  now: number,
  opts: { sourceKind?: ShareSourceKind } = {},
): SharedExpenseCandidate[] | null {
  const lines = raw.slice(0, MAX_SEGMENT_TEXT).split(/\r?\n/).map((l) => l.normalize('NFKC').replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (lines.length < 2 || looksLikeReceipt(lines) || lines.some((l) => DETAIL_VIEW.test(l))) return null;
  if (lines.filter((l) => hasAmount(l) && BREAKDOWN.test(l)).length > 0) return null;

  const out: SharedExpenseCandidate[] = [];
  let withMerchant = 0;
  for (const block of buildBlocks(lines, now)) {
    if (out.length >= MAX_SEGMENTS) break;
    if (CREDIT.test(block.amountLine)) continue;
    const text = [...(block.carry ? [block.carry] : []), ...block.lines].join('\n');
    const parsed = parseSharedText(text, `${baseId}-${out.length + 1}`, now, opts.sourceKind ? { sourceKind: opts.sourceKind } : {});
    if (parsed.rejectedReason || !parsed.amountText || parsed.confidence.amount === 'NONE') continue;
    let cand = parsed;
    const own = parsed.confidence.merchant === 'HIGH' ? undefined : merchantFromBlock(block);
    const name = own ? normalizeMerchant(own) : undefined;
    if (name) cand = { ...parsed, merchant: name, descriptionSuggestion: name, confidence: { ...parsed.confidence, merchant: 'MEDIUM' } };
    if (cand.merchant) withMerchant++;
    out.push(cand);
  }
  // Two amounts with no merchants are more likely one transaction's detail view than a list.
  return out.length >= 2 && withMerchant >= 2 ? out : null;
}
