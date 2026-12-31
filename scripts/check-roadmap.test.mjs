import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { checkedDocs, frontier, validateRepo } from './check-roadmap.mjs';

const validRoadmap = String.raw`| ID | Priority / size | Stream | After | Evidence | Outcome |
| BL-01 | P0 M | WS-2 | - | AUD-01 | valid \| outcome |
`;
const validAudit = String.raw`| ID | Evidence | Finding |
| AUD-01 | Observed | valid |
`;

function makeFixture(
  t,
  { roadmap = validRoadmap, audit = validAudit, documents = {} } = {}
) {
  const root = mkdtempSync(join(tmpdir(), 'flowboard-roadmap-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const doc of checkedDocs) {
    const content =
      doc === 'docs/ROADMAP_BACKLOG.md'
        ? roadmap
        : doc === 'docs/AUDIT_REPORT.md'
          ? audit
          : (documents[doc] ?? '');
    const path = join(root, doc);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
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

test('rejects unknown BL and AUD references in checked documents', t => {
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
});

test('frontier reports ready rows, blockers, and write-path collisions', () => {
  const roadmap = [
    '| BL-01 | P0 M | WS-1 | BL-02 | AUD-01 | **Start:** `backend/src/tasks/tasks.service.ts`, `docs/` **Proceed:** p |',
    '| BL-02 | DONE | Core | - | AUD-02 | `abc1234` merged |',
    '| BL-03 | P0 M | WS-2 | - | AUD-03 | **Start:** `backend/src/tasks/tasks.service.ts`, `frontend/src/components/{A,B}.tsx` **Proceed:** p |',
    '| BL-04 | P0 M | WS-3 | BL-01 | AUD-04 | **Start:** `other.ts` **Proceed:** p |',
  ].join('\n');
  const result = frontier(roadmap);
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
});

test('keeps L rows out of the claimable list until they are split', () => {
  const roadmap = [
    '| BL-01 | P2 L | WS-1 | - | AUD-01 | **Start:** `backend/src/auth/` **Proceed:** p **Split:** BL-02, BL-03 |',
    '| BL-02 | P2 M | WS-1 | - | AUD-01 | **Parent:** BL-01. **Start:** `backend/src/auth/guard.ts` **Proceed:** p |',
    '| BL-03 | P2 M | WS-1 | BL-02 | AUD-01 | **Parent:** BL-01. **Start:** `backend/src/auth/session.ts` **Proceed:** p |',
    '| BL-04 | P2 L | WS-1 | - | AUD-01 | **Start:** `backend/src/` **Proceed:** p **Split:** pending — needs two slices |',
  ].join('\n');
  const result = frontier(roadmap);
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

test('treats CSS selectors as prose and real paths as write reservations', () => {
  const roadmap =
    '| BL-01 | P0 M | WS-3 | - | AUD-01 | **Start:** `frontend/src/styles.css` ' +
    '(`.board`, `.kanban-column`), `Makefile`, `docs/backlog/` (new) **Proceed:** p |';
  assert.deepEqual(frontier(roadmap).ready[0].writes, [
    'frontend/src/styles.css',
    'Makefile',
    'docs/backlog/',
  ]);
});

test('rejects claimable rows that share a write path', t => {
  const roadmap = [
    '| BL-01 | P0 M | WS-1 | - | AUD-01 | **Start:** `backend/src/tasks/tasks.service.ts` **Proceed:** p |',
    '| BL-02 | P0 M | WS-1 | - | AUD-02 | **Start:** `backend/src/tasks/tasks.service.ts` **Proceed:** p |',
  ].join('\n');
  const audit = `${validAudit}| AUD-02 | Observed | second |\n`;
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap, audit })),
    /Ready rows share write paths.*BL-01 ~ BL-02/
  );
});

test('requires L rows to declare a split and children to name their parent', t => {
  const untriaged =
    '| BL-01 | P2 L | WS-1 | - | AUD-01 | **Start:** `backend/src/auth/` **Proceed:** p |';
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap: untriaged })),
    /Untriaged L item BL-01/
  );

  const orphanChild = [
    '| BL-01 | P2 L | WS-1 | - | AUD-01 | **Start:** `backend/src/auth/` **Proceed:** p **Split:** BL-02, BL-03 |',
    '| BL-02 | P2 M | WS-1 | - | AUD-01 | **Start:** `backend/src/a.ts` **Proceed:** p |',
    '| BL-03 | P2 M | WS-1 | - | AUD-01 | **Parent:** BL-01. **Start:** `backend/src/b.ts` **Proceed:** p |',
  ].join('\n');
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap: orphanChild })),
    /Child slice BL-02 must carry \*\*Parent:\*\* BL-01/
  );

  const childWaitsOnUmbrella = [
    '| BL-01 | P2 L | WS-1 | - | AUD-01 | **Start:** `backend/src/auth/` **Proceed:** p **Split:** BL-02, BL-03 |',
    '| BL-02 | P2 M | WS-1 | BL-01 | AUD-01 | **Parent:** BL-01. **Start:** `backend/src/a.ts` **Proceed:** p |',
    '| BL-03 | P2 M | WS-1 | - | AUD-01 | **Parent:** BL-01. **Start:** `backend/src/b.ts` **Proceed:** p |',
  ].join('\n');
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap: childWaitsOnUmbrella })),
    /Child slice BL-02 must not wait on its umbrella BL-01/
  );
});

test('requires DONE rows to carry a merge SHA and no dependencies', t => {
  const missingSha = String.raw`| BL-01 | DONE | Core | - | AUD-01 | merged without a commit |
`;
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap: missingSha })),
    /Missing merge SHA in DONE item BL-01/
  );

  const withSha =
    '| BL-01 | DONE | Core | - | AUD-01 | `abc1234` merged: visible change |\n';
  assert.deepEqual(runValidator(makeFixture(t, { roadmap: withSha })), {
    itemCount: 1,
    findingCount: 1,
    checkedDocCount: checkedDocs.length,
  });

  const withDependency =
    '| BL-01 | DONE | Core | BL-02 | AUD-01 | `abc1234` |\n' +
    '| BL-02 | P0 M | WS-2 | - | AUD-02 | open |\n';
  const audit = `${validAudit}| AUD-02 | Observed | lower priority |\n`;
  assert.throws(
    () => runValidator(makeFixture(t, { roadmap: withDependency, audit })),
    /DONE item BL-01 must not keep dependencies/
  );
});
