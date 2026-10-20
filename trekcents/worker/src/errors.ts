import { captureException } from '@sentry/cloudflare';
import type { CommandErrorCode, CommandErrorDetails } from '../../src/domain/commandErrors';
import { errorName, log } from './log';

// Same code names the Firebase functions used, so the client maps them unchanged.
export type Status = 'invalid-argument' | 'unauthenticated' | 'permission-denied' | 'not-found' | 'already-exists'
  | 'failed-precondition' | 'resource-exhausted' | 'aborted' | 'internal';
const HTTP: Record<Status, number> = {
  'invalid-argument': 400, unauthenticated: 401, 'permission-denied': 403, 'not-found': 404, 'already-exists': 409,
  'failed-precondition': 412, 'resource-exhausted': 429, aborted: 409, internal: 500,
};

export class AppError extends Error {
  constructor(readonly status: Status, readonly code: CommandErrorCode, message: string, readonly extra: Omit<CommandErrorDetails, 'code'> = {}) {
    super(message);
  }
  get http() { return HTTP[this.status]; }
}
export const commandError = (status: Status, code: CommandErrorCode, message: string, extra: Omit<CommandErrorDetails, 'code'> = {}) =>
  new AppError(status, code, message, extra);

export function errorResponse(e: unknown): Response {
  if (e instanceof AppError) {
    if (e.code === 'AUTH_REQUIRED') log('auth-failed', { name: e.code, status: e.http }, 'log'); // an expired session also lands here, so not an error
    return Response.json({ error: { status: e.status, message: e.message, details: { code: e.code, ...e.extra } } }, { status: e.http });
  }
  log('unhandled', { name: errorName(e) });
  captureException(e); // no-op unless SENTRY_DSN is set; AppError (expected 4xx) returned above and is never reported
  return Response.json({ error: { status: 'internal', message: 'Something went wrong.', details: {} } }, { status: 500 });
}
