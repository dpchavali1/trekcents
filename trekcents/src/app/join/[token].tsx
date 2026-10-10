// monisplit://join/<token>: opens Home with the Join sheet filled in, so
// joining is still an explicit tap (spec 3.4).
import { Redirect, useLocalSearchParams } from 'expo-router';
import React from 'react';

export default function JoinLink() {
  const { token } = useLocalSearchParams<{ token: string }>();
  return <Redirect href={{ pathname: '/', params: { join: token } }} />;
}
