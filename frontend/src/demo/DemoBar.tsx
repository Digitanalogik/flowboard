import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { t } from '../i18n';
import { ManageBoard } from './ManageBoard';
import { tasksAreKept } from './storage';
import { useInstallOffer } from './useInstallOffer';

export function DemoBar({ languageSwitch }: { languageSwitch: ReactNode }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const install = useInstallOffer();
  const [managing, setManaging] = useState(false);
  return (
    <>
      <footer className="demo-bar">
        <p>
          {tasksAreKept
            ? t('Your tasks stay in this browser.')
            : t('This browser does not keep your tasks.')}
        </p>
        {install && (
          <button type="button" className="button" onClick={install}>
            {t('Install')}
          </button>
        )}
        <button
          type="button"
          className="button ghost"
          onClick={() => setManaging(true)}
        >
          {t('Manage')}
        </button>
      </footer>
      {managing && (
        <ManageBoard
          languageSwitch={languageSwitch}
          onClose={() => setManaging(false)}
          onReplaced={() => {
            setManaging(false);
            // A filter in the address can name a column that no longer exists.
            void navigate('/board');
            void queryClient.resetQueries();
          }}
        />
      )}
    </>
  );
}
