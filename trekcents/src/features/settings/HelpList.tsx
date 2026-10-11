import React from 'react';
import { Collapsible } from '../../components/Collapsible';
import { Body, Heading } from '../../components/ui';
import { currentLanguage, tr, useLanguage } from '../../i18n/index';
import { helpFor } from '../../help/content';

// Every scenario that applies to the phone app, grouped by topic.
export function HelpList() {
  useLanguage();
  const lang = currentLanguage();
  return (
    <>
      <Body muted>{tr("Answers for common situations. Tap a question to open it.")}</Body>
      {helpFor('app').map((group) => (
        <React.Fragment key={group.id}>
          <Heading level={3}>{group.title[lang]}</Heading>
          {group.entries.map((entry) => (
            <Collapsible key={entry.id} title={entry.q[lang]} testID={`help-${entry.id}`}>
              <Body>{entry.a[lang]}</Body>
            </Collapsible>
          ))}
        </React.Fragment>
      ))}
    </>
  );
}
