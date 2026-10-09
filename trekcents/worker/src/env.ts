export interface Env {
  DB: D1Database;
  JWT_SECRET: string;
  // Previous secret kept during rotation (optional).
  JWT_SECRET_PREVIOUS?: string;
}
export const jwtSecrets = (env: Env) => [env.JWT_SECRET, ...(env.JWT_SECRET_PREVIOUS ? [env.JWT_SECRET_PREVIOUS] : [])];
