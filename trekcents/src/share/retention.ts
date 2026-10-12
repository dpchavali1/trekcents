// Candidate lifetime (spec 12, 25). Shared content lives in memory only on Android;
// an expired candidate is dropped, never silently turned into an expense.
import type { SharedExpenseCandidate } from './parser';

export const isExpired = (candidate: Pick<SharedExpenseCandidate, 'expiresAt'>, now: number): boolean => now >= candidate.expiresAt;
