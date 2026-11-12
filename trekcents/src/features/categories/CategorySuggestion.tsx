import { errorMessage, tr, useLanguage } from '../../i18n/index';
import React, { useRef, useState } from 'react';
import { View } from 'react-native';
import { Body, Button, Notice } from '../../components/ui';
import { MAX_CUSTOM_CATEGORIES, normalize, suggestCustomCategory } from '../../domain/categories';
import type { EntryContext } from '../expenses/entryForm';
import { useAppData } from '../app/AppData';
import { space } from '../../theme';

export function CategorySuggestion({ description, chosenCategoryId, ctx, onPick }: { description: string; chosenCategoryId: string | null; ctx: EntryContext; onPick: (id: string) => void }) {
  useLanguage();
  const app = useAppData();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const draft = useRef<{ label: string; categoryId: string; createOp: string; overrideOp: string; keepOp: string } | null>(null);
  const label = chosenCategoryId ? null : suggestCustomCategory(description, ctx);
  if (!label) return null;
  const full = (ctx.categories ?? []).filter((c) => !c.isBuiltIn && !c.archived).length >= MAX_CUSTOM_CATEGORIES;
  async function choose(create: boolean) {
    if (!app.uid || busy || !label) return;
    const phrase = normalize(label);
    if (!draft.current || draft.current.label !== label) draft.current = { label, categoryId: app.deps.uuid(), createOp: app.deps.uuid(), overrideOp: app.deps.uuid(), keepOp: app.deps.uuid() };
    const d = draft.current;
    setBusy(true); setProblem(null);
    try {
      if (create) {
        await app.repo.addCategory(app.uid, ctx.groupId, { categoryId: d.categoryId, label }, d.createOp);
        await app.repo.setCategoryOverride(app.uid, ctx.groupId, phrase, { categoryId: d.categoryId }, d.overrideOp);
        onPick(d.categoryId);
      } else await app.repo.setCategoryOverride(app.uid, ctx.groupId, phrase, { categoryId: null }, d.keepOp);
      app.changed(); app.sync();
    } catch (e) { setProblem(errorMessage((e as Error).message)); app.changed(); }
    finally { setBusy(false); }
  }
  return <View style={{ gap: space.sm }} testID="category-suggestion">
    <Body>{tr("New category “{0}”?", [label])}</Body>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
      <Button title={tr("Create")} tone="secondary" onPress={() => choose(true)} busy={busy} disabled={full} testID="category-create" />
      <Button title={tr("Keep in Other")} tone="secondary" onPress={() => choose(false)} busy={busy} testID="category-keep-other" />
    </View>
    {full ? <Body small muted>{tr("This group has {0} custom categories. Archive one in Manage categories to create another.", [MAX_CUSTOM_CATEGORIES])}</Body> : null}
    {problem ? <Notice tone="bad">{tr(problem)}</Notice> : null}
  </View>;
}
