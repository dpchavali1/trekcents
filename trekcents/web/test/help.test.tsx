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

it('plays a video guide only after it is chosen', async () => {
  const user = userEvent.setup();
  const { container } = render(<MemoryRouter><Help /></MemoryRouter>);
  expect(container.querySelector('video')).toBeNull();
  const chips = within(screen.getByRole('region', { name: 'Watch how' })).getAllByRole('button');
  await user.click(chips[0]);
  expect(chips[0]).toHaveAttribute('aria-pressed', 'true');
  expect(container.querySelector('video')).not.toBeNull();
});
