import { useLocalSearchParams } from 'expo-router';
import React from 'react';
import { GroupScreen } from '../../features/groups/GroupScreen';

export default function Group() {
  const { id, scan } = useLocalSearchParams<{ id: string; scan?: string }>();
  return <GroupScreen groupId={id} startScan={scan === '1'} />;
}
