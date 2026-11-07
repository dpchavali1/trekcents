// Personal spending: this account's own share of every group, by month, category and group. One block per
// currency, since amounts in different currencies are never added together.
import React from 'react';
import { View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Card, Heading, LoadError, Notice, Skeleton } from '../../components/ui';
import { BUILT_IN_CATEGORIES } from '../../domain/categories';
import { personalSpending } from '../../domain/personalSpending';
import { locale, tr } from '../../i18n/index';
import { formatMoney } from '../../i18n/money';
import { SAMPLE_UID } from '../../data/sample';
import { useLive } from '../app/AppData';
import { plural } from '../format';
import { Bars } from './Dashboard';

const MONTHS_SHOWN = 6;
const monthLabel = (m: string) =>
  new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1, 1)).toLocaleDateString(locale(), { month: 'short', year: 'numeric', timeZone: 'UTC' });
const categoryLabel = (id: string) => {
  const built = BUILT_IN_CATEGORIES.find((c) => c.id === id);
  return built ? tr(built.label) : id;
};
const bars = (rows: { key: string; label: string; minor: number }[]) => {
  const max = Math.max(1, ...rows.map((r) => r.minor));
  return rows.map((r) => ({ ...r, fraction: r.minor / max }));
};

export function PersonalSpendingSheet({ onClose }: { onClose: () => void }) {
  const data = useLive(async (a) => (a.uid && a.uid !== SAMPLE_UID ? personalSpending(await a.groups.personalInputs(a.uid)) : null), []);
  const result = data.value;
  return (
    <Sheet visible title={tr("My spending")} onClose={onClose} testID="personal-spending">
      <Body muted>{tr("Your own share of every group, not what the groups spent in total.")}</Body>
      {data.error ? <LoadError message={tr("Couldn't read your groups: {0}", [data.error.message])} onRetry={data.retry} testID="personal-spending-error" /> : null}
      {data.value === undefined && !data.error ? <Skeleton rows={2} testID="personal-spending-loading" /> : null}
      {result && !result.currencies.length ? <Body>{tr("Nothing yet. Your share shows up here once you are in a group with expenses.")}</Body> : null}
      {result?.currencies.map((c) => {
        const money = (m: number) => formatMoney(m, c.currencyCode);
        const recent = c.byMonth.slice(-MONTHS_SHOWN);
        return (
          <Card key={c.currencyCode}>
            <View style={{ gap: 14 }}>
              <View style={{ gap: 2 }}>
                <Body muted small>{c.currencyCode}</Body>
                <Heading level={2}>{money(c.totalMinor)}</Heading>
                <Body muted small>{plural(c.byGroup.length, 'group')}</Body>
              </View>
              <Body style={{ fontWeight: '700' }}>{tr("By month")}</Body>
              <Bars rows={bars(recent.map((m) => ({ key: m.month, label: monthLabel(m.month), minor: m.minor })))} money={money} empty="" />
              <Body style={{ fontWeight: '700' }}>{tr("By category")}</Body>
              <Bars rows={bars(c.byCategory.map((x) => ({ key: x.categoryId, label: categoryLabel(x.categoryId), minor: x.minor })))} money={money} empty="" />
              <Body style={{ fontWeight: '700' }}>{tr("By group")}</Body>
              <Bars rows={bars(c.byGroup.map((x) => ({ key: x.groupId, label: x.name, minor: x.minor })))} money={money} empty="" />
            </View>
          </Card>
        );
      })}
      {result?.skipped.length ? <Notice tone="info">{tr("Left out because their numbers couldn't be read: {0}", [result.skipped.join(', ')])}</Notice> : null}
    </Sheet>
  );
}
