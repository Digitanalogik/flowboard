import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ManageBoard } from './ManageBoard';
import { tasksAreKept } from './storage';
import { useInstallOffer } from './useInstallOffer';

export function DemoBar() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const install = useInstallOffer();
  const [managing, setManaging] = useState(false);
  return (
    <>
      <footer className="demo-bar">
        <p>
          {tasksAreKept
            ? 'Your tasks stay in this browser.'
            : 'This browser does not keep your tasks.'}
        </p>
        {install && (
          <button type="button" className="button" onClick={install}>
            Install
          </button>
        )}
        <button
          type="button"
          className="button ghost"
          onClick={() => setManaging(true)}
        >
          Manage
        </button>
      </footer>
      {managing && (
        <ManageBoard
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
