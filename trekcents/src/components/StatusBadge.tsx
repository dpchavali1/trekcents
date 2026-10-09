import { tr } from '../i18n/index';
// Sync state as text plus a symbol, never colour alone (spec 2.1, 2.5).
import React from 'react';
import { Text, View } from 'react-native';
import type { UserSyncStatus } from '../data/outbox';
import { type as fontSize, useTheme } from '../theme';

const LABEL: Record<UserSyncStatus, { glyph: string; text: string }> = {
  WAITING: { glyph: '↑', text: tr("Saved on phone") },
  SYNCING: { glyph: '↻', text: tr("Syncing") },
  SYNCED: { glyph: '✓', text: tr("Synced") },
  NEEDS_ATTENTION: { glyph: '!', text: tr("Needs attention") },
};

export function statusText(status: UserSyncStatus): string {
  return tr(LABEL[status].text);
}

export function StatusBadge({ status, count, testID }: { status: UserSyncStatus; count?: number; testID?: string }) {
  const t = useTheme();
  const [fg, bg] = {
    WAITING: [t.warn, t.warnBg],
    SYNCING: [t.violet, t.violetSoft],
    SYNCED: [t.good, t.goodBg],
    NEEDS_ATTENTION: [t.bad, t.badBg],
  }[status];
  const { glyph, text } = LABEL[status];
  const label = count && status !== 'SYNCED' ? `${count} ${status === 'NEEDS_ATTENTION' ? tr("need attention") : tr("waiting to upload")}` : tr(text);
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={label}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start' }}
    >
      <Text style={{ color: fg, fontSize: fontSize.small, fontWeight: '800' }}>{glyph}</Text>
      <Text style={{ color: fg, fontSize: fontSize.small, fontWeight: '700' }}>{label}</Text>
    </View>
  );
}

// One badge for a whole group: attention beats waiting beats synced.
export function groupStatus(pendingCount: number, attentionCount: number): { status: UserSyncStatus; count?: number } {
  if (attentionCount) return { status: 'NEEDS_ATTENTION', count: attentionCount };
  if (pendingCount) return { status: 'WAITING', count: pendingCount };
  return { status: 'SYNCED' };
}
