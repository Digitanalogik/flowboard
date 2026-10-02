import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import type { Task, TaskInput } from '../types';

function inputFromTask(task: Task, assigneeId: string | null): TaskInput {
  return {
    title: task.title,
    description: task.description,
    stateId: task.stateId,
    assigneeId,
    priority: task.priority,
    dueDate: task.dueDate,
  };
}

export function useTaskMutations(
  notify: (message: string, error?: boolean) => void
) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ['tasks'] });

  const create = useMutation({
    mutationFn: api.createTask,
    onSuccess: async () => {
      await refresh();
      notify('Task created.');
    },
    onError: error =>
      notify(error instanceof Error ? error.message : 'Create failed', true),
  });
  const update = useMutation({
    mutationFn: ({ id, input }: { id: string; input: TaskInput }) =>
      api.updateTask(id, input),
    onSuccess: async () => {
      await refresh();
      notify('Task updated.');
    },
    onError: error =>
      notify(error instanceof Error ? error.message : 'Update failed', true),
  });
  const archive = useMutation({
    mutationFn: api.archiveTask,
    onSuccess: async () => {
      await refresh();
      notify('Task moved to Archive.');
    },
    onError: error =>
      notify(error instanceof Error ? error.message : 'Archive failed', true),
  });
  const remove = useMutation({
    mutationFn: api.deleteTask,
    onSuccess: async () => {
      await refresh();
      notify('Task permanently deleted.');
    },
    onError: error =>
      notify(error instanceof Error ? error.message : 'Delete failed', true),
  });
  const assign = useMutation({
    mutationFn: ({
      task,
      assigneeId,
    }: {
      task: Task;
      assigneeId: string | null;
    }) => api.updateTask(task.id, inputFromTask(task, assigneeId)),
    onSuccess: refresh,
    onError: error =>
      notify(
        error instanceof Error ? error.message : 'Assignment failed',
        true
      ),
  });

  return {
    create,
    update,
    archive,
    remove,
    assign,
    busy:
      create.isPending ||
      update.isPending ||
      archive.isPending ||
      remove.isPending,
  };
}
