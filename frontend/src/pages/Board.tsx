import { useEffect, useMemo, useState } from 'react';
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { projectTasks, resolveDropTarget, taskIndex, type DropTarget } from '../dragAndDrop';
import { filterTasks } from '../filterTasks';
import { useBoardFilters } from '../hooks/useBoardFilters';
import type { Task, TaskInput } from '../types';
import { FilterBar } from '../components/FilterBar';
import { KanbanColumn } from '../components/KanbanColumn';
import { Modal } from '../components/Modal';
import { TaskCardPreview } from '../components/TaskCard';
import { TaskForm } from '../components/TaskForm';

function inputFromTask(task: Task, assigneeId = task.assigneeId): TaskInput {
  return { title: task.title, description: task.description, stateId: task.stateId, assigneeId, priority: task.priority, dueDate: task.dueDate };
}

interface SettlingDrop {
  id: string;
  target: DropTarget;
}

export function Board({ notify }: { notify: (message: string, error?: boolean) => void }) {
  const client = useQueryClient();
  const [editor, setEditor] = useState<{ task?: Task; stateId: string } | null>(null);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [settlingDrop, setSettlingDrop] = useState<SettlingDrop | null>(null);
  const statesQuery = useQuery({ queryKey: ['states'], queryFn: api.states });
  const assigneesQuery = useQuery({ queryKey: ['assignees'], queryFn: api.assignees });
  const tasksQuery = useQuery({ queryKey: ['tasks', false], queryFn: () => api.tasks(false) });
  const states = statesQuery.data ?? [];
  const assignees = assigneesQuery.data ?? [];
  const tasks = tasksQuery.data ?? [];
  const { filters, filtered, applyFilter, clearFilters } = useBoardFilters();
  const visibleTasks = useMemo(() => filterTasks(tasks, filters), [tasks, filters.search, filters.stateId, filters.assigneeId, filters.priority]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const activeTask = activeTaskId ? tasks.find((task) => task.id === activeTaskId) ?? null : null;
  const projectionTaskId = activeTaskId ?? settlingDrop?.id ?? null;
  const projectionTarget = activeTaskId ? dropTarget : settlingDrop?.target ?? null;
  const destinationState = projectionTarget ? states.find((state) => state.id === projectionTarget.stateId) : undefined;
  const boardTasks = useMemo(
    () => projectTasks(visibleTasks, projectionTaskId, projectionTarget, destinationState),
    [visibleTasks, projectionTaskId, projectionTarget, destinationState],
  );

  useEffect(() => {
    if (!settlingDrop) return;
    const settledTask = tasks.find((task) => task.id === settlingDrop.id);
    if (settledTask?.stateId === settlingDrop.target.stateId && taskIndex(tasks, settlingDrop.id) === settlingDrop.target.targetIndex) {
      setSettlingDrop(null);
    }
  }, [tasks, settlingDrop]);

  const refresh = () => client.invalidateQueries({ queryKey: ['tasks'] });
  const move = useMutation({
    mutationFn: ({ id, stateId, targetIndex }: { id: string; stateId: string; targetIndex: number }) => api.moveTask(id, stateId, targetIndex),
    onMutate: async ({ id, stateId, targetIndex }) => {
      await client.cancelQueries({ queryKey: ['tasks', false] });
      const previous = client.getQueryData<Task[]>(['tasks', false]) ?? [];
      const moving = previous.find((task) => task.id === id);
      const destinationState = states.find((state) => state.id === stateId);
      if (!moving || !destinationState) {
        setSettlingDrop(null);
        return { previous };
      }
      client.setQueryData<Task[]>(['tasks', false], projectTasks(previous, id, { stateId, targetIndex }, destinationState));
      return { previous };
    },
    onError: (error, _variables, context) => {
      if (context?.previous) client.setQueryData(['tasks', false], context.previous);
      setSettlingDrop(null);
      notify(error instanceof Error ? error.message : 'Move failed', true);
    },
    onSettled: refresh,
  });
  const create = useMutation({ mutationFn: api.createTask, onSuccess: async () => { await refresh(); setEditor(null); notify('Task created.'); } });
  const update = useMutation({ mutationFn: ({ id, input }: { id: string; input: TaskInput }) => api.updateTask(id, input), onSuccess: async () => { await refresh(); setEditor(null); notify('Task updated.'); } });
  const archive = useMutation({ mutationFn: api.archiveTask, onSuccess: async () => { await refresh(); setEditor(null); notify('Task moved to Archive.'); } });
  const remove = useMutation({ mutationFn: api.deleteTask, onSuccess: async () => { await refresh(); setEditor(null); notify('Task permanently deleted.'); } });
  const assign = useMutation({ mutationFn: ({ task, assigneeId }: { task: Task; assigneeId: string | null }) => api.updateTask(task.id, inputFromTask(task, assigneeId)), onSuccess: refresh, onError: (e) => notify(e instanceof Error ? e.message : 'Assignment failed', true) });

  function dragStart(event: DragStartEvent) {
    const id = String(event.active.id);
    const task = tasks.find((candidate) => candidate.id === id);
    const sourceIndex = taskIndex(tasks, id);
    if (!task || sourceIndex < 0 || filtered) return;
    setSettlingDrop(null);
    setActiveTaskId(id);
    setDropTarget({ stateId: task.stateId, targetIndex: sourceIndex });
  }

  function targetFromEvent(event: DragMoveEvent): DropTarget | null {
    if (!event.over) return null;
    return resolveDropTarget(tasks, {
      activeId: String(event.active.id),
      overId: String(event.over.id),
      activeRect: event.active.rect.current.translated,
      overRect: event.over.rect,
    });
  }

  function dragMove(event: DragMoveEvent) {
    if (!event.over) {
      setDropTarget(null);
      return;
    }
    if (String(event.over.id) === String(event.active.id)) return;
    const target = targetFromEvent(event);
    const validTarget = target && states.some((state) => state.id === target.stateId) ? target : null;
    setDropTarget((current) => current?.stateId === validTarget?.stateId && current?.targetIndex === validTarget?.targetIndex ? current : validTarget);
  }

  function clearDrag() {
    setActiveTaskId(null);
    setDropTarget(null);
  }

  function dragEnd(event: DragEndEvent) {
    const id = String(event.active.id);
    const target = event.over && String(event.over.id) === id ? dropTarget : targetFromEvent(event);
    if (!event.over || !target || filtered || !states.some((state) => state.id === target.stateId)) {
      clearDrag();
      return;
    }
    const task = tasks.find((item) => item.id === id);
    const sourceIndex = taskIndex(tasks, id);
    if (!task || sourceIndex < 0 || (target.stateId === task.stateId && target.targetIndex === sourceIndex)) {
      clearDrag();
      return;
    }
    setSettlingDrop({ id, target });
    clearDrag();
    move.mutate({ id, stateId: target.stateId, targetIndex: target.targetIndex });
  }

  if (statesQuery.isLoading || assigneesQuery.isLoading || tasksQuery.isLoading) return <div className="loading-panel"><span className="spinner" />Loading workspace…</div>;
  const queryError = statesQuery.error ?? assigneesQuery.error ?? tasksQuery.error;
  if (queryError) return <div className="empty-state error-state"><strong>Could not load the board.</strong><span>{queryError.message}</span><button className="button" onClick={() => void Promise.all([statesQuery.refetch(), assigneesQuery.refetch(), tasksQuery.refetch()])}>Try again</button></div>;

  const shownStates = filters.stateId ? states.filter((state) => state.id === filters.stateId) : states;
  return <>
    <FilterBar
      filters={filters}
      states={states.map((state) => ({ id: state.id, name: state.name }))}
      assignees={assignees.map((person) => ({ id: person.id, name: person.name }))}
      shownCount={visibleTasks.length}
      onFilterChange={applyFilter}
      onClear={clearFilters}
    />
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={dragStart}
      onDragMove={dragMove}
      onDragOver={dragMove}
      onDragCancel={clearDrag}
      onDragEnd={dragEnd}
    >
      <main className="board" aria-label="Kanban board">
        {shownStates.map((state) => <KanbanColumn key={state.id} state={state} tasks={boardTasks.filter((task) => task.stateId === state.id).sort((a, b) => a.position - b.position)} assignees={assignees} dragDisabled={filtered || move.isPending} activeTaskId={activeTaskId} isDropTarget={dropTarget?.stateId === state.id} onAdd={() => setEditor({ stateId: state.id })} onEdit={(task) => setEditor({ task, stateId: task.stateId })} onAssign={(task, assigneeId) => assign.mutate({ task, assigneeId })} />)}
      </main>
      <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)' }} zIndex={1000}>
        {activeTask ? <TaskCardPreview task={activeTask} /> : null}
      </DragOverlay>
    </DndContext>
    {editor && <Modal title={editor.task ? 'Edit task' : 'Create task'} onClose={() => setEditor(null)} wide><TaskForm task={editor.task} defaultStateId={editor.stateId} states={states} assignees={assignees} busy={create.isPending || update.isPending || archive.isPending || remove.isPending} onCancel={() => setEditor(null)} onSubmit={async (input) => { editor.task ? await update.mutateAsync({ id: editor.task.id, input }) : await create.mutateAsync(input); }} onArchive={editor.task ? async () => { if (window.confirm('Archive this task? You can restore it later.')) await archive.mutateAsync(editor.task!.id); } : undefined} onDelete={editor.task ? async () => { await remove.mutateAsync(editor.task!.id); } : undefined} /></Modal>}
  </>;
}
