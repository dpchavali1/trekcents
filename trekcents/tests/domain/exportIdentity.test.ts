// Identity isolation phase 1 item 15 (docs/IDENTITY_ISOLATION_DESIGN.md): exports carry participant IDs, and
// people who share a name get a group-scoped suffix so a reader can tell them apart.
import { participantLabels } from '../../src/domain/participantLabels';
import { CSV_HEADERS, exportCsv, exportSummary, type ExportSnapshot } from '../../src/features/sharing/exportModel';
import { day, expense, person, START } from './fixtures';

const named = (id: string, displayName: string, claimedByUid?: string) => ({ ...person(id), displayName, isActive: true, ...(claimedByUid && { claimedByUid }) });
const labels = { coverage: 'PARTIAL', asOf: 'As of', period: 'Period', total: 'Total', paid: 'Paid', share: 'Share', balance: 'Balance', transfers: 'Suggested transfers', disclaimer: 'Suggested only.' };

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

describe('15. Participant IDs and disambiguators in exports', () => {
  const people = [named('p-alex-1', 'Alex', 'uid-secret-1'), named('p-alex-2', 'alex '), named('p-bea', 'Bea')];
  const snap = (): ExportSnapshot => {
    const e = { ...expense(day(2), 900, 'p-alex-1'), groupId: 'g-goa', description: 'Hotel', categoryId: 'stay', originalCurrencyCode: 'INR', originalAmountMinor: 900, rateToGroupCurrency: '1', revision: 3 };
    return {
      detail: { groupId: 'g-goa', group: { name: 'Goa', groupCurrencyCode: 'INR', accountingStartDate: START } as never, participants: people as never },
      expenses: [{ expense: e, deleted: false, status: 'SYNCED', receipt: null }], categories: new Map(), operations: [], asOf: 0, sample: false, complete: true,
    };
  };

  test('two people named Alex get different labels; unique names are left alone', () => {
    const l = participantLabels(people);
    expect(l.get('p-alex-1')).toMatch(/^Alex · [0-9A-HJKMNP-TV-Z]{4,}$/);
    expect(l.get('p-alex-2')).toMatch(/^alex · [0-9A-HJKMNP-TV-Z]{4,}$/);
    expect(l.get('p-alex-1')!.split(' · ')[1]).not.toBe(l.get('p-alex-2')!.split(' · ')[1]);
    expect(l.get('p-bea')).toBe('Bea');
  });

  test('the suffix depends only on the participant, not on list order or who else shares the name', () => {
    const l = participantLabels(people);
    expect(participantLabels([...people].reverse())).toEqual(l);
    expect(participantLabels([...people, named('p-alex-3', 'ALEX')]).get('p-alex-1')).toBe(l.get('p-alex-1'));
  });

  test('a label never equals another participant\'s own name', () => {
    const first = participantLabels(people).get('p-alex-1')!;
    const l = participantLabels([...people, named('p-copycat', first)]);
    expect(l.get('p-alex-1')).not.toBe(first);
    expect(new Set(l.values()).size).toBe(4);
  });

  test('the CSV names the schema and group, and carries payer and split participant IDs beside the labels', () => {
    const l = participantLabels(people);
    const rows = parseCsv(exportCsv(snap()));
    expect(rows[3].slice(0, 2)).toEqual(['Export schema', '2']);
    expect(rows[4].slice(0, 2)).toEqual(['Group ID', 'g-goa']);
    const header = rows[5]; expect(header).toEqual(CSV_HEADERS);
    const row = rows[6]; const col = (h: string) => row[header.indexOf(h)];
    expect(col('Payer')).toBe(l.get('p-alex-1'));
    expect(col('Payer participant IDs')).toBe('["p-alex-1"]');
    expect(JSON.parse(col('Split participants'))).toEqual([l.get('p-alex-1'), l.get('p-alex-2'), 'Bea']);
    expect(JSON.parse(col('Split participant IDs'))).toEqual(['p-alex-1', 'p-alex-2', 'p-bea']);
    expect(col('Expense revision')).toBe('3');
  });

  test('the CSV lists every participant with ID, name, label and whether an account is linked, never the account itself', () => {
    const l = participantLabels(people);
    const csv = exportCsv(snap()); const rows = parseCsv(csv);
    const at = rows.findIndex(r => r[0] === 'Participant ID');
    expect(rows[at].slice(0, 4)).toEqual(['Participant ID', 'Name', 'Name in this file', 'Account']);
    expect(rows.slice(at + 1, at + 4).map(r => r.slice(0, 4))).toEqual([
      ['p-alex-1', 'Alex', l.get('p-alex-1'), 'Linked'],
      ['p-alex-2', 'alex ', l.get('p-alex-2'), 'Not linked'],
      ['p-bea', 'Bea', 'Bea', 'Not linked'],
    ]);
    expect(csv).not.toContain('uid-secret-1');
  });

  test('the summary tells the two Alexes apart', () => {
    const l = participantLabels(people);
    const text = exportSummary(snap(), labels);
    expect(text).toContain(`${l.get('p-alex-1')}: Paid`);
    expect(text).toContain(`${l.get('p-alex-2')}: Paid`);
    expect(text).toContain(`${l.get('p-alex-2')} → ${l.get('p-alex-1')}`);
    expect(text).not.toContain('uid-secret-1');
  });
});
