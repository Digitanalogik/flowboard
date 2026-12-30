import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  brokenLinks,
  checkDocs,
  countTestCases,
  factsBlockOf,
  inventoryClaims,
  renderFacts,
  writeFacts,
} from './check-doc-facts.mjs';
import { checkedDocs } from './check-roadmap.mjs';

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
      test.describe('nested suite', () => {});
      test('with a comma, and a paren', () => {});
    });
  `;
  assert.equal(countTestCases(source), 3 + 2 + 3);
});

test('reports only relative links to missing files', t => {
  const root = makeRoot(t);
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(join(root, 'docs/exists.md'), 'ok\n');
  writeFileSync(
    join(root, 'AGENTS.md'),
    [
      'See [ok](docs/exists.md#anchor) and [ext](https://example.com/x).',
      'See [gone](docs/missing.md).',
      '```md',
      '[ignored](docs/also-missing.md)',
      '```',
    ].join('\n')
  );
  assert.deepEqual(brokenLinks(root, ['AGENTS.md']), [
    { doc: 'AGENTS.md', line: 2, target: 'docs/missing.md' },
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
  assert.match(table, /\| Production source \| 44 files; 6,781 LOC \|/);
  assert.match(table, /\| Backend unit tests \| 5 suites; 43 cases \|/);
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

test('derives facts, writes the block, and detects drift', t => {
  const root = makeFactsFixture(t);
  writeFacts(root);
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
});
