-- A Google "add this sign-in method" flow is bound to the account that started it (nothing else sets this).
ALTER TABLE auth_flows ADD COLUMN uid TEXT;
