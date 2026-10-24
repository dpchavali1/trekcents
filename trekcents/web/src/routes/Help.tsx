import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { currentLanguage } from '@shared/i18n/core';
import { HELP_VIDEOS, answerBlocks, helpFor, searchHelp, type AnswerBlock, type HelpEntry } from '@shared/help/content';
import { t, useLanguage } from '../i18n';

const TOPIC_ICONS: Record<string, string> = {
  start: '🚀', people: '👥', expenses: '🧾', adding: '📤', splits: '✂️', tools: '🔎', balances: '⚖️', phone: '📱', account: '🔐', display: '🎨',
};

// The videos have no caption track yet; each links to the written answer that covers it.
const VIDEO_STEPS: Record<string, string> = {
  '1-open-group-who-pays-whom': 'balances', '2-view-people': 'add-person', '3-add-expense': 'add-expense',
  '4-mark-payment-paid': 'repay', '5-group-activity': 'edit', '6-text-size-and-help': 'look',
};

// Help in three layers: search everything, or pick a topic tile to see only its
// questions. Video guides sit above as buttons; choosing one plays it in place.
export function Help() {
  useLanguage();
  const lang = currentLanguage();
  const [query, setQuery] = useState('');
  const [topicId, setTopicId] = useState<string | null>(null);
  const [videoId, setVideoId] = useState<string | null>(null);
  const groups = helpFor('web');
  const topic = groups.find((g) => g.id === topicId);
  const hits = query.trim() ? searchHelp(groups, lang, query) : null;
  const video = HELP_VIDEOS.find((v) => v.id === videoId);
  const { hash } = useLocation();
  const target = hash.replace(/^#/, '').replace(/^help-/, '');

  // Deep links: #help-<answer id> opens that topic and answer; #topic-<id> (or a bare topic id) opens a topic.
  const wanted = (() => {
    if (!target) return null;
    const byTopic = groups.find((g) => `topic-${g.id}` === target || g.id === target);
    const group = byTopic ?? groups.find((g) => g.entries.some((x) => x.id === target));
    return group ? { groupId: group.id, elementId: byTopic ? 'help-topic' : `help-${target}` } : null;
  })();
  const wantedGroup = wanted?.groupId, wantedEl = wanted?.elementId;
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (wantedGroup && handled.current !== target) { setQuery(''); setTopicId(wantedGroup); }
  }, [target, wantedGroup]);
  // After the topic has rendered: open the answer, scroll to it and move focus there (once per link).
  useEffect(() => {
    if (!wantedEl || topicId !== wantedGroup || query.trim() || handled.current === target) return;
    const el = document.getElementById(wantedEl);
    if (!el) return;
    handled.current = target;
    if (el instanceof HTMLDetailsElement) el.open = true;
    el.scrollIntoView?.({ block: 'start' });
    ((el instanceof HTMLDetailsElement ? el.querySelector('summary') : el) as HTMLElement | null)?.focus({ preventScroll: true });
  }, [wantedEl, wantedGroup, topicId, query, target]);

  return (
    <div className="stack">
      <section className="card stack">
        <h1>{t('Help')}</h1>
        <p>{t('Suggested payments are records for your group. MoniSplit does not transfer money.')}</p>
        <p><a className="link" href="mailto:support@monisplit.com">{t('Contact us')}</a> · <a className="link" href="/privacy">{t('Privacy policy')}</a></p>
        <label className="stack help-search">
          <span>{t('Search help')}</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
        </label>
      </section>
      {hits ? (
        <section className="card stack" aria-live="polite">
          {hits.length ? hits.map(({ group, entry }) => <Item key={entry.id} entry={entry} lang={lang} note={group.title[lang]} />)
            : <p>{t('No answers match. Try a shorter word, or pick a topic.')}</p>}
        </section>
      ) : topic ? (
        <section className="card stack" aria-labelledby="help-topic">
          <button type="button" className="btn secondary help-back" onClick={() => setTopicId(null)}>‹ {t('All topics')}</button>
          <h2 id="help-topic" tabIndex={-1}>{topic.title[lang]}</h2>
          {topic.entries.map((entry) => <Item key={entry.id} entry={entry} lang={lang} />)}
        </section>
      ) : (
        <>
          <section className="card stack" aria-labelledby="help-videos">
            <h2 id="help-videos">{t('Watch how')}</h2>
            <div className="help-chips">
              {HELP_VIDEOS.map((v) => (
                <button key={v.id} type="button" className="help-chip" aria-pressed={v.id === videoId} onClick={() => setVideoId(v.id === videoId ? null : v.id)}>▶ {v.title[lang]}</button>
              ))}
            </div>
            {video && <video key={video.id} controls preload="metadata" playsInline src={`/tutorials/${video.id}.mp4`} aria-label={video.title[lang]} style={{ width: '100%', maxWidth: 320, borderRadius: 12 }} />}
            {video && VIDEO_STEPS[video.id] && (
              <p><Link to={`/help#help-${VIDEO_STEPS[video.id]}`}>{t('Read the written steps for this video')}</Link></p>
            )}
          </section>
          <section className="card stack" aria-labelledby="help-topics">
            <h2 id="help-topics">{t('Browse by topic')}</h2>
            <div className="help-tiles">
              {groups.map((g) => (
                <button key={g.id} type="button" className="help-tile" onClick={() => setTopicId(g.id)}>
                  <span aria-hidden="true" className="help-tile-icon">{TOPIC_ICONS[g.id] ?? '❔'}</span>
                  <span>{g.title[lang]}</span>
                </button>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function Item({ entry, lang, note }: { entry: HelpEntry; lang: 'en' | 'hi' | 'te'; note?: string }) {
  // Consecutive steps become one <ol>, consecutive bullets one <ul>, in answer order.
  const runs: { kind: AnswerBlock['kind']; items: string[] }[] = [];
  for (const b of answerBlocks(entry.a[lang])) {
    const last = runs[runs.length - 1];
    if (last && last.kind === b.kind && b.kind !== 'para') last.items.push(b.text); else runs.push({ kind: b.kind, items: [b.text] });
  }
  return (
    <details className="help-item" id={`help-${entry.id}`}>
      <summary>{entry.q[lang]}{note && <span className="muted help-note"> · {note}</span>}</summary>
      {runs.map((r, i) => r.kind === 'step' ? <ol key={i} className="help-steps">{r.items.map((x, j) => <li key={j}>{x}</li>)}</ol>
        : r.kind === 'bullet' ? <ul key={i} className="help-bullets">{r.items.map((x, j) => <li key={j}>{x}</li>)}</ul>
        : <p key={i}>{r.items[0]}</p>)}
    </details>
  );
}
