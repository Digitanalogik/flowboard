import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  brokenLinks,
  checkDocs,
  countTestCases,
  deliveredCitations,
  factsBlockOf,
  inventoryClaims,
  mergedNotDelivered,
  overBudget,
  renderFacts,
  renderReleaseSnapshot,
  snapshotReleaseOf,
  staleDeliveryCommits,
  unmappedMergedBranches,
  writeFacts,
} from './check-doc-facts.mjs';
import { DELIVERED_FILE, checkedDocs } from './check-roadmap.mjs';

function makeRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'flowboard-doc-facts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeInto(root, relativePath, content) {
  const path = join(root, relativePath);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

test('counts plain cases and each-parameterised literals', () => {
  const source = `
    describe('board', () => {
      it('one', () => {});
      test('two', () => {});
      it.each(['a', 'b'] as const)('%s', async () => {});
      test.each([[1, 2], [3, 4], [5, 6]])('rows %i', () => {});
      it.each<[string, (rows: { tasks: unknown[] }) => unknown, string]>([
        ['missing', rows => { rows.tasks = []; }, 'tasks'],
        ['empty', rows => { rows.tasks = []; }, 'empty'],
      ])('generic %s', () => {});
      test.describe('nested suite', () => {});
      test('with a comma, and a paren', () => {});
    });
  `;
  assert.equal(countTestCases(source), 3 + 2 + 3 + 2);
});

test('reports only relative links to missing files and headings', t => {
  const root = makeRoot(t);
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(
    join(root, 'docs/exists.md'),
    '# 1. Ports & `slots`\n## Same\n## Same\n```sh\n# not-a-heading\n```\n'
  );
  writeFileSync(
    join(root, 'AGENTS.md'),
    [
      '# Top',
      'See [ok](docs/exists.md#1-ports--slots), [ok](#top), [ok](docs/exists.md#same-1) and [ext](https://example.com/x#y).',
      'See [gone](docs/missing.md).',
      'See [renamed](docs/exists.md#ports), [code](docs/exists.md#not-a-heading) and [self](#nope).',
      '```md',
      '[ignored](docs/also-missing.md)',
      '```',
    ].join('\n')
  );
  const inAgents = [
    { doc: 'AGENTS.md', line: 3, target: 'docs/missing.md' },
    { doc: 'AGENTS.md', line: 4, target: 'docs/exists.md#ports' },
    { doc: 'AGENTS.md', line: 4, target: 'docs/exists.md#not-a-heading' },
    { doc: 'AGENTS.md', line: 4, target: '#nope' },
  ];
  assert.deepEqual(brokenLinks(root, ['AGENTS.md']), inAgents);

  writeInto(
    root,
    'docs/backlog/BL-01.md',
    ['See [ok](../exists.md).', 'See [gone](../nope.md).'].join('\n')
  );
  assert.deepEqual(brokenLinks(root, ['AGENTS.md', 'docs/backlog/BL-01.md']), [
    ...inAgents,
    { doc: 'docs/backlog/BL-01.md', line: 2, target: '../nope.md' },
  ]);
});

const sampleFacts = {
  runtime: {
    nvmrc: '26',
    engines: { backend: '>=26.0.0', frontend: '>=26.0.0' },
  },
  release: {
    backend: '1.0.4',
    frontend: '1.0.4',
    compose: ['1.0.4'],
    kustomize: ['1.0.4'],
  },
  source: { files: 44, loc: 6781 },
  tests: {
    backendUnit: { suites: 5, cases: 43 },
    backendIntegration: { suites: 6, cases: 58 },
    frontendUnit: { suites: 11, cases: 76 },
    e2e: { suites: 1, cases: 19 },
  },
  routes: 20,
};

test('renders a deterministic facts table and reads the block back', () => {
  const table = renderFacts(sampleFacts);
  assert.match(table, /\| HTTP routes \| 20 \|/);
  assert.doesNotMatch(table, /LOC|cases/);
  const snapshot = renderReleaseSnapshot(sampleFacts);
  assert.match(snapshot, /\| Release \| 1\.0\.4 \|/);
  assert.match(snapshot, /\| Production source \| 44 files; 6,781 LOC \|/);
  assert.match(snapshot, /\| Backend unit tests \| 5 suites; 43 cases \|/);
  const doc = [
    '# facts',
    '<!-- facts:start -->',
    table.trim(),
    '<!-- facts:end -->',
    '',
  ].join('\n');
  assert.equal(factsBlockOf(doc), table.trim());
  assert.equal(factsBlockOf('# no block here'), null);
});

test('flags stale inventory claims in living docs', t => {
  const root = makeRoot(t);
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(
    join(root, 'AGENTS.md'),
    'App has `36` production source files, `4,327` LOC. Use Node.js **26**.\n'
  );
  writeFileSync(join(root, 'README.md'), 'No inventory claims here.\n');
  writeFileSync(join(root, 'docs/KNOWLEDGE_MAP.md'), 'Nothing stale.\n');

  const problems = inventoryClaims(root, {
    runtime: { nvmrc: '26' },
    source: { files: 44, loc: 6781 },
  });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /AGENTS\.md:1 claims production source files 36/);
  assert.match(problems[1], /AGENTS\.md:1 claims production LOC 4,327/);
});

function makeFactsFixture(t) {
  const root = makeRoot(t);
  const write = (relativePath, content) =>
    writeInto(root, relativePath, content);
  write('.nvmrc', '26\n');
  for (const name of ['backend', 'frontend']) {
    write(
      `${name}/package.json`,
      JSON.stringify({
        name: `flowboard-${name}`,
        version: '1.0.4',
        engines: { node: '>=26.0.0' },
      })
    );
  }
  write(
    'compose.yaml',
    [
      'services:',
      '  backend:',
      '    image: localhost/digitanalogik/flowboard-backend:${IMAGE_TAG:-1.0.4}',
      '  frontend:',
      '    image: localhost/digitanalogik/flowboard-frontend:${IMAGE_TAG:-1.0.4}',
    ].join('\n')
  );
  write(
    'kubernetes/base/backend-deployment.yaml',
    'image: localhost/digitanalogik/flowboard-backend:1.0.4\n'
  );
  write('backend/src/main.ts', 'export const x = 1;\n');
  write('backend/src/health/health.controller.ts', '@Get()\n@Get()\n');
  write('frontend/src/App.tsx', 'export const App = () => null;\n');
  write('frontend/src/test/setup.ts', 'export {};\n');
  write(
    'backend/test/example.spec.ts',
    "it('a', () => {});\nit('b', () => {});\n"
  );
  write('backend/test/integration/example.spec.ts', "test('c', () => {});\n");
  write('frontend/src/example.spec.ts', "it('d', () => {});\n");
  write('frontend/e2e/example.spec.ts', "test('e', () => {});\n");
  for (const doc of checkedDocs) write(doc, '# placeholder\n');
  return root;
}

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

function makeMergedRepo(t, delivered) {
  const root = makeRoot(t);
  writeInto(root, DELIVERED_FILE, delivered);
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.email', 'test@example.com']);
  git(root, ['config', 'user.name', 'Test']);
  git(root, ['add', 'docs']);
  git(root, ['commit', '-q', '-m', 'base']);
  for (const branch of [
    'ws/bl11-api-fix',
    'ws/document-distillation',
    'ws/release-105',
  ]) {
    git(root, ['checkout', '-q', '-b', branch]);
    writeInto(root, `${branch.split('/')[1]}.txt`, `${branch}\n`);
    git(root, ['add', '.']);
    git(root, ['commit', '-q', '-m', `work on ${branch}`]);
    git(root, ['checkout', '-q', 'main']);
    git(root, [
      'merge',
      '-q',
      '--no-ff',
      branch,
      '-m',
      `Merge pull request #1 from org/${branch}`,
    ]);
  }
  // Bookkeeping merges: they touch `docs/` only, so they are neither slice
  // deliveries nor branches that must be cited in a delivered row.
  for (const branch of ['ws/bl45-spec-refine', 'ws/notes-cleanup']) {
    git(root, ['checkout', '-q', '-b', branch]);
    writeInto(root, 'docs/notes.md', `${branch}\n`);
    git(root, ['add', '.']);
    git(root, ['commit', '-q', '-m', `docs on ${branch}`]);
    git(root, ['checkout', '-q', 'main']);
    git(root, [
      'merge',
      '-q',
      '--no-ff',
      branch,
      '-m',
      `Merge pull request #2 from org/${branch}`,
    ]);
  }
  return root;
}

test('matches merged slice branches to rows and flags unmapped ones', t => {
  const root = makeMergedRepo(t, '| BL-12 | - | `abc1234` | Shipped. |\n');
  assert.deepEqual(
    mergedNotDelivered(root).map(entry => entry.id),
    ['BL-11']
  );
  assert.deepEqual(unmappedMergedBranches(root), ['ws/document-distillation']);

  writeInto(
    root,
    DELIVERED_FILE,
    [
      '| BL-11 | - | `ws/bl11-api-fix` | Shipped. |',
      '| BL-45 | - | `ws/document-distillation` | Shipped. |',
    ].join('\n')
  );
  assert.deepEqual(mergedNotDelivered(root), []);
  assert.deepEqual(unmappedMergedBranches(root), []);
});

test('syncing main into a worktree does not deliver the target branch', t => {
  const root = makeMergedRepo(t, '');
  for (const branch of ['ws/bl99-in-progress', 'ws/experiment']) {
    git(root, ['checkout', '-q', '-b', branch, 'main~5']);
    git(root, ['commit', '-q', '--allow-empty', '-m', 'local work']);
    git(root, ['merge', '-q', '--no-edit', 'main']);
    assert.deepEqual(
      mergedNotDelivered(root).map(row => row.id),
      ['BL-11']
    );
    assert.deepEqual(unmappedMergedBranches(root), [
      'ws/document-distillation',
    ]);
  }
});

test('delivery SHAs must be reachable from HEAD even if old objects still exist', t => {
  const root = makeMergedRepo(t, '');
  const base = git(root, ['rev-parse', '--short', 'HEAD']).trim();
  git(root, ['checkout', '-qb', 'old']);
  git(root, ['commit', '-q', '--allow-empty', '-m', 'old version']);
  const old = git(root, ['rev-parse', '--short', 'HEAD']).trim();
  git(root, ['checkout', '-q', 'main']);
  writeInto(
    root,
    DELIVERED_FILE,
    [
      '| BL-11 | - | `' + base + '` | Correct. |',
      '| BL-12 | - | `' + old + '` | Rewritten. |',
      '| BL-13 | - | `ws/removed-branch` | Historical name. |',
    ].join('\n')
  );
  assert.deepEqual(staleDeliveryCommits(root), [{ id: 'BL-12', sha: old }]);
});

test('rejects delivered items in living docs but not in the registers', t => {
  const root = makeRoot(t);
  for (const doc of checkedDocs) writeInto(root, doc, 'BL-02 is open.\n');
  writeInto(root, DELIVERED_FILE, '| BL-01 | - | `abc1234` | Shipped. |\n');
  writeInto(root, 'docs/ROADMAP_BACKLOG.md', 'Follows BL-01.\n');
  assert.deepEqual(deliveredCitations(root), []);

  writeInto(root, 'README.md', 'Intro.\nBL-01 will add X, and BL-01 is P1.\n');
  assert.deepEqual(deliveredCitations(root), [
    { doc: 'README.md', line: 2, id: 'BL-01' },
  ]);
});

test('reports documents that outgrow their byte budget', t => {
  const root = makeRoot(t);
  writeInto(root, 'AGENTS.md', 'ä'.repeat(5));
  assert.deepEqual(overBudget(root, { 'AGENTS.md': 10 }), []);
  assert.deepEqual(overBudget(root, { 'AGENTS.md': 9 }), [
    { doc: 'AGENTS.md', budget: 9, size: 10 },
  ]);
});

test('budget overruns are non-blocking advisories, factual errors still fail', t => {
  const root = makeFactsFixture(t);
  writeFacts(root, { release: true });
  assert.deepEqual(checkDocs(root, { strict: true }).advisories, []);

  // Exceed the raised AGENTS.md soft budget (12_000 bytes) with filler.
  writeInto(root, 'AGENTS.md', 'x'.repeat(12_001));
  const over = checkDocs(root, { strict: true });
  assert.deepEqual(over.errors, []);
  assert.equal(over.advisories.length, 1);
  assert.match(
    over.advisories[0],
    /Distillation reminder: AGENTS\.md is 12,001 bytes, over its soft budget of 12,000/
  );

  // A factual error in the same tree still lands in errors, not advisories.
  writeInto(
    root,
    'docs/backlog/BL-01.md',
    'See [missing spec link](../nonexistent.md).\n'
  );
  const factual = checkDocs(root, { strict: true });
  assert.match(
    factual.errors.join('\n'),
    /docs\/backlog\/BL-01\.md:1 links to missing \.\.\/nonexistent\.md/
  );
  assert.equal(factual.advisories.length, 1);
});

test('derives facts, writes the block, and detects drift', t => {
  const root = makeFactsFixture(t);
  writeFacts(root, { release: true });
  const clean = checkDocs(root);
  assert.deepEqual(clean.errors, []);
  assert.equal(clean.facts.source.files, 3);
  assert.equal(clean.facts.source.loc, 4);
  assert.equal(clean.facts.routes, 2);
  assert.deepEqual(clean.facts.tests.backendUnit, { suites: 1, cases: 2 });
  assert.deepEqual(clean.facts.tests.backendIntegration, {
    suites: 1,
    cases: 1,
  });
  assert.deepEqual(clean.facts.tests.frontendUnit, { suites: 1, cases: 1 });
  assert.deepEqual(clean.facts.tests.e2e, { suites: 1, cases: 1 });

  writeInto(root, 'docs/FACTS.md', '# hand-edited\n');
  assert.match(checkDocs(root).errors.join('\n'), /facts block/);

  writeFacts(root);
  writeInto(
    root,
    'kubernetes/base/backend-deployment.yaml',
    'image: localhost/digitanalogik/flowboard-backend:1.0.5\n'
  );
  assert.match(
    checkDocs(root).errors.join('\n'),
    /release tag mismatch: kustomize image tag is 1.0.5/
  );

  writeInto(
    root,
    'kubernetes/base/backend-deployment.yaml',
    'image: localhost/digitanalogik/flowboard-backend:1.0.4\n'
  );
  writeInto(
    root,
    'kubernetes/overlays/public-ingress/kustomization.yaml',
    'images:\n  - name: flowboard-backend\n    newTag: 1.0.3\n'
  );
  assert.match(
    checkDocs(root).errors.join('\n'),
    /release tag mismatch: kustomize image tag is 1.0.3/
  );

  writeInto(
    root,
    'docs/backlog/BL-01.md',
    'See [missing spec link](../nonexistent.md).\n'
  );
  assert.match(
    checkDocs(root).errors.join('\n'),
    /docs\/backlog\/BL-01\.md:1 links to missing \.\.\/nonexistent\.md/
  );
});

test('keeps volatile counts out of the drift check until a release', t => {
  const root = makeFactsFixture(t);
  writeFacts(root, { release: true });
  const factsPath = join(root, 'docs/FACTS.md');
  const released = readFileSync(factsPath, 'utf8');

  // A feature slice adds source and tests: nothing to regenerate or merge.
  writeInto(root, 'backend/src/extra.ts', 'export const y = 2;\n');
  writeInto(root, 'backend/test/extra.spec.ts', "it('f', () => {});\n");
  assert.deepEqual(checkDocs(root).errors, []);
  writeFacts(root);
  assert.equal(readFileSync(factsPath, 'utf8'), released);

  // A version bump makes the snapshot stale until the release PR rewrites it.
  for (const name of ['backend', 'frontend']) {
    writeInto(
      root,
      `${name}/package.json`,
      JSON.stringify({ version: '1.0.5', engines: { node: '>=26.0.0' } })
    );
  }
  writeFacts(root);
  assert.match(
    checkDocs(root).errors.join('\n'),
    /release snapshot for 1\.0\.4, packages are at 1\.0\.5/
  );
  writeFacts(root, { release: true });
  const next = readFileSync(factsPath, 'utf8');
  assert.equal(snapshotReleaseOf(next), '1.0.5');
  assert.match(next, /\| Backend unit tests \| 2 suites; 3 cases \|/);
  assert.doesNotMatch(checkDocs(root).errors.join('\n'), /snapshot/);
});
