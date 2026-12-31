import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, Search, Trash2 } from 'lucide-react';
import { api } from '../api';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { Task } from '../types';

export function ArchivePage({
  notify,
}: {
  notify: (message: string, error?: boolean) => void;
}) {
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [pendingTaskIds, setPendingTaskIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const markPending = (id: string, pending: boolean) => {
    setPendingTaskIds(current => {
      const next = new Set(current);
      if (pending) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const {
    data: tasks = [],
    isLoading,
    error,
  } = useQuery({ queryKey: ['tasks', true], queryFn: () => api.tasks(true) });
  const visible = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return needle
      ? tasks.filter(
          task =>
            task.title.toLocaleLowerCase().includes(needle) ||
            task.description.toLocaleLowerCase().includes(needle)
        )
      : tasks;
  }, [tasks, search]);
  const refresh = () => client.invalidateQueries({ queryKey: ['tasks'] });
  const restore = useMutation({
    mutationFn: api.restoreTask,
    onMutate: id => markPending(id, true),
    onSuccess: async () => {
      await refresh();
      notify('Task restored to the board.');
    },
    onError: e =>
      notify(e instanceof Error ? e.message : 'Restore failed', true),
    onSettled: (_data, _error, id) => markPending(id, false),
  });
  const remove = useMutation({
    mutationFn: api.deleteTask,
    onMutate: id => markPending(id, true),
    onSuccess: async () => {
      await refresh();
      notify('Archived task permanently deleted.');
    },
    onError: e =>
      notify(e instanceof Error ? e.message : 'Delete failed', true),
    onSettled: (_data, _error, id) => markPending(id, false),
  });

  return (
    <main className="archive-page">
      <div className="page-heading">
        <div>
          <h1>Archive</h1>
          <p>
            Archived work is kept safely until you restore or permanently delete
            it.
          </p>
        </div>
        <div className="search-field archive-search">
          <Search size={18} />
          <input
            aria-label="Search archived tasks"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search archive…"
          />
        </div>
      </div>
      {isLoading && (
        <div className="loading-panel">
          <span className="spinner" />
          Loading archive…
        </div>
      )}
      {error && <div className="inline-error">{error.message}</div>}
      {!isLoading && !visible.length && (
        <div className="empty-state">
          <strong>
            {search ? 'No archived tasks match.' : 'The archive is empty.'}
          </strong>
          <span>
            {search
              ? 'Try another search phrase.'
              : 'Tasks you archive from the board will appear here.'}
          </span>
        </div>
      )}
      <div className="archive-list">
        {visible.map(task => (
          <article className="archive-card" key={task.id}>
            <div className="archive-card-main">
              <span
                className={`priority priority-${task.priority.toLowerCase()}`}
              >
                {task.priority}
              </span>
              <h2>{task.title}</h2>
              {task.description && <p>{task.description}</p>}
              <div className="archive-meta">
                <span>
                  State: <strong>{task.state.name}</strong>
                </span>
                <span>
                  Assignee:{' '}
                  <strong>{task.assignee?.name ?? 'Unassigned'}</strong>
                </span>
                <span>
                  Archived:{' '}
                  <strong>
                    {task.archivedAt
                      ? new Date(task.archivedAt).toLocaleString()
                      : '—'}
                  </strong>
                </span>
              </div>
            </div>
            <div className="archive-actions">
              <button
                className="button"
                onClick={() => {
                  if (!pendingTaskIds.has(task.id)) restore.mutate(task.id);
                }}
                disabled={pendingTaskIds.has(task.id)}
              >
                <ArchiveRestore size={17} />
                Restore
              </button>
              <button
                className="button danger"
                onClick={() => {
                  if (!pendingTaskIds.has(task.id)) setDeleteTarget(task);
                }}
                disabled={pendingTaskIds.has(task.id)}
              >
                <Trash2 size={17} />
                Delete forever
              </button>
            </div>
          </article>
        ))}
      </div>
      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete archived task"
        message={
          deleteTarget
            ? `Permanently delete “${deleteTarget.title}”? This cannot be undone.`
            : ''
        }
        confirmLabel="Delete forever"
        cancelLabel="Cancel"
        danger
        onConfirm={() => {
          if (!deleteTarget || pendingTaskIds.has(deleteTarget.id)) return;
          const target = deleteTarget;
          setDeleteTarget(null);
          remove.mutate(target.id);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </main>
  );
}
