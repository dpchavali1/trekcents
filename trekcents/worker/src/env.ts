export interface Env {
  DB: D1Database;
  RECEIPTS: R2Bucket;
  JWT_SECRET: string;
  // HMAC key for receipt upload/read capability tokens (separate from the JWT secret).
  RECEIPT_SECRET: string;
  // Firebase service-account JSON for FCM pushes (optional: without it pushes are skipped).
  FCM_SERVICE_ACCOUNT?: string;
  // Previous secret kept during rotation (optional).
  JWT_SECRET_PREVIOUS?: string;
}
export const jwtSecrets = (env: Env) => [env.JWT_SECRET, ...(env.JWT_SECRET_PREVIOUS ? [env.JWT_SECRET_PREVIOUS] : [])];
