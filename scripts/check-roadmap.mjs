import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const MAX_OPEN_OUTCOME_LENGTH = 300;
export const requiredSpecSections = [
  'Goal',
  'Depends on',
  'Write paths',
  'Steps',
  'Accept',
];

export const checkedDocs = [
  'AGENTS.md',
  '.clinerules',
  'README.md',
  'KUBERNETES.md',
  'CHANGELOG.md',
  'docs/ROADMAP_BACKLOG.md',
  'docs/AUDIT_REPORT.md',
  'docs/KNOWLEDGE_MAP.md',
  'docs/FACTS.md',
  'docs/DOC_DISTILLATION.md',
  'docs/WORKTREE_WORKFLOW.md',
  '.agents/skills/worktree-ops/SKILL.md',
];

export function backlogSpecDocs(root = defaultRoot) {
  const dir = join(root, 'docs/backlog');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(entry => entry.endsWith('.md'))
    .sort()
    .map(entry => `docs/backlog/${entry}`);
}

function splitRow(line) {
  return line.split(/(?<!\\)\|/).map(cell => cell.replace(/\\\|/g, '|').trim());
}

function expandBraces(token) {
  const match = /^(.*)\{([^{}]+)\}(.*)$/.exec(token);
  if (!match) return [token];
  return match[2]
    .split(',')
    .flatMap(part => expandBraces(match[1] + part.trim() + match[3]));
}

// Root files that carry no extension but are real write targets.
const rootFiles = new Set([
  'Makefile',
  '.nvmrc',
  '.prettierrc',
  '.prettierignore',
  '.clinerules',
  '.gitignore',
  '.env.example',
]);
const pathExtension =
  /\.(?:ts|tsx|js|mjs|cjs|json|css|html|md|yaml|yml|sql|sh|conf|lock)$/;

// A token is a write path only when it names a root target, carries a known
// file extension, or contains a path separator (so `.board` stays rejected).
function isWritePath(token) {
  if (/\s/.test(token) || /^[a-z]+:/i.test(token)) return false;
  if (rootFiles.has(token)) return true;
  return pathExtension.test(token) || token.includes('/');
}

function parseSpecSections(text) {
  const sections = [];
  let current = null;
  let fenced = false;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
    }
    if (!fenced) {
      const heading = /^##\s+(.+?)\s*$/.exec(line);
      if (heading) {
        current = { title: heading[1], lines: [] };
        sections.push(current);
        continue;
      }
    }
    if (current) current.lines.push(line);
  }
  return sections.map(({ title, lines }) => ({
    title,
    body: lines.join('\n').trim(),
  }));
}

function parseWritePathsSection(body, id) {
  const relativeSpec = `docs/backlog/${id}.md`;
  if (/^(?:[-*]\s+)?none(?:\b|$)/i.test(body) && !body.includes('\n')) {
    for (const match of body.matchAll(/`([^`]+)`/g)) {
      const token = match[1].trim();
      assert(
        !isWritePath(token),
        `Conflicting path "${token}" in None "## Write paths" of ${relativeSpec} for ${id}`
      );
    }
    const stripped = body.replace(/`[^`]*`/g, ' ');
    for (const rawWord of stripped.split(/\s+/)) {
      const word = rawWord.replace(/^[(),.;:'"]+|[(),.;:'"]+$/g, '');
      if (!word) continue;
      assert(
        !isWritePath(word),
        `Unbackticked path "${word}" in "## Write paths" of ${relativeSpec} for ${id}`
      );
    }
    return [];
  }
  const backtickCount = (body.match(/`/g) ?? []).length;
  assert(
    backtickCount > 0 && backtickCount % 2 === 0,
    `Invalid "## Write paths" in ${relativeSpec} for ${id}: wrap every repo path in backticks (or write "None")`
  );
  for (const rawLine of body.split('\n')) {
    const trimmedLine = rawLine.trim();
    if (!trimmedLine) continue;
    const line = trimmedLine.replace(/^[-*]\s+/, '');
    const skeleton = line.replace(/`[^`]+`/g, '\0');
    assert(
      /^\0(?:\s*,\s*\0)*\s*,?$/.test(skeleton),
      `Unbackticked or malformed entry "${trimmedLine}" in "## Write paths" of ${relativeSpec} for ${id}`
    );
  }
  const paths = [];
  for (const match of body.matchAll(/`([^`]+)`/g)) {
    const token = match[1].trim();
    assert(
      isWritePath(token),
      `Invalid write path "${token}" in "## Write paths" of ${relativeSpec} for ${id}`
    );
    for (const expanded of expandBraces(token)) {
      assert(
        isWritePath(expanded),
        `Invalid write path "${expanded}" in "## Write paths" of ${relativeSpec} for ${id}`
      );
      paths.push(expanded);
    }
  }
  return [...new Set(paths)];
}

function parseDependsOnSection(body, id) {
  const relativeSpec = `docs/backlog/${id}.md`;
  if (/^(?:[-*]\s+)?(?:none\.?|-)$/i.test(body)) return [];
  const deps = [];
  for (const rawLine of body.split('\n')) {
    const trimmedLine = rawLine.trim();
    if (!trimmedLine) continue;
    const line = trimmedLine.replace(/^[-*]\s+/, '');
    for (const part of line.split(',')) {
      const token = part.trim();
      if (!token) continue;
      const match = /^`?(BL-\d+)`?$/.exec(token);
      assert(
        match,
        `Invalid dependency entry "${token}" in "## Depends on" of ${relativeSpec} for ${id}`
      );
      deps.push(match[1]);
    }
  }
  assert(deps.length > 0, `Empty "## Depends on" in ${relativeSpec} for ${id}`);
  return deps;
}

// Strict backticked repo paths in a spec file's `## Write paths` section.
function specWritePaths(specText, id) {
  const section = parseSpecSections(specText).find(
    entry => entry.title === 'Write paths'
  );
  if (!section || !section.body) return [];
  return parseWritePathsSection(section.body, id);
}

function readItemWritePaths(root, id) {
  const specPath = join(root, 'docs/backlog', `${id}.md`);
  if (!existsSync(specPath)) return [];
  return specWritePaths(readFileSync(specPath, 'utf8'), id);
}

function validateOpenSpec(root, id, expectedDeps) {
  const relativeSpec = `docs/backlog/${id}.md`;
  const specPath = join(root, relativeSpec);
  assert(
    existsSync(specPath),
    `Missing backlog spec ${relativeSpec} for open item ${id}`
  );
  const sections = parseSpecSections(readFileSync(specPath, 'utf8'));
  const byTitle = new Map();
  for (const section of sections) {
    assert(
      !byTitle.has(section.title),
      `Duplicate section "## ${section.title}" in ${relativeSpec} for ${id}`
    );
    byTitle.set(section.title, section.body);
  }
  for (const required of requiredSpecSections) {
    assert(
      byTitle.has(required),
      `Missing required section "## ${required}" in ${relativeSpec} for ${id}`
    );
    assert(
      byTitle.get(required).length > 0,
      `Empty section "## ${required}" in ${relativeSpec} for ${id}`
    );
  }
  const actualOrder = sections
    .map(section => section.title)
    .filter(title => requiredSpecSections.includes(title));
  assert.deepEqual(
    actualOrder,
    requiredSpecSections,
    `Out-of-order sections in ${relativeSpec} for ${id}: expected ` +
      requiredSpecSections.join(' -> ')
  );
  const specDeps = parseDependsOnSection(byTitle.get('Depends on'), id);
  assert.deepEqual(
    specDeps,
    expectedDeps,
    `Dependency mismatch for ${id}: table After has [${expectedDeps.join(', ') || '-'}] ` +
      `but ${relativeSpec} "## Depends on" has [${specDeps.join(', ') || '-'}]`
  );
  parseWritePathsSection(byTitle.get('Write paths'), id);
}

// `L`-sized rows are never claimable directly: either they name their child
// slices with `**Split:** BL-xx, BL-yy`, or they record why they are not split.
const splitField = outcome =>
  /\*\*Split:\*\*\s*([^\n]*?)(?=\*\*|$)/.exec(outcome)?.[1]?.trim() ?? '';
const splitIds = outcome =>
  splitField(outcome)
    .split(',')
    .map(token => /^(BL-\d+)/.exec(token.trim())?.[1] ?? null)
    .filter(Boolean);
const parentId = outcome =>
  /\*\*Parent:\*\*\s*(BL-\d+)/.exec(outcome)?.[1] ?? null;
const isLarge = rank => /\bL$/.test(rank);

const overlaps = (a, b) => {
  const [x, y] = [a.replace(/\/$/, ''), b.replace(/\/$/, '')];
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
};

// What a distributed agent needs before claiming a slice: which rows are
// claimable, which `L` rows are umbrellas or still need splitting, which are
// waiting, and which claimable rows would collide on the same files.
export function frontier(roadmap, root = defaultRoot) {
  const items = new Map();
  for (const line of roadmap.split('\n')) {
    if (!/^\s*\|\s*BL-/.test(line)) continue;
    const [, id, rank, stream, after, , outcome] = splitRow(line);
    items.set(id, { id, rank, stream, after, outcome });
  }
  const done = new Set(
    [...items.values()].filter(item => item.rank === 'DONE').map(i => i.id)
  );
  const depsOf = item => (item.after === '-' ? [] : item.after.split(', '));
  const open = [...items.values()].filter(item => item.rank !== 'DONE');
  const waiting = item => depsOf(item).filter(d => !done.has(d));
  const ready = [];
  const umbrellas = [];
  const needsSplit = [];
  const blocked = [];
  for (const item of open) {
    const needs = waiting(item);
    if (isLarge(item.rank)) {
      const children = splitIds(item.outcome);
      if (children.length >= 2) {
        umbrellas.push({ item, children, needs });
      } else {
        needsSplit.push({ item, needs });
      }
    } else if (needs.length === 0) {
      ready.push(item);
    } else {
      blocked.push({ id: item.id, needs });
    }
  }
  // Every open row that could be claimed on its own reserves its write paths,
  // not only the ready ones: a collision found after a sibling slice merges
  // costs an extra bookkeeping round, so it must fail while the spec is being
  // written. Overlap is legal only when one row already serializes itself
  // behind the other through `After`.
  const reserving = open.filter(item => !isLarge(item.rank));
  const writes = new Map(
    reserving.map(item => [item.id, readItemWritePaths(root, item.id)])
  );
  const collisions = [];
  const ids = [...writes.keys()];
  const serialized = (left, right) =>
    depsOf(left).includes(right.id) || depsOf(right).includes(left.id);
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      if (serialized(items.get(ids[i]), items.get(ids[j]))) continue;
      for (const a of writes.get(ids[i])) {
        for (const b of writes.get(ids[j])) {
          if (overlaps(a, b)) {
            collisions.push({
              a: ids[i],
              b: ids[j],
              path: a === b ? a : `${a} ~ ${b}`,
            });
          }
        }
      }
    }
  }
  return {
    ready: ready.map(item => ({
      id: item.id,
      rank: item.rank,
      stream: item.stream,
      writes: writes.get(item.id),
    })),
    umbrellas: umbrellas.map(({ item, children, needs }) => ({
      id: item.id,
      rank: item.rank,
      stream: item.stream,
      children,
      needs,
    })),
    needsSplit: needsSplit.map(({ item, needs }) => ({
      id: item.id,
      rank: item.rank,
      stream: item.stream,
      needs,
      note: splitField(item.outcome).split('—')[0].trim() || 'missing',
    })),
    blocked,
    collisions,
  };
}

export function validateRepo(root = defaultRoot) {
  const readRepoFile = relativePath =>
    readFileSync(join(root, relativePath), 'utf8');

  const roadmap = readRepoFile('docs/ROADMAP_BACKLOG.md');
  const audit = readRepoFile('docs/AUDIT_REPORT.md');

  // The first cell is the stable ID. Keep the two registers in Markdown.
  function register(text, prefix, columns) {
    const rows = new Map();
    const row = new RegExp(`^\\s*\\|\\s*${prefix}-`);
    for (const line of text.split('\n')) {
      if (!row.test(line)) continue;
      const [, id, ...fields] = splitRow(line);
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
    const [rank, stream, after, evidence, outcome] = items.get(id);
    const itemPriority = priorityOrder(rank);
    if (rank === 'DONE') {
      assert.equal(stream, 'Core', `Expected Core stream for DONE item ${id}`);
      assert.equal(after, '-', `DONE item ${id} must not keep dependencies`);
      assert.match(
        outcome,
        /`[0-9a-f]{7,40}`/,
        `Missing commit SHA in DONE item ${id} (cite the merged branch head or the merge commit)`
      );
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
    if (isLarge(rank)) {
      const note = splitField(outcome);
      const children = splitIds(outcome);
      assert(
        note,
        `Untriaged L item ${id}: add **Split:** with child slice IDs, or a pending/none note`
      );
      if (children.length) {
        assert(
          children.length >= 2,
          `L item ${id} must name at least two child slices (found ${children.length})`
        );
        for (const child of children) {
          assert(items.has(child), `Unknown child slice ${child} of ${id}`);
          const [childRank, , childAfter, , childOutcome] = items.get(child);
          if (childRank === 'DONE') continue;
          assert(
            /^P[0-3] [SM]$/.test(childRank),
            `Child slice ${child} of ${id} must be S or M (found ${childRank})`
          );
          assert.equal(
            parentId(childOutcome),
            id,
            `Child slice ${child} must carry **Parent:** ${id}`
          );
          assert(
            !refs(childAfter).includes(id),
            `Child slice ${child} must not wait on its umbrella ${id}`
          );
        }
      }
    }
    const parent = parentId(outcome);
    if (parent) {
      assert(items.has(parent), `Unknown parent ${parent} for ${id}`);
      const [parentRank, , , , parentOutcome] = items.get(parent);
      assert(
        isLarge(parentRank),
        `Parent ${parent} of ${id} must be an L umbrella (found ${parentRank})`
      );
      assert(
        splitIds(parentOutcome).includes(id),
        `Parent ${parent} does not list ${id} in its **Split:** field`
      );
    }
    for (const ref of refs(evidence)) {
      assert(findings.has(ref), `Unknown finding ${ref} in ${id}`);
      covered.add(ref);
    }
    if (rank !== 'DONE') {
      assert(
        outcome.length <= MAX_OPEN_OUTCOME_LENGTH,
        `Outcome cell for open item ${id} exceeds ${MAX_OPEN_OUTCOME_LENGTH} chars ` +
          `(${outcome.length}); move playbook prose to docs/backlog/${id}.md`
      );
      validateOpenSpec(root, id, refs(after));
    }
    checked.add(id);
  }

  for (const id of items.keys()) check(id);
  const backlogDir = join(root, 'docs/backlog');
  if (existsSync(backlogDir)) {
    for (const entry of readdirSync(backlogDir).sort()) {
      const match = /^(BL-\d+)\.md$/.exec(entry);
      assert(
        match,
        `Unexpected file docs/backlog/${entry} (expected only <BL-id>.md specs for open items)`
      );
      const specId = match[1];
      assert(
        items.has(specId),
        `Orphan backlog spec docs/backlog/${entry} for unknown item ${specId}`
      );
      const [specRank] = items.get(specId);
      assert.notEqual(
        specRank,
        'DONE',
        `Stale backlog spec docs/backlog/${entry} for DONE item ${specId} (delete spec on delivery)`
      );
    }
  }
  for (const ref of findings.keys()) {
    assert(covered.has(ref), `No backlog owner for ${ref}`);
  }
  for (const docPath of [...checkedDocs, ...backlogSpecDocs(root)]) {
    const content = readRepoFile(docPath);
    for (const id of content.match(/\b(?:BL|AUD)-\d+\b/g) ?? []) {
      const rows = id.startsWith('BL-') ? items : findings;
      assert(rows.has(id), `Unknown reference ${id} in ${docPath}`);
    }
  }
  // Open rows that could be claimed on their own must be file-disjoint: that
  // is what lets several agents claim work from the frontier without stepping
  // on each other, and it surfaces the conflict while the spec is written
  // instead of after a sibling slice merges.
  const { collisions } = frontier(roadmap, root);
  assert.equal(
    collisions.length,
    0,
    'Open rows share write paths; serialize one behind the other with After: ' +
      collisions.map(c => `${c.a} ~ ${c.b} (${c.path})`).join('; ')
  );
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
  const root = defaultRoot;
  const roadmap = readFileSync(join(root, 'docs/ROADMAP_BACKLOG.md'), 'utf8');
  const { ready, umbrellas, needsSplit, blocked, collisions } = frontier(
    roadmap,
    root
  );
  console.log(
    `Ready now (${ready.length}): ` +
      (ready.map(item => `${item.id} ${item.rank} ${item.stream}`).join(', ') ||
        'none')
  );
  console.log(
    `Umbrellas, claim a child slice (${umbrellas.length}): ` +
      (umbrellas
        .map(item => `${item.id} ${item.rank} -> ${item.children.join('+')}`)
        .join(', ') || 'none')
  );
  console.log(
    `Needs split (${needsSplit.length}): ` +
      (needsSplit
        .map(
          item =>
            `${item.id} ${item.rank} ${item.stream} (${item.note}` +
            (item.needs.length ? `; waits on ${item.needs.join('+')}` : '') +
            ')'
        )
        .join(', ') || 'none')
  );
  if (blocked.length) {
    console.log(
      `Blocked (${blocked.length}): ` +
        blocked.map(item => `${item.id}<-${item.needs.join('+')}`).join(', ')
    );
  }
  for (const collision of collisions) {
    console.log(
      `Write-path overlap among ready items: ${collision.a} ~ ${collision.b} ` +
        `(${collision.path}) — serialize one behind the other with After`
    );
  }
  const { itemCount, findingCount, checkedDocCount } = validateRepo(root);
  console.log(
    `Checked ${itemCount} backlog items, ${findingCount} findings, ` +
      `and ${checkedDocCount} documents.`
  );
}
