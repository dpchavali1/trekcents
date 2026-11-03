import { errorMessage, tr, useLanguage, locale } from '../../i18n/index';
// View-only report links. The token is only returned when the link is made (the server keeps a hash), so a link
// cannot be shown again later: the list shows expiry and Revoke only.
import React, { useCallback, useEffect, useState } from 'react';
import { Share } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Notice } from '../../components/ui';
import { apiBaseUrl } from '../../data/cloud';
import type { GuestLinkInfo } from '../../data/groupActions';
import { cloudErrorMessage } from '../../data/session';
import { useAppData } from '../app/AppData';

const DEFAULT_DAYS = 30;
const day = (ms: number) => new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });

export function guestLinkUrl(token: string, base: string | null): string | null {
  return base?.startsWith('https://') ? `${base}/g/${token}` : null;
}

export function GuestLinkSheet({ visible, groupId, groupName, onClose }: { visible: boolean; groupId: string; groupName: string; onClose: () => void }) {
  useLanguage();
  const app = useAppData();
  const [created, setCreated] = useState<{ url: string; expiresAt: number } | null>(null);
  const [links, setLinks] = useState<GuestLinkInfo[]>([]);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const r = await app.actions.listGuestLinks(groupId);
    if (r.ok) setLinks(r.value);
    else setFailure(cloudErrorMessage(r.code));
  }, [app, groupId]);

  useEffect(() => {
    if (!visible) return;
    let live = true;
    void app.actions.listGuestLinks(groupId).then((r) => {
      if (!live) return;
      if (r.ok) setLinks(r.value);
      else setFailure(cloudErrorMessage(r.code));
    });
    return () => { live = false; };
  }, [visible, app, groupId]);

  async function create() {
    setBusy(true);
    setFailure(null);
    const r = await app.actions.createGuestLink(groupId, DEFAULT_DAYS);
    if (r.ok) {
      const url = guestLinkUrl(r.value.token, apiBaseUrl());
      if (url) setCreated({ url, expiresAt: r.value.expiresAt });
      else setFailure(cloudErrorMessage('INVALID_ARGUMENT'));
      await refresh();
    } else setFailure(cloudErrorMessage(r.code));
    setBusy(false);
  }

  async function revoke(linkId: string) {
    setBusy(true);
    setFailure(null);
    const r = await app.actions.revokeGuestLink(groupId, linkId);
    setConfirming(null);
    if (r.ok) await refresh();
    else setFailure(cloudErrorMessage(r.code));
    setBusy(false);
  }

  const now = app.deps.now();
  const live = links.filter((l) => !l.revokedAt && l.expiresAt > now);
  const message = created ? tr("Group report for “{0}” on MoniSplit (view only): {1}", [groupName, created.url]) : '';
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
            <Body small muted>{tr("This link is shown only now. If you lose it, revoke it and make a new one.")}</Body>
          </Notice>
          <Button title={tr("Share link")} onPress={() => Share.share({ message })} testID="guest-link-share" />
        </>
      ) : null}
      <Button title={created ? tr("Make another link") : tr("Share view-only report")} tone={created ? 'secondary' : 'primary'} onPress={create} busy={busy} testID="guest-link-create" />
      {live.length ? <Body muted>{tr("Active links ({0}). A link cannot be shown again after it is made.", [live.length])}</Body> : null}
      {live.map((l) => (
        <Notice key={l.linkId} tone="info">
          <Body small>{tr("Link made {0}, works until {1}.", [day(l.createdAt), day(l.expiresAt)])}</Body>
          {confirming === l.linkId ? (
            <>
              <Body small>{tr("Revoke this link? Anyone holding it will lose access.")}</Body>
              <Button title={tr("Yes, revoke")} tone="danger" size="sm" onPress={() => revoke(l.linkId)} busy={busy} testID={`guest-link-revoke-confirm-${l.linkId}`} />
              <Button title={tr("Keep it")} tone="quiet" size="sm" onPress={() => setConfirming(null)} />
            </>
          ) : (
            <Button title={tr("Revoke")} tone="secondary" size="sm" onPress={() => setConfirming(l.linkId)} testID={`guest-link-revoke-${l.linkId}`} />
          )}
        </Notice>
      ))}
      {failure ? <Notice tone="bad">{errorMessage(failure)}</Notice> : null}
    </Sheet>
  );
}
