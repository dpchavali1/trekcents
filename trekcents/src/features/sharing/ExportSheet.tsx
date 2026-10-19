import { rememberMessage, tr, useLanguage } from '../../i18n/index';
import React, { useState } from 'react';
import { Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Sheet } from '../../components/Sheet';
import { AllocationFailure } from '../../domain/allocate';
import { Body, Button, ErrorText, Notice } from '../../components/ui';
import { exportCsv, exportSummary, settlementShareText, type ExportSnapshot } from './exportModel';
import { shareCsv } from './shareFile';
import { apiBaseUrl } from '../../data/cloud';
import { cloudErrorMessage } from '../../data/session';
import { useAppData } from '../app/AppData';
import { guestLinkUrl } from '../groups/GuestLinkSheet';

const GUEST_LINK_DAYS = 30;

// `guestGroupId` is set only when the sender may make view-only links; sharing then makes a fresh link, since a
// link's token cannot be shown again after it is created.
export function ExportSheet({ snapshot, onClose, guestGroupId }: { snapshot: ExportSnapshot | null; onClose: () => void; guestGroupId?: string }) {
  useLanguage();
  const app = useAppData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const coverage = snapshot?.sample ? tr("Local sample data") : tr("PARTIAL: cached data only. Expenses from other phones may be missing. Includes pending changes.");
  let summary = ''; let previewError: string | false = false;
  if (snapshot) {
    try { summary = exportSummary(snapshot, { coverage, asOf: tr("As of"), period: tr("Period"), total: tr("Total"), paid: tr("Paid"), share: tr("Share"), balance: tr("Balance"), transfers: tr("Suggested transfers"), disclaimer: tr("Suggested only; no payment sent.") }); }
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
  async function shareSettlement(withLink: boolean) {
    let link: string | null = null;
    if (withLink && guestGroupId) {
      const r = await app.actions.createGuestLink(guestGroupId, GUEST_LINK_DAYS);
      if (!r.ok) { setError(cloudErrorMessage(r.code)); return; }
      link = guestLinkUrl(r.value.token, apiBaseUrl());
      if (!link) { setError(cloudErrorMessage('INVALID_ARGUMENT')); return; }
    }
    await Share.share({ message: settlementShareText(snapshot!, {
      heading: tr("Settle up: {0}"), total: tr("Total"), paidSuffix: tr("paid {0}"), toSettle: tr("To settle"), allSettled: tr("All settled up"), viewLink: tr("View balances") }, link) });
  }
  return <Sheet visible={!!snapshot} title={tr("Share and export")} onClose={onClose} testID="export-sheet">
    <Notice tone={snapshot?.sample ? 'info' : 'warn'}>{coverage}</Notice>
    <Body muted>{tr("Review the summary before copying or sharing. Names and expenses are included; receipts and invite codes are excluded.")}</Body>
    {previewError ? <ErrorText>{previewError}</ErrorText> : <Body selectable testID="summary-preview">{summary}</Body>}
    <Button title={copied === summary ? tr("Copied") : tr("Copy summary for WhatsApp")} disabled={previewError !== false} busy={busy} testID="copy-summary" onPress={() => void run(async () => {
      if (!await Clipboard.setStringAsync(summary)) throw new Error('clipboard'); setCopied(summary);
    })} />
    <Button title={tr("Share settlement message")} disabled={previewError !== false} busy={busy} testID="share-settlement" onPress={() => void run(() => shareSettlement(false))} />
    {guestGroupId ? <Button title={tr("Share with view-only link")} disabled={previewError !== false} busy={busy} tone="secondary" testID="share-settlement-link" onPress={() => void run(() => shareSettlement(true))} /> : null}
    <Button title={tr("Share summary")} disabled={previewError !== false} busy={busy} tone="secondary" onPress={() => void run(() => Share.share({ message: summary }))} />
    <Button title={snapshot?.sample ? tr("Download sample CSV") : tr("Download PARTIAL CSV")} busy={busy} tone="secondary" testID="download-csv" onPress={() => void run(() => shareCsv(exportCsv(snapshot!), snapshot!.sample))} />
    {error ? <ErrorText>{error}</ErrorText> : null}
  </Sheet>;
}
