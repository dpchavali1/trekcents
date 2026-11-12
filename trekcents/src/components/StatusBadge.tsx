import { tr } from '../i18n/index';
// Sync state as text plus a symbol, never colour alone (spec 2.1, 2.5).
import React from 'react';
import { Text, View } from 'react-native';
import type { UserSyncStatus } from '../data/outbox';
import { leading, radius, type as fontSize, useTheme, weight, space } from '../theme';
import { Icon, type IconName } from './Icon';

const LABEL: Record<UserSyncStatus, { icon: IconName; text: string }> = {
  WAITING: { icon: 'upload', text: tr("Saved on phone") },
  SYNCING: { icon: 'sync', text: tr("Syncing") },
  SYNCED: { icon: 'check', text: tr("Synced") },
  NEEDS_ATTENTION: { icon: 'alert', text: tr("Needs attention") },
};

export function statusText(status: UserSyncStatus): string {
  return tr(LABEL[status].text);
}

// `detail` replaces the generic text with the specific reason ("Waiting for Asha"); tone 'waiting' shows a change that is
// fine and only waits for someone else, so it isn't painted as an error.
export function StatusBadge({ status, count, testID, detail }: {
  status: UserSyncStatus; count?: number; testID?: string; detail?: { text: string; tone: 'waiting' | 'bad' } | null;
}) {
  const t = useTheme();
  const [fg, bg] = detail?.tone === 'waiting' ? [t.warn, t.warnBg] : {
    WAITING: [t.warn, t.warnBg],
    SYNCING: [t.cyan, t.cyanSoft],
    SYNCED: [t.good, t.goodBg],
    NEEDS_ATTENTION: [t.bad, t.badBg],
  }[status];
  const { icon: base, text } = LABEL[status];
  const icon: IconName = detail?.tone === 'waiting' ? 'clock' : base;
  const label = detail ? detail.text
    : count && status !== 'SYNCED' ? `${count} ${status === 'NEEDS_ATTENTION' ? tr("need attention") : tr("waiting to upload")}` : tr(text);
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={label}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: bg, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: space.xs, alignSelf: 'flex-start' }}
    >
      <Icon name={icon} size={16} color={fg} strokeWidth={2.4} />
      <Text style={{ color: fg, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }}>{label}</Text>
    </View>
  );
}

// One badge for a whole group: attention beats waiting beats synced.
export function groupStatus(pendingCount: number, attentionCount: number): { status: UserSyncStatus; count?: number } {
  if (attentionCount) return { status: 'NEEDS_ATTENTION', count: attentionCount };
  if (pendingCount) return { status: 'WAITING', count: pendingCount };
  return { status: 'SYNCED' };
}
