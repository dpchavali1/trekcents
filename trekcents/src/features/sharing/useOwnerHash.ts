// The signed-in account as the App Group knows it: SHA-256(uid + per-install salt), never the uid (PR 02b).
// undefined while it is being computed, null when signed out or off iOS.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { useEffect, useState } from 'react';
import { getShareBridge } from '../../data/shareBridge';
import { ownerHash } from '../../share/ownerBinding';
import { useAppData } from '../app/AppData';

const store = { get: (k: string) => AsyncStorage.getItem(k), set: (k: string, v: string) => AsyncStorage.setItem(k, v) };

export function useOwnerHash(): string | null | undefined {
  const app = useAppData();
  const uid = app.uid;
  const sha256Hex = app.deps.sha256Hex;
  const hasBridge = !!getShareBridge();
  const [state, setState] = useState<{ uid: string | null; hash: string | null } | null>(null);
  useEffect(() => {
    if (!hasBridge || !uid) return;
    let live = true;
    void ownerHash(uid, { sha256Hex, random: Crypto.getRandomBytes, store })
      .then((hash) => live && setState({ uid, hash }))
      .catch(() => live && setState({ uid, hash: null }));
    return () => {
      live = false;
    };
  }, [hasBridge, uid, sha256Hex]);
  if (!hasBridge || !uid) return null;
  return state && state.uid === uid ? state.hash : undefined;
}
