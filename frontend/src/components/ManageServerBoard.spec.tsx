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
const saved: string[] = [];
const show = (canImport = true) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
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
  saved.length = 0;
  calls.exportBoard.mockResolvedValue(board('Current'));
  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: () => 'blob:board',
      revokeObjectURL: () => undefined,
    })
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    saved.push(this.download);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('saves the current board before it is replaced', async () => {
  show();
  calls.importBoard.mockImplementation(async () => {
    expect(saved).toEqual([expect.stringMatching(/^flowboard-before-import-/)]);
  });
  await importFile();
  await waitFor(() => expect(notify).toHaveBeenCalledWith('Board imported.'));
  expect(calls.importBoard).toHaveBeenCalledWith(board('New'));
  expect(onClose).toHaveBeenCalledOnce();
});

it('sends nothing when the current board cannot be saved first', async () => {
  show();
  calls.exportBoard
    .mockResolvedValueOnce(board('Current'))
    .mockRejectedValueOnce(new ApiError('Too busy', 503));
  await importFile();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Nothing was imported. Too busy'
  );
  expect(calls.importBoard).not.toHaveBeenCalled();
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
  press('Export JSON');
  expect(await screen.findByRole('status')).toHaveTextContent(
    /Exported flowboard-\d{4}-\d{2}-\d{2}\.json/
  );
});
