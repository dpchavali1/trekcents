// A throwaway FCM service account and a fetch stub that records what would have been sent.
import { vi } from 'vitest';

export async function serviceAccount() {
  const k = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', (k as CryptoKeyPair).privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ project_id: 'demo', client_email: 'svc@demo.iam.gserviceaccount.com', private_key: pem });
}

// Every FCM message posted while the stub is active. Callers restore mocks (vi.restoreAllMocks) themselves.
export function captureFcm(): any[] {
  const sent: any[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(input).includes('oauth2')) return Response.json({ access_token: 'at', expires_in: 3600 });
    sent.push(JSON.parse(String(init?.body)).message);
    return Response.json({ name: 'ok' });
  });
  return sent;
}
