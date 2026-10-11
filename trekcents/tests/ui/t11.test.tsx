import { makeApp } from './testApp';
import React from 'react';
import { act, render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { Share } from 'react-native';
import { router } from 'expo-router';
import { HomeScreen } from '../../src/features/groups/HomeScreen';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { LOCAL_UID, SAMPLE_GROUP, SAMPLE_UID, ensureSampleTrip } from '../../src/data/sample';
import { syncPass } from '../../src/data/sync';
import { currentLanguage, locale, restoreLanguage, setLanguage, tr } from '../../src/i18n';
import resources from '../../src/i18n/resources.json';
import { csvCell, CSV_HEADERS, exportCsv, exportSummary, type ExportSnapshot } from '../../src/features/sharing/exportModel';
import { expenseInput } from '../data/harness';
import { shareCsv } from '../../src/features/sharing/shareFile';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('../../src/features/sharing/shareFile', () => ({ shareCsv: jest.fn(async () => undefined) }));

beforeEach(async () => { await AsyncStorage.clear(); await setLanguage('en'); jest.clearAllMocks(); });
afterEach(async () => { await act(async () => { await setLanguage('en'); }); });

const summaryLabels = { coverage: 'PARTIAL', asOf: 'As of', period: 'Period', total: 'Total', paid: 'Paid', share: 'Share', balance: 'Balance', transfers: 'Suggested transfers', disclaimer: 'Suggested only; no payment sent.' };
async function snapshot(h: Awaited<ReturnType<typeof makeApp>>, groupId = 'g1', uid = 'u1'): Promise<ExportSnapshot> {
  return { detail: (await h.app.groups.groupDetail(uid, groupId))!, expenses: await h.app.repo.listExpenses(uid, groupId),
    categories: new Map((await h.app.repo.categoryContext(uid, groupId)).categories.map(c => [c.categoryId, c.label])),
    operations: await h.app.repo.listOperations(uid), asOf: 1780000000000, sample: groupId === SAMPLE_GROUP };
}
// Parse RFC4180 without assuming a cell cannot contain comma/newline/quote.
function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let quote = false;
  for (let i = 1; i < text.length; i++) { const c = text[i];
    if (c === '"') { if (quote && text[i + 1] === '"') { cell += '"'; i++; } else quote = !quote; }
    else if (!quote && c === ',') { row.push(cell); cell = ''; }
    else if (!quote && c === '\r' && text[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += c;
  }
  return rows;
}

test('AT027 UTF8 BOM, RFC4180, exact amounts, ISO dates and partial metadata with pending edits', async () => {
  const h = await makeApp();
  await h.app.repo.addExpense('u1', { ...expenseInput('e1', 123456), description: '=SUM(1,2)\nతెలుగు "हिन्दी"' }, 'op1');
  const before = await h.app.repo.listOperations('u1');
  const csv = exportCsv(await snapshot(h));
  expect(csv.charCodeAt(0)).toBe(0xfeff);
  const rows = parseCsv(csv);
  expect(rows[0][1]).toMatch(/^PARTIAL/); expect(rows[3]).toEqual(CSV_HEADERS);
  expect(rows[4][4]).toBe('\'=SUM(1,2)\nతెలుగు "हिन्दी"');
  expect(rows[4][10]).toBe('1234.56'); expect(rows[4][12]).toBe('1234.56');
  expect(rows[4][3]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(rows[4][14]).toBe('WAITING'); expect(rows[4][15]).toBe(new Date(h.app.deps.now()).toISOString());
  expect(await h.app.repo.listOperations('u1')).toEqual(before); h.db.kill();
});

test.each(['=1+1', '+SUM(1,2)', '-1+1', '@SUM(1,2)', ' \t=HYPERLINK("x")', '\ntext', '\u0000@x'])('formula/control text is neutralized: %s', value => {
  expect(csvCell(value)).toMatch(/^"'/);
});

test('AT031 sample survives reseeding, has known balances and no real-user listeners/outbox', async () => {
  const call = jest.fn(); const h = await makeApp({ call });
  await ensureSampleTrip(h.app.repo, h.app.groups); await ensureSampleTrip(h.app.repo, h.app.groups);
  const s = await snapshot(h, SAMPLE_GROUP, SAMPLE_UID);
  expect(s.expenses).toHaveLength(4);
  expect((await h.app.repo.groupDashboard(SAMPLE_UID, SAMPLE_GROUP)).summary.totalMinor).toBe(850000);
  expect([...(await h.app.repo.groupDashboard(SAMPLE_UID, SAMPLE_GROUP)).summary.people.values()].map(p => p.shareMinor)).toEqual([250000, 250000, 250000, 100000]);
  expect(await h.app.repo.listOperations(SAMPLE_UID)).toEqual([]);
  expect(await h.app.groups.activeGroupIds('u1')).not.toContain(SAMPLE_GROUP);
  expect(await h.app.groups.groupDetail('u1', SAMPLE_GROUP)).toBeNull();
  const send = jest.fn(); await syncPass(h.db, { uid: SAMPLE_UID, send, now: h.app.deps.now, random: () => 0 });
  expect(send).not.toHaveBeenCalled(); expect(call).not.toHaveBeenCalled();
  expect(exportCsv(s)).toContain('COMPLETE LOCAL SAMPLE'); h.db.kill();
});

test('sample entry works before sign-in and makes no cloud/auth calls', async () => {
  const call = jest.fn(); const h = await makeApp({ call }); h.app.uid = null as unknown as string;
  const user = userEvent.setup(); await render(<HomeScreen />, { wrapper: h.wrapper });
  await user.press(screen.getByTestId('sample-trip'));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith({ pathname: '/group/[id]', params: { id: SAMPLE_GROUP } }));
  expect(call).not.toHaveBeenCalled(); expect(h.app.uid).toBeNull(); h.db.kill();
});

test('AT028 language changes keep draft amount, description and chosen names verbatim', async () => {
  const h = await makeApp();
  await h.app.repo.updateParticipant('u1', 'g1', { participantId: 'a', displayName: 'Other' }, 'rename');
  const user = userEvent.setup(); await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('open-entry'));
  await screen.findByTestId('entry-amount');
  await user.type(screen.getByTestId('entry-amount'), '125.75');
  await user.type(screen.getByTestId('entry-description'), 'Dinner తెలుగు हिन्दी');
  await act(async () => { await setLanguage('hi'); });
  expect(screen.getByTestId('entry-amount')).toHaveDisplayValue('125.75');
  expect(screen.getByTestId('entry-description')).toHaveDisplayValue('Dinner తెలుగు हिन्दी');
  expect(screen.getAllByText('खर्च जोड़ें').length).toBeGreaterThan(0); expect(screen.getAllByText('Other').length).toBeGreaterThan(0);
  await act(async () => { await setLanguage('te'); });
  expect(screen.getAllByText('ఖర్చు చేర్చండి').length).toBeGreaterThan(0);
  expect(screen.getByTestId('entry-description')).toHaveDisplayValue('Dinner తెలుగు हिन्दी');
  expect(screen.getAllByText('Other').length).toBeGreaterThan(0);
  await act(async () => { await setLanguage('en'); await restoreLanguage(); });
  expect(currentLanguage()).toBe('en'); expect(locale()).toBe('en-IN'); h.db.kill();
});

test('language selection persists across restoration and resources preserve placeholders', async () => {
  await setLanguage('te'); expect(await AsyncStorage.getItem('trekcents.language.v1')).toBe('te');
  await AsyncStorage.setItem('trekcents.language.v1', 'hi'); await restoreLanguage();
  expect(currentLanguage()).toBe('hi'); expect(locale()).toBe('hi-IN');
  for (const [key, translations] of Object.entries(resources)) {
    const tokens = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort();
    for (const value of Object.values(translations)) {
      expect(value).not.toMatch(/^\[(hi|te)\]/); expect(value).not.toBe(key);
      expect(tokens(value)).toEqual(tokens(key));
    }
  }
  expect(tr('Only {0}', ['Other'])).toBe('केवल Other');
});

test('preview precedes copy/share, excludes secrets and CSV never claims complete for cached groups', async () => {
  const h = await makeApp(); await h.app.repo.addExpense('u1', expenseInput('e1', 12500), 'op1');
  const user = userEvent.setup(); const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction });
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper }); await screen.findByTestId('group');
  await user.press(screen.getByTestId('group-more')); await user.press(screen.getByTestId('export-open'));
  const preview = screen.getByTestId('summary-preview').props.children;
  expect(preview).toContain('Suggested only; no payment sent.');
  expect(preview).toContain('INR 125.00'); expect(preview).toContain('PARTIAL');
  expect(preview).not.toContain('u1'); expect(preview).not.toContain('op1'); expect(preview).not.toContain('e1');
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled(); expect(share).not.toHaveBeenCalled();
  await user.press(screen.getByTestId('copy-summary')); expect(Clipboard.setStringAsync).toHaveBeenCalledWith(preview);
  await user.press(within(screen.getByTestId('export-sheet')).getByRole('button', { name: 'Share summary' }));
  expect(share).toHaveBeenCalledWith({ message: preview });
  await user.press(screen.getByTestId('download-csv')); expect(shareCsv).toHaveBeenCalledWith(expect.stringContaining('PARTIAL'), false);
  expect(await h.app.repo.pendingOperationCount('u1')).toBe(1); share.mockRestore(); h.db.kill();
});

test('summary uses exact totals and deterministic transfers without internal identities or photo data', async () => {
  const h = await makeApp(); await ensureSampleTrip(h.app.repo, h.app.groups);
  const summary = exportSummary(await snapshot(h, SAMPLE_GROUP, SAMPLE_UID), summaryLabels);
  expect(summary).toContain('Total: INR 8,500.00'); expect(summary).toContain('Bala → Divya: INR 1,000.00');
  expect(summary).not.toContain(SAMPLE_UID); expect(summary).not.toContain('sample-a'); h.db.kill();
});

test('reserved sample IDs cannot be invited or sent even if accidentally queued under a real account', async () => {
  const call = jest.fn(); const h = await makeApp({ call });
  await ensureSampleTrip(h.app.repo, h.app.groups);
  expect((await h.app.actions.createInvite(SAMPLE_GROUP)).ok).toBe(false);
  expect((await h.app.actions.receiptUrl(SAMPLE_GROUP, 'photo')).ok).toBe(false);
  await h.app.repo.addExpense('u1', { ...expenseInput('accidental', 1000), groupId: SAMPLE_GROUP }, 'accidental-op');
  const send = jest.fn(); await syncPass(h.db, { uid: 'u1', send, now: h.app.deps.now, random: () => 0 });
  expect(send).not.toHaveBeenCalled(); expect(call).not.toHaveBeenCalled(); h.db.kill();
});

test('copy failures and closing export leave the pending ledger intact', async () => {
  const h = await makeApp(); await h.app.repo.addExpense('u1', expenseInput('e1', 10000), 'op1');
  const before = await h.app.repo.listOperations('u1');
  jest.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(false);
  const user = userEvent.setup(); await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await screen.findByTestId('group'); await user.press(screen.getByTestId('group-more')); await user.press(screen.getByTestId('export-open'));
  await user.press(screen.getByTestId('copy-summary'));
  expect(await screen.findByText(/Could not share\. Your data is unchanged\. Try again\./)).toBeOnTheScreen();
  await user.press(screen.getByTestId('export-sheet-close'));
  expect(await h.app.repo.listOperations('u1')).toEqual(before); h.db.kill();
});

test('without a cloud account a group is created on this phone and read back under the local identity', async () => {
  const h = await makeApp(); // no `call`: cloud not configured
  const req = { operationId: 'o1', groupId: 'lg1', name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata',
    accountingStartDate: '2026-10-01', participants: [{ participantId: 'p1', displayName: 'Asha' }, { participantId: 'p2', displayName: 'Bala' }] };
  const r = await h.app.actions.createGroup(req);
  expect(r).toEqual({ ok: true, value: { uid: LOCAL_UID, groupId: 'lg1' } });
  const detail = await h.app.groups.groupDetail(LOCAL_UID, 'lg1');
  expect(detail?.group.name).toBe('Goa'); expect(detail?.role).toBe('owner');
  expect(await h.app.repo.listParticipants(LOCAL_UID, 'lg1')).toHaveLength(2);
  expect(await syncPass(h.db, { uid: LOCAL_UID } as never)).toEqual({ synced: 0, failed: 0, waiting: 0 });
  h.db.kill();
});
