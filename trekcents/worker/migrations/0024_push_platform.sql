-- iOS push (docs/IOS_PUSH_PLAN.md): which provider delivers each token, and for APNs which host.
ALTER TABLE push_tokens ADD COLUMN platform TEXT NOT NULL DEFAULT 'fcm'; -- 'fcm' | 'apns'
ALTER TABLE push_tokens ADD COLUMN apns_env TEXT; -- 'sandbox' | 'production'; NULL for fcm
-- Rows registered by iOS builds before this change are bare APNs tokens (pure hex, 64+ chars) stored as fcm. FCM
-- tokens contain ':' and never look like that. Relabel them rather than drop them: App Store/TestFlight tokens are
-- production, and a sandbox one is corrected by the sender's env retry (worker/src/apns.ts).
UPDATE push_tokens SET platform = 'apns', apns_env = 'production'
  WHERE length(token) >= 64 AND token NOT GLOB '*[^0-9a-fA-F]*';
