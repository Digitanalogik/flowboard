import { useCallback, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { t } from '../i18n';
import { api, ApiError } from '../api';
import type {
  Assignee,
  Task,
  TaskInput,
  UpdateTaskInput,
  WorkflowState,
} from '../types';

interface UseTaskMutationsOptions {
  notify: (message: string, error?: boolean) => void;
  onEditorSuccess: () => void;
}

export function useTaskMutations({
  notify,
  onEditorSuccess,
}: UseTaskMutationsOptions) {
  const client = useQueryClient();
  const [pendingAssignIds, setPendingAssignIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const refreshTasks = useCallback(
    () => client.invalidateQueries({ queryKey: ['tasks'] }),
    [client]
  );
  const create = useMutation({
    mutationFn: (input: TaskInput) => api.createTask(input),
    onSuccess: async () => {
      await refreshTasks();
      onEditorSuccess();
      notify(t('Task created.'));
    },
  });
  const update = useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateTaskInput }) =>
      api.updateTask(id, input),
    onSuccess: async () => {
      await refreshTasks();
      onEditorSuccess();
      notify(t('Task updated.'));
    },
  });
  const archive = useMutation({
    mutationFn: (id: string) => api.archiveTask(id),
    onSuccess: async () => {
      await refreshTasks();
      onEditorSuccess();
      notify(t('Task moved to Archive.'));
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteTask(id),
    onSuccess: async () => {
      await refreshTasks();
      onEditorSuccess();
      notify(t('Task permanently deleted.'));
    },
  });
  const assign = useMutation({
    mutationFn: ({
      task,
      assigneeId,
    }: {
      task: Task;
      assigneeId: string | null;
    }) => api.updateTask(task.id, { assigneeId }),
    onMutate: ({ task }) => {
      setPendingAssignIds(current => {
        const next = new Set(current);
        next.add(task.id);
        return next;
      });
    },
    onSuccess: refreshTasks,
    onError: e =>
      notify(e instanceof Error ? e.message : t('Assignment failed'), true),
    onSettled: (_data, _error, variables) => {
      setPendingAssignIds(current => {
        if (!current.has(variables.task.id)) return current;
        const next = new Set(current);
        next.delete(variables.task.id);
        return next;
      });
    },
  });
  // The move menu. A state change goes to the end of the other column, and its
  // version check catches a card that somebody else has edited meanwhile.
  const changeState = useMutation({
    mutationFn: ({ task, state }: { task: Task; state: WorkflowState }) =>
      api.updateTask(task.id, {
        stateId: state.id,
        expectedVersion: task.version,
      }),
    onSuccess: async (_saved, { state }) => {
      await refreshTasks();
      notify(t('Moved to {state}.', { state: state.name }));
    },
    onError: reportMoveError,
  });
  const changeOrder = useMutation({
    mutationFn: ({ task, index }: { task: Task; index: number }) =>
      api.moveTask(task.id, task.stateId, index),
    onSuccess: refreshTasks,
    onError: reportMoveError,
  });

  function reportMoveError(error: unknown) {
    if (error instanceof ApiError && error.currentTask)
      handleConflictDetected(error.currentTask);
    else void refreshTasks();
    notify(error instanceof Error ? error.message : t('Move failed'), true);
  }

  async function createTask(input: TaskInput) {
    await create.mutateAsync(input);
  }

  async function updateTask(id: string, input: UpdateTaskInput) {
    await update.mutateAsync({ id, input });
  }

  async function archiveTask(id: string) {
    await archive.mutateAsync(id);
  }

  async function deleteTask(id: string) {
    await remove.mutateAsync(id);
  }

  function assignTask(task: Task, assigneeId: string | null) {
    if (pendingAssignIds.has(task.id)) return;
    assign.mutate({ task, assigneeId });
  }

  /** Settles when the board shows the result. Errors are already reported. */
  async function moveToState(task: Task, state: WorkflowState) {
    await changeState.mutateAsync({ task, state }).catch(() => undefined);
  }

  function moveToIndex(task: Task, index: number) {
    changeOrder.mutate({ task, index });
  }

  function handleConflictDetected(latestTask: Task) {
    const latestState = latestTask.state;
    if (latestState) {
      client.setQueryData<WorkflowState[]>(['states'], (current = []) =>
        current.some(state => state.id === latestState.id)
          ? current
          : [...current, latestState].sort((a, b) => a.position - b.position)
      );
    }
    if (latestTask.assignee) {
      const latestAssignee = latestTask.assignee;
      client.setQueryData<Assignee[]>(['assignees'], (current = []) =>
        current.some(person => person.id === latestAssignee.id)
          ? current
          : [...current, latestAssignee].sort((a, b) =>
              a.name.localeCompare(b.name)
            )
      );
    }
    client.setQueryData<Task[]>(['tasks', false], (current = []) =>
      latestTask.archivedAt
        ? current.filter(item => item.id !== latestTask.id)
        : current.map(item => (item.id === latestTask.id ? latestTask : item))
    );
    void Promise.all([
      client.invalidateQueries({ queryKey: ['states'] }),
      client.invalidateQueries({ queryKey: ['assignees'] }),
      refreshTasks(),
    ]);
  }

  return {
    createTask,
    updateTask,
    archiveTask,
    deleteTask,
    assignTask,
    moveToState,
    moveToIndex,
    moveBusy: changeState.isPending || changeOrder.isPending,
    handleConflictDetected,
    pendingAssignIds,
    editorBusy:
      create.isPending ||
      update.isPending ||
      archive.isPending ||
      remove.isPending,
    refreshTasks,
  };
}
