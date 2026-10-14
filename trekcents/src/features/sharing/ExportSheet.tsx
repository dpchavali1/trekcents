import { rememberMessage, tr, useLanguage } from '../../i18n/index';
import React, { useState } from 'react';
import { Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Sheet } from '../../components/Sheet';
import { AllocationFailure } from '../../domain/allocate';
import { Body, Button, ErrorText, Notice } from '../../components/ui';
import { exportCsv, exportSummary, type ExportSnapshot } from './exportModel';
import { shareCsv } from './shareFile';

export function ExportSheet({ snapshot, onClose }: { snapshot: ExportSnapshot | null; onClose: () => void }) {
  useLanguage();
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
  return <Sheet visible={!!snapshot} title={tr("Share and export")} onClose={onClose} testID="export-sheet">
    <Notice tone={snapshot?.sample ? 'info' : 'warn'}>{coverage}</Notice>
    <Body muted>{tr("Review the summary before copying or sharing. Names and expenses are included; receipts and invite codes are excluded.")}</Body>
    {previewError ? <ErrorText>{previewError}</ErrorText> : <Body selectable testID="summary-preview">{summary}</Body>}
    <Button title={copied === summary ? tr("Copied") : tr("Copy summary for WhatsApp")} disabled={previewError !== false} busy={busy} testID="copy-summary" onPress={() => void run(async () => {
      if (!await Clipboard.setStringAsync(summary)) throw new Error('clipboard'); setCopied(summary);
    })} />
    <Button title={tr("Share summary")} disabled={previewError !== false} busy={busy} tone="secondary" onPress={() => void run(() => Share.share({ message: summary }))} />
    <Button title={snapshot?.sample ? tr("Download sample CSV") : tr("Download PARTIAL CSV")} busy={busy} tone="secondary" testID="download-csv" onPress={() => void run(() => shareCsv(exportCsv(snapshot!), snapshot!.sample))} />
    {error ? <ErrorText>{error}</ErrorText> : null}
  </Sheet>;
}
