import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { reset, tasksAreKept } from './storage';

export function DemoBar() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  return (
    <footer className="demo-bar">
      <p>
        <strong>Demo</strong>{' '}
        {tasksAreKept
          ? 'Your tasks stay in this browser.'
          : 'This browser does not keep your tasks.'}
      </p>
      <button
        type="button"
        className="button ghost"
        onClick={() => setAsking(true)}
      >
        Reset
      </button>
      <ConfirmDialog
        open={asking}
        title="Reset the demo?"
        message="Everything you added or changed is deleted from this browser, and the example board comes back."
        confirmLabel="Reset"
        cancelLabel="Keep my tasks"
        danger
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          reset();
          setAsking(false);
          // A filter in the address can name a column that no longer exists.
          void navigate('/board');
          void queryClient.resetQueries();
        }}
      />
    </footer>
  );
}
