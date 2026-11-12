import React, { useState } from 'react';
import { View } from 'react-native';
import { Chip, ChipRow, Body, ErrorText } from '../components/ui';
import { setLanguage, tr, useLanguage, type Language } from './index';
import { space } from '../theme';
// `compact` (the sign-in screen): just the three choices, without the pre-release note.
export function LanguagePicker({ compact = false }: { compact?: boolean } = {}) {
  const language = useLanguage();
  const [error, setError] = useState(false);
  return <View style={{ gap: space.sm }}>
    <ChipRow>{([['en', 'English'], ['hi', 'हिन्दी'], ['te', 'తెలుగు']] as const).map(([code, label]) =>
      <Chip key={code} label={label} selected={code === language} testID={`language-${code}`} onPress={() => {
        setError(false); void setLanguage(code as Language).catch(() => setError(true));
      }} />)}</ChipRow>
    {language !== 'en' && !compact ? <Body muted small>{tr('Hindi and Telugu are pre-release translations awaiting native-speaker review.')}</Body> : null}
    {error ? <ErrorText>{tr('Language changed, but could not be saved. Try again.')}</ErrorText> : null}
  </View>;
}
