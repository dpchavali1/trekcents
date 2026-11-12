import { errorMessage, tr, useLanguage } from '../../i18n/index';
// Choosing a category affects this expense; remembering it needs a separate confirmation.
import React, { useRef, useState } from 'react';
import { ConfirmSheet } from '../../components/Sheet';
import { Notice } from '../../components/ui';
import { builtInCategories, normalize, type Category, type CategoryOverride } from '../../domain/categories';
import { useAppData } from '../app/AppData';
import { PickSheet } from '../expenses/PickSheet';

export function CategoryPicker({ groupId, visible, categories, description, selectedKey, overrides, onPick, onClose, testID = 'category-sheet' }: {
  groupId: string;
  visible: boolean;
  categories?: readonly Category[];
  overrides?: readonly CategoryOverride[];
  description: string;
  selectedKey: string | null;
  onPick: (id: string) => void;
  onClose: () => void;
  testID?: string;
}) {
  useLanguage();
  const app = useAppData();
  const [remember, setRemember] = useState<{ phrase: string; categoryId: string; label: string; builtIn: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const op = useRef('');
  const options = (categories ?? builtInCategories()).filter((c) => !c.archived);
  return <>
    <PickSheet visible={visible && !remember} title={tr("Pick a category")} options={options.map((c) => ({ key: c.categoryId, label: c.isBuiltIn ? tr(c.label) : c.label }))} selectedKey={selectedKey} testID={testID}
      onPick={(categoryId) => {
        onPick(categoryId);
        const phrase = normalize(description);
        if (phrase && phrase.length <= 100 && !overrides?.some((o) => normalize(o.phrase) === phrase && o.categoryId === categoryId)) {
          op.current = app.deps.uuid();
          setProblem(null);
          setRemember({ phrase, categoryId, label: options.find((c) => c.categoryId === categoryId)!.label, builtIn: options.find((c) => c.categoryId === categoryId)!.isBuiltIn });
        }
      }} onClose={onClose} />
    {remember ? <ConfirmSheet visible testID="remember-category" title={tr("Remember this for this group?")}
      message={tr("Use {0} whenever “{1}” appears in a future description in this group? Saved expenses stay as they are.", [remember.builtIn ? tr(remember.label) : remember.label, remember.phrase])}
      confirmLabel={tr("Remember for this group")} cancelLabel={tr("Just this expense")} busy={busy} onCancel={() => setRemember(null)}
      onConfirm={async () => {
        if (!app.uid || busy) return;
        setBusy(true); setProblem(null);
        try {
          await app.repo.setCategoryOverride(app.uid, groupId, remember.phrase, { categoryId: remember.categoryId }, op.current);
          app.changed(); app.sync(); setRemember(null);
        } catch (e) { setProblem(errorMessage((e as Error).message)); }
        finally { setBusy(false); }
      }}>
      {problem ? <Notice tone="bad">{tr(problem)}</Notice> : null}
    </ConfirmSheet> : null}
  </>;
}
