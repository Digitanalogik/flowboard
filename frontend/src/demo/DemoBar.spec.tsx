import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DemoBar } from './DemoBar';

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <DemoBar languageSwitch={null} />
      </MemoryRouter>
    </QueryClientProvider>
  );

function offerInstall() {
  const prompt = vi.fn().mockResolvedValue({ outcome: 'accepted' });
  const offer = Object.assign(
    new Event('beforeinstallprompt', { cancelable: true }),
    { prompt }
  );
  act(() => void window.dispatchEvent(offer));
  return { offer, prompt };
}

beforeEach(() => {
  localStorage.clear();
  act(() => void window.dispatchEvent(new Event('appinstalled')));
});
afterEach(cleanup);

it('shows Install only while the browser offers it, and uses an offer once', () => {
  show();
  expect(screen.queryByRole('button', { name: 'Install' })).toBeNull();

  const { offer, prompt } = offerInstall();
  // The browser's own banner stays away.
  expect(offer.defaultPrevented).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Install' }));
  expect(prompt).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: 'Install' })).toBeNull();
});

it('keeps an offer that came before the page was drawn', () => {
  offerInstall();
  show();
  expect(screen.getByRole('button', { name: 'Install' })).toBeVisible();
});
