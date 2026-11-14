import { errorMessage, rememberMessage, tr, useLanguage, locale } from '../../i18n/index';
// View-only report links. The server keeps only a hash of each token, so only the phone that made a link holds it
// (guestLinkStore); that phone can share it again, any other device sees expiry and Revoke only. Only the owner makes
// new links; an editor sees and revokes the ones they made before that rule.
import React, { useCallback, useEffect, useState } from 'react';
import { Share } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Notice } from '../../components/ui';
import { apiBaseUrl } from '../../data/cloud';
import type { GuestLinkInfo } from '../../data/groupActions';
import { liveStoredLinks, rememberGuestLink, type StoredGuestLink } from '../../data/guestLinkStore';
import { cloudErrorMessage } from '../../data/session';
import type { CommandErrorCode, ErrorReason } from '../../domain/commandErrors';
import { GUEST_LINK_LIMITS } from '../../domain/groupCommands';
import { useAppData } from '../app/AppData';

const DEFAULT_DAYS = 30;
const day = (ms: number) => new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });

export function guestLinkUrl(token: string, base: string | null): string | null {
  return base?.startsWith('https://') ? `${base}/g/${token}` : null;
}

/** The group's live-link cap says what to do next; only the owner can revoke other people's links. */
export function guestLinkError(code: CommandErrorCode, isOwner: boolean, reason?: ErrorReason): string {
  if (code !== 'LIMIT_REACHED') return cloudErrorMessage(code, reason);
  return isOwner
    ? rememberMessage("This group already has {0} active view-only links. Revoke one to make another.", [GUEST_LINK_LIMITS.maxActive])
    : rememberMessage("This group already has {0} active view-only links. Ask the group owner to revoke one.", [GUEST_LINK_LIMITS.maxActive]);
}

type Loaded = { ok: true; links: GuestLinkInfo[]; mine: StoredGuestLink[] } | { ok: false; failure: string };

export function guestLinkMessage(groupName: string, url: string): string {
  return tr("Group report for “{0}” on MoniSplit (view only): {1}", [groupName, url]);
}

export function GuestLinkSheet({ visible, groupId, groupName, isOwner, onClose }: { visible: boolean; groupId: string; groupName: string; isOwner: boolean; onClose: () => void }) {
  useLanguage();
  const app = useAppData();
  const [created, setCreated] = useState<{ url: string; expiresAt: number } | null>(null);
  const [links, setLinks] = useState<GuestLinkInfo[]>([]);
  const [stored, setStored] = useState<StoredGuestLink[]>([]);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const uid = app.uid;

  // The server's list, and which of those links this phone holds (pruning the rest from storage).
  const fetchLinks = useCallback(async (): Promise<Loaded> => {
    const listedAt = app.deps.now(); // a link saved after this isn't in the reply yet, so it mustn't be pruned
    const r = await app.actions.listGuestLinks(groupId);
    if (!r.ok) return { ok: false, failure: cloudErrorMessage(r.code, r.reason) };
    const mine = uid ? await liveStoredLinks(uid, groupId, r.value, app.deps.now(), listedAt) : [];
    return { ok: true, links: r.value, mine };
  }, [app, groupId, uid]);
  const apply = (x: Loaded) => {
    if (!x.ok) { setFailure(x.failure); return; }
    setLinks(x.links);
    setStored(x.mine);
  };
  const load = async () => apply(await fetchLinks());

  useEffect(() => {
    if (!visible) return;
    let live = true;
    void fetchLinks().then((x) => {
      if (!live) return;
      if (!x.ok) { setFailure(x.failure); return; }
      setLinks(x.links);
      setStored(x.mine);
    });
    return () => { live = false; };
  }, [visible, fetchLinks]);

  async function create() {
    setBusy(true);
    setFailure(null);
    const r = await app.actions.createGuestLink(groupId, DEFAULT_DAYS);
    if (r.ok) {
      const url = guestLinkUrl(r.value.token, apiBaseUrl());
      if (url) {
        setCreated({ url, expiresAt: r.value.expiresAt });
        if (uid) await rememberGuestLink(uid, groupId, { linkId: r.value.linkId, url, expiresAt: r.value.expiresAt }, app.deps.now());
      } else setFailure(tr("View-only links aren't available in this version of the app."));
      await load();
    } else setFailure(guestLinkError(r.code, isOwner, r.reason));
    setBusy(false);
  }

  async function revoke(linkId: string) {
    setBusy(true);
    setFailure(null);
    const r = await app.actions.revokeGuestLink(groupId, linkId);
    setConfirming(null);
    if (r.ok) await load();
    else setFailure(cloudErrorMessage(r.code, r.reason));
    setBusy(false);
  }

  const now = app.deps.now();
  const live = links.filter((l) => !l.revokedAt && l.expiresAt > now);
  const held = new Map(stored.map((s) => [s.linkId, s.url]));
  return (
    <Sheet visible={visible} title={tr("View-only report links")} onClose={onClose} testID="guest-link-sheet">
      <Notice tone="warn">
        <Body small>{tr("Anyone with the link sees this group's full report: balances and every expense, with its description, who paid and how it was split. It works until it expires or you revoke it. Share it only with people you trust.")}</Body>
      </Notice>
      {created ? (
        <>
          <Notice tone="good">
            <Body small selectable testID="guest-link-url">{created.url}</Body>
            <Body small muted>{tr("Works until {0}.", [day(created.expiresAt)])}</Body>
            <Body small muted>{tr("Only this phone can share this link again. If you lose it, revoke it and make a new one.")}</Body>
          </Notice>
          <Button title={tr("Share link")} onPress={() => Share.share({ message: guestLinkMessage(groupName, created.url) })} testID="guest-link-share" />
        </>
      ) : null}
      {/* Owner only (owner decision 11-12, enforced by the server); editors still see and revoke links they made before. */}
      {isOwner
        ? <Button title={created ? tr("Make another link") : tr("Share view-only report")} tone={created ? 'secondary' : 'primary'} onPress={create} busy={busy} testID="guest-link-create" />
        : <Body muted testID="guest-link-owner-only">{tr("Only the group owner can make view-only links.")}</Body>}
      {live.length ? <Body muted>{tr("Active links ({0}). Only the phone that made a link can share it again.", [live.length])}</Body> : null}
      {live.map((l) => {
        const url = held.get(l.linkId);
        return (
          <Notice key={l.linkId} tone="info">
            <Body small>{tr("Link made {0}, works until {1}.", [day(l.createdAt), day(l.expiresAt)])}</Body>
            {url ? <Button title={tr("Share again")} size="sm" onPress={() => Share.share({ message: guestLinkMessage(groupName, url) })} testID={`guest-link-reshare-${l.linkId}`} /> : null}
            {confirming === l.linkId ? (
              <>
                <Body small>{tr("Revoke this link? Anyone holding it will lose access.")}</Body>
                <Button title={tr("Yes, revoke")} tone="danger" size="sm" onPress={() => revoke(l.linkId)} busy={busy} testID={`guest-link-revoke-confirm-${l.linkId}`} />
                <Button title={tr("Keep it")} tone="quiet" size="sm" onPress={() => setConfirming(null)} />
              </>
            ) : (
              <Button title={tr("Revoke")} tone="dangerQuiet" size="sm" onPress={() => setConfirming(l.linkId)} testID={`guest-link-revoke-${l.linkId}`} />
            )}
          </Notice>
        );
      })}
      {failure ? <Notice tone="bad">{errorMessage(failure)}</Notice> : null}
    </Sheet>
  );
}
