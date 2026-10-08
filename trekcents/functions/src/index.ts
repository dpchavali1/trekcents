// Cloud Functions entry point. Every command calls requireAccess (./access)
// or requireUid before touching group data; handlers take (db, ctx, data)
// so the emulator tests can call them directly as well as over HTTP.
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { setGlobalOptions } from 'firebase-functions/v2';
import { onCall } from 'firebase-functions/v2/https';
import type { CommandContext } from './command';
import { createExpense, deleteExpense, updateExpense } from './expenses';
import { addParticipant, createGroup, revokeAccess, updateParticipant } from './groups';
import { createInvite, redeemInvite, redeemLegacyCode, revokeInvite } from './invites';

// Mumbai, next to the production Firestore (spec 13.1). maxInstances caps
// runaway cost; a budget alert is not a hard cap.
setGlobalOptions({ region: 'asia-south1', maxInstances: 10 });

initializeApp();

type Handler = (db: Firestore, ctx: CommandContext, data: unknown) => Promise<unknown>;

const command = (handler: Handler) =>
  onCall((req) =>
    handler(getFirestore(), { auth: req.auth && { uid: req.auth.uid }, ip: req.rawRequest.ip, now: new Date() }, req.data),
  );

export const v2CreateGroup = command(createGroup);
export const v2AddParticipant = command(addParticipant);
export const v2UpdateParticipant = command(updateParticipant);
export const v2RevokeAccess = command(revokeAccess);
export const v2CreateInvite = command(createInvite);
export const v2RevokeInvite = command(revokeInvite);
export const v2RedeemInvite = command(redeemInvite);
export const v2RedeemLegacyCode = command(redeemLegacyCode);
export const v2CreateExpense = command(createExpense);
export const v2UpdateExpense = command(updateExpense);
export const v2DeleteExpense = command(deleteExpense);
