// Dev-only storage fault switch (docs/PROCESS_HARDENING_PLAN.md step 5). Device checks in docs/DEVICE_QA_CHECKLIST.md
// section 7 need storage to fail on demand ("server deletion succeeds but local erase fails"); a normal run can't
// produce that, and passing the normal path proves nothing about it. Armed from Settings > Data and sync in debug
// builds only: in a release build `__DEV__` is false, so nothing can arm or load it and every check below is a no-op.
// The armed count is saved (AsyncStorage, a counter only) and loaded at launch before the switch journal is finished, so
// "fail next 2", one failed erase, then a restart forces the launch-time retry to fail too.
import AsyncStorage from '@react-native-async-storage/async-storage';

export type Fault = 'erase';

export const faultSwitchAvailable: boolean = __DEV__;

const KEY = 'dev.faultSwitch';
const armed: Record<Fault, number> = { erase: 0 };
let saving: Promise<void> = Promise.resolve();

function save(): void {
  const value = JSON.stringify(armed);
  saving = saving.then(() => AsyncStorage.setItem(KEY, value)).catch(() => undefined);
}

export function armFault(fault: Fault, count: number): void {
  if (!faultSwitchAvailable) return;
  armed[fault] = Math.max(0, count);
  save();
}

export function armedFault(fault: Fault): number {
  return armed[fault];
}

// True when this attempt must fail; each call uses up one armed failure.
export function takeFault(fault: Fault): boolean {
  if (!faultSwitchAvailable || armed[fault] <= 0) return false;
  armed[fault] -= 1;
  save();
  return true;
}

// At launch, before anything that can erase. A missing or unreadable value means nothing is armed.
export async function loadFaults(): Promise<void> {
  if (!faultSwitchAvailable) return;
  try {
    const stored = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}') as Partial<Record<Fault, unknown>>;
    armed.erase = typeof stored.erase === 'number' ? Math.max(0, stored.erase) : 0;
  } catch { armed.erase = 0; }
}

// Resolves once every change so far is stored (tests; a kill right after arming may lose the last change).
export function faultsSaved(): Promise<void> {
  return saving;
}
