import { errorMessage, tr, useLanguage } from '../../i18n/index';
import React, { useRef, useState } from 'react';
import { View } from 'react-native';
import { ConfirmSheet, Sheet } from '../../components/Sheet';
import { StatusBadge } from '../../components/StatusBadge';
import { Body, Button, Field, Notice } from '../../components/ui';
import type { CategorySettingView, ExpenseView } from '../../data/repo';
import { builtInCategories, MAX_CUSTOM_CATEGORIES } from '../../domain/categories';
import type { CategoryDoc, CategoryOverrideDoc } from '../../domain/schema';
import { useAppData } from '../app/AppData';
import { space } from '../../theme';

export function ManageCategoriesSheet({ visible, groupId, settings, expenses, readOnly, onClose }: {
  visible: boolean; groupId: string; settings: readonly CategorySettingView[]; expenses: readonly ExpenseView[]; readOnly: boolean; onClose: () => void;
}) {
  useLanguage();
  const app = useAppData();
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'archive' | 'clear' | 'discard'; view: CategorySettingView } | null>(null);
  const opId = useRef('');
  const createId = useRef('');
  const custom = settings.filter((v) => v.type === 'category').sort((a, b) => (a.doc as CategoryDoc).label.localeCompare((b.doc as CategoryDoc).label));
  const overrides = settings.filter((v) => v.type === 'categoryOverride' && (!(v.doc as CategoryOverrideDoc).cleared || v.status !== 'SYNCED'));
  async function run(work: () => Promise<unknown>, done?: () => void) {
    if (busy || !app.uid) return;
    setBusy(true); setProblem(null);
    try { await work(); app.changed(); app.sync(); done?.(); }
    catch (e) { setProblem(errorMessage((e as Error).message)); }
    finally { setBusy(false); }
  }
  function attention(v: CategorySettingView) {
    return v.attentionOperationId ? <Notice tone="bad">
      <Body small>{v.reason ? errorMessage(v.reason) : tr("This change could not sync.")}</Body>
      <Button title={tr("Try again")} tone="secondary" busy={busy} onPress={() => run(() => app.repo.retryOperation(app.uid!, v.attentionOperationId!, { rebase: true }))} />
      <Button title={tr("Discard my change")} tone="secondary" onPress={() => setConfirm({ kind: 'discard', view: v })} />
    </Notice> : null;
  }
  const doc = confirm?.view.doc;
  const cat = doc as CategoryDoc | undefined;
  const override = doc as CategoryOverrideDoc | undefined;
  const count = confirm?.kind === 'archive' ? expenses.filter((v) => v.expense.categoryId === cat?.categoryId).length : 0;
  return <>
    <Sheet visible={visible && !confirm} title={tr("Manage categories")} testID="manage-categories" onClose={onClose}>
      <Body small muted>{tr("Category changes are saved on this phone first. Amounts and shares stay the same.")}</Body>
      {!readOnly ? <View style={{ gap: space.sm }}>
        <Field label={tr("New category name")} value={name} onChangeText={(v) => { setName(v); createId.current = ''; }} maxLength={40} testID="new-category-name" />
        <Button title={tr("Create category")} tone="secondary" busy={busy} disabled={custom.filter((v) => (v.doc as CategoryDoc).archivedAt == null).length >= MAX_CUSTOM_CATEGORIES}
          onPress={() => {
            createId.current ||= app.deps.uuid();
            // This id also deduplicates taps; one category per form submission.
            const id = createId.current;
            run(() => app.repo.addCategory(app.uid!, groupId, { categoryId: id, label: name }, id), () => { setName(''); createId.current = ''; });
          }} />
      </View> : null}
      {custom.filter((v) => (v.doc as CategoryDoc).archivedAt == null).length >= MAX_CUSTOM_CATEGORIES ? <Body small muted>{tr("All 30 custom category slots are used. Archive one to create another.")}</Body> : null}
      {custom.map((v) => {
        const c = v.doc as CategoryDoc;
        return <View key={c.categoryId} style={{ gap: space.sm, paddingVertical: space.sm }} testID={`category-${c.categoryId}`}>
          <Body>{c.label + (c.archivedAt != null ? tr(" (archived)") : '')}</Body>
          {v.status !== 'SYNCED' ? <StatusBadge status={v.status} /> : null}
          {!readOnly && c.archivedAt == null && v.status !== 'NEEDS_ATTENTION' ? rename?.id === c.categoryId ? <>
            <Field label={tr("New name for {0}", [c.label])} value={rename.name} onChangeText={(name) => setRename({ id: c.categoryId, name })} maxLength={40} testID={`category-${c.categoryId}-name`} />
            <Button title={tr("Save category name")} busy={busy} onPress={() => run(() => app.repo.updateCategory(app.uid!, groupId, { categoryId: c.categoryId, label: rename.name }, opId.current), () => setRename(null))} />
            <Button title={tr("Cancel rename")} tone="secondary" onPress={() => setRename(null)} />
          </> : <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            <Button title={tr("Rename")} tone="secondary" testID={`category-${c.categoryId}-rename`} onPress={() => { opId.current = app.deps.uuid(); setRename({ id: c.categoryId, name: c.label }); }} />
            <Button title={tr("Archive")} tone="secondary" testID={`category-${c.categoryId}-archive`} onPress={() => { opId.current = app.deps.uuid(); setConfirm({ kind: 'archive', view: v }); }} />
          </View> : null}
          {!readOnly ? attention(v) : null}
        </View>;
      })}
      <Body style={{ fontWeight: '700' }}>{tr("Remembered choices")}</Body>
      {!overrides.length ? <Body small muted>{tr("No remembered choices in this group.")}</Body> : null}
      {overrides.map((v) => {
        const o = v.doc as CategoryOverrideDoc;
        const label = builtInCategories().find((c) => c.categoryId === o.categoryId)?.label ? tr(builtInCategories().find((c) => c.categoryId === o.categoryId)!.label) : (custom.find((c) => (c.doc as CategoryDoc).categoryId === o.categoryId)?.doc as CategoryDoc | undefined)?.label ?? tr("Other");
        return <View key={o.overrideId} style={{ gap: space.sm }} testID={`override-${o.overrideId}`}>
          <Body>{`“${o.phrase}” → ${o.cleared ? tr('Cleared') : label}`}</Body>
          {v.status !== 'SYNCED' ? <StatusBadge status={v.status} /> : null}
          {!readOnly && !o.cleared ? <Button title={tr("Clear remembered choice")} tone="secondary" onPress={() => { opId.current = app.deps.uuid(); setConfirm({ kind: 'clear', view: v }); }} /> : null}
          {!readOnly ? attention(v) : null}
        </View>;
      })}
      {problem ? <Notice tone="bad">{tr(problem)}</Notice> : null}
    </Sheet>
    {confirm ? <ConfirmSheet visible testID="category-confirm" title={confirm.kind === 'archive' ? tr("Archive “{0}”?", [cat!.label]) : confirm.kind === 'clear' ? tr("Clear this remembered choice?") : tr("Discard this category change?")}
      message={confirm.kind === 'archive' ? tr("{0} saved expenses move to Other. Their amounts, payments and shares stay the same. This category disappears from new entries.", [count]) : confirm.kind === 'clear' ? tr("Future descriptions stop using the remembered choice for “{0}”. Saved expenses stay as they are.", [override!.phrase]) : tr("Your category change on this phone is discarded and the latest server version is kept. Expenses using a refused new category may need another category.")}
      confirmLabel={confirm.kind === 'archive' ? tr("Archive category") : confirm.kind === 'clear' ? tr("Clear choice") : tr("Discard my change")} busy={busy}
      onCancel={() => { setConfirm(null); setProblem(null); }}
      onConfirm={() => run(() => confirm.kind === 'archive' ? app.repo.updateCategory(app.uid!, groupId, { categoryId: cat!.categoryId, archive: true }, opId.current)
        : confirm.kind === 'clear' ? app.repo.setCategoryOverride(app.uid!, groupId, override!.phrase, { clear: true }, opId.current)
        : app.repo.useLatest(app.uid!, confirm.view.attentionOperationId!), () => setConfirm(null))}>
      {problem ? <Notice tone="bad">{tr(problem)}</Notice> : null}
    </ConfirmSheet> : null}
  </>;
}
