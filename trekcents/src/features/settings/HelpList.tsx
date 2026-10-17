import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Collapsible } from '../../components/Collapsible';
import { Icon, type IconName } from '../../components/Icon';
import { Body, Button, Chip, ChipRow, Field, Heading } from '../../components/ui';
import { currentLanguage, tr, useLanguage } from '../../i18n/index';
import { HELP_VIDEOS, answerBlocks, helpFor, searchHelp } from '../../help/content';
import { TOUCH, radius, space, surfaceStyle, type as fontSize, leading, useTheme, weight } from '../../theme';
import { HELP_VIDEO_SOURCES } from './helpVideoSources';
import { HelpVideoPlayer } from './HelpVideoPlayer';

const TOPIC_ICONS: Record<string, IconName> = {
  start: 'flag', people: 'users', expenses: 'receipt', adding: 'share', splits: 'tag', tools: 'sync', balances: 'balance', phone: 'phone', account: 'lock', display: 'textSize',
};

// Help in three layers: search everything, or pick a topic tile to see only its
// questions. Video guides sit above as chips; tapping one plays it in place.
export function HelpList() {
  useLanguage();
  const lang = currentLanguage();
  const t = useTheme();
  const [query, setQuery] = useState('');
  const [topicId, setTopicId] = useState<string | null>(null);
  const [videoId, setVideoId] = useState<string | null>(null);
  const groups = helpFor('app');
  const topic = groups.find((g) => g.id === topicId);
  const hits = query.trim() ? searchHelp(groups, lang, query) : null;
  const video = HELP_VIDEOS.find((v) => v.id === videoId);

  return (
    <>
      <Field label={tr("Search help")} value={query} onChangeText={setQuery} testID="help-search" returnKeyType="search" autoCorrect={false} />
      {hits ? (
        hits.length ? hits.map(({ group, entry }) => (
          <Collapsible key={entry.id} title={entry.q[lang]} summary={group.title[lang]} testID={`help-${entry.id}`}>
            <Answer text={entry.a[lang]} />
          </Collapsible>
        )) : (
          <>
            <Body muted>{tr("No answers match. Try a shorter word, or pick a topic.")}</Body>
            <Button title={tr("Clear search")} tone="secondary" onPress={() => setQuery('')} testID="help-search-clear" />
          </>
        )
      ) : topic ? (
        <>
          <Pressable accessibilityRole="button" onPress={() => setTopicId(null)} testID="help-back"
            style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start' }}>
            <Icon name="chevronLeft" size={20} color={t.violet} />
            <Text style={{ color: t.violet, fontSize: fontSize.body, lineHeight: leading.body, fontWeight: weight.semibold }}>{tr("All topics")}</Text>
          </Pressable>
          <Heading level={3}>{topic.title[lang]}</Heading>
          {topic.entries.map((entry) => (
            <Collapsible key={entry.id} title={entry.q[lang]} testID={`help-${entry.id}`}>
              <Answer text={entry.a[lang]} />
            </Collapsible>
          ))}
        </>
      ) : (
        <>
          <Heading level={3}>{tr("Watch how")}</Heading>
          <ChipRow>
            {HELP_VIDEOS.map((v) => (
              <Chip key={v.id} label={v.title[lang]} selected={v.id === videoId} onPress={() => setVideoId(v.id === videoId ? null : v.id)} testID={`help-video-${v.id}`} />
            ))}
          </ChipRow>
          {video ? <HelpVideoPlayer key={video.id} source={HELP_VIDEO_SOURCES[video.id]} title={video.title[lang]} /> : null}
          <Heading level={3}>{tr("Browse by topic")}</Heading>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {groups.map((g) => (
              <Pressable key={g.id} accessibilityRole="button" onPress={() => setTopicId(g.id)} testID={`help-topic-${g.id}`}
                style={({ pressed }) => [surfaceStyle(t), {
                  flexGrow: 1, flexBasis: 140, minHeight: TOUCH + 32, padding: space.md, gap: space.sm, borderRadius: radius.lg, opacity: pressed ? 0.85 : 1,
                }]}>
                <Icon name={TOPIC_ICONS[g.id] ?? 'chevronRight'} size={26} color={t.violet} />
                <Text style={{ color: t.ink, fontSize: fontSize.body, lineHeight: leading.body, fontWeight: weight.semibold }}>{g.title[lang]}</Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
    </>
  );
}

// Numbered steps get a badge, bullets a dot, everything else stays a paragraph.
function Answer({ text }: { text: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: space.sm }}>
      {answerBlocks(text).map((b, i) => b.kind === 'para' ? <Body key={i}>{b.text}</Body> : (
        <View key={i} style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
          {b.kind === 'step' ? (
            <View style={{ minWidth: 26, height: 26, borderRadius: 13, backgroundColor: t.violetSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: t.violet, fontSize: fontSize.small, fontWeight: weight.semibold }}>{b.n}</Text>
            </View>
          ) : <Text style={{ color: t.violet, fontSize: fontSize.body, lineHeight: leading.body }}>•</Text>}
          <Body style={{ flex: 1 }}>{b.text}</Body>
        </View>
      ))}
    </View>
  );
}
