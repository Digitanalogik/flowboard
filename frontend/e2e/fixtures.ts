import { expect, type Locator, type Page } from '@playwright/test';
import type {
  Assignee,
  Task,
  UpdateTaskInput,
  WorkflowState,
} from '../src/types';

// Only HTTP is stubbed. Components, dnd-kit, sensors, layout and animations run
// in Chromium. This suite does not exercise PostgreSQL persistence.
export const states: WorkflowState[] = [
  {
    id: 'todo',
    name: 'To do',
    position: 0,
    color: '#2563eb',
    isCompletionState: false,
  },
  {
    id: 'doing',
    name: 'Doing',
    position: 1,
    color: '#d97706',
    isCompletionState: false,
  },
  {
    id: 'done',
    name: 'Done',
    position: 2,
    color: '#16a34a',
    isCompletionState: true,
  },
].map(state => ({
  ...state,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
}));

export function fixtureTask(
  id: string,
  state: WorkflowState,
  position: number,
  description = ''
): Task {
  return {
    id,
    title: `Task ${id.toUpperCase()}`,
    description,
    stateId: state.id,
    state,
    position,
    assigneeId: null,
    assignee: null,
    priority: 'MEDIUM',
    dueDate: null,
    version: 1,
    archivedAt: null,
    createdAt: '2026-09-30T00:00:00Z',
    updatedAt: '2026-09-30T00:00:00Z',
  };
}

export async function workspace(
  page: Page,
  holdMove = false,
  failMove = false,
  tallCards = false,
  options?: {
    customTasks?: Task[];
    assignees?: Assignee[];
    columns?: WorkflowState[];
  }
) {
  const columns = options?.columns ?? states;
  let tasks = options?.customTasks
    ? options.customTasks.map(task => ({ ...task }))
    : [
        fixtureTask(
          'a',
          states[0],
          0,
          'A taller card with enough description to exercise unequal card heights.'
        ),
        fixtureTask('b', states[0], 1),
        fixtureTask('c', states[1], 0),
        fixtureTask('d', states[1], 1),
      ];
  const assignees = options?.assignees ?? [];
  if (tallCards && !options?.customTasks) {
    for (const index of [0, 3]) {
      tasks[index].title =
        'A long task title that wraps onto many lines inside this narrow Kanban card. '
          .repeat(3)
          .slice(0, 200);
      tasks[index].description =
        'A detailed description that fills all three preview lines and makes card heights different. '.repeat(
          4
        );
    }
  }
  const moves: { id: string; stateId: string; targetIndex: number }[] = [];
  const patches: ({ id: string } & UpdateTaskInput)[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/states') return route.fulfill({ json: columns });
    if (url.pathname === '/api/assignees')
      return route.fulfill({ json: assignees });
    if (url.pathname.endsWith('/move')) {
      const input = route.request().postDataJSON();
      const id = url.pathname.split('/')[3];
      moves.push({ id, ...input });
      if (holdMove) await gate;
      if (failMove)
        return route.fulfill({
          status: 503,
          json: { message: 'Position save failed' },
        });
      const moving = tasks.find(task => task.id === id)!;
      const oldStateId = moving.stateId;
      const destination = tasks
        .filter(task => task.stateId === input.stateId && task.id !== id)
        .sort((a, b) => a.position - b.position);
      moving.stateId = input.stateId;
      moving.state = columns.find(state => state.id === input.stateId)!;
      destination.splice(input.targetIndex, 0, moving);
      destination.forEach((task, index) => {
        task.position = index;
      });
      if (oldStateId !== input.stateId)
        tasks
          .filter(task => task.stateId === oldStateId)
          .sort((a, b) => a.position - b.position)
          .forEach((task, index) => {
            task.position = index;
          });
      return route.fulfill({ json: moving });
    }
    if (url.pathname === '/api/tasks') return route.fulfill({ json: tasks });
    if (
      route.request().method() === 'PATCH' &&
      url.pathname.startsWith('/api/tasks/')
    ) {
      // A state change appends to the other column, as the backend does.
      const input = route.request().postDataJSON() as UpdateTaskInput;
      const id = url.pathname.split('/')[3];
      patches.push({ id, ...input });
      const changed = tasks.find(task => task.id === id)!;
      const stateId = input.stateId ?? changed.stateId;
      if (stateId !== changed.stateId) {
        const behind = tasks.filter(
          task =>
            task.stateId === changed.stateId && task.position > changed.position
        );
        for (const task of behind) task.position -= 1;
        changed.position = tasks.filter(
          task => task.stateId === stateId
        ).length;
        changed.state = columns.find(state => state.id === stateId)!;
      }
      Object.assign(changed, input, { version: changed.version + 1 });
      return route.fulfill({ json: changed });
    }
    return route.fulfill({
      status: 404,
      json: { message: 'Unknown test route' },
    });
  });
  await page.goto('/board');
  await expect(page.locator(`[data-task-id="${tasks[0].id}"]`)).toBeVisible();
  return { moves, patches, release };
}

export async function pickUp(page: Page, id = 'a') {
  const handle = page.getByRole('button', {
    name: `Drag Task ${id.toUpperCase()}`,
    exact: true,
  });
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2, {
    steps: 3,
  });
  await expect(page.locator('.drag-overlay-card')).toBeVisible();
}

export async function hoverBeforeC(page: Page) {
  const box = (await page.locator('[data-task-id="c"]').boundingBox())!;
  const point = { x: box.x + box.width / 2, y: box.y + 8 };
  await page.mouse.move(point.x, point.y, { steps: 16 });
  await expect(
    page.locator('[data-state-id="doing"] [data-task-id="a"]')
  ).toHaveClass(/drag-placeholder/);
  return point;
}

export async function bounds(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`Expected a visible element for ${locator}`);
  return box;
}

export function scrollGateTasks(count = 12) {
  return Array.from({ length: count }, (_, index) =>
    fixtureTask(
      `t${index + 1}`,
      states[0],
      index,
      `Task ${index + 1} description for the column scroll gate.`
    )
  );
}

export async function boardGeometry(page: Page) {
  return page.evaluate(() => {
    const rectOf = (element: HTMLElement) => {
      const rect = element.getBoundingClientRect();
      return {
        top: +rect.top.toFixed(1),
        bottom: +rect.bottom.toFixed(1),
        height: +rect.height.toFixed(1),
      };
    };
    const board = document.querySelector<HTMLElement>('.board')!;
    const doc = document.documentElement;
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollY: window.scrollY,
      documentScrollsVertically: doc.scrollHeight > doc.clientHeight + 1,
      board: {
        rect: rectOf(board),
        scrollLeft: board.scrollLeft,
        scrollTop: board.scrollTop,
        overflowX: getComputedStyle(board).overflowX,
      },
      columns: Array.from(
        document.querySelectorAll<HTMLElement>('.kanban-column')
      ).map(column => {
        const header = column.querySelector<HTMLElement>('.column-header')!;
        const list = column.querySelector<HTMLElement>('.task-list')!;
        const columnTop = column.getBoundingClientRect().top;
        return {
          stateId: column.dataset.stateId,
          column: rectOf(column),
          header: rectOf(header),
          headerOffset: +(
            header.getBoundingClientRect().top - columnTop
          ).toFixed(1),
          list: rectOf(list),
          listScrollTop: list.scrollTop,
          listScrollHeight: list.scrollHeight,
          listClientHeight: list.clientHeight,
        };
      }),
    };
  });
}

export async function dragPlaceholderReport(page: Page) {
  return page.evaluate(() => {
    const placeholder = document.querySelector<HTMLElement>(
      '.drag-placeholder[data-task-id]'
    )!;
    const list = placeholder.closest<HTMLElement>('.task-list')!;
    const placeholderRect = placeholder.getBoundingClientRect();
    const listRect = list.getBoundingClientRect();
    const doc = document.documentElement;
    return {
      stateId:
        placeholder.closest<HTMLElement>('[data-state-id]')!.dataset.stateId ??
        null,
      indexInColumn: Array.from(
        list.querySelectorAll<HTMLElement>('.task-card')
      ).findIndex(card => card.dataset.taskId === placeholder.dataset.taskId),
      listScrollTop: list.scrollTop,
      insideList:
        placeholderRect.top >= listRect.top - 2 &&
        placeholderRect.bottom <= listRect.bottom + 2,
      scrollY: window.scrollY,
      documentScrollsVertically: doc.scrollHeight > doc.clientHeight + 1,
    };
  });
}
