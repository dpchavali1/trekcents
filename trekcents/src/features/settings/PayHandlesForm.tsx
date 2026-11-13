import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { normalizeHandle, PAY_METHODS, payMethodLabel, payMethodOrder, type PayHandles, type PayMethod } from '../../domain/payLinks';
import { tr } from '../../i18n/index';
import { Body, Button, Field, Heading } from '../../components/ui';
import { readPayHandles, writePayHandles } from './payHandles';
import { readDefaultCurrency } from './defaultCurrency';

const PLACEHOLDER: Record<PayMethod, string> = { venmo: '@username', paypal: 'paypal.me/username', upi: 'name@bank' };

// Where the person owed money says how to be paid. Blank clears a handle; a bad one is not saved. `onSaved` gets what
// was saved (the Remind sheet uses it to go back to its preview).
export function PayHandlesForm({ onSaved }: { onSaved?: (handles: PayHandles) => void } = {}) {
  const [text, setText] = useState<Record<PayMethod, string>>({ venmo: '', paypal: '', upi: '' });
  const [bad, setBad] = useState<PayMethod[]>([]);
  const [saved, setSaved] = useState(false);
  // Ordered for the currency new groups use (UPI first for rupees, the default), so the method people use comes first.
  const [order, setOrder] = useState<PayMethod[]>(() => payMethodOrder('INR'));
  useEffect(() => {
    let live = true;
    void readDefaultCurrency().then((c) => { if (live) setOrder(payMethodOrder(c)); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  useEffect(() => {
    let live = true;
    void readPayHandles().then((h) => { if (live) setText({ venmo: h.venmo ?? '', paypal: h.paypal ?? '', upi: h.upi ?? '' }); });
    return () => { live = false; };
  }, []);
  async function save() {
    const handles: PayHandles = {};
    const invalid: PayMethod[] = [];
    for (const m of PAY_METHODS) {
      if (!text[m].trim()) continue;
      const v = normalizeHandle(m, text[m]);
      if (v) handles[m] = v; else invalid.push(m);
    }
    setBad(invalid);
    if (invalid.length) { setSaved(false); return; }
    await writePayHandles(handles);
    setText({ venmo: handles.venmo ?? '', paypal: handles.paypal ?? '', upi: handles.upi ?? '' });
    setSaved(true);
    onSaved?.(handles);
  }
  return (
    <View style={{ gap: 10 }}>
      <Heading level={3}>{tr("Get paid back")}</Heading>
      <Body muted small>{tr("Add where friends can pay you. Your reminders will include a link that opens their payment app with the amount filled in. These stay on this phone.")}</Body>
      {order.map((m) => (
        <Field
          key={m}
          label={payMethodLabel(m)}
          value={text[m]}
          onChangeText={(v) => { setText((s) => ({ ...s, [m]: v })); setSaved(false); }}
          placeholder={PLACEHOLDER[m]}
          autoCapitalize="none"
          autoCorrect={false}
          error={bad.includes(m) ? tr("That doesn't look right.") : null}
          testID={`pay-handle-${m}`}
        />
      ))}
      <Button title={saved ? tr("Saved") : tr("Save")} tone="secondary" onPress={save} testID="pay-handles-save" />
    </View>
  );
}
