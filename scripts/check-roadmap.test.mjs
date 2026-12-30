import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { checkedDocs, validateRepo } from './check-roadmap.mjs';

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
