import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import type { BoardFile } from '../types';
import { ManageServerBoard } from './ManageServerBoard';

const calls = vi.hoisted(() => ({
  exportBoard: vi.fn(),
  importBoard: vi.fn(),
  boardBackups: vi.fn(),
  restoreBoard: vi.fn(),
}));
vi.mock('../api', async importOriginal => ({
  ...(await importOriginal<typeof import('../api')>()),
  api: calls,
}));

const at = '2027-01-02T10:00:00.000Z';
const board = (name: string): BoardFile => ({
  format: 'flowboard',
  version: 1,
  exportedAt: at,
  states: [
    {
      id: name,
      name,
      color: '#123456',
      position: 0,
      isCompletionState: false,
      createdAt: at,
      updatedAt: at,
    },
  ],
  assignees: [],
  tasks: [],
});

const notify = vi.fn();
const onClose = vi.fn();
const show = (canImport = true) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <ManageServerBoard
          languageSwitch={null}
          canImport={canImport}
          onClose={onClose}
          notify={notify}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
async function importFile() {
  fireEvent.change(screen.getByLabelText('Board file'), {
    target: { files: [new File([JSON.stringify(board('New'))], 'b.json')] },
  });
  await screen.findByText('Replace this board?');
  expect(screen.getByText(/for everybody/)).toBeVisible();
  press('Replace');
}

beforeEach(() => {
  vi.resetAllMocks();
  calls.boardBackups.mockResolvedValue([]);
  calls.exportBoard
    .mockResolvedValue({ board: board('Current'), revision: 'second' })
    .mockResolvedValueOnce({ board: board('Current'), revision: 'first' });
  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: () => 'blob:board',
      revokeObjectURL: () => undefined,
    })
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('replaces exactly the board that the question was about', async () => {
  show();
  await importFile();
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith('The board was replaced.')
  );
  expect(calls.importBoard).toHaveBeenCalledWith(board('New'), 'first');
  expect(onClose).toHaveBeenCalledOnce();
});

it('asks again when somebody changed the board after the question', async () => {
  show();
  calls.importBoard.mockRejectedValueOnce(new ApiError('Changed', 412));
  await importFile();
  await screen.findByText('The board has changed. Replace it anyway?');
  expect(notify).not.toHaveBeenCalled();
  press('Replace');
  await waitFor(() => expect(notify).toHaveBeenCalledOnce());
  expect(calls.importBoard).toHaveBeenLastCalledWith(board('New'), 'second');
});

it('brings back a board that the server kept, and tells two alike apart', async () => {
  const one = { states: 1, assignees: 0, tasks: 1 };
  calls.boardBackups.mockResolvedValue([
    { id: 'late', number: 12, createdAt: at, ...one },
    { id: 'early', number: 11, createdAt: at, ...one },
  ]);
  show();
  fireEvent.change(await screen.findByRole('combobox'), {
    target: { value: 'early' },
  });
  const [late, early] = screen.getAllByRole('option');
  expect(late.textContent).toMatch(/^12 · .*:00:00.* · 1 task$/);
  expect(early.textContent).toMatch(/^11 · /);
  expect(screen.getByText(/keeps the 10 latest/)).toBeVisible();
  press('Bring back');
  await screen.findByText(
    /Board 11, replaced .*:00:00.*, has 1 task, 1 column and 0 people\./
  );
  press('Replace');
  await waitFor(() =>
    expect(calls.restoreBoard).toHaveBeenCalledWith('early', 'first')
  );
  expect(calls.importBoard).not.toHaveBeenCalled();
});

it('says that the replaced boards did not load, and tries again', async () => {
  calls.boardBackups
    .mockRejectedValueOnce(new ApiError('Busy', 503))
    .mockResolvedValue([
      { id: 'a', number: 1, createdAt: at, states: 1, assignees: 0, tasks: 1 },
    ]);
  show();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The replaced boards could not be loaded. Busy'
  );
  press('Try again');
  await screen.findByRole('combobox');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('says why the server refused the file', async () => {
  show();
  calls.importBoard.mockRejectedValue(new ApiError('Not allowed', 403));
  await importFile();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Nothing was imported. Not allowed'
  );
  expect(onClose).not.toHaveBeenCalled();
});

it.each([new ApiError('Lost', 503), new TypeError('Failed to fetch')])(
  'does not claim to know the result without an answer: %s',
  async error => {
    show();
    calls.importBoard.mockRejectedValue(error);
    await importFile();
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        expect.stringMatching(/did not confirm/),
        true
      )
    );
  }
);

it('offers only the export to somebody who is not an admin', async () => {
  show(false);
  expect(screen.queryByRole('button', { name: 'Import JSON' })).toBeNull();
  expect(calls.boardBackups).not.toHaveBeenCalled();
  press('Export JSON');
  expect(await screen.findByRole('status')).toHaveTextContent(
    /Exported flowboard-\d{4}-\d{2}-\d{2}\.json/
  );
});
