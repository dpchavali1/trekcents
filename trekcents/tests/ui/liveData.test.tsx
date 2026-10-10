import { makeApp } from './testApp';
import React from 'react';
import { Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { AppDataTestProvider, useLive, type AppData } from '../../src/features/app/AppData';

test('useLive hides the previous result immediately when the group or account changes', async () => {
  const h = await makeApp();
  const requests: { group: string; resolve: (name: string) => void }[] = [];
  function Result({ group }: { group: string }) {
    const data = useLive(() => new Promise<string>((resolve) => { requests.push({ group, resolve }); }), [group]);
    return <Text testID="value">{data.value ?? 'Loading'}</Text>;
  }
  const value: AppData = { ...h.app, version: 0, changed: () => {} };
  const tree = (uid: string, group: string, version = 0) => <AppDataTestProvider value={{ ...value, uid, version }}><Result group={group} /></AppDataTestProvider>;
  const view = await render(tree('u1', 'g1'));
  await act(async () => { requests[0].resolve('Private group one'); });
  expect(screen.getByTestId('value').props.children).toBe('Private group one');
  await view.rerender(tree('u1', 'g1', 1));
  expect(screen.getByTestId('value').props.children).toBe('Private group one'); // ordinary refresh
  await view.rerender(tree('u1', 'g2', 1));
  expect(screen.getByTestId('value').props.children).toBe('Loading');
  await act(async () => { requests.at(-1)!.resolve('Private group two'); });
  await view.rerender(tree('u2', 'g2', 1));
  expect(screen.getByTestId('value').props.children).toBe('Loading');
  await view.unmount(); h.db.kill();
});
