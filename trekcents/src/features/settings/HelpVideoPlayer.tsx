import React from 'react';
import { VideoView, useVideoPlayer } from 'expo-video';

export function HelpVideoPlayer({ source, title }: { source: number; title: string }) {
  const player = useVideoPlayer(source);
  return <VideoView player={player} nativeControls contentFit="contain" accessibilityLabel={title} style={{ width: '100%', aspectRatio: 590 / 1280, maxHeight: 480, borderRadius: 12 }} />;
}
