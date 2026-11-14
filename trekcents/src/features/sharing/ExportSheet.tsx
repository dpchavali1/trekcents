import { errorMessage, locale, rememberMessage, tr, useLanguage } from '../../i18n/index';
import React, { useEffect, useState } from 'react';
import { Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Sheet } from '../../components/Sheet';
import { AllocationFailure } from '../../domain/allocate';
import { announce, Body, Button, ErrorText, Notice } from '../../components/ui';
import { exportCsv, exportSummary, settlementShareText, type ExportSnapshot } from './exportModel';
import { shareCsv } from './shareFile';
import { apiBaseUrl } from '../../data/cloud';
import { cloudErrorMessage } from '../../data/session';
import { useAppData } from '../app/AppData';
import { guestLinkError, guestLinkUrl } from '../groups/GuestLinkSheet';
import { liveStoredLinks, rememberGuestLink, reusableLink } from '../../data/guestLinkStore';

const GUEST_LINK_DAYS = 30;

// `guestGroupId` is set only when the sender may make view-only links (the owner); sharing then reuses a link this
// phone made (guestLinkStore) or, after a confirm step with GuestLinkSheet's warning, makes a new one. `isOwner` picks
// the wording when the group is at its link limit.
export function ExportSheet({ snapshot, onClose, guestGroupId, isOwner = false }: { snapshot: ExportSnapshot | null; onClose: () => void; guestGroupId?: string; isOwner?: boolean }) {
  useLanguage();
  const app = useAppData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [confirmLink, setConfirmLink] = useState(false);
  // Results appear without moving focus, so screen readers are told (the button title alone is not announced).
  useEffect(() => { if (error) announce(errorMessage(error)); }, [error]);
  const coverage = snapshot?.sample ? tr("Local sample data") : tr("PARTIAL: cached data only. Expenses from other phones may be missing. Includes pending changes.");
  let summary = ''; let previewError: string | false = false;
  if (snapshot) {
    try { summary = exportSummary(snapshot, { coverage, asOf: tr("As of"), period: tr("Period"), total: tr("Total"), paid: tr("Paid"), share: tr("Share"), balance: tr("Balance"), transfers: tr("Suggested payments"), disclaimer: tr("Suggested only. MoniSplit never moves money.") }); }
    catch (e) {
      previewError = e instanceof AllocationFailure && e.detail.code === 'UNSUPPORTED_SHAPE'
        ? tr("This group has an expense from a newer version of MoniSplit. Update MoniSplit to see this group's balances.")
        : tr("Some participant data is missing. The summary is unavailable until it arrives.");
    }
  }
  async function run(action: () => Promise<unknown>) {
    setBusy(true); setError(null);
    try { await action(); } catch { setError(rememberMessage("Could not share. Your data is unchanged. Try again.")); }
    finally { setBusy(false); }
  }
  // `confirmed`: the person has seen the warning, so a new link may be made.
  async function shareSettlement(withLink: boolean, confirmed = false) {
    let link: string | null = null;
    setConfirmLink(false);
    if (withLink && guestGroupId) {
      // Share again a link this phone made, while it has a week or more left, rather than use up another of the
      // group's live links on every share.
      const now = app.deps.now();
      const listed = await app.actions.listGuestLinks(guestGroupId);
      if (!listed.ok) { setError(cloudErrorMessage(listed.code, listed.reason)); return; }
      const held = app.uid ? reusableLink(await liveStoredLinks(app.uid, guestGroupId, listed.value, app.deps.now(), now), now) : null;
      if (held) link = held.url;
      else if (!confirmed) { setConfirmLink(true); return; }
      else {
        const r = await app.actions.createGuestLink(guestGroupId, GUEST_LINK_DAYS);
        if (!r.ok) { setError(guestLinkError(r.code, isOwner, r.reason)); return; }
        link = guestLinkUrl(r.value.token, apiBaseUrl());
        if (!link) { setError(tr("View-only links aren't available in this version of the app.")); return; }
        if (app.uid) await rememberGuestLink(app.uid, guestGroupId, { linkId: r.value.linkId, url: link, expiresAt: r.value.expiresAt }, app.deps.now());
      }
    }
    await Share.share({ message: settlementShareText(snapshot!, {
      heading: tr("Settle up: {0}"), total: tr("Total"), paidSuffix: tr("paid {0}"), toSettle: tr("To settle"), allSettled: tr("All settled up"), viewLink: tr("View balances") }, link) });
  }
  return <Sheet visible={!!snapshot} title={tr("Share and export")} onClose={onClose} testID="export-sheet">
    <Notice tone={snapshot?.sample ? 'info' : 'warn'}>{coverage}</Notice>
    <Body muted>{tr("Review the summary before copying or sharing. Names and expenses are included; receipts and invite codes are excluded.")}</Body>
    {previewError ? <ErrorText>{previewError}</ErrorText> : <Body selectable testID="summary-preview">{summary}</Body>}
    <Button title={copied === summary ? tr("Copied") : tr("Copy summary for WhatsApp")} disabled={previewError !== false} busy={busy} testID="copy-summary" onPress={() => void run(async () => {
      if (!await Clipboard.setStringAsync(summary)) throw new Error('clipboard'); setCopied(summary); announce(tr("Copied"));
    })} />
    <Button title={tr("Share settlement message")} disabled={previewError !== false} busy={busy} testID="share-settlement" onPress={() => void run(() => shareSettlement(false))} />
    {guestGroupId ? <Button title={tr("Share with view-only link")} disabled={previewError !== false} busy={busy} tone="secondary" testID="share-settlement-link" onPress={() => void run(() => shareSettlement(true))} /> : null}
    {guestGroupId && confirmLink ? (
      <Notice tone="warn">
        <Body small testID="share-link-confirm">{tr("Anyone with the link sees this group's full report: balances and every expense, with its description, who paid and how it was split. It works until it expires or you revoke it. Share it only with people you trust.")}</Body>
        <Body small>{tr("Works until {0}.", [new Date(app.deps.now() + GUEST_LINK_DAYS * 86_400_000).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })])}</Body>
        <Button title={tr("Make link and share")} size="sm" busy={busy} testID="share-link-confirm-yes" onPress={() => void run(() => shareSettlement(true, true))} />
        <Button title={tr("Cancel")} tone="quiet" size="sm" onPress={() => setConfirmLink(false)} />
      </Notice>
    ) : null}
    <Button title={tr("Share summary")} disabled={previewError !== false} busy={busy} tone="secondary" onPress={() => void run(() => Share.share({ message: summary }))} />
    <Button title={snapshot?.sample ? tr("Download sample CSV") : tr("Download PARTIAL CSV")} busy={busy} tone="secondary" testID="download-csv" onPress={() => void run(() => shareCsv(exportCsv(snapshot!), snapshot!.sample))} />
    {error ? <ErrorText>{error}</ErrorText> : null}
  </Sheet>;
}
