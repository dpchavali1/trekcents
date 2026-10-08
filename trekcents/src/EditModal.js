import React, { useEffect, useState } from 'react';
import { Modal, View, Text, ScrollView, TextInput, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from './theme/legacy';
import { Btn, Chip, Label, Field, Row, DateStepper } from './ui';
import BillPicker from './BillPicker';
import BillImage from './BillImage';
import { CATS, detect } from './categories';
import { parseAmt, todayStr } from './calc';
import { updateExpense, deleteExpense, saveBill, deleteBill, withTimeout } from './firebase';

export default function EditModal({ group, expense, onClose, toast }) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const e = expense;
  const [amount, setAmount] = useState('');
  const [desc, setDesc] = useState('');
  const [cat, setCat] = useState('other');
  const [manual, setManual] = useState(false);
  const [payer, setPayer] = useState(null);
  const [date, setDate] = useState(todayStr());
  const [billMode, setBillMode] = useState('keep'); // keep | replace | remove
  const [newBill, setNewBill] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!e) return;
    setAmount(String(e.amount));
    setDesc(e.desc || '');
    setCat(e.cat || 'other');
    setManual(e.catAuto === false);
    setPayer(e.payer);
    setDate(e.date || todayStr());
    setBillMode('keep');
    setNewBill(null);
    setErr('');
  }, [e && e.id]);

  if (!e) return null;
  const hadBill = !!e.hasBill;
  const showExisting = hadBill && billMode === 'keep';

  function changeDesc(v) {
    setDesc(v);
    if (!manual) setCat(detect(v));
  }

  async function save() {
    const amt = parseAmt(amount);
    if (!amt) { setErr('Enter the amount spent.'); return; }
    if (!payer) { setErr('Pick who paid.'); return; }
    setBusy(true);
    try {
      const hasBill = billMode === 'remove' ? false : billMode === 'replace' ? !!newBill : hadBill;
      const jobs = [updateExpense(group.code, e.id, { amount: amt, desc: desc.trim(), cat, catAuto: !manual, payer, date, hasBill })];
      if (billMode === 'replace' && newBill) jobs.push(saveBill(group.code, e.id, newBill.data));
      if (billMode === 'remove') jobs.push(deleteBill(group.code, e.id));
      await withTimeout(Promise.all(jobs), 12000);
      toast('Saved');
      onClose();
    } catch (x) {
      setErr('Could not save. Check your connection and try again.');
    }
    setBusy(false);
  }

  function confirmDelete() {
    Alert.alert('Delete this expense?', 'It will be removed for everyone in the group.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          try {
            await withTimeout(Promise.all([deleteExpense(group.code, e.id), e.hasBill ? deleteBill(group.code, e.id) : Promise.resolve()]), 12000);
            toast('Deleted');
            onClose();
          } catch (x) {
            setErr('Could not delete. Check your connection and try again.');
          }
        },
      },
    ]);
  }

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: t.bg }}>
        <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 8, flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ flex: 1, color: t.ink, fontSize: 20, fontWeight: '800' }}>Edit expense</Text>
          <Chip label="Close" onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: insets.bottom + 32 }} keyboardShouldPersistTaps="handled">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderBottomWidth: 2, borderBottomColor: t.line }}>
            <Text style={{ color: t.accent, fontSize: 28, fontWeight: '800' }}>{group.currency}</Text>
            <TextInput value={amount} onChangeText={setAmount} keyboardType="decimal-pad" accessibilityLabel="Amount" style={{ flex: 1, color: t.ink, fontSize: 36, fontWeight: '800', paddingVertical: 6 }} />
          </View>
          <Field value={desc} onChangeText={changeDesc} placeholder="What was it for?" maxLength={80} />
          <View>
            <Label>Who paid</Label>
            <Row>{group.members.map((m) => <Chip key={m} label={m} big tone="violet" on={payer === m} onPress={() => setPayer(m)} />)}</Row>
          </View>
          <View>
            <Label>Category</Label>
            <Row>
              {CATS.map((k) => (
                <Chip key={k.id} label={k.name} dot={t.cat[k.id]} on={cat === k.id} onPress={() => { setCat(k.id); setManual(true); }} />
              ))}
            </Row>
          </View>
          <View>
            <Label>Date</Label>
            <DateStepper value={date} onChange={setDate} />
          </View>
          <View style={{ gap: 10 }}>
            <Label>Bill</Label>
            {showExisting ? <BillImage code={group.code} id={e.id} /> : null}
            {billMode === 'remove' ? <Text style={{ color: t.ink2 }}>The bill photo will be removed when you save.</Text> : null}
            <BillPicker bill={newBill} onChange={(b) => { setNewBill(b); setBillMode(b ? 'replace' : hadBill ? 'remove' : 'keep'); }} toast={toast} />
            {showExisting ? <Chip label="Remove bill photo" onPress={() => { setBillMode('remove'); setNewBill(null); }} style={{ alignSelf: 'flex-start' }} /> : null}
          </View>
          {err ? <Text style={{ color: t.bad, fontWeight: '600' }}>{err}</Text> : null}
          <Btn title={busy ? 'Saving…' : 'Save changes'} onPress={save} disabled={busy} />
          <Btn kind="ghost" title="Delete expense" onPress={confirmDelete} style={{ borderColor: t.bad }} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
