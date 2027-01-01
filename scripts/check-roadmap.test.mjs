import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  DELIVERED_FILE,
  MAX_DELIVERED_OUTCOME_LENGTH,
  MAX_OPEN_OUTCOME_LENGTH,
  ROADMAP_FILE,
  checkedDocs,
  frontier,
  validateRepo,
} from './check-roadmap.mjs';

const validRoadmap = String.raw`| ID | Priority / size | Stream | After | Evidence | Outcome |
| BL-01 | P0 M | WS-2 | - | AUD-01 | valid \| outcome |
`;
const validAudit = String.raw`| ID | Evidence | Finding |
| AUD-01 | Observed | valid |
`;

function formatDependsOn(after = '-') {
  if (!after || after === '-') return 'None.';
  return after
    .split(', ')
    .map(dep => `\`${dep}\``)
    .join(', ');
}

function buildSpec({
  goal = 'Deliver the slice.',
  dependsOn = 'None.',
  writePaths = 'None.',
  steps = 'Execute steps.',
  accept = 'All checks pass.',
} = {}) {
  return [
    '# Spec',
    '',
    '## Goal',
    '',
    goal,
    '',
    '## Depends on',
    '',
    dependsOn,
    '',
    '## Write paths',
    '',
    writePaths,
    '',
    '## Steps',
    '',
    steps,
    '',
    '## Accept',
    '',
    accept,
    '',
  ].join('\n');
}

function openItemsIn(roadmap) {
  const items = new Map();
  for (const line of roadmap.split('\n')) {
    if (!/^\s*\|\s*BL-/.test(line)) continue;
    const cells = line
      .split(/(?<!\\)\|/)
      .map(cell => cell.replace(/\\\|/g, '|').trim());
    const [, id, , , after] = cells;
    if (id) items.set(id, { after: after || '-' });
  }
  return items;
}

function makeFixture(
  t,
  {
    roadmap = validRoadmap,
    delivered = '',
    audit = validAudit,
    documents = {},
    specs = {},
    extraBacklogFiles = {},
  } = {}
) {
  const root = mkdtempSync(join(tmpdir(), 'flowboard-roadmap-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const registers = {
    [ROADMAP_FILE]: roadmap,
    [DELIVERED_FILE]: delivered,
    'docs/AUDIT_REPORT.md': audit,
  };
  for (const doc of checkedDocs) {
    const path = join(root, doc);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, registers[doc] ?? documents[doc] ?? '');
  }
  const openItems = openItemsIn(roadmap);
  const allSpecIds = new Set([...openItems.keys(), ...Object.keys(specs)]);
  for (const id of allSpecIds) {
    const defaultAfter = openItems.get(id)?.after ?? '-';
    const content = Object.hasOwn(specs, id)
      ? specs[id]
      : buildSpec({ dependsOn: formatDependsOn(defaultAfter) });
    if (content === null || content === undefined) continue;
    const specPath = join(root, 'docs/backlog', `${id}.md`);
    mkdirSync(dirname(specPath), { recursive: true });
    writeFileSync(specPath, content);
  }
  for (const [name, content] of Object.entries(extraBacklogFiles)) {
    const filePath = join(root, 'docs/backlog', name);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, content);
  }
  return root;
}

function runValidator(root) {
  return validateRepo(root);
}

test('accepts escaped pipes and valid cross-document references', t => {
  const root = makeFixture(t, {
    documents: { 'AGENTS.md': 'See BL-01 and AUD-01.' },
  });
  assert.deepEqual(runValidator(root), {
    itemCount: 1,
    findingCount: 1,
    checkedDocCount: checkedDocs.length,
  });
});

test('rejects a higher-priority item depending on a lower-priority item', t => {
  const roadmap = String.raw`| BL-01 | P0 M | WS-2 | BL-02 | AUD-01 | inversion |
| BL-02 | P2 M | WS-2 | - | AUD-02 | lower priority |
`;
  const audit = `${validAudit}| AUD-02 | Observed | lower priority |\n`;
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap, audit })),
    /Priority inversion: BL-01/
  );
});

test('rejects dependency cycles', t => {
  const roadmap = String.raw`| BL-01 | P0 M | WS-2 | BL-02 | AUD-01 | cycle |
| BL-02 | P0 M | WS-2 | BL-01 | AUD-02 | cycle |
`;
  const audit = `${validAudit}| AUD-02 | Observed | cycle |\n`;
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap, audit })),
    /Cycle:/
  );
});

test('rejects malformed rows and unknown finding references', t => {
  const malformed = String.raw`| BL-01 | P0 M | WS-2 | - | AUD-01 |
`;
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap: malformed })),
    /Missing closing pipe|Wrong field count/
  );

  const unknownFinding = String.raw`| BL-01 | P0 M | WS-2 | - | AUD-99 | unknown |
`;
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap: unknownFinding })),
    /Unknown finding AUD-99/
  );
});

test('rejects unknown BL and AUD references in checked documents and backlog specs', t => {
  assert.throws(
    () =>
      runValidator(
        makeFixture(t, { documents: { 'README.md': 'Unknown BL-99.' } })
      ),
    /Unknown reference BL-99 in README.md/
  );

  assert.throws(
    () =>
      runValidator(
        makeFixture(t, { documents: { '.clinerules': 'Unknown AUD-99.' } })
      ),
    /Unknown reference AUD-99 in .clinerules/
  );

  assert.throws(
    () =>
      runValidator(
        makeFixture(t, {
          specs: { 'BL-01': buildSpec({ steps: 'Compare against BL-99.' }) },
        })
      ),
    /Unknown reference BL-99 in docs\/backlog\/BL-01\.md/
  );

  assert.throws(
    () =>
      runValidator(
        makeFixture(t, {
          specs: { 'BL-01': buildSpec({ accept: 'Resolves AUD-99.' }) },
        })
      ),
    /Unknown reference AUD-99 in docs\/backlog\/BL-01\.md/
  );
});

test('frontier reports ready rows, blockers, and write-path collisions', t => {
  const roadmap = [
    '| BL-01 | P0 M | WS-1 | BL-02 | AUD-01 | Update task service and docs. |',
    '| BL-03 | P0 M | WS-2 | - | AUD-03 | Add task service checks and UI components. |',
    '| BL-04 | P0 M | WS-3 | BL-01 | AUD-04 | Follow-up UI slice. |',
  ].join('\n');
  const root = makeFixture(t, {
    roadmap,
    delivered: '| BL-02 | AUD-02 | `abc1234` | Shipped. |',
    specs: {
      'BL-01': buildSpec({
        dependsOn: '`BL-02`',
        writePaths: '`backend/src/tasks/tasks.service.ts`, `docs/`',
      }),
      'BL-03': buildSpec({
        writePaths:
          '`backend/src/tasks/tasks.service.ts`, `frontend/src/components/{A,B}.tsx`',
      }),
      'BL-04': buildSpec({
        dependsOn: '`BL-01`',
        writePaths: '`other.ts`',
      }),
    },
  });
  const result = frontier(root);
  assert.deepEqual(
    result.ready.map(item => item.id),
    ['BL-01', 'BL-03']
  );
  assert.deepEqual(result.blocked, [{ id: 'BL-04', needs: ['BL-01'] }]);
  assert.deepEqual(result.collisions, [
    {
      a: 'BL-01',
      b: 'BL-03',
      path: 'backend/src/tasks/tasks.service.ts',
    },
  ]);
  assert.deepEqual(result.ready[1].writes, [
    'backend/src/tasks/tasks.service.ts',
    'frontend/src/components/A.tsx',
    'frontend/src/components/B.tsx',
  ]);
  // Delivered rows resolve their findings; open rows keep theirs open.
  assert.deepEqual(result.openFindings, ['AUD-01', 'AUD-03', 'AUD-04']);
});

test('never offers maintainer-gated rows or delivered children as work', t => {
  const roadmap = [
    '| BL-01 | P2 S | WS-4 | - | AUD-01 | Launch gate. **Waits on maintainer:** staging cluster and sign-off |',
    '| BL-02 | P3 L | WS-3 | - | - | Ideas. **Split:** none **Waits on maintainer:** pick one |',
    '| BL-03 | P2 L | WS-1 | - | - | Umbrella. **Split:** BL-04, BL-05 |',
    '| BL-05 | P2 S | WS-1 | - | - | **Parent:** BL-03. Remaining child. |',
    '| BL-06 | P2 L | WS-1 | - | - | Finished umbrella. **Split:** BL-04, BL-07 |',
    '| BL-08 | P2 L | WS-1 | - | - | Launch gate. **Split:** BL-04, BL-07 **Waits on maintainer:** staging evidence and sign-off |',
  ].join('\n');
  const root = makeFixture(t, {
    roadmap,
    delivered: [
      '| BL-04 | - | `ws/bl04-child` | First child. |',
      '| BL-07 | - | `abc1234` | Second child. |',
    ].join('\n'),
    specs: { 'BL-02': buildSpec({ writePaths: 'None.' }) },
  });
  const result = frontier(root);
  assert.deepEqual(
    result.ready.map(item => item.id),
    ['BL-05']
  );
  assert.deepEqual(
    result.maintainer.map(item => [item.id, item.note]),
    [
      ['BL-01', 'staging cluster and sign-off'],
      ['BL-02', 'pick one'],
      // An umbrella whose children are all delivered still waits on the
      // maintainer when it carries a sign-off note; it must never surface
      // as claimable work or as an "all delivered, close it" umbrella.
      ['BL-08', 'staging evidence and sign-off'],
    ]
  );
  assert.deepEqual(result.needsSplit, []);
  assert.deepEqual(
    result.umbrellas.map(item => [item.id, item.children]),
    [
      ['BL-03', ['BL-05']],
      ['BL-06', []],
    ]
  );
  assert.equal(runValidator(root).itemCount, 8);
});

test('rejects bracket globs in write paths', t => {
  const roadmap = [
    '| BL-01 | P2 S | WS-1 | - | AUD-01 | Assignee endpoint slice. |',
  ].join('\n');
  const root = makeFixture(t, {
    roadmap,
    specs: {
      'BL-01': buildSpec({
        writePaths: '`backend/src/[a]ssignees/assignees.controller.ts`',
      }),
    },
  });
  // A bracket class expands to a real directory, so accepting it would
  // reserve nothing and hide the collision with backend/src/assignees/.
  assert.throws(
    () => runValidator(root),
    /Invalid write path "backend\/src\/\[a\]ssignees/
  );
});

test('keeps L rows out of the claimable list until they are split', t => {
  const roadmap = [
    '| BL-01 | P2 L | WS-1 | - | AUD-01 | Auth umbrella. **Split:** BL-02, BL-03 |',
    '| BL-02 | P2 M | WS-1 | - | AUD-01 | **Parent:** BL-01. Backend auth guard. |',
    '| BL-03 | P2 M | WS-1 | BL-02 | AUD-01 | **Parent:** BL-01. OIDC session flow. |',
    '| BL-04 | P2 L | WS-1 | - | AUD-01 | Multi-tenant seam. **Split:** pending — needs two slices |',
  ].join('\n');
  const root = makeFixture(t, {
    roadmap,
    specs: {
      'BL-01': buildSpec({ writePaths: '`backend/src/auth/`' }),
      'BL-02': buildSpec({ writePaths: '`backend/src/auth/guard.ts`' }),
      'BL-03': buildSpec({
        dependsOn: '`BL-02`',
        writePaths: '`backend/src/auth/session.ts`',
      }),
      'BL-04': buildSpec({ writePaths: '`backend/src/`' }),
    },
  });
  const result = frontier(root);
  assert.deepEqual(
    result.ready.map(item => item.id),
    ['BL-02']
  );
  assert.deepEqual(result.umbrellas, [
    {
      id: 'BL-01',
      rank: 'P2 L',
      stream: 'WS-1',
      children: ['BL-02', 'BL-03'],
      needs: [],
    },
  ]);
  assert.deepEqual(result.needsSplit, [
    { id: 'BL-04', rank: 'P2 L', stream: 'WS-1', needs: [], note: 'pending' },
  ]);
  assert.deepEqual(result.blocked, [{ id: 'BL-03', needs: ['BL-02'] }]);
});

test('reserves root files, directories, and paths from Write paths only', t => {
  const roadmap = [
    '| BL-01 | P0 M | WS-3 | - | AUD-01 | Viewport scroll and register cleanup. |',
    '| BL-02 | P0 M | WS-2 | - | AUD-02 | Sibling slice referencing shared files in prose. |',
  ].join('\n');
  const audit = `${validAudit}| AUD-02 | Observed | second |\n`;
  const root = makeFixture(t, {
    roadmap,
    audit,
    specs: {
      'BL-01': buildSpec({
        goal: 'Adjust `.board` and `backend/src/shared.ts` behavior.',
        writePaths: [
          '- `frontend/src/styles.css`',
          '- `Makefile`',
          '- `docs/backlog/`',
        ].join('\n'),
        steps:
          'Update `.board` and `.kanban-column` without touching `backend/src/shared.ts`.',
        accept: 'Verified alongside `backend/src/shared.ts`.',
      }),
      'BL-02': buildSpec({
        goal: 'Inspect `backend/src/shared.ts` and `Makefile` semantics.',
        writePaths: '`scripts/check-roadmap.mjs`',
        steps:
          'Keep `frontend/src/styles.css` and `backend/src/shared.ts` untouched.',
        accept: 'Passes when `Makefile` runs.',
      }),
    },
  });
  const result = frontier(root);
  assert.deepEqual(result.ready[0].writes, [
    'frontend/src/styles.css',
    'Makefile',
    'docs/backlog/',
  ]);
  assert.deepEqual(result.ready[1].writes, ['scripts/check-roadmap.mjs']);
  assert.deepEqual(result.collisions, []);
  assert.equal(runValidator(root).itemCount, 2);
});

test('rejects claimable rows that share a write path', t => {
  const roadmap = [
    '| BL-01 | P0 M | WS-1 | - | AUD-01 | First task service change. |',
    '| BL-02 | P0 M | WS-1 | - | AUD-02 | Second task service change. |',
  ].join('\n');
  const audit = `${validAudit}| AUD-02 | Observed | second |\n`;
  const specs = {
    'BL-01': buildSpec({ writePaths: '`backend/src/tasks/tasks.service.ts`' }),
    'BL-02': buildSpec({ writePaths: '`backend/src/tasks/tasks.service.ts`' }),
  };
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap, audit, specs })),
    /Open rows share write paths.*BL-01 ~ BL-02/
  );
});

test('reserves write paths for every open row, not only the ready ones', t => {
  const audit = `${validAudit}| AUD-02 | Observed | second |\n| AUD-03 | Observed | third |\n`;
  const roadmap = [
    '| BL-01 | P0 M | WS-1 | - | AUD-01 | Ready task service change. |',
    '| BL-02 | P0 M | WS-1 | BL-03 | AUD-02 | Blocked task service change. |',
    '| BL-03 | P0 S | WS-1 | - | AUD-03 | Open prerequisite. |',
  ].join('\n');
  const specs = {
    'BL-01': buildSpec({ writePaths: '`backend/src/tasks/tasks.service.ts`' }),
    'BL-02': buildSpec({
      dependsOn: '`BL-03`',
      writePaths: '`backend/src/tasks/tasks.service.ts`',
    }),
    'BL-03': buildSpec({ writePaths: 'None.' }),
  };
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap, audit, specs })),
    /Open rows share write paths.*BL-01 ~ BL-02/
  );

  const serialized = [
    '| BL-01 | P0 M | WS-1 | - | AUD-01 | Ready task service change. |',
    '| BL-02 | P0 M | WS-1 | BL-01, BL-03 | AUD-02 | Blocked task service change. |',
    '| BL-03 | P0 S | WS-1 | - | AUD-03 | Open prerequisite. |',
  ].join('\n');
  const serializedSpecs = {
    ...specs,
    'BL-02': buildSpec({
      dependsOn: '`BL-01`, `BL-03`',
      writePaths: '`backend/src/tasks/tasks.service.ts`',
    }),
  };
  assert.doesNotThrow(() =>
    runValidator(
      makeFixture(t, { roadmap: serialized, audit, specs: serializedSpecs })
    )
  );
});

test('requires L rows to declare a split and children to name their parent', t => {
  const untriaged =
    '| BL-01 | P2 L | WS-1 | - | AUD-01 | Untriaged large auth item. |\n';
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap: untriaged })),
    /Untriaged L item BL-01/
  );

  const orphanChild = [
    '| BL-01 | P2 L | WS-1 | - | AUD-01 | Auth umbrella. **Split:** BL-02, BL-03 |',
    '| BL-02 | P2 M | WS-1 | - | AUD-01 | Missing parent tag. |',
    '| BL-03 | P2 M | WS-1 | - | AUD-01 | **Parent:** BL-01. Tagged child. |',
  ].join('\n');
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap: orphanChild })),
    /Child slice BL-02 must carry \*\*Parent:\*\* BL-01/
  );

  const childWaitsOnUmbrella = [
    '| BL-01 | P2 L | WS-1 | - | AUD-01 | Auth umbrella. **Split:** BL-02, BL-03 |',
    '| BL-02 | P2 M | WS-1 | BL-01 | AUD-01 | **Parent:** BL-01. Waits on umbrella. |',
    '| BL-03 | P2 M | WS-1 | - | AUD-01 | **Parent:** BL-01. Independent child. |',
  ].join('\n');
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap: childWaitsOnUmbrella })),
    /Child slice BL-02 must not wait on its umbrella BL-01/
  );
});

test('requires delivered rows to cite a branch or commit and stay short', t => {
  const deliveredOnly = delivered =>
    makeFixture(t, { roadmap: '', delivered: `${delivered}\n` });

  for (const merged of ['`abc1234`', '`ws/bl01-first-slice`']) {
    const root = deliveredOnly(`| BL-01 | AUD-01 | ${merged} | Shipped. |`);
    assert.deepEqual(runValidator(root), {
      itemCount: 1,
      findingCount: 1,
      checkedDocCount: checkedDocs.length,
    });
  }
  for (const merged of ['merged', 'abc1234', '`soon`']) {
    assert.throws(
      () =>
        runValidator(
          deliveredOnly(`| BL-01 | AUD-01 | ${merged} | Shipped. |`)
        ),
      /Delivered item BL-01 must cite its branch or a commit SHA/
    );
  }
  const tooLong = 'x'.repeat(MAX_DELIVERED_OUTCOME_LENGTH + 1);
  assert.throws(
    () =>
      runValidator(
        deliveredOnly(`| BL-01 | AUD-01 | \`abc1234\` | ${tooLong} |`)
      ),
    /Outcome of delivered item BL-01 exceeds 200 chars \(201\)/
  );
  assert.throws(
    () =>
      runValidator(
        makeFixture(t, { delivered: '| BL-01 | - | `abc1234` | Shipped. |' })
      ),
    /BL-01 is both open and delivered/
  );
});

test('rejects an open item without a backlog spec file', t => {
  assert.throws(
    () => runValidator(makeFixture(t, { specs: { 'BL-01': null } })),
    /Missing backlog spec docs\/backlog\/BL-01\.md for open item BL-01/
  );
});

test('reads write paths from spec files rather than table cells', t => {
  const roadmap = [
    '| BL-01 | P0 M | WS-1 | - | AUD-01 | Mentions `backend/src/shared.ts` in prose. |',
    '| BL-02 | P0 M | WS-2 | - | AUD-02 | Also mentions `backend/src/shared.ts` in prose. |',
  ].join('\n');
  const audit = `${validAudit}| AUD-02 | Observed | second |\n`;
  const disjointSpecs = makeFixture(t, {
    roadmap,
    audit,
    specs: {
      'BL-01': buildSpec({ writePaths: '`backend/src/a.ts`' }),
      'BL-02': buildSpec({ writePaths: '`backend/src/b.ts`' }),
    },
  });
  assert.equal(runValidator(disjointSpecs).itemCount, 2);

  const collidingSpecs = makeFixture(t, {
    roadmap,
    audit,
    specs: {
      'BL-01': buildSpec({ writePaths: '`backend/src/tasks/`' }),
      'BL-02': buildSpec({
        writePaths: '`backend/src/tasks/tasks.service.ts`',
      }),
    },
  });
  assert.throws(
    () => runValidator(collidingSpecs),
    /Open rows share write paths.*BL-01 ~ BL-02/
  );
});

test('rejects unbackticked or non-path entries in Write paths', t => {
  const unbacktickedOnly = makeFixture(t, {
    specs: {
      'BL-01': buildSpec({
        writePaths: '- backend/src/database/entities.ts',
      }),
    },
  });
  assert.throws(
    () => frontier(unbacktickedOnly),
    /Invalid "## Write paths" in docs\/backlog\/BL-01\.md for BL-01/
  );
  assert.throws(
    () => runValidator(unbacktickedOnly),
    /Invalid "## Write paths" in docs\/backlog\/BL-01\.md for BL-01/
  );

  const mixedBackticks = makeFixture(t, {
    specs: {
      'BL-01': buildSpec({
        writePaths:
          '- `backend/src/states/states.controller.ts`\n- backend/src/database/entities.ts',
      }),
    },
  });
  assert.throws(
    () => runValidator(mixedBackticks),
    /Unbackticked or malformed entry "- backend\/src\/database\/entities\.ts" in "## Write paths" of docs\/backlog\/BL-01\.md for BL-01/
  );

  const vagueProse = makeFixture(t, {
    specs: {
      'BL-01': buildSpec({
        writePaths: '`backend/src/auth/`, OpenAPI spec',
      }),
    },
  });
  assert.throws(
    () => runValidator(vagueProse),
    /Unbackticked or malformed entry.*OpenAPI spec.*for BL-01/
  );

  const nonPathToken = makeFixture(t, {
    specs: {
      'BL-01': buildSpec({
        writePaths: '`.board`',
      }),
    },
  });
  assert.throws(
    () => runValidator(nonPathToken),
    /Invalid write path "\.board" in "## Write paths" of docs\/backlog\/BL-01\.md for BL-01/
  );

  const glob = makeFixture(t, {
    specs: {
      'BL-01': buildSpec({ writePaths: '`frontend/src/*.spec.tsx`' }),
    },
  });
  assert.throws(
    () => runValidator(glob),
    /Invalid write path "frontend\/src\/\*\.spec\.tsx"/
  );

  const smuggledNone = makeFixture(t, {
    specs: {
      'BL-01': buildSpec({
        writePaths: 'None — touches backend/src/database/entities.ts',
      }),
    },
  });
  assert.throws(
    () => runValidator(smuggledNone),
    /Unbackticked path "backend\/src\/database\/entities\.ts" in "## Write paths" of docs\/backlog\/BL-01\.md for BL-01/
  );

  const cleanNone = makeFixture(t, {
    specs: {
      'BL-01': buildSpec({
        writePaths:
          'None — discovery-only menu; file a new `BL-*` row per experiment first.',
      }),
    },
  });
  assert.deepEqual(frontier(cleanNone).ready[0].writes, []);
  assert.equal(runValidator(cleanNone).itemCount, 1);
});

test('rejects stale, orphan, and unexpected backlog files', t => {
  const staleSpec = makeFixture(t, {
    roadmap: '',
    delivered: '| BL-01 | AUD-01 | `abc1234` | Shipped. |',
    specs: { 'BL-01': buildSpec() },
  });
  assert.throws(
    () => runValidator(staleSpec),
    /Stale backlog spec docs\/backlog\/BL-01\.md for delivered item BL-01/
  );

  const orphanSpec = makeFixture(t, {
    specs: { 'BL-99': buildSpec() },
  });
  assert.throws(
    () => runValidator(orphanSpec),
    /Orphan backlog spec docs\/backlog\/BL-99\.md for unknown item BL-99/
  );

  const unexpectedFile = makeFixture(t, {
    extraBacklogFiles: { 'notes.md': '# stray\n' },
  });
  assert.throws(
    () => runValidator(unexpectedFile),
    /Unexpected file docs\/backlog\/notes\.md/
  );
});

test('requires Depends on in spec to match After in the roadmap row', t => {
  const delivered = '| BL-02 | AUD-01 | `abc1234` | Shipped. |';
  const mismatch = makeFixture(t, {
    roadmap: '| BL-01 | P0 M | WS-2 | BL-02 | AUD-01 | Dependent slice. |',
    delivered,
    specs: { 'BL-01': buildSpec({ dependsOn: 'None.' }) },
  });
  assert.throws(
    () => runValidator(mismatch),
    /Dependency mismatch for BL-01: table After has \[BL-02\] but docs\/backlog\/BL-01\.md "## Depends on" has \[-\]/
  );

  const extraSpecDep = makeFixture(t, {
    roadmap: '| BL-01 | P0 M | WS-2 | - | AUD-01 | Independent slice. |',
    delivered,
    specs: { 'BL-01': buildSpec({ dependsOn: '`BL-02`' }) },
  });
  assert.throws(
    () => runValidator(extraSpecDep),
    /Dependency mismatch for BL-01: table After has \[-\] but docs\/backlog\/BL-01\.md "## Depends on" has \[BL-02\]/
  );

  const malformedDep = makeFixture(t, {
    specs: { 'BL-01': buildSpec({ dependsOn: 'after auth lands' }) },
  });
  assert.throws(
    () => runValidator(malformedDep),
    /Invalid dependency entry "after auth lands" in "## Depends on" of docs\/backlog\/BL-01\.md for BL-01/
  );
});

test('rejects a backlog spec with missing, empty, duplicate, or out-of-order sections', t => {
  const missingAccept = [
    '# BL-01',
    '## Goal',
    'Goal text.',
    '## Depends on',
    'None.',
    '## Write paths',
    '`scripts/check-roadmap.mjs`',
    '## Steps',
    'Step text.',
  ].join('\n');
  assert.throws(
    () => runValidator(makeFixture(t, { specs: { 'BL-01': missingAccept } })),
    /Missing required section "## Accept" in docs\/backlog\/BL-01\.md for BL-01/
  );

  const emptySteps = [
    '# BL-01',
    '## Goal',
    'Goal text.',
    '## Depends on',
    'None.',
    '## Write paths',
    '`scripts/check-roadmap.mjs`',
    '## Steps',
    '',
    '## Accept',
    'Accept text.',
  ].join('\n');
  assert.throws(
    () => runValidator(makeFixture(t, { specs: { 'BL-01': emptySteps } })),
    /Empty section "## Steps" in docs\/backlog\/BL-01\.md for BL-01/
  );

  const duplicateSteps = [
    '# BL-01',
    '## Goal',
    'Goal text.',
    '## Depends on',
    'None.',
    '## Write paths',
    '`scripts/check-roadmap.mjs`',
    '## Steps',
    'First step.',
    '## Steps',
    'Second step.',
    '## Accept',
    'Accept text.',
  ].join('\n');
  assert.throws(
    () => runValidator(makeFixture(t, { specs: { 'BL-01': duplicateSteps } })),
    /Duplicate section "## Steps" in docs\/backlog\/BL-01\.md for BL-01/
  );

  const outOfOrder = [
    '# BL-01',
    '## Goal',
    'Goal text.',
    '## Write paths',
    '`scripts/check-roadmap.mjs`',
    '## Depends on',
    'None.',
    '## Steps',
    'Step text.',
    '## Accept',
    'Accept text.',
  ].join('\n');
  assert.throws(
    () => runValidator(makeFixture(t, { specs: { 'BL-01': outOfOrder } })),
    /Out-of-order sections in docs\/backlog\/BL-01\.md for BL-01/
  );
});

test('rejects open-row outcome cells exceeding the cell-size limit', t => {
  const atLimit = 'x'.repeat(MAX_OPEN_OUTCOME_LENGTH);
  const exactFit = makeFixture(t, {
    roadmap: `| BL-01 | P0 M | WS-2 | - | AUD-01 | ${atLimit} |\n`,
  });
  assert.equal(runValidator(exactFit).itemCount, 1);

  const overLimit = 'x'.repeat(MAX_OPEN_OUTCOME_LENGTH + 1);
  const oversized = makeFixture(t, {
    roadmap: `| BL-01 | P0 M | WS-2 | - | AUD-01 | ${overLimit} |\n`,
  });
  assert.throws(
    () => runValidator(oversized),
    /Outcome cell for open item BL-01 exceeds 300 chars \(301\)/
  );
});
