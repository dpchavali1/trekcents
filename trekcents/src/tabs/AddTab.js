import React, { useEffect, useState } from 'react';
import { ScrollView, View, Text, TextInput, Pressable } from 'react-native';
import { useT } from '../theme/legacy';
import { Btn, Chip, Card, Label, Field, Row, DateStepper } from '../ui';
import BillPicker from '../BillPicker';
import { CATS, catOf, detect } from '../categories';
import { money, parseAmt, todayStr } from '../calc';
import { newExpenseId, saveExpense, saveBill, withTimeout } from '../firebase';
import { loadPayer, savePayer } from '../store';

const QUICK = ['Tea', 'Meals', 'Bus', 'Fuel', 'Room', 'Pooja'];

export default function AddTab({ group, toast }) {
  const t = useT();
  const cur = group.currency;
  const [amount, setAmount] = useState('');
  const [desc, setDesc] = useState('');
  const [payer, setPayer] = useState(null);
  const [override, setOverride] = useState(null);
  const [showCats, setShowCats] = useState(false);
  const [date, setDate] = useState(todayStr());
  const [bill, setBill] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    loadPayer(group.code).then((p) => { if (p && group.members.includes(p)) setPayer(p); });
  }, [group.code]);

  const cat = override || detect(desc);
  const c = catOf(cat);

  function pickPayer(p) {
    setPayer(p);
    setErr('');
    savePayer(group.code, p);
  }

  async function submit() {
    const amt = parseAmt(amount);
    if (!amt) { setErr('Enter the amount spent.'); return; }
    if (!payer) { setErr('Pick who paid.'); return; }
    setErr('');
    setBusy(true);
    try {
      const id = newExpenseId(group.code);
      const rec = { amount: amt, desc: desc.trim(), cat, catAuto: !override, payer, date: date || todayStr(), ts: Date.now(), hasBill: !!bill };
      const jobs = [saveExpense(group.code, id, rec)];
      if (bill) jobs.push(saveBill(group.code, id, bill.data));
      const r = await withTimeout(Promise.all(jobs), 12000);
      toast(r === 'queued' ? 'No connection yet. It saves when you are back online.' : 'Added ' + money(amt, cur) + ' · ' + c.name);
      setAmount(''); setDesc(''); setOverride(null); setShowCats(false); setBill(null); setDate(todayStr());
    } catch (e) {
      toast('Could not save. Check your connection and try again.');
    }
    setBusy(false);
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
      <Card style={{ gap: 16, padding: 18 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderBottomWidth: 2, borderBottomColor: t.line }}>
          <Text style={{ color: t.accent, fontSize: 30, fontWeight: '800' }}>{cur}</Text>
          <TextInput
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={t.ink3}
            accessibilityLabel="Amount spent"
            style={{ flex: 1, color: t.ink, fontSize: 40, fontWeight: '800', paddingVertical: 6 }}
          />
        </View>

        <View style={{ gap: 8 }}>
          <Field value={desc} onChangeText={setDesc} placeholder="What was it for? tea, bus tickets, room" maxLength={80} accessibilityLabel="What was it for" />
          <Row>
            {QUICK.map((q) => (
              <Chip key={q} label={q} onPress={() => setDesc(q)} style={{ minHeight: 32, backgroundColor: t.surface2, borderColor: t.surface2 }} />
            ))}
          </Row>
        </View>

        <View>
          <Label>Who paid</Label>
          <Row>
            {group.members.map((m) => (
              <Chip key={m} label={m} big tone="violet" on={payer === m} onPress={() => pickPayer(m)} />
            ))}
          </Row>
        </View>

        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Label>Category</Label>
            <Pressable
              onPress={() => setShowCats(!showCats)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 46, paddingHorizontal: 12, borderRadius: 12, backgroundColor: t.surface2 }}
            >
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.cat[c.id] }} />
              <Text numberOfLines={1} style={{ flex: 1, color: t.ink, fontWeight: '600' }}>{desc.trim() || override ? c.name : 'Auto-detect'}</Text>
              <Text style={{ color: t.ink3, fontSize: 12, fontWeight: '600' }}>{override ? 'you chose' : 'auto'}</Text>
            </Pressable>
          </View>
          <View style={{ flex: 1 }}>
            <Label>Date, optional</Label>
            <DateStepper value={date} onChange={setDate} />
          </View>
        </View>

        {showCats ? (
          <Row>
            <Chip label="Auto" on={!override} onPress={() => setOverride(null)} />
            {CATS.map((k) => (
              <Chip key={k.id} label={k.name} dot={t.cat[k.id]} on={override === k.id} onPress={() => setOverride(k.id)} />
            ))}
          </Row>
        ) : null}

        <View>
          <Label>Bill, optional</Label>
          <BillPicker bill={bill} onChange={setBill} toast={toast} />
        </View>

        {err ? <Text style={{ color: t.bad, fontWeight: '600' }}>{err}</Text> : null}
        <Btn title={busy ? 'Saving…' : 'Add expense'} onPress={submit} disabled={busy} style={{ minHeight: 56 }} />
      </Card>
    </ScrollView>
  );
}
