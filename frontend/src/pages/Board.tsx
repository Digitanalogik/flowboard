import { useCallback, useMemo, useState } from 'react';
import { DndContext, DragOverlay } from '@dnd-kit/core';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { FilterBar } from '../components/FilterBar';
import { KanbanColumn } from '../components/KanbanColumn';
import { Modal } from '../components/Modal';
import { TaskCardPreview } from '../components/TaskCard';
import { TaskForm } from '../components/TaskForm';
import { useBoardDrag } from '../hooks/useBoardDrag';
import { useBoardFilters } from '../hooks/useBoardFilters';
import { useTaskMutations } from '../hooks/useTaskMutations';
import type { Task } from '../types';

export function Board({
  notify,
}: {
  notify: (message: string, error?: boolean) => void;
}) {
  const [editor, setEditor] = useState<{ task?: Task; stateId: string } | null>(
    null
  );
  const closeEditor = useCallback(() => setEditor(null), []);
  const statesQuery = useQuery({ queryKey: ['states'], queryFn: api.states });
  const assigneesQuery = useQuery({
    queryKey: ['assignees'],
    queryFn: api.assignees,
  });
  const tasksQuery = useQuery({
    queryKey: ['tasks', false],
    queryFn: ({ signal }) => api.tasks(false, signal),
  });
  const states = useMemo(() => statesQuery.data ?? [], [statesQuery.data]);
  const assignees = assigneesQuery.data ?? [];
  const tasks = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);
  const {
    filters,
    filtered,
    visibleTasks,
    shownStates,
    setFilter,
    clearFilters,
  } = useBoardFilters({ tasks, states });
  const mutations = useTaskMutations({
    notify,
    onEditorSuccess: closeEditor,
  });
  const drag = useBoardDrag({
    tasks,
    visibleTasks,
    states,
    filtered,
    notify,
  });

  if (statesQuery.isLoading || assigneesQuery.isLoading || tasksQuery.isLoading)
    return (
      <div className="loading-panel">
        <span className="spinner" />
        Loading workspace…
      </div>
    );
  const queryError =
    statesQuery.error ?? assigneesQuery.error ?? tasksQuery.error;
  if (
    queryError &&
    (!statesQuery.data || !assigneesQuery.data || !tasksQuery.data)
  )
    return (
      <div className="empty-state error-state">
        <strong>Could not load the board.</strong>
        <span>{queryError.message}</span>
        <button
          className="button"
          onClick={() =>
            void Promise.all([
              statesQuery.refetch(),
              assigneesQuery.refetch(),
              tasksQuery.refetch(),
            ])
          }
        >
          Try again
        </button>
      </div>
    );

  return (
    <>
      <FilterBar
        filters={filters}
        states={states}
        assignees={assignees}
        filtered={filtered}
        disabled={drag.controlsDisabled}
        visibleCount={visibleTasks.length}
        onFilterChange={setFilter}
        onClear={clearFilters}
      />
      {queryError && (
        <p className="filter-note" role="status">
          Could not refresh the board. Showing the last loaded tasks.{' '}
          <button
            className="link-button"
            onClick={() => void mutations.refreshTasks()}
          >
            Retry
          </button>
        </p>
      )}
      {filtered && (
        <p className="filter-note">
          Active filters are stored in the URL. Dragging is paused until filters
          are cleared to keep persistent ordering unambiguous.
        </p>
      )}
      <DndContext {...drag.dndContextProps}>
        <main
          ref={drag.boardRef}
          className="board"
          aria-label="Kanban board"
          aria-busy={drag.busy}
          tabIndex={-1}
        >
          {shownStates.map(state => (
            <KanbanColumn
              key={state.id}
              state={state}
              tasks={drag.boardTasks
                .filter(task => task.stateId === state.id)
                .sort((a, b) => a.position - b.position)}
              assignees={assignees}
              dragDisabled={drag.dragDisabled}
              busy={drag.controlsDisabled}
              pendingAssignIds={mutations.pendingAssignIds}
              activeTaskId={drag.activeTaskId}
              isDropTarget={drag.projectionTarget?.stateId === state.id}
              onAdd={() => setEditor({ stateId: state.id })}
              onEdit={task => setEditor({ task, stateId: task.stateId })}
              onAssign={mutations.assignTask}
            />
          ))}
        </main>
        <DragOverlay
          className="task-drag-overlay"
          dropAnimation={null}
          zIndex={1000}
        >
          {drag.activeTask ? <TaskCardPreview task={drag.activeTask} /> : null}
        </DragOverlay>
      </DndContext>
      {editor && (
        <Modal
          title={editor.task ? 'Edit task' : 'Create task'}
          onClose={closeEditor}
          wide
          // Archiving a task removes its card and moving it to another column
          // mounts a new card, so the trigger can be gone on close. Fall back to
          // the board region instead of losing focus to <body>.
          restoreFocusFallbackRef={drag.boardRef}
        >
          {editor.task ? (
            <TaskForm
              task={editor.task}
              defaultStateId={editor.stateId}
              states={states}
              assignees={assignees}
              busy={mutations.editorBusy}
              onCancel={closeEditor}
              onSubmit={async input => {
                const taskId = editor.task?.id;
                if (taskId) await mutations.updateTask(taskId, input);
              }}
              onConflictDetected={mutations.handleConflictDetected}
              onArchive={async () => {
                const taskId = editor.task?.id;
                if (taskId) await mutations.archiveTask(taskId);
              }}
              onDelete={async () => {
                const taskId = editor.task?.id;
                if (taskId) await mutations.deleteTask(taskId);
              }}
            />
          ) : (
            <TaskForm
              defaultStateId={editor.stateId}
              states={states}
              assignees={assignees}
              busy={mutations.editorBusy}
              onCancel={closeEditor}
              onSubmit={async input => {
                await mutations.createTask(input);
              }}
            />
          )}
        </Modal>
      )}
    </>
  );
}
