import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const checkedDocs = [
  'AGENTS.md',
  '.clinerules',
  'README.md',
  'KUBERNETES.md',
  'CHANGELOG.md',
  'docs/ROADMAP_BACKLOG.md',
  'docs/AUDIT_REPORT.md',
  'docs/KNOWLEDGE_MAP.md',
  'docs/WORKTREE_WORKFLOW.md',
  '.agents/skills/worktree-ops/SKILL.md',
];

export function validateRepo(
  root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
) {
  const readRepoFile = relativePath =>
    readFileSync(join(root, relativePath), 'utf8');

  const roadmap = readRepoFile('docs/ROADMAP_BACKLOG.md');
  const audit = readRepoFile('docs/AUDIT_REPORT.md');

  function splitMarkdownRow(line) {
    return line
      .split(/(?<!\\)\|/)
      .map(cell => cell.replace(/\\\|/g, '|').trim());
  }

  // The first cell is the stable ID. Keep the two registers in Markdown.
  function register(text, prefix, columns) {
    const rows = new Map();
    const row = new RegExp(`^\\s*\\|\\s*${prefix}-`);
    for (const line of text.split('\n')) {
      if (!row.test(line)) continue;
      const [, id, ...fields] = splitMarkdownRow(line);
      assert.match(id, new RegExp(`^${prefix}-[0-9]{2,}$`));
      assert(!rows.has(id), `Duplicate ${id}`);
      assert.equal(fields.pop(), '', `Missing closing pipe in ${id}`);
      assert.equal(fields.length, columns - 1, `Wrong field count in ${id}`);
      assert(fields.every(Boolean), `Empty field in ${id}`);
      rows.set(id, fields);
    }
    assert(rows.size, `Missing ${prefix} register`);
    return rows;
  }

  function priorityOrder(rank) {
    if (rank === 'DONE') return 0;
    const match = /^P([0-3]) [SML]$/.exec(rank);
    assert(match, `Invalid rank ${rank}`);
    return Number(match[1]) + 1;
  }

  const items = register(roadmap, 'BL', 6);
  const findings = register(audit, 'AUD', 3);
  const covered = new Set();
  const checked = new Set();
  const refs = field => (field === '-' ? [] : field.split(', '));

  function check(id, chain = []) {
    assert(items.has(id), `Unknown dependency ${[...chain, id].join(' -> ')}`);
    if (checked.has(id)) return;
    assert(!chain.includes(id), `Cycle: ${[...chain, id].join(' -> ')}`);
    const [rank, stream, after, evidence] = items.get(id);
    const itemPriority = priorityOrder(rank);
    if (rank === 'DONE') {
      assert.equal(stream, 'Core', `Expected Core stream for DONE item ${id}`);
    } else {
      assert.match(
        stream,
        /^WS-[1-4]$/,
        `Invalid track ${stream} for ${id} (expected WS-1..WS-4)`
      );
    }
    for (const dependency of refs(after)) {
      check(dependency, [...chain, id]);
      const [depRank] = items.get(dependency);
      const depPriority = priorityOrder(depRank);
      assert(
        depPriority <= itemPriority,
        `Priority inversion: ${id} (${rank}) -> ${dependency} (${depRank})`
      );
    }
    for (const ref of refs(evidence)) {
      assert(findings.has(ref), `Unknown finding ${ref} in ${id}`);
      covered.add(ref);
    }
    checked.add(id);
  }

  for (const id of items.keys()) check(id);
  for (const ref of findings.keys()) {
    assert(covered.has(ref), `No backlog owner for ${ref}`);
  }
  for (const docPath of checkedDocs) {
    const content = readRepoFile(docPath);
    for (const id of content.match(/\b(?:BL|AUD)-\d+\b/g) ?? []) {
      const rows = id.startsWith('BL-') ? items : findings;
      assert(rows.has(id), `Unknown reference ${id} in ${docPath}`);
    }
  }
  return {
    itemCount: items.size,
    findingCount: findings.size,
    checkedDocCount: checkedDocs.length,
  };
}

const isMain =
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const { itemCount, findingCount, checkedDocCount } = validateRepo();
  console.log(
    `Checked ${itemCount} backlog items, ${findingCount} findings, ` +
      `and ${checkedDocCount} documents.`
  );
}
