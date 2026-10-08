import { useLocalSearchParams } from 'expo-router';
import React from 'react';
import { HomeScreen } from '../features/groups/HomeScreen';

export default function Home() {
  const { join } = useLocalSearchParams<{ join?: string }>();
  return <HomeScreen key={join ?? ''} joinToken={join} />;
}
