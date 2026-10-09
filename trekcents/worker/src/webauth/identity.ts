import { commandError } from '../errors';
import type { Env } from '../env';

/** The uid for a provider identity, minting one on first sign-in. Never merges by email or name. */
export async function upsertIdentity(env: Env, provider: 'google' | 'email', subject: string, email: string | null, verified: boolean, now: number): Promise<string> {
  const row = await env.DB.prepare('SELECT uid, disabled_at FROM web_identities WHERE provider = ? AND provider_subject = ?')
    .bind(provider, subject).first<{ uid: string; disabled_at: number | null }>();
  if (row) {
    if (row.disabled_at !== null) throw commandError('unauthenticated', 'AUTH_REQUIRED', 'Sign-in required.');
    await env.DB.prepare('UPDATE web_identities SET last_login_at = ?, normalized_email = ?, email_verified = ? WHERE provider = ? AND provider_subject = ?')
      .bind(now, email, verified ? 1 : 0, provider, subject).run();
    return row.uid;
  }
  const uid = crypto.randomUUID();
  // OR IGNORE + re-read: two simultaneous first sign-ins must end up on the same uid.
  await env.DB.prepare('INSERT OR IGNORE INTO web_identities (identity_id, provider, provider_subject, uid, normalized_email, email_verified, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), provider, subject, uid, email, verified ? 1 : 0, now, now).run();
  const won = await env.DB.prepare('SELECT uid FROM web_identities WHERE provider = ? AND provider_subject = ?').bind(provider, subject).first<{ uid: string }>();
  return won!.uid;
}
