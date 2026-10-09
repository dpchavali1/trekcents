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
  const app = useAppData();
  const [remember, setRemember] = useState<{ phrase: string; categoryId: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const op = useRef('');
  const options = (categories ?? builtInCategories()).filter((c) => !c.archived);
  return <>
    <PickSheet visible={visible && !remember} title="Pick a category" options={options.map((c) => ({ key: c.categoryId, label: c.label }))} selectedKey={selectedKey} testID={testID}
      onPick={(categoryId) => {
        onPick(categoryId);
        const phrase = normalize(description);
        if (phrase && phrase.length <= 100 && !overrides?.some((o) => normalize(o.phrase) === phrase && o.categoryId === categoryId)) {
          op.current = app.deps.uuid();
          setProblem(null);
          setRemember({ phrase, categoryId, label: options.find((c) => c.categoryId === categoryId)!.label });
        }
      }} onClose={onClose} />
    {remember ? <ConfirmSheet visible testID="remember-category" title="Remember this for this trip?"
      message={`Use ${remember.label} whenever “${remember.phrase}” appears in a future description in this group? Saved expenses stay as they are.`}
      confirmLabel="Remember for this trip" cancelLabel="Just this expense" busy={busy} onCancel={() => setRemember(null)}
      onConfirm={async () => {
        if (!app.uid || busy) return;
        setBusy(true); setProblem(null);
        try {
          await app.repo.setCategoryOverride(app.uid, groupId, remember.phrase, { categoryId: remember.categoryId }, op.current);
          app.changed(); app.sync(); setRemember(null);
        } catch (e) { setProblem((e as Error).message); }
        finally { setBusy(false); }
      }}>
      {problem ? <Notice tone="bad">{problem}</Notice> : null}
    </ConfirmSheet> : null}
  </>;
}
