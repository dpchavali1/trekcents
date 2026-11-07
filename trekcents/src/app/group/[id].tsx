import { useLocalSearchParams } from 'expo-router';
import React from 'react';
import { GroupScreen } from '../../features/groups/GroupScreen';

export default function Group() {
  const { id, scan, add } = useLocalSearchParams<{ id: string; scan?: string; add?: string }>();
  return <GroupScreen groupId={id} startScan={scan === '1'} startAdd={add === '1'} />;
}
