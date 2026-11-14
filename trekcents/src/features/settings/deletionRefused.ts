import type { DeletionStep } from '../../data/accountDeletion';
import { cloudErrorMessage } from '../../data/session';
import { tr } from '../../i18n/index';

// Why the account wasn't deleted, and what to do about it. Names the groups with money open when the server says.
export function deletionRefusedMessage(step: Extract<DeletionStep, { kind: 'refused' }>): string {
  if (step.code === 'BALANCE_NOT_ZERO') {
    return step.groups?.length
      ? tr("Nothing was deleted. You still owe or are owed money in: {0}. Settle up or leave those groups, then try again.", [step.groups.map((g) => g.name).join(', ')])
      : tr("Nothing was deleted. You still owe or are owed money in a group. Settle up or leave your groups, then try again.");
  }
  if (step.code === 'OWNER_MUST_TRANSFER') return `${tr(cloudErrorMessage(step.code))} ${tr("Leave or settle up in your groups first, then try again.")}`;
  return tr(cloudErrorMessage(step.code));
}
