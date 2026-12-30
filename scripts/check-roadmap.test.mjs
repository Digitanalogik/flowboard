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
