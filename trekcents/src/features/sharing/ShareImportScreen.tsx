import * as Sharing from 'expo-sharing';
import { router } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, ScrollView, Switch, View } from 'react-native';
import { File, Paths } from 'expo-file-system';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Body, Button, Heading, LoadError, Notice } from '../../components/ui';
import { formatMoney, parseAmountToMinor } from '../../domain/money';
import { runOcrJob } from '../../data/ocrJob';
import { nativeReceiptFiles, prepareReceipt } from '../../data/receiptFiles';
import { debugOcrText, ocrFailureCode, ocrJobDims, reportShareEvent } from '../../data/diagnostics';
import { todayIn, isLocalDate } from '../../domain/dates';
import { GUTTER, space, useTheme, radius } from '../../theme';
import { tr, useLanguage } from '../../i18n';
import { useAppLock } from '../../security/AppLockGate';
import { useAppData, useLive } from '../app/AppData';
import { EntryCard } from '../expenses/EntryCard';
import { categoryFor, type EntryContext, type EntryState } from '../expenses/entryForm';
import { hasLeftGroup } from '../groups/membershipModel';
import { findDuplicate, type DuplicateLevel } from '../../share/duplicate';
import { merchantKey } from '../../share/merchants';
import type { AmountChoice } from '../../share/amounts';
import { builtInCategories } from '../../domain/categories';
import { withParticipantLabels } from '../../domain/participantLabels';
import { OCR_JOB_DEADLINE_MS, type OcrProgress } from '../../share/ocr';
import { candidateFromImage, parseSharedText, type SharedExpenseCandidate } from '../../share/parser';
import { isExpired } from '../../share/retention';
import { MAX_SHARED_IMAGE_BYTES, sniffImageMime, validateSharedPayloads, type ShareFailure } from '../../share/sanitize';
import {
  clearIncomingShare,
  clearShareState,
  MERCHANT_CATEGORY_PRESELECT_AT,
  MERCHANT_PRESELECT_AT,
  MERCHANT_SPLIT_PRESELECT_AT,
  readMerchantCategory,
  readMerchantGroup,
  readMerchantSplit,
  readRecentGroup,
  writeMerchantCategory,
  writeMerchantGroup,
  writeMerchantSplit,
  writeRecentGroup,
} from '../../share/state';
import { shareReadUseful } from '../../share/ocrAccept';
import { segmentTransactions } from '../../share/segment';
import { mergeLayoutRows } from '../../share/rows';
import type { ExpenseInput } from '../../data/repo';
import { isEnabled } from '../../config/features';
import { useFeatures } from '../../config/useFeatures';
import { BatchItemCard } from './BatchItemCard';
import { MultiShareList } from './MultiShareList';
import { compactCardEligible } from '../../share/batchCard';
import { ShareGroupPicker } from './ShareGroupPicker';
import { useInboxShare } from './useInboxShare';
import type { CreateFailure } from '../../data/captureDrafts';
import { candidateFromDraft, hasDetails, toCaptureCandidate } from '../inbox/draftCandidate';

type SharedInput =
  | { kind: 'text'; candidate: SharedExpenseCandidate; list: SharedExpenseCandidate[] | null }
  | { kind: 'image'; candidate: SharedExpenseCandidate; uri: string }
  | { kind: 'unsupported'; failure: ShareFailure };

// The people of an equal split among specific people, or null for "everyone" and for amount/percent/share splits.
const splitOf = (e: Pick<ExpenseInput, 'splitMode' | 'explicitParticipantIds'>) => (e.splitMode === 'EXPLICIT_EQUAL' ? e.explicitParticipantIds ?? null : null);

// A saved Inbox item being reviewed (PR 02a). The review is the normal one; what differs is the way out: Add records
// captureId -> expenseId and retires the draft, Cancel leaves it in the Inbox untouched.
export interface InboxDraftReview {
  captureId: string;
  imageUri: string | null;
  imageMime: 'image/jpeg' | 'image/png';
  source: Parameters<typeof candidateFromDraft>[0]['source'];
  candidate: Parameters<typeof candidateFromDraft>[0]['candidate'];
  onCommitted: (expenseId: string) => Promise<void>;
  onLeave: () => void;
}

export const saveFailureCopy = (reason: CreateFailure) =>
  reason === 'CAP_COUNT' ? tr("Your Inbox is full (100 items). Review or discard some, then try again.")
    : reason === 'CAP_BYTES' ? tr("Your Inbox is out of space (100 MB). Review or discard some, then try again.")
      : reason === 'DISK_FULL' ? tr("This phone is out of storage, so the item couldn't be saved. Free some space and try again.")
        : reason === 'TOO_LARGE' ? tr("This shared item is too large to use.")
          : reason === 'BAD_FILE' ? tr("That file isn't a JPEG or PNG image.")
            : tr("Couldn't save this for later. Nothing was lost; try again.");

const failureCopy = (failure: ShareFailure) =>
  failure === 'NONE' ? tr("No shared item was found.")
    : failure === 'MULTIPLE' ? tr("Share one item at a time.")
      : failure === 'TOO_LARGE' ? tr("This shared item is too large to use.")
        : failure === 'UNSAFE' ? tr("This shared item can't be used safely.")
          : tr("This type of shared item is not supported yet.");

// Raw shared content stays in memory: it is parsed here and dropped with this screen.
function readSharedInput(payloads: Sharing.SharePayload[], candidateId: string, now: number): SharedInput {
  const v = validateSharedPayloads(payloads, [Paths.cache.uri, Paths.document.uri]);
  if (!v.ok) return { kind: 'unsupported', failure: v.failure };
  if (v.kind === 'text') return { kind: 'text', candidate: parseSharedText(v.text, candidateId, now), list: isEnabled('multiTransactionScreenshot') ? segmentTransactions(v.text, candidateId, now) : null };
  return { kind: 'image', candidate: candidateFromImage(candidateId, now), uri: v.uri };
}

const confidenceOf = (c: SharedExpenseCandidate) =>
  c.rejectedReason || !c.amountMinor ? 'NONE' : c.confidence.amount;


const readingCopy = (p: OcrProgress | null) =>
  p?.phase === 'band' ? tr("Reading image… part {0} of {1}", [String(p.index), String(p.count)]) : tr("Reading image…");

export function ShareImportScreen() {
  useLanguage();
  const app = useAppData();
  const lock = useAppLock();
  const t = useTheme();
  const incoming = Sharing.useIncomingShare();
  // iOS: an item staged by the Share Extension; null/off everywhere else.
  const inbox = useInboxShare(!lock.locked);
  const startUid = useRef(app.uid);

  // A different account on this phone must never see the previous account's shared item.
  useEffect(() => {
    if (startUid.current !== app.uid) {
      clearShareState().catch(() => undefined); // best effort here: the owner-hash check still refuses the other account's item, and reset/switch retry the erase
      router.replace('/');
    }
  }, [app.uid]);

  // Re-read on every new payload (second share while open, warm start) rather than once.
  const claimed = inbox.status === 'ready' ? inbox.claimed : null;
  const payloads: Sharing.SharePayload[] = claimed ? [claimed.payload as Sharing.SharePayload] : incoming.sharedPayloads;
  const key = JSON.stringify(payloads.map((p) => [p.shareType, p.mimeType, p.value]));
  // Nothing is parsed or shown while the app lock cover is up.
  if (lock.locked) return <View style={{ flex: 1, backgroundColor: t.bg }} testID="share-locked" />;
  if (inbox.status === 'loading') {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, justifyContent: 'center' }}>
        <ActivityIndicator color={t.accent} accessibilityLabel={tr("Loading")} />
      </View>
    );
  }
  return (
    <ShareSession
      key={key}
      payloads={payloads}
      initialGroupId={claimed?.initialGroupId ?? null}
      groupUnavailable={claimed?.groupUnavailable ?? false}
      remaining={inbox.status === 'ready' ? inbox.remaining : 0}
      onFinished={claimed?.complete}
    />
  );
}

export function ShareSession({ payloads, initialGroupId, groupUnavailable, remaining, onFinished, draft, pasted }: { payloads: Sharing.SharePayload[]; initialGroupId: string | null; groupUnavailable: boolean; remaining: number; onFinished?: () => Promise<void>; draft?: InboxDraftReview; pasted?: boolean }) {
  useFeatures();
  const app = useAppData();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  // Every way out of the review ends the claimed inbox item (iOS) as well as the OS payload.
  // Navigates only after the import is recorded, so the inbox gate cannot rescan the still-pending envelope
  // and bring the same share back.
  const leaveShare = (go: () => void) => {
    if (draft || pasted) return go(); // an Inbox review or a pasted text never touches the OS share
    clearIncomingShare();
    const done = onFinished?.();
    if (done) void done.then(go, go);
    else go();
  };
  const [input] = useState<SharedInput>(() => {
    if (!draft) return readSharedInput(payloads, app.deps.uuid(), app.deps.now());
    // Image drafts are read again from the private copy (same OCR as a fresh share); a draft with no image, or whose
    // file is gone, opens on what was saved, to be completed by hand.
    if (draft.imageUri) return readSharedInput([{ shareType: 'image', mimeType: draft.imageMime, value: draft.imageUri } as Sharing.SharePayload], draft.captureId, app.deps.now());
    return { kind: 'text', candidate: candidateFromDraft(draft, app.deps.now()), list: null };
  });
  const [saving, setSaving] = useState(false);
  const [laterProblem, setLaterProblem] = useState<string | null>(null);
  const [savedLater, setSavedLater] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(initialGroupId);
  const [recentGroupId, setRecentGroupId] = useState<string | null>(null);
  const [step, setStep] = useState<'pick' | 'duplicate' | 'review' | 'quick'>('pick');
  // Several transactions found: which are ticked, which are done, and the one-at-a-time review order.
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set());
  const [added, setAdded] = useState<ReadonlySet<number>>(new Set());
  const [queue, setQueue] = useState<number[] | null>(null);
  const [qpos, setQpos] = useState(0);
  const [skipPrompt, setSkipPrompt] = useState(false);
  // In the one-at-a-time review: the compact card first (when the item is clear), then the full form on Edit or after Add & next.
  const [cardMode, setCardMode] = useState<'card' | 'edit' | 'adding'>('card');
  const [altChoice, setAltChoice] = useState<AmountChoice | null>(null);
  const [merchantGroup, setMerchantGroup] = useState<{ groupId: string; count: number } | null>(null);
  const [merchantCategory, setMerchantCategory] = useState<{ categoryId: string; count: number } | null>(null);
  const [merchantSplit, setMerchantSplit] = useState<{ groupId: string; splitIds: string[]; count: number } | null>(null);
  const [attach, setAttach] = useState(false);
  const [receipt, setReceipt] = useState<Awaited<ReturnType<typeof prepareReceipt>> | null>(null);
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [receiptProblem, setReceiptProblem] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  // OCR text is parsed into this candidate and dropped; the raw text is never kept in state.
  const [ocr, setOcr] = useState<{ status: 'idle' | 'reading' | 'done'; candidate: SharedExpenseCandidate | null; list: SharedExpenseCandidate[] | null; failed: boolean; inferred?: boolean; cancelled?: boolean; busy?: boolean }>({ status: 'idle', candidate: null, list: null, failed: false });
  const [ocrProgress, setOcrProgress] = useState<OcrProgress | null>(null);
  const receiptRef = useRef(receipt);
  useEffect(() => {
    receiptRef.current = receipt;
  }, [receipt]);
  const saved = useRef(false);
  const attachRef = useRef(attach);
  useEffect(() => {
    attachRef.current = attach;
  }, [attach]);

  const candidate = input.kind === 'unsupported' ? null : ocr.candidate ?? input.candidate;
  const sourceKind = candidate?.sourceKind;
  // A retained screenshot can hold several transactions; they are reviewed as a batch like a fresh share.
  const list = input.kind === 'unsupported' ? null : ocr.list ?? (input.kind === 'text' ? input.list : null);
  const firstAddedId = useRef<string | null>(null);

  useEffect(() => {
    if (input.kind === 'unsupported') {
      reportShareEvent('share_import_failed', { failureCode: input.failure });
      return;
    }
    reportShareEvent(input.kind === 'image' ? 'share_received_image' : 'share_received_text', { sourceKind: input.candidate.sourceKind, parserVersion: input.candidate.parserVersion });
    if (input.kind === 'text') {
      const bucket = confidenceOf(input.candidate);
      reportShareEvent(bucket === 'HIGH' ? 'share_parse_success' : 'share_parse_ambiguous', { sourceKind: input.candidate.sourceKind, parserVersion: input.candidate.parserVersion, confidenceBucket: bucket });
    }
  }, [input]);

  // The candidate lapses (spec 25), including after a long time in the background.
  useEffect(() => {
    if (!candidate || draft) return; // a draft has its own, longer, user-visible retention
    const check = () => {
      if (!isExpired(candidate, app.deps.now())) return false;
      reportShareEvent('share_candidate_expired', { sourceKind: candidate.sourceKind });
      if (!pasted) clearIncomingShare();
      void onFinished?.();
      setExpired(true);
      return true;
    };
    const timer = setTimeout(check, Math.max(0, candidate.expiresAt - app.deps.now()));
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') check(); });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [candidate, app.deps, onFinished, draft, pasted]);

  // Leaving without saving (Cancel, system back, a newer share) must not leave a copy behind.
  useEffect(
    () => () => {
      const r = receiptRef.current;
      if (r && (!saved.current || !attachRef.current)) void nativeReceiptFiles.remove(r.localUri).catch(() => undefined);
    },
    [],
  );

  useEffect(() => {
    if (app.uid) void readRecentGroup(app.uid).then(setRecentGroupId);
  }, [app.uid]);

  // Where this merchant usually goes. Only a suggestion: it reorders the picker and, once seen
  // often enough, preselects a group the user can still change.
  const merchantName = list ? undefined : candidate?.merchant;
  useEffect(() => {
    if (!app.uid || !merchantName) return;
    let live = true;
    const key = merchantKey(merchantName);
    void Promise.all([readMerchantGroup(app.uid, key), readMerchantCategory(app.uid, key)]).then(async ([g, category]) => {
      const split = g && isEnabled('merchantMemory') ? await readMerchantSplit(app.uid!, key, g.groupId) : null;
      if (live) {
        setMerchantGroup(g);
        setMerchantCategory(category);
        setMerchantSplit(split && g ? { groupId: g.groupId, ...split } : null);
      }
    });
    return () => {
      live = false;
    };
  }, [app.uid, merchantName]);

  const cards = useLive(async (a) => (a.uid ? a.groups.homeCards(a.uid) : Promise.resolve([])), []);
  const writable = useMemo(() => (cards.value ?? []).filter((c) => !c.revoked && c.role !== 'viewer'), [cards.value]);
  const rememberedGroupId =
    isEnabled('merchantMemory') &&
    merchantGroup &&
    merchantGroup.count >= MERCHANT_PRESELECT_AT &&
    writable.some((card) => card.groupId === merchantGroup.groupId)
      ? merchantGroup.groupId
      : null;
  // The group last added to, when it can still take expenses (not view-only, revoked or archived). Only a starting point.
  const lastUsedGroupId = !groupUnavailable && recentGroupId && writable.some((card) => card.groupId === recentGroupId && !card.archived) ? recentGroupId : null;
  const effectiveGroupId = selectedGroupId ?? (writable.length === 1 ? writable[0].groupId : rememberedGroupId ?? lastUsedGroupId);
  const lastUsedNote = !selectedGroupId && writable.length !== 1 && !rememberedGroupId && lastUsedGroupId && effectiveGroupId === lastUsedGroupId
    ? <Body muted small testID="share-last-used-note">{tr("Preselected: the group you used last. Tap another to change it.")}</Body>
    : null;
  const merchantNote = rememberedGroupId && !selectedGroupId && writable.length !== 1 && effectiveGroupId === rememberedGroupId
    ? <Body muted small testID="share-merchant-note">{tr("Preselected: you usually add {0} to this group. Tap another to change it.", [merchantName ?? ''])}</Body>
    : null;

  const selected = useLive(
    async (a) => {
      if (!a.uid || !effectiveGroupId) return null;
      const detail = await a.groups.groupDetail(a.uid, effectiveGroupId);
      if (!detail || detail.revoked || detail.role === 'viewer') return null;
      const [expenses, lastPayer, categoryContext] = await Promise.all([
        a.repo.listExpenses(a.uid, effectiveGroupId),
        a.groups.lastPayer(a.uid, effectiveGroupId),
        a.repo.categoryContext(a.uid, effectiveGroupId),
      ]);
      return { detail: { ...detail, participants: withParticipantLabels(detail.participants) }, expenses, lastPayer, categoryContext };
    },
    [effectiveGroupId],
  );

  // Tapping a group moves on to review once the group and the image are ready, instead of
  // leaving the person to find the button below. reviewRef is set after the duplicate check.
  const [advanceOnReady, setAdvanceOnReady] = useState(false);
  const reviewRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!advanceOnReady || !selected.value || receiptBusy || ocr.status === 'reading') return;
    reviewRef.current();
  }, [advanceOnReady, selected.value, receiptBusy, ocr.status]);

  const imageUri = input.kind === 'image' ? input.uri : null;
  // Size and magic-byte checks need direct file access. A content:// URI may not support it (the
  // metadata/open calls throw); then the re-encode is the validator, since it fails on anything that
  // doesn't decode as an image. Returns the message to show, or null when the image may be used.
  const checkSharedImage = (uri: string): string | null => {
    let head: Uint8Array | null = null;
    try {
      const shared = new File(uri);
      if (shared.exists && shared.size > MAX_SHARED_IMAGE_BYTES) {
        reportShareEvent('share_import_failed', { sourceKind: 'IMAGE', failureCode: 'IMAGE_TOO_LARGE' });
        return tr("This image is too large to use. Try a smaller screenshot or photo.");
      }
      const handle = shared.open();
      try {
        head = handle.readBytesSync(12);
      } finally {
        handle.close();
      }
    } catch {
      head = null;
    }
    // The sender's MIME type is only a claim; when readable, the first bytes must say JPEG or PNG.
    if (head && !sniffImageMime(head)) {
      reportShareEvent('share_import_failed', { sourceKind: 'IMAGE', failureCode: 'UNSUPPORTED' });
      return tr("That file isn't a JPEG or PNG image.");
    }
    return null;
  };

  // The stored receipt (compressed, kept only when attached). Reading is a separate copy, below.
  useEffect(() => {
    if (!imageUri || !attach) return;
    let live = true;
    void Promise.resolve().then(async () => {
      if (live) {
        setReceiptBusy(true);
        setReceiptProblem(null);
      }
      try {
        const problem = checkSharedImage(imageUri);
        if (problem) {
          if (live) setReceiptProblem(problem);
          return;
        }
        const prepared = await prepareReceipt(imageUri, app.deps.uuid());
        if (live) setReceipt(prepared);
        else await nativeReceiptFiles.remove(prepared.localUri).catch(() => undefined);
      } catch {
        reportShareEvent('share_import_failed', { sourceKind: 'IMAGE', failureCode: 'IMAGE_UNREADABLE' });
        if (live) setReceiptProblem(tr("Couldn't read that photo. Try another."));
      } finally {
        if (live) setReceiptBusy(false);
      }
    });
    return () => {
      live = false;
    };
  }, [app.deps, imageUri, attach]);

  // Reading uses its own full-quality, app-owned copy (runOcrJob), independent of whether the
  // image is attached; it is read once, fully on this device, then deleted.
  const ocrStarted = useRef(false);
  const mounted = useRef(true);
  // Aborted by Stop reading or by leaving the screen: no further native read or band starts.
  const ocrJob = useRef<AbortController | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      ocrJob.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (input.kind !== 'image' || !imageUri || ocrStarted.current) return;
    ocrStarted.current = true;
    const base = input.candidate;
    setOcr({ status: 'reading', candidate: null, list: null, failed: false });
    reportShareEvent('share_ocr_started', { sourceKind: 'IMAGE' });
    const multi = isEnabled('multiTransactionScreenshot');
    const useful = (text: string) => shareReadUseful(text, base.candidateId, base.createdAt, multi);
    const job = new AbortController();
    ocrJob.current = job;
    const onProgress = (p: OcrProgress) => { if (mounted.current && !job.signal.aborted) setOcrProgress(p); };
    void (async () => {
      const problem = checkSharedImage(imageUri);
      if (problem) {
        // Same message the attach path shows; with attach off nothing else would explain the failure.
        if (mounted.current) setReceiptProblem(problem);
        return { ok: false as const, reason: 'ERROR' as const };
      }
      return runOcrJob(imageUri, base.candidateId, { layoutRows: multi ? mergeLayoutRows : undefined, accept: useful, signal: job.signal, onProgress });
    })()
      .catch(() => ({ ok: false as const, reason: 'ERROR' as const }))
      .then((r) => {
        const stats = 'stats' in r ? r.stats : undefined;
        const jobDims = ocrJobDims(stats, !r.ok && r.reason === 'TIMEOUT', OCR_JOB_DEADLINE_MS);
        // Stopped by the user (the screen already says so) or by leaving: counted apart, never as an OCR failure.
        if (job.signal.aborted) {
          reportShareEvent('share_ocr_cancelled', { sourceKind: 'IMAGE', failureCode: 'OCR_CANCELLED', ...jobDims });
          return;
        }
        if (!mounted.current) return;
        if (!r.ok) {
          if (r.reason === 'EMPTY') reportShareEvent('share_ocr_empty', { sourceKind: 'IMAGE', ...jobDims });
          else reportShareEvent(r.reason === 'CANCELLED' ? 'share_ocr_cancelled' : 'share_ocr_failed', { sourceKind: 'IMAGE', failureCode: ocrFailureCode(r.reason), ...jobDims });
          setOcr({ status: 'done', candidate: null, list: null, failed: true, busy: r.reason === 'BUSY' });
          setAttach(true); // couldn't read the bill: offer to keep the image, pre-selected
          return;
        }
        debugOcrText(r.text);
        const parsed = parseSharedText(r.text, base.candidateId, base.createdAt, { sourceKind: 'IMAGE' });
        const found = multi ? segmentTransactions(r.text, base.candidateId, base.createdAt, { sourceKind: 'IMAGE' }) : null;
        const ok = !!found || !!parsed.amountText || !!parsed.descriptionSuggestion || !!parsed.rejectedReason;
        // finalTotal only for a bill: a payment screen's amount is neither a printed nor a guessed total.
        const bill = parsed.isReceipt || parsed.amountGuessed;
        reportShareEvent(ok ? 'share_ocr_success' : 'share_ocr_empty', { sourceKind: 'IMAGE', parserVersion: parsed.parserVersion, confidenceBucket: confidenceOf(parsed), ...(bill && { finalTotal: parsed.amountGuessed ? 'GUESSED' : 'PRINTED' }), ...jobDims });
        setOcr({ status: 'done', candidate: ok ? parsed : null, list: found, failed: !ok, inferred: !!r.currencyInferred });
        if (!ok) setAttach(true);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageUri]);

  const stopReading = () => {
    ocrJob.current?.abort();
    setOcr({ status: 'done', candidate: null, list: null, failed: false, cancelled: true });
    setAttach(true); // as when the read fails: nothing was read, so offer to keep the image, pre-selected
  };

  const toggleAttach = (on: boolean) => {
    setAttach(on);
    if (!on) {
      setReceiptBusy(false);
      setReceiptProblem(null);
      if (receipt) void nativeReceiptFiles.remove(receipt.localUri).catch(() => undefined);
      setReceipt(null);
    }
  };

  const cancelAndGoHome = (event: boolean) => {
    if (draft) return draft.onLeave();
    if (event) reportShareEvent('share_cancelled', { sourceKind });
    leaveShare(() => router.replace('/'));
  };

  if (expired) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, padding: GUTTER, paddingTop: insets.top + 24, gap: space.lg }}>
        <Heading level={2}>{pasted ? tr("This pasted text has expired") : tr("This shared item has expired")}</Heading>
        <Body muted>{pasted ? tr("For your privacy MoniSplit doesn't keep pasted text for long. Paste it again to continue.") : tr("For your privacy MoniSplit doesn't keep shared items for long. Share it again to continue.")}</Body>
        <Button title={tr("Back to your groups")} onPress={() => cancelAndGoHome(false)} />
      </View>
    );
  }

  if (input.kind === 'unsupported') {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, padding: GUTTER, paddingTop: insets.top + 24, gap: space.lg }}>
        <Heading level={2}>{tr("Can't use this shared item")}</Heading>
        <Body muted>{failureCopy(input.failure)}</Body>
        <Button title={tr("Back to your groups")} onPress={() => cancelAndGoHome(false)} />
      </View>
    );
  }

  if (savedLater) {
    const done = (to: '/' | '/inbox') => {
      if (!pasted) clearIncomingShare();
      router.replace(to);
    };
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, padding: GUTTER, paddingTop: insets.top + 24, gap: space.lg }} testID="share-saved-later">
        <Heading level={2}>{tr("Saved for later")}</Heading>
        <Body muted>{tr("Nothing was added to a group. Open your Inbox whenever you're ready to review it.")}</Body>
        <Button title={tr("Open Inbox")} onPress={() => done('/inbox')} testID="share-open-inbox" />
        <Button title={tr("Done")} tone="secondary" onPress={() => done('/')} testID="share-saved-done" />
      </View>
    );
  }

  const base = ocr.candidate ?? input.candidate;
  // The user may switch to another amount found in the same message; currency follows it.
  const altMinor = altChoice ? parseAmountToMinor(altChoice.amountText, altChoice.currencyCode) : null;
  const cand: SharedExpenseCandidate = altChoice
    ? { ...base, amountText: altChoice.amountText, currencyCode: altChoice.currencyCode, amountMinor: altMinor?.ok ? altMinor.value : undefined, currencyAssumed: altChoice.assumed, amountAlternatives: undefined, amountGuessed: undefined, confidence: { ...base.confidence, amount: altChoice.assumed ? 'LOW' : 'MEDIUM' } }
    : base;
  const d = selected.value;
  const detail = d?.detail;
  const group = detail?.group;
  const active = detail?.participants.filter((p) => p.isActive && !hasLeftGroup(p)) ?? [];
  const today = group ? todayIn(group.accountingTimeZone) : '';
  const linked = app.uid ? active.find((p) => p.claimedByUid === app.uid)?.participantId ?? null : null;
  const initialPayer = linked ?? (d?.lastPayer && active.some((p) => p.participantId === d.lastPayer) ? d.lastPayer : null);

  const ctx: EntryContext | null =
    d && group
      ? {
          groupId: effectiveGroupId!,
          currencyCode: group.groupCurrencyCode,
          accountingStartDate: group.accountingStartDate,
          participants: detail!.participants,
          ...d.categoryContext,
        }
      : null;

  const rememberedCategoryId =
    isEnabled('merchantMemory') &&
    merchantCategory &&
    merchantCategory.count >= MERCHANT_CATEGORY_PRESELECT_AT &&
    ctx?.categories?.some((category) => category.categoryId === merchantCategory.categoryId)
      ? merchantCategory.categoryId
      : null;

  // An equal split among specific people, remembered for this merchant in this group: only while all of them are still in the group.
  const rememberedSplitIds =
    isEnabled('merchantMemory') &&
    merchantSplit &&
    merchantSplit.groupId === effectiveGroupId &&
    merchantSplit.count >= MERCHANT_SPLIT_PRESELECT_AT &&
    merchantSplit.splitIds.every((id) => active.some((p) => p.participantId === id))
      ? merchantSplit.splitIds
      : null;

  const stateFor = (c: SharedExpenseCandidate): Partial<EntryState> | undefined =>
    ctx
      ? {
          ...(c.amountText && { amountText: c.amountText }),
          ...(c.currencyCode && c.currencyCode !== ctx.currencyCode ? { paidCurrency: c.currencyCode } : {}),
          ...(c.descriptionSuggestion ? { description: c.descriptionSuggestion } : {}),
          ...(c.transactionDate && isLocalDate(c.transactionDate) ? { expenseDate: c.transactionDate } : {}),
          ...(c.merchant && rememberedCategoryId ? { chosenCategoryId: rememberedCategoryId } : {}),
          ...(c.merchant && rememberedSplitIds ? { splitIds: [...rememberedSplitIds] } : {}),
          ...(c.merchant && (rememberedCategoryId || rememberedSplitIds)
            ? { suggested: { ...(rememberedCategoryId && { categoryId: rememberedCategoryId }), ...(rememberedSplitIds && { splitIds: [...rememberedSplitIds] }) } }
            : {}),
        }
      : undefined;
  const initialState = stateFor(cand);
  // Only what we are unsure of is flagged, so a confident read looks clean. The note goes away once the
  // field is edited (ExpenseForm compares against the value we read).
  const uncertain: { amount?: { value: string; hint: string }; description?: { value: string; hint: string } } = {};
  if (input.kind === 'image' && initialState?.amountText && (cand.confidence.amount !== 'HIGH' || ocr.inferred || !!cand.amountAlternatives)) {
    uncertain.amount = { value: initialState?.amountText, hint: tr("Read from the image. Check this amount.") };
  }
  if (input.kind === 'image' && initialState?.description && (cand.confidence.merchant === 'LOW' || cand.confidence.merchant === 'NONE')) {
    uncertain.description = { value: initialState?.description, hint: tr("Our best guess. Check this.") };
  }

  const found = d && group ? findDuplicate(cand, d.expenses, today) : null;
  const duplicate = found?.match ?? null;
  const dupLevel: DuplicateLevel | null = found?.level ?? null;

  const finishSaved = (expense: ExpenseInput) => {
    saved.current = true;
    if (draft) {
      // captureId -> expenseId first, then the Inbox state; if the app dies in between, reopening sees the mapping.
      const go = () => router.replace(effectiveGroupId ? { pathname: '/group/[id]', params: { id: effectiveGroupId } } : '/');
      void draft.onCommitted(expense.expenseId).then(go, go);
      return;
    }
    reportShareEvent('share_added_expense', {
      sourceKind: cand.sourceKind,
      parserVersion: cand.parserVersion,
      // Compared in the original currency; NA when we read no amount, so those don't count as corrections.
      amountEdited: cand.amountMinor === undefined ? 'NA' : expense.originalAmountMinor === cand.amountMinor ? 'NO' : 'YES',
    });
    if (app.uid && effectiveGroupId) {
      void writeRecentGroup(app.uid, effectiveGroupId);
      if (cand.merchant && isEnabled('merchantMemory')) {
        const key = merchantKey(cand.merchant);
        void writeMerchantGroup(app.uid, key, effectiveGroupId)
          .then(() => writeMerchantCategory(app.uid!, key, expense.categoryId))
          .then(() => writeMerchantSplit(app.uid!, key, effectiveGroupId, splitOf(expense)));
      }
    }
    leaveShare(() => {
      if (effectiveGroupId) router.replace({ pathname: '/group/[id]', params: { id: effectiveGroupId } });
      else router.replace('/');
    });
  };

  const shell = { flex: 1, backgroundColor: t.bg } as const;

  // Android direct share only (iOS goes through the extension, PR 02b). Never waits for OCR, a group or the network:
  // whatever has been read so far is stored with the image, and the rest is read again at review.
  const savedCandidate = toCaptureCandidate(cand, { inferredCurrency: ocr.inferred });
  const canSaveForLater = (Platform.OS === 'android' || !!pasted) && !onFinished && !draft && !!app.uid && !(pasted && cand.rejectedReason) && (input.kind === 'image' || hasDetails(savedCandidate));
  const saveForLater = async () => {
    if (!app.uid || saving) return;
    setSaving(true);
    setLaterProblem(null);
    try {
      const text = input.kind === 'text' ? payloads[0]?.value : undefined;
      const r = await app.captures.create({
        ownerUid: app.uid,
        source: pasted ? 'PASTE' : input.kind === 'image' ? 'SHARE_IMAGE' : 'SHARE_TEXT',
        sourceUri: input.kind === 'image' ? input.uri : undefined,
        candidate: savedCandidate,
        // What the screen shows as chosen, if this account can still write to it.
        suggestedGroupId: effectiveGroupId && writable.some((c) => c.groupId === effectiveGroupId) ? effectiveGroupId : undefined,
        dedupeKey: typeof text === 'string' ? await app.deps.sha256Hex(text) : undefined,
      });
      if (!r.ok) setLaterProblem(saveFailureCopy(r.reason));
      else {
        app.changed();
        setSavedLater(true);
      }
    } catch {
      setLaterProblem(saveFailureCopy('ERROR'));
    } finally {
      setSaving(false);
    }
  };

  // Several transactions found in one screenshot or text: pick which to add, then review them one by one.
  if (list) {
    const items = list;
    const levels = items.map((item) => (d && group ? findDuplicate(item, d.expenses, today)?.level ?? null : null));
    const endQueue = (nextAdded: ReadonlySet<number>) => {
      setQueue(null);
      setQpos(0);
      setSkipPrompt(false);
      if (draft && firstAddedId.current && nextAdded.size === items.length) {
        // Every transaction is in: now the Inbox item is done. If the app dies before this, the draft stays and
        // the already-added ones show up as duplicates when it is reopened, so nothing is lost or added twice.
        saved.current = true;
        const go = () => router.replace(effectiveGroupId ? { pathname: '/group/[id]', params: { id: effectiveGroupId } } : '/');
        void draft.onCommitted(firstAddedId.current).then(go, go);
      } else if (nextAdded.size > 0) {
        leaveShare(() => {
          if (effectiveGroupId) router.replace({ pathname: '/group/[id]', params: { id: effectiveGroupId } });
          else router.replace('/');
        });
      }
    };
    const advance = (nextAdded: ReadonlySet<number>) => {
      setSkipPrompt(false);
      setCardMode('card');
      if (queue && qpos + 1 < queue.length) setQpos(qpos + 1);
      else endQueue(nextAdded);
    };

    if (queue && d && ctx) {
      const index = queue[qpos];
      const item = items[index];
      const title = tr("Review expense {0} of {1}", [qpos + 1, queue.length]);
      const dup = findDuplicate(item, d.expenses, today)?.level ?? null;
      if (skipPrompt) {
        return (
          <View style={{ ...shell, padding: GUTTER, paddingTop: insets.top + 24, gap: space.lg }} testID="share-multi-skip">
            <Heading level={2}>{title}</Heading>
            <Button title={qpos + 1 < queue.length ? tr("Skip this one") : tr("Skip and finish")} onPress={() => advance(added)} testID="share-multi-skip-one" />
            <Button title={tr("Stop adding")} tone="secondary" onPress={() => endQueue(added)} testID="share-multi-stop" />
            <Button title={tr("Keep reviewing")} tone="quiet" onPress={() => setSkipPrompt(false)} />
          </View>
        );
      }
      if (cardMode === 'card' && isEnabled('smartParserV2') && compactCardEligible(item, ctx.currencyCode, !!initialPayer, dup)) {
        const cat = item.descriptionSuggestion ? categoryFor({ description: item.descriptionSuggestion, chosenCategoryId: null }, ctx) : null;
        const catLabel = cat ? (ctx.categories ?? builtInCategories()).find((c) => c.categoryId === cat.categoryId)?.label : undefined;
        const payerName = active.find((p) => p.participantId === initialPayer)?.displayName;
        return (
          <ScrollView style={shell} contentContainerStyle={{ padding: GUTTER, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 32 }}>
            <BatchItemCard
              title={title}
              summary={`${formatMoney(item.amountMinor ?? 0, ctx.currencyCode)} · ${item.descriptionSuggestion}`}
              detail={[catLabel, group?.name, payerName ? tr("Paid by {0}", [payerName]) : null].filter(Boolean).join(' · ')}
              last={qpos + 1 === queue.length}
              onAdd={() => setCardMode('adding')}
              onEdit={() => setCardMode('edit')}
              onSkip={() => advance(added)}
            />
          </ScrollView>
        );
      }
      return (
        <View style={shell}>
          <EntryCard
            autoSubmit={cardMode === 'adding'}
            key={`${effectiveGroupId ?? 'share'}-${index}`}
            ctx={ctx}
            payers={active}
            expenses={d.expenses}
            today={today}
            initialPayerId={initialPayer}
            initialState={stateFor(item)}
            assumedCurrency={item.currencyAssumed ? item.currencyCode : undefined}
            title={dup ? `${title} · ${dup === 'EXACT' ? tr("Very likely already in this group") : tr("May already be in this group")}` : title}
            onSaved={(expense) => {
              reportShareEvent('share_added_expense', { sourceKind: item.sourceKind, parserVersion: item.parserVersion });
              if (app.uid && effectiveGroupId) {
                void writeRecentGroup(app.uid, effectiveGroupId);
                if (item.merchant && isEnabled('merchantMemory')) {
                  const key = merchantKey(item.merchant);
                  void writeMerchantGroup(app.uid, key, effectiveGroupId)
                    .then(() => writeMerchantCategory(app.uid!, key, expense.categoryId))
                    .then(() => writeMerchantSplit(app.uid!, key, effectiveGroupId, splitOf(expense)));
                }
              }
              firstAddedId.current ??= expense.expenseId;
              const next = new Set(added).add(index);
              setAdded(next);
              setChecked((c) => new Set([...c].filter((x) => x !== index)));
              advance(next);
            }}
            onClose={() => setSkipPrompt(true)}
          />
        </View>
      );
    }

    const picked = [...checked].filter((i) => !added.has(i)).sort((x, y) => x - y);
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: t.bg }}
        contentContainerStyle={{ padding: GUTTER, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 32, gap: space.md }}
        testID="share-import"
      >
        <Heading level={1}>{tr("Add to MoniSplit")}</Heading>
        <Body muted>{tr("MoniSplit uses only the item you shared. Nothing is added to a group until you confirm it.")}</Body>
        {remaining > 0 ? <Notice tone="info">{remaining === 1 ? tr("1 more shared item is waiting.") : tr("{0} more shared items are waiting.", [remaining])}</Notice> : null}
        {groupUnavailable ? <Notice tone="warn">{tr("This group can no longer accept changes from this account.")}</Notice> : null}
        <Heading level={2}>{tr("{0} expenses found", [items.length])}</Heading>
        <Body muted>{tr("Tick the ones to add. You will review each one before it is saved.")}</Body>
        <MultiShareList
          items={items}
          checked={checked}
          added={added}
          duplicates={levels}
          onToggle={(i) => setChecked((c) => { const n = new Set(c); if (n.has(i)) n.delete(i); else n.add(i); return n; })}
        />
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title={tr("Select all")} tone="secondary" size="sm" onPress={() => setChecked(new Set(items.map((_, i) => i).filter((i) => !added.has(i))))} testID="share-multi-all" />
          <Button title={tr("Clear")} tone="quiet" size="sm" onPress={() => setChecked(new Set())} />
        </View>

        <Heading level={2}>{tr("Choose group")}</Heading>
        {cards.error ? <LoadError message={tr("Couldn't read your groups: {0}", [cards.error.message])} onRetry={cards.retry} /> : null}
        {cards.value === undefined ? <ActivityIndicator color={t.accent} accessibilityLabel={tr("Loading")} /> : null}
        {cards.value ? <ShareGroupPicker cards={cards.value} recentGroupId={recentGroupId} selectedId={effectiveGroupId} onSelect={(id) => setSelectedGroupId(id)} /> : null}
        {lastUsedNote}
        {effectiveGroupId && selected.value === undefined && !selected.error ? <ActivityIndicator color={t.accent} accessibilityLabel={tr("Loading")} /> : null}
        {selected.error ? <LoadError message={tr("Couldn't open that group. Try another.")} onRetry={selected.retry} /> : null}
        {effectiveGroupId && selected.value === null ? <Notice tone="warn">{tr("This group can no longer accept changes from this account.")}</Notice> : null}

        <Button
          title={tr("Add selected ({0})", [picked.length])}
          disabled={!d || picked.length === 0}
          onPress={() => { setQueue(picked); setQpos(0); setSkipPrompt(false); }}
          testID="share-multi-add"
        />
        <Button title={tr("Cancel")} tone="quiet" onPress={() => cancelAndGoHome(true)} />
      </ScrollView>
    );
  }

  if ((step === 'review' || step === 'quick') && d && ctx) {
    return (
      <View style={shell}>
        <EntryCard
          key={effectiveGroupId ?? 'share'}
          expenseId={draft?.captureId}
          ctx={ctx}
          payers={active}
          expenses={d.expenses}
          today={today}
          initialPayerId={initialPayer}
          initialState={initialState}
          assumedCurrency={cand.currencyAssumed ? cand.currencyCode : undefined}
          uncertain={uncertain}
          initialReceipt={attach ? receipt : null}
          autoSubmit={step === 'quick'}
          title={tr("Review shared expense")}
          onSaved={finishSaved}
          onReceiptDiscarded={(r) => void nativeReceiptFiles.remove(r.localUri).catch(() => undefined)}
          onClose={() => cancelAndGoHome(true)}
        />
      </View>
    );
  }

  if (step === 'duplicate' && duplicate && group) {
    return (
      <View style={{ ...shell, padding: GUTTER, paddingTop: insets.top + 24, gap: space.lg }} testID="share-duplicate">
        <Heading level={2}>{dupLevel === 'EXACT' ? tr("This is very likely already in {0}.", [group.name]) : tr("This may already be in {0}.", [group.name])}</Heading>
        <Body muted>
          {dupLevel === 'EXACT'
            ? tr("An expense with the same amount, date and description is already there. Adding it again is fine if it is a separate purchase.")
            : dupLevel === 'POSSIBLE'
              ? tr("An expense with the same amount was added around then. There is no description in the shared item to compare. Adding it again is fine if it is a separate purchase.")
              : tr("An expense with the same amount and description was added within a day of this one. Adding it again is fine if it is a separate purchase.")}
        </Body>
        <Button
          title={tr("View existing")}
          tone="secondary"
          onPress={() => router.push({ pathname: '/group/[id]', params: { id: effectiveGroupId! } })}
          testID="share-view-existing"
        />
        <Button title={tr("Add anyway")} onPress={() => setStep('review')} testID="share-add-anyway" />
        <Button title={tr("Back")} tone="quiet" onPress={() => setStep('pick')} />
      </View>
    );
  }

  const rejectedCopy =
    cand.rejectedReason === 'OTP'
      ? tr("This looks like a verification message, not a completed expense. You can still enter the details manually.")
      : cand.rejectedReason === 'REVERSAL'
        ? tr("This looks like a reversed or refunded transaction. Review it before adding anything.")
        : cand.rejectedReason === 'REFUND'
          ? tr("This looks like a refund rather than a new expense. Review it before adding anything.")
          : cand.rejectedReason === 'FAILED'
            ? tr("This looks like a failed transaction. Review it before adding anything.")
            : cand.rejectedReason === 'INCOMING'
              ? tr("This looks like money received rather than an expense. Review it before adding anything.")
              : cand.rejectedReason === 'CARD_PAYMENT'
                ? tr("This looks like a card bill payment. Add the purchases on the card instead, not the bill payment.")
                : cand.rejectedReason === 'NON_EXPENSE'
                  ? tr("This does not look like a new expense. Review it before adding anything.")
                  : null;
  const kindCopy =
    cand.kind === 'PENDING' ? tr("This looks pending. The final amount may change, so check it before adding.")
      : cand.kind === 'CASH_WITHDRAWAL' ? tr("This looks like a cash withdrawal. Add it only if it is a shared expense.")
        : cand.kind === 'TRANSFER' ? tr("This looks like a transfer between accounts or people. Add it only if it is a shared expense.")
          : cand.kind === 'FEE' ? tr("This looks like a bank or card fee.")
            : cand.kind === 'SUBSCRIPTION' ? tr("This looks like a subscription or recurring charge.")
              : null;
  const alternatives = base.amountAlternatives ?? [];
  const category = ctx && cand.descriptionSuggestion ? categoryFor({ description: cand.descriptionSuggestion, chosenCategoryId: null }, ctx) : null;
  const categoryLabel = category && ctx ? (ctx.categories ?? builtInCategories()).find((c) => c.categoryId === category.categoryId)?.label : undefined;
  // One-tap only when everything needed is known and nothing needs a second look.
  const oneTap =
    isEnabled('smartParserV2') &&
    !!(d && ctx && group) &&
    compactCardEligible(cand, ctx!.currencyCode, !!initialPayer, duplicate ? dupLevel : null, {
      currencyInferred: !!ocr.inferred,
      altChosen: !!altChoice,
      groupSuggestionPending: !!lastUsedNote,
    }) &&
    (!attach || (!receiptBusy && !receiptProblem)) && ocr.status !== 'reading';
  // The one-tap card is its own prompt for the next step, so a group tap doesn't skip past it.
  // Kept in a ref so the advance effect always calls the latest closure. This sits after the
  // `expired` early return, so it can't be an effect.
  // eslint-disable-next-line react-hooks/refs
  reviewRef.current = () => {
    setAdvanceOnReady(false);
    if (!oneTap) setStep(duplicate ? 'duplicate' : 'review');
  };
  const unreadable = input.kind === 'text' && !rejectedCopy && !cand.amountText && !cand.descriptionSuggestion;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: t.bg }}
      contentContainerStyle={{ padding: GUTTER, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 32, gap: space.md }}
      testID="share-import"
    >
      <Heading level={1}>{tr("Add to MoniSplit")}</Heading>
      <Body muted>{tr("MoniSplit uses only the item you shared. Nothing is added to a group until you confirm it.")}</Body>
      {remaining > 0 ? <Notice tone="info">{remaining === 1 ? tr("1 more shared item is waiting.") : tr("{0} more shared items are waiting.", [remaining])}</Notice> : null}
      {groupUnavailable ? <Notice tone="warn">{tr("This group can no longer accept changes from this account.")}</Notice> : null}

      {cand.amountText || cand.descriptionSuggestion ? (
        <View style={{ gap: space.xs }}>
          {cand.amountText ? <Heading level={2}>{cand.currencyCode ? `${cand.currencyCode} ${cand.amountText}` : cand.amountText}</Heading> : null}
          {cand.descriptionSuggestion ? <Body>{cand.descriptionSuggestion}</Body> : null}
        </View>
      ) : null}

      {rejectedCopy ? <Notice tone="warn">{rejectedCopy}</Notice> : null}
      {kindCopy ? <Notice tone="info">{kindCopy}</Notice> : null}
      {cand.amountGuessed && cand.amountText ? (
        <View testID="share-possible-amount">
          <Notice tone="warn">
            {tr("Possible amount: {0}. No total that adds up was found, so check it against the bill.", [cand.currencyCode ? `${cand.currencyCode} ${cand.amountText}` : cand.amountText])}
          </Notice>
        </View>
      ) : cand.isReceipt ? <Notice tone="info">{tr("Using the receipt total. Line items are not split.")}</Notice> : null}
      {alternatives.length > 0 || altChoice ? (
        <View style={{ gap: space.sm }} testID="share-alternatives">
          <Body muted>{tr("We found more than one amount. Tap the one that was paid.")}</Body>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {[...(altChoice ? [{ amountText: base.amountText!, currencyCode: base.currencyCode!, assumed: base.currencyAssumed }] : []), ...alternatives].map((a) => (
              <Button key={`${a.currencyCode}${a.amountText}`} title={`${a.currencyCode} ${a.amountText}`} tone="secondary" onPress={() => setAltChoice(a.amountText === base.amountText && a.currencyCode === base.currencyCode ? null : a)} />
            ))}
          </View>
        </View>
      ) : null}
      {unreadable ? <Notice tone="info">{tr("We couldn't read the transaction details. You can still enter them manually.")}</Notice> : null}
      {input.kind === 'image' && (ocr.failed || ocr.cancelled) ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, minHeight: 48 }}>
          <Body style={{ flex: 1 }}>{tr("Attach shared image as receipt")}</Body>
          <Switch
            value={attach}
            onValueChange={toggleAttach}
            accessibilityLabel={tr("Attach shared image as receipt")}
            accessibilityHint={tr("The image is resized and its location data removed before it is kept.")}
            testID="share-attach"
          />
        </View>
      ) : null}
      {ocr.status === 'reading' ? (
        <Notice tone="info">
          <Body small>{readingCopy(ocrProgress)}</Body>
          <Button title={tr("Stop reading")} tone="quiet" size="sm" onPress={stopReading} testID="share-ocr-cancel" />
        </Notice>
      ) : null}
      {ocr.failed ? (
        <Notice tone="info">
          {ocr.busy
            ? tr("Another read is still finishing, so this image wasn't read. You can enter the details manually.")
            : tr("We couldn't read details from this image. You can enter them manually.")}
        </Notice>
      ) : null}
      {ocr.cancelled ? <Notice tone="info">{tr("Stopped reading. You can enter the details manually.")}</Notice> : null}
      {ocr.inferred ? <Notice tone="warn">{tr("We read the currency symbol as ₹ from the image. Check the amount before adding.")}</Notice> : null}
      {cand.currencyAssumed ? (
        <Notice tone="warn">
          {cand.currencyCode === 'USD'
            ? tr("We assumed US dollars ($). Check the currency before adding.")
            : tr("We guessed the currency. Check it before adding.")}
        </Notice>
      ) : null}
      {receiptBusy ? <Notice tone="info">{tr("Preparing the shared image…")}</Notice> : null}
      {receiptProblem ? <Notice tone="warn">{receiptProblem}</Notice> : null}

      <Heading level={2}>{tr("Choose group")}</Heading>
      {cards.error ? <LoadError message={tr("Couldn't read your groups: {0}", [cards.error.message])} onRetry={cards.retry} /> : null}
      {cards.value === undefined ? <ActivityIndicator color={t.accent} accessibilityLabel={tr("Loading")} /> : null}
      {cards.value ? (
        <ShareGroupPicker
          cards={cards.value}
          recentGroupId={isEnabled('merchantMemory') ? merchantGroup?.groupId ?? recentGroupId : recentGroupId}
          selectedId={effectiveGroupId}
          onSelect={(id) => {
            setSelectedGroupId(id);
            setStep('pick');
            setAdvanceOnReady(true);
          }}
        />
      ) : null}
      {lastUsedNote}
      {merchantNote}

      {effectiveGroupId && selected.value === undefined && !selected.error ? <ActivityIndicator color={t.accent} accessibilityLabel={tr("Loading")} /> : null}
      {selected.error ? <LoadError message={tr("Couldn't open that group. Try another.")} onRetry={selected.retry} /> : null}
      {effectiveGroupId && selected.value === null ? <Notice tone="warn">{tr("This group can no longer accept changes from this account.")}</Notice> : null}

      {oneTap && group && ctx ? (
        <View style={{ gap: space.sm, padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: t.accent }} testID="share-quick">
          <Heading level={2}>{`${formatMoney(cand.amountMinor ?? 0, ctx.currencyCode)} · ${cand.descriptionSuggestion}${categoryLabel ? ` · ${categoryLabel}` : ''} · ${group.name}`}</Heading>
          <Body muted>{tr("Nothing is added until you tap Add expense.")}</Body>
          <Button title={tr("Add expense")} onPress={() => setStep('quick')} testID="share-quick-add" />
          <Button title={tr("Edit")} tone="secondary" onPress={() => setStep('review')} testID="share-quick-edit" />
        </View>
      ) : null}
      <Button
        title={tr("Review expense")}
        tone={oneTap ? 'quiet' : undefined}
        disabled={!d || receiptBusy || ocr.status === 'reading'}
        onPress={() => setStep(duplicate ? 'duplicate' : 'review')}
        testID="share-review"
      />
      {laterProblem ? <Notice tone="bad">{laterProblem}</Notice> : null}
      {canSaveForLater ? <Button title={tr("Save for later")} tone="secondary" onPress={saveForLater} busy={saving} testID="share-save-later" /> : null}
      <Button title={tr("Cancel")} tone="quiet" onPress={() => cancelAndGoHome(true)} />
    </ScrollView>
  );
}
