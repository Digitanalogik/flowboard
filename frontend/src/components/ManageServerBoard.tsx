import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { t } from '../i18n';
import { download, ManageBoard } from './ManageBoard';

const PRODUCT = 'flowboard';

/** Export and import for the board that everybody on this server shares. */
export function ManageServerBoard({
  languageSwitch,
  canImport,
  onClose,
  notify,
}: {
  languageSwitch: ReactNode;
  canImport: boolean;
  onClose: () => void;
  notify: (message: string, error?: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return (
    <ManageBoard
      product={PRODUCT}
      languageSwitch={languageSwitch}
      canImport={canImport}
      importNote={t(
        'This changes the board for everybody. The current one is first saved as a file on this device.'
      )}
      read={api.exportBoard}
      replace={async file => {
        download(await api.exportBoard(), `${PRODUCT}-before-import`);
        let imported = true;
        try {
          await api.importBoard(file);
        } catch (error) {
          // A refusal changed nothing. Without an answer nobody here knows.
          if (error instanceof ApiError && error.status < 500) throw error;
          imported = false;
        }
        onClose();
        // A filter in the address can name a column that no longer exists.
        void navigate('/board');
        void queryClient.resetQueries({
          predicate: query => query.queryKey[0] !== 'session',
        });
        if (imported) notify(t('Board imported.'));
        else
          notify(
            t(
              'The server did not confirm the import. Check the board before you try again.'
            ),
            true
          );
      }}
      onClose={onClose}
    />
  );
}
