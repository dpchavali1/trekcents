-- Security dashboard aggregates recorded login denials over bounded time windows.
CREATE INDEX admin_audit_login_denied_ts ON admin_audit (ts) WHERE action = 'auth.login_denied';
