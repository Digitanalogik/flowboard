import { useTaskMutations } from '../hooks/useTaskMutations';
import type { Assignee, Task, TaskInput, WorkflowState } from '../types';
import { Modal } from './Modal';
import { TaskForm } from './TaskForm';

interface TaskEditorProps {
  task?: Task;
  defaultStateId: string;
  states: WorkflowState[];
  assignees: Assignee[];
  notify: (message: string, error?: boolean) => void;
  onClose: () => void;
}

export function TaskEditor({
  task,
  defaultStateId,
  states,
  assignees,
  notify,
  onClose,
}: TaskEditorProps) {
  const { create, update, archive, remove, busy } = useTaskMutations(notify);

  async function handleSubmit(input: TaskInput) {
    if (task) await update.mutateAsync({ id: task.id, input });
    else await create.mutateAsync(input);
    onClose();
  }

  function handleArchive() {
    if (
      !task ||
      !window.confirm('Archive this task? You can restore it later.')
    )
      return;
    archive.mutate(task.id, { onSuccess: () => onClose() });
  }

  function handleDelete() {
    if (!task) return;
    remove.mutate(task.id, { onSuccess: () => onClose() });
  }

  return (
    <Modal title={task ? 'Edit task' : 'Create task'} onClose={onClose} wide>
      <TaskForm
        task={task}
        defaultStateId={defaultStateId}
        states={states}
        assignees={assignees}
        busy={busy}
        onCancel={onClose}
        onSubmit={handleSubmit}
        onArchive={task ? handleArchive : undefined}
        onDelete={task ? handleDelete : undefined}
      />
    </Modal>
  );
}
