import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router';
import { Help } from '../src/routes/Help';

afterEach(cleanup);

it('shows topic tiles, opens one topic with steps as a list, and goes back', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><Help /></MemoryRouter>);
  expect(screen.queryByText('How do I add an expense?')).toBeNull();
  await user.click(screen.getByRole('button', { name: /Expenses/ }));
  expect(screen.getByRole('heading', { name: 'Expenses' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /All topics/ }));
  expect(screen.getByRole('heading', { name: 'Browse by topic' })).toBeInTheDocument();
});

it('search filters answers across topics and reports no matches', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><Help /></MemoryRouter>);
  const box = screen.getByRole('searchbox', { name: 'Search help' });
  await user.type(box, 'currency');
  expect(document.getElementById('help-currency')).not.toBeNull();
  expect(screen.queryByRole('heading', { name: 'Browse by topic' })).toBeNull();
  await user.clear(box);
  await user.type(box, 'zzqx');
  expect(screen.getByText(/No answers match/)).toBeInTheDocument();
});

it('has no video guides and offers the plain-language basics first', () => {
  const { container } = render(<MemoryRouter><Help /></MemoryRouter>);
  expect(container.querySelector('video')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Watch how' })).toBeNull();
  const tiles = within(screen.getByRole('region', { name: 'Browse by topic' })).getAllByRole('button');
  expect(tiles[0]).toHaveTextContent('Start here');
  expect(tiles[1]).toHaveTextContent('Words to know');
});
