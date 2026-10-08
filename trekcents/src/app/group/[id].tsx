import { useLocalSearchParams } from 'expo-router';
import React from 'react';
import { GroupScreen } from '../../features/groups/GroupScreen';

export default function Group() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <GroupScreen groupId={id} />;
}
