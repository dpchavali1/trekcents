// One 24-hour link that joins a person already in the list as themselves (no claim for the owner to confirm), opened in
// the share sheet. Used by People (Invite under a name) and the Invite sheet (people without accounts). A new link
// revokes the one it replaces, so a person has one live link at a time.
import { Share } from 'react-native';
import { tr } from '../../i18n/index';
import { apiBaseUrl } from '../../data/cloud';
import { inviteLink } from '../../domain/joinInput';
import type { CommandErrorCode, ErrorReason } from '../../domain/commandErrors';
import type { useAppData } from '../app/AppData';

type Actions = ReturnType<typeof useAppData>['actions'];

export async function sharePersonInvite(
  actions: Actions,
  groupId: string,
  groupName: string,
  person: { participantId: string; displayName: string },
  previousInviteId: string | null,
): Promise<{ ok: true; inviteId: string } | { ok: false; code: CommandErrorCode; reason?: ErrorReason }> {
  const r = await actions.createInvite(groupId, { participantId: person.participantId, ttlHours: 24 });
  if (!r.ok) return r.reason ? { ok: false, code: r.code, reason: r.reason } : { ok: false, code: r.code };
  if (previousInviteId) await actions.revokeInvite(groupId, previousInviteId);
  void Share.share({ message: tr("Hi {0}, join “{1}” on MoniSplit as yourself (works for 24 hours): {2}", [person.displayName, groupName, inviteLink(r.value.token, apiBaseUrl())]) });
  return { ok: true, inviteId: r.value.inviteId };
}
