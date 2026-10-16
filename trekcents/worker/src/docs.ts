// Row -> wire doc mappers. Same shapes as the Firestore docs the client already reads
// (src/domain/schema.ts), with Timestamps as epoch millis and absent optionals omitted.
import type { AccessDoc, GroupDoc, ParticipantDoc, Role } from '../../src/domain/schema';
import type { JoiningPolicy } from '../../src/domain/allocate';

export interface GroupRow {
  group_id: string; name: string; description: string | null; currency_code: string; currency_exponent: number;
  tz: string; start_date: string; created_at: number; created_by: string; revision: number; updated_at: number;
  updated_by: string; next_seq: number; claim_approval: number; approval_required?: number;
}
export interface ParticipantRow {
  group_id: string; participant_id: string; display_name: string; effective_from: string; joining_policy: string;
  is_active: number; claimed_by_uid: string | null; added_at: number; added_by: string; revision: number;
  updated_at: number; updated_by: string; left_date?: string | null; last_claimed_by_uid?: string | null;
}
export interface AccessRow {
  group_id: string; uid: string; role: string; linked_participant_id: string | null; joined_at: number;
  invited_by: string | null; revoked_at: number | null; revision: number; updated_at: number; updated_by: string;
  pending_participant_id: string | null; pending_proposed_by?: string | null; left_at?: number | null; removed_by?: string | null;
}

export const groupDoc = (r: GroupRow): GroupDoc => ({
  schemaVersion: 2, name: r.name, ...(r.description != null && { description: r.description }),
  groupCurrencyCode: r.currency_code, currencyExponent: r.currency_exponent, accountingTimeZone: r.tz,
  accountingStartDate: r.start_date, createdAt: r.created_at, createdByUid: r.created_by,
  revision: r.revision, updatedAt: r.updated_at, updatedByUid: r.updated_by,
});

export const participantDoc = (r: ParticipantRow): ParticipantDoc => ({
  participantId: r.participant_id, displayName: r.display_name, effectiveFromDate: r.effective_from,
  joiningPolicy: r.joining_policy as JoiningPolicy, addedAt: r.added_at, addedByUid: r.added_by, isActive: r.is_active === 1,
  ...(r.claimed_by_uid != null && { claimedByUid: r.claimed_by_uid }),
  ...(r.left_date != null && { leftDate: r.left_date }),
  revision: r.revision, updatedAt: r.updated_at, updatedByUid: r.updated_by,
});

export const accessDoc = (r: AccessRow): AccessDoc => ({
  uid: r.uid, role: r.role as Role, joinedAt: r.joined_at, ...(r.invited_by != null && { invitedByUid: r.invited_by }),
  ...(r.revoked_at != null && { revokedAt: r.revoked_at }),
  ...(r.linked_participant_id != null && { linkedParticipantId: r.linked_participant_id }),
  ...(r.pending_participant_id != null && { pendingParticipantId: r.pending_participant_id }),
  ...(r.pending_proposed_by != null && { pendingProposedBy: r.pending_proposed_by }),
  revision: r.revision, updatedAt: r.updated_at, updatedByUid: r.updated_by,
});
