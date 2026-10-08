import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  initializeFirestore, getFirestore, doc, collection, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot,
} from 'firebase/firestore';
import { firebaseConfig } from './firebaseConfig';

export const configured = !/PASTE/.test(String(firebaseConfig.apiKey) + String(firebaseConfig.projectId));

let db = null;
if (configured) {
  const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  try {
    // Long polling is more reliable than WebChannel on some phone networks.
    db = initializeFirestore(app, { experimentalForceLongPolling: true });
  } catch (e) {
    db = getFirestore(app);
  }
}

function need() {
  if (!db) throw new Error('Firebase is not set up yet. See PUBLISHING.md, step 1.');
  return db;
}

// A write waits for the server. If the phone is offline it stays queued while the app is open,
// so after this many ms we stop waiting and tell the user it will sync.
export function withTimeout(p, ms) {
  return Promise.race([
    p,
    new Promise((resolve) => setTimeout(() => resolve('queued'), ms)),
  ]);
}

export async function createGroup(g) {
  await setDoc(doc(need(), 'groups', g.code), {
    name: g.name, members: g.members, currency: g.currency, createdAt: Date.now(),
  });
}

export async function fetchGroup(code) {
  const s = await getDoc(doc(need(), 'groups', code));
  return s.exists() ? { code, ...s.data() } : null;
}

export function watchExpenses(code, onData, onError) {
  return onSnapshot(
    collection(need(), 'groups', code, 'expenses'),
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    onError,
  );
}

export function newExpenseId(code) {
  return doc(collection(need(), 'groups', code, 'expenses')).id;
}
export function saveExpense(code, id, data) {
  return setDoc(doc(need(), 'groups', code, 'expenses', id), data);
}
export function updateExpense(code, id, patch) {
  return updateDoc(doc(need(), 'groups', code, 'expenses', id), patch);
}
export function deleteExpense(code, id) {
  return deleteDoc(doc(need(), 'groups', code, 'expenses', id));
}

// Bill photos live in their own documents so the expense list stays light.
export function saveBill(code, id, dataUri) {
  return setDoc(doc(need(), 'groups', code, 'bills', id), { data: dataUri, ts: Date.now() });
}
export async function getBill(code, id) {
  const s = await getDoc(doc(need(), 'groups', code, 'bills', id));
  return s.exists() ? s.data().data : null;
}
export function deleteBill(code, id) {
  return deleteDoc(doc(need(), 'groups', code, 'bills', id));
}
