import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { Assignee, WorkflowState } from '../src/types';
import {
  boardGeometry,
  bounds,
  fixtureTask,
  scrollGateTasks,
  states,
  workspace,
} from './fixtures';

const deviceViewports = [
  { name: 'small smartphone', width: 320, height: 568 },
  { name: 'modern smartphone', width: 390, height: 844 },
  { name: 'palmbook', width: 1024, height: 600 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'ultrabook', width: 1366, height: 768 },
  { name: 'desktop', width: 1920, height: 1080 },
] as const;

for (const device of deviceViewports) {
  test(`multi-device usability and accessibility checks on ${device.name} (${device.width}x${device.height})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: device.width, height: device.height });
    const lightAssignee: Assignee = {
      id: 'light',
      name: 'Sunny Yellow',
      avatarColor: '#facc15',
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    };
    const darkAssignee: Assignee = {
      id: 'dark',
      name: 'Deep Blue',
      avatarColor: '#1d4ed8',
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    };
    const taskWithLight = {
      ...fixtureTask('a', states[0], 0, 'With light avatar and due date.'),
      assigneeId: lightAssignee.id,
      assignee: lightAssignee,
      dueDate: '2026-12-31',
    };
    const taskWithDark = {
      ...fixtureTask('b', states[0], 1, 'With dark avatar.'),
      assigneeId: darkAssignee.id,
      assignee: darkAssignee,
    };
    await workspace(page, false, false, false, {
      customTasks: [taskWithLight, taskWithDark],
      assignees: [lightAssignee, darkAssignee],
    });

    // Header actions retain accessible names across all breakpoints.
    await expect(
      page.getByRole('button', { name: 'Assignees', exact: true })
    ).toBeVisible();
    const workflowButton = page.getByRole('button', {
      name: 'Workflow',
      exact: true,
    });
    await expect(workflowButton).toBeVisible();

    // Drag handle meets WCAG 2.5.8 minimum target size (24x24px). A phone held
    // upright has a Move button for the thumb instead.
    const phone = device.width <= 640;
    const handleBox = await bounds(
      page.locator(
        `[data-task-id="a"] ${phone ? '.move-button' : '.drag-handle'}`
      )
    );
    expect(handleBox.width).toBeGreaterThanOrEqual(phone ? 44 : 24);
    expect(handleBox.height).toBeGreaterThanOrEqual(phone ? 44 : 24);
    const titleBox = await bounds(
      page.locator('[data-task-id="a"] .card-title')
    );
    expect(titleBox.width).toBeGreaterThanOrEqual(24);
    expect(titleBox.height).toBeGreaterThanOrEqual(24);

    // Columns stretch to matching full height.
    const todoBox = await bounds(page.locator('[data-state-id="todo"]'));
    const doneBox = await bounds(page.locator('[data-state-id="done"]'));
    expect(Math.abs(todoBox.height - doneBox.height)).toBeLessThanOrEqual(2);

    // Board typography stays readable even when space is tight.
    const fontSizes = await page.evaluate(
      heading => {
        const read = (selector: string) =>
          parseFloat(
            getComputedStyle(document.querySelector(selector)!).fontSize
          );
        return {
          heading: read(heading),
          title: read('[data-task-id="a"] .card-title'),
          description: read('[data-task-id="a"] .description-preview'),
          priority: read('[data-task-id="a"] .priority'),
          avatar: read('[data-task-id="a"] .avatar'),
          dueDate: read('[data-task-id="a"] .due-date'),
          assigneeSelect: read('[data-task-id="a"] .quick-assignee select'),
        };
      },
      phone ? '.state-tabs button' : '.column-header h2'
    );
    expect(fontSizes.heading).toBeGreaterThanOrEqual(phone ? 13 : 14);
    expect(fontSizes.title).toBeGreaterThanOrEqual(14);
    expect(fontSizes.description).toBeGreaterThanOrEqual(13);
    expect(fontSizes.priority).toBeGreaterThanOrEqual(12);
    expect(fontSizes.avatar).toBeGreaterThanOrEqual(11);
    expect(fontSizes.dueDate).toBeGreaterThanOrEqual(13);
    expect(fontSizes.assigneeSelect).toBeGreaterThanOrEqual(13);

    // Avatar text adapts to background luminance.
    await expect(page.locator('[data-task-id="a"] .avatar')).toHaveCSS(
      'color',
      'rgb(17, 24, 39)'
    );
    await expect(page.locator('[data-task-id="b"] .avatar')).toHaveCSS(
      'color',
      'rgb(255, 255, 255)'
    );

    // Workflow modal fits within viewport and .state-row does not crush or overflow.
    await workflowButton.click();
    const modal = page.locator('.modal');
    await expect(modal).toBeVisible();
    const modalBox = (await modal.boundingBox())!;
    expect(modalBox.height).toBeLessThanOrEqual(device.height);

    const stateRowMetrics = await page.evaluate(() => {
      const modalEl = document.querySelector<HTMLElement>('.modal')!;
      const modalRight = modalEl.getBoundingClientRect().right;
      const row = document.querySelector<HTMLElement>('.state-row')!;
      const saveBtn = row.querySelector<HTMLElement>('.button.small')!;
      return {
        rowRight: row.getBoundingClientRect().right,
        modalRight,
        saveWidth: saveBtn.getBoundingClientRect().width,
        rowScrollOverflow: row.scrollWidth - row.clientWidth,
      };
    });
    expect(stateRowMetrics.saveWidth).toBeGreaterThanOrEqual(40);
    expect(stateRowMetrics.rowScrollOverflow).toBeLessThanOrEqual(1);
    expect(stateRowMetrics.rowRight).toBeLessThanOrEqual(
      stateRowMetrics.modalRight + 1
    );
  });
}

test('BL-54 shares desktop space and keeps crowded columns scrollable inside the board', async ({
  page,
}) => {
  await workspace(page, false, false, false, {
    columns: [
      ...states,
      { ...states[0], id: 'extra', name: 'LongState'.repeat(6), position: 3 },
    ],
  });
  const board = page.locator('.board');
  const lanes = board.locator('.kanban-column');
  await expect(lanes).toHaveCount(4);
  for (const width of [1440, 1280, 1920, 1024, 320]) {
    await page.setViewportSize({ width, height: 600 });
    // The phone layout scrolls to the remembered state when it appears, so a
    // scroll made before that would be undone.
    await expect(page.locator('.state-tabs')).toHaveCount(width <= 640 ? 1 : 0);
    const widths = await lanes.evaluateAll(elements =>
      elements.map(el => el.getBoundingClientRect().width)
    );
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(1);
    expect(widths[0]).toBeGreaterThanOrEqual(width >= 768 ? 250 : 285);
    expect(widths[0]).toBeLessThanOrEqual(400);
    const overflow = await board.evaluate(
      el => el.scrollWidth - el.clientWidth
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
    if (width >= 1280) {
      expect(overflow).toBe(0);
      if (width <= 1440) {
        const first = await bounds(lanes.first());
        const last = await bounds(lanes.last());
        expect(width - last.x - last.width).toBeCloseTo(first.x, 0);
      }
    } else {
      expect(overflow).toBeGreaterThan(0);
      // On phones the lane can extend below the fold. Check its full width.
      const first = await bounds(lanes.first());
      expect(first.x).toBeGreaterThanOrEqual(0);
      expect(first.x + first.width).toBeLessThanOrEqual(width);
      await board.evaluate(el => {
        el.scrollLeft = el.scrollWidth;
      });
      const last = await bounds(lanes.last());
      expect(last.x).toBeGreaterThanOrEqual(0);
      expect(last.x + last.width).toBeLessThanOrEqual(width);
      await board.evaluate(el => {
        el.scrollLeft = 0;
      });
    }
  }
});

// ---------------------------------------------------------------------------
// BL-56 · the four default columns fit a half-width desktop window from
// 1,100 px because lanes may shrink to 250 px from tablet width upward. The
// phone layout keeps its 285 px lanes and the 400 px cap stays.
// ---------------------------------------------------------------------------

const fourDefaultColumns: WorkflowState[] = [
  states[0],
  states[1],
  { ...states[0], id: 'testing', name: 'Testing', position: 2 },
  { ...states[2], position: 3 },
];

async function boardOverflow(page: Page) {
  return page.evaluate(() => {
    const board = document.querySelector<HTMLElement>('.board')!;
    const doc = document.documentElement;
    return {
      boardOverflow: board.scrollWidth - board.clientWidth,
      pageOverflowX: Math.max(0, doc.scrollWidth - window.innerWidth),
      pageOverflowY: Math.max(0, doc.scrollHeight - window.innerHeight),
      columnWidths: Array.from(
        document.querySelectorAll<HTMLElement>('.kanban-column')
      ).map(column => column.getBoundingClientRect().width),
    };
  });
}

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): boolean {
  return (
    a.x + a.width - 0.5 > b.x &&
    b.x + b.width - 0.5 > a.x &&
    a.y + a.height - 0.5 > b.y &&
    b.y + b.height - 0.5 > a.y
  );
}

async function browserDate(
  page: Page,
  dueDate: string,
  options?: Intl.DateTimeFormatOptions
) {
  return page.evaluate(
    ({ date, format }) =>
      new Date(`${date}T00:00:00`).toLocaleDateString(undefined, format),
    { date: dueDate, format: options }
  );
}

test('BL-56 four default columns fit from 1,100 px without horizontal scroll', async ({
  page,
}) => {
  const year = new Date().getFullYear();
  const sameYearDate = `${year}-06-15`;
  const otherYearDate = `${year + 1}-06-15`;
  await workspace(page, false, false, false, {
    columns: fourDefaultColumns,
    customTasks: [
      {
        ...fixtureTask('dense', fourDefaultColumns[0], 0, 'Short description'),
        title:
          'A long card title that wraps inside a narrow lane without touching the priority badge. '.repeat(
            2
          ),
        priority: 'CRITICAL',
        dueDate: sameYearDate,
      },
      {
        ...fixtureTask('later', fourDefaultColumns[0], 1),
        dueDate: otherYearDate,
      },
    ],
  });
  const board = page.locator('.board');
  const lanes = board.locator('.kanban-column');
  await expect(lanes).toHaveCount(4);

  for (const width of [1100, 1177]) {
    await page.setViewportSize({ width, height: 900 });
    const report = await boardOverflow(page);
    expect(report.boardOverflow).toBe(0);
    expect(report.pageOverflowX).toBe(0);
    expect(report.pageOverflowY).toBe(0);
    expect(
      Math.max(...report.columnWidths) - Math.min(...report.columnWidths)
    ).toBeLessThan(1);
    expect(Math.min(...report.columnWidths)).toBeGreaterThanOrEqual(250);
    expect(Math.max(...report.columnWidths)).toBeLessThanOrEqual(400);
  }

  // At the 250 px minimum a CRITICAL badge, a long title and a date share one
  // card without overlapping, and the card never scrolls sideways.
  await page.setViewportSize({ width: 1024, height: 900 });
  expect((await boardOverflow(page)).columnWidths[0]).toBeCloseTo(250, 0);
  const card = page.locator('[data-task-id="dense"]');
  const title = await bounds(card.locator('.card-title'));
  const badge = await bounds(card.locator('.priority'));
  const meta = await bounds(card.locator('.card-meta'));
  const due = await bounds(card.locator('.due-date'));
  expect(overlaps(title, badge)).toBe(false);
  expect(overlaps(title, due)).toBe(false);
  expect(overlaps(badge, due)).toBe(false);
  expect(due.x).toBeGreaterThanOrEqual(meta.x);
  expect(due.x + due.width).toBeLessThanOrEqual(meta.x + meta.width + 1);
  expect(await card.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);

  // The visible label drops the current year, while the accessibility tree
  // keeps the full date.
  const sameYear = card.locator('.due-date');
  const sameYearShort = await browserDate(page, sameYearDate, {
    day: 'numeric',
    month: 'short',
  });
  await expect(sameYear.locator('span[aria-hidden="true"]')).toHaveText(
    sameYearShort
  );
  const sameYearFull = await browserDate(page, sameYearDate);
  const sameYearSnapshot = await sameYear.ariaSnapshot();
  expect(sameYearSnapshot).toContain(sameYearFull);
  expect(sameYearSnapshot).not.toContain(sameYearShort);

  const otherYear = page.locator('[data-task-id="later"] .due-date');
  const otherYearShort = await browserDate(page, otherYearDate, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  await expect(otherYear.locator('span[aria-hidden="true"]')).toHaveText(
    otherYearShort
  );
  expect(otherYearShort).toContain(String(year + 1));
  expect(await otherYear.ariaSnapshot()).toContain(
    await browserDate(page, otherYearDate)
  );
});

test('BL-56 five columns still scroll inside the board only', async ({
  page,
}) => {
  const year = new Date().getFullYear();
  const columns = [
    ...fourDefaultColumns,
    { ...states[2], id: 'shipped', name: 'Shipped', position: 4 },
  ];
  // Every lane carries a dated card, so no hidden date may stretch the page.
  const datedTasks = columns.map((state, index) => ({
    ...fixtureTask(`dated${index}`, state, 0, `Dated card ${index}.`),
    dueDate: `${year + 1}-07-${String(index + 10)}`,
  }));
  await page.setViewportSize({ width: 1100, height: 900 });
  await workspace(page, false, false, false, {
    columns,
    customTasks: datedTasks,
  });
  const board = page.locator('.board');
  const lanes = board.locator('.kanban-column');
  await expect(lanes).toHaveCount(5);
  const report = await boardOverflow(page);
  expect(report.boardOverflow).toBeGreaterThan(0);
  expect(report.pageOverflowX).toBe(0);
  expect(report.pageOverflowY).toBe(0);
  expect(Math.min(...report.columnWidths)).toBeGreaterThanOrEqual(250);

  // The last lane is reachable by scrolling the board, not the document.
  await board.evaluate(element => {
    element.scrollLeft = element.scrollWidth;
  });
  const last = await bounds(lanes.last());
  expect(last.x).toBeGreaterThanOrEqual(0);
  expect(last.x + last.width).toBeLessThanOrEqual(1100);
  expect(await page.evaluate(() => window.scrollX)).toBe(0);

  // The phone posture keeps the page scroll, but never sideways from a lane.
  await page.setViewportSize({ width: 390, height: 844 });
  const phone = await boardOverflow(page);
  expect(phone.boardOverflow).toBeGreaterThan(0);
  expect(phone.pageOverflowX).toBe(0);
});

test('BL-56 dated cards overflow their lane without scrolling the page', async ({
  page,
}) => {
  const year = new Date().getFullYear();
  const datedCards = Array.from({ length: 30 }, (_, index) => ({
    ...fixtureTask(
      `overflow${index}`,
      fourDefaultColumns[0],
      index,
      'Dated card in a long lane.'
    ),
    dueDate: `${year + 1}-06-${String((index % 28) + 1).padStart(2, '0')}`,
  }));
  await page.setViewportSize({ width: 1280, height: 900 });
  await workspace(page, false, false, false, {
    columns: fourDefaultColumns,
    customTasks: datedCards,
  });
  const lane = await page.evaluate(() => {
    const doc = document.documentElement;
    const list = document.querySelector<HTMLElement>(
      '[data-state-id="todo"] .task-list'
    )!;
    return {
      listScrolls: list.scrollHeight > list.clientHeight,
      pageOverflowX: Math.max(0, doc.scrollWidth - window.innerWidth),
      pageOverflowY: Math.max(0, doc.scrollHeight - window.innerHeight),
    };
  });
  expect(lane.listScrolls).toBe(true);
  expect(lane.pageOverflowX).toBe(0);
  expect(lane.pageOverflowY).toBe(0);

  // A wheel over the header must not drag the board off screen.
  await page.mouse.move(640, 24);
  await page.mouse.wheel(0, 240);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test('BL-56 the assignee picker keeps a 24 px target in a 250 px lane', async ({
  browser,
}) => {
  const person: Assignee = {
    id: 'person',
    name: 'Ada Lovelace',
    avatarColor: '#1d4ed8',
    createdAt: states[0].createdAt,
    updatedAt: states[0].updatedAt,
  };
  // Long month names plus a year give the widest date label across locales.
  const dueDate = `${new Date().getFullYear() + 1}-12-31`;
  for (const locale of ['en-US', 'de-DE', 'pt-BR']) {
    const context = await browser.newContext({
      locale,
      viewport: { width: 1024, height: 900 },
    });
    try {
      const page = await context.newPage();
      await workspace(page, false, false, false, {
        columns: fourDefaultColumns,
        assignees: [person],
        customTasks: [
          {
            ...fixtureTask('dense', fourDefaultColumns[0], 0, ''),
            title:
              'A long card title that wraps onto several lines in a narrow lane. '.repeat(
                2
              ),
            priority: 'CRITICAL',
            assigneeId: person.id,
            assignee: person,
            dueDate,
          },
        ],
      });
      const card = page.locator('[data-task-id="dense"]');
      const meta = await bounds(card.locator('.card-meta'));
      const picker = await bounds(card.locator('.quick-assignee select'));
      const due = await bounds(card.locator('.due-date'));
      expect(picker.width, `${locale} picker width`).toBeGreaterThanOrEqual(24);
      expect(picker.height, `${locale} picker height`).toBeGreaterThanOrEqual(
        24
      );
      expect(picker.x, `${locale} picker left`).toBeGreaterThanOrEqual(meta.x);
      expect(
        picker.x + picker.width,
        `${locale} picker right`
      ).toBeLessThanOrEqual(meta.x + meta.width + 1);
      expect(due.x + due.width, `${locale} date right`).toBeLessThanOrEqual(
        meta.x + meta.width + 1
      );
      expect(overlaps(picker, due), `${locale} picker over date`).toBe(false);
      expect(
        await card.evaluate(el => el.scrollWidth - el.clientWidth),
        `${locale} card overflow`
      ).toBe(0);
    } finally {
      await context.close();
    }
  }
});

// ---------------------------------------------------------------------------
// BL-41 · viewport-locked column scroll gates. The 1024x600 palmbook is the
// size where the BL-40 page-level scroll posture left no drop lane fully on
// screen; these gates measure the locked shell at that size and re-check touch
// on a phone (page scroll retained) and a tablet (locked shell).
// ---------------------------------------------------------------------------

test('BL-41 sticky header and isolated column scroll on the 1024x600 palmbook', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await workspace(page, false, false, false, {
    customTasks: scrollGateTasks(),
  });
  const before = await boardGeometry(page);
  // The board is bounded by the viewport instead of extending the document.
  expect(before.documentScrollsVertically).toBe(false);
  expect(before.scrollY).toBe(0);
  expect(before.board.overflowX).toBe('scroll');
  expect(before.columns[0].listScrollHeight).toBeGreaterThan(
    before.columns[0].listClientHeight + 100
  );

  // A wheel gesture over the tall column scrolls that column only.
  const todoList = page.locator('[data-state-id="todo"] .task-list');
  const listBox = (await todoList.boundingBox())!;
  await page.mouse.move(listBox.x + listBox.width / 2, listBox.y + 60);
  await page.mouse.wheel(0, 240);
  await expect
    .poll(() => todoList.evaluate(element => element.scrollTop))
    .toBeGreaterThan(50);

  await todoList.evaluate(element => {
    element.scrollTop = 300;
  });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const after = await boardGeometry(page);
  expect(after.columns[0].listScrollTop).toBe(300);
  expect(
    after.columns.slice(1).every(column => column.listScrollTop === 0)
  ).toBe(true);
  // Column headers keep their offset inside the column and their viewport
  // position while the list below them scrolls.
  for (const [index, column] of after.columns.entries()) {
    expect(column.headerOffset).toBe(before.columns[index].headerOffset);
    expect(column.header.top).toBe(before.columns[index].header.top);
    expect(column.header.bottom).toBe(before.columns[index].header.bottom);
  }
  // The document itself never scrolled.
  expect(after.scrollY).toBe(0);
  expect(after.documentScrollsVertically).toBe(false);
  expect(after.board.scrollTop).toBe(0);
});
