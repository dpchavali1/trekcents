// Sample and test groups are owned by the reserved sample account; removing one must work whoever is signed in.
import { makeApp } from './testApp';
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { ensureSampleTrip, SAMPLE_GROUP, SAMPLE_UID } from '../../src/data/sample';
import { RemoveFromPhone } from '../../src/features/groups/RemoveFromPhone';

test('removing the sample trip clears it from the sample account', async () => {
  const h = await makeApp();
  await ensureSampleTrip(h.app.repo, h.app.groups);
  const [card] = (await h.app.groups.homeCards(SAMPLE_UID)).filter((c) => c.groupId === SAMPLE_GROUP);
  expect(card).toBeDefined();
  const onRemoved = jest.fn();
  await render(<RemoveFromPhone group={card} onRemoved={onRemoved} onCancel={jest.fn()} />, { wrapper: h.wrapper });
  await userEvent.setup().press(await screen.findByRole('button', { name: 'Remove from this phone' }));
  expect(onRemoved).toHaveBeenCalled();
  expect((await h.app.groups.homeCards(SAMPLE_UID)).some((c) => c.groupId === SAMPLE_GROUP)).toBe(false);
});
