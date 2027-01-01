import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const ROADMAP_FILE = 'docs/ROADMAP_BACKLOG.md';
export const DELIVERED_FILE = 'docs/DELIVERED.md';
export const MAX_OPEN_OUTCOME_LENGTH = 300;
export const MAX_DELIVERED_OUTCOME_LENGTH = 200;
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
  ROADMAP_FILE,
  DELIVERED_FILE,
  'docs/AUDIT_REPORT.md',
  'docs/KNOWLEDGE_MAP.md',
  'docs/FACTS.md',
  'docs/DOC_DISTILLATION.md',
  'docs/WORKTREE_WORKFLOW.md',
  'docs/REVIEW.md',
  'docs/AWS.md',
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

// The first cell is the stable ID. The registers stay plain Markdown tables.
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
  return rows;
}

const refs = field => (field === '-' ? [] : field.split(', '));

// Open rows live in the roadmap, delivered rows in the archive. The file a row
// is in is its status, so neither table carries a status column.
function readItems(root) {
  const read = file => readFileSync(join(root, file), 'utf8');
  const open = new Map();
  for (const [id, fields] of register(read(ROADMAP_FILE), 'BL', 6)) {
    const [rank, stream, after, evidence, outcome] = fields;
    open.set(id, {
      id,
      rank,
      stream,
      after: refs(after),
      evidence: refs(evidence),
      outcome,
    });
  }
  const delivered = new Map();
  for (const [id, fields] of register(read(DELIVERED_FILE), 'BL', 4)) {
    const [evidence, merged, outcome] = fields;
    assert(!open.has(id), `${id} is both open and delivered`);
    delivered.set(id, { id, evidence: refs(evidence), merged, outcome });
  }
  return { open, delivered };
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
// Overlap is compared by path prefix, so a glob would reserve nothing;
// wildcard characters are rejected, bracket classes (`[a]ssignees` expands
// to a real directory) included, so no glob can masquerade as a reservation.
function isWritePath(token) {
  if (/[\s*?\[\]]/.test(token) || /^[a-z]+:/i.test(token)) return false;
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
// Work no agent can claim: it needs a decision, access, or a sign-off.
const maintainerNote = outcome =>
  /\*\*Waits on maintainer:\*\*\s*([^\n]*?)\s*(?=\*\*|$)/.exec(outcome)?.[1] ??
  null;

const overlaps = (a, b) => {
  const [x, y] = [a.replace(/\/$/, ''), b.replace(/\/$/, '')];
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
};

// What an agent needs before claiming a slice: which rows are claimable, which
// wait on the maintainer, which `L` rows are umbrellas or still need splitting,
// which are blocked, and which rows would collide on the same files.
export function frontier(root = defaultRoot) {
  const { open, delivered } = readItems(root);
  const items = [...open.values()];
  const waiting = item => item.after.filter(id => !delivered.has(id));
  const ready = [];
  const maintainer = [];
  const umbrellas = [];
  const needsSplit = [];
  const blocked = [];
  for (const item of items) {
    const { id, rank, stream, outcome } = item;
    const needs = waiting(item);
    const note = maintainerNote(outcome);
    if (note !== null) {
      maintainer.push({ id, rank, stream, note });
    } else if (isLarge(rank)) {
      const split = splitIds(outcome);
      if (split.length >= 2) {
        // A delivered child is not work to claim.
        const children = split.filter(child => open.has(child));
        umbrellas.push({ id, rank, stream, children, needs });
      } else {
        const reason = splitField(outcome).split('—')[0].trim() || 'missing';
        needsSplit.push({ id, rank, stream, needs, note: reason });
      }
    } else if (needs.length === 0) {
      ready.push(item);
    } else {
      blocked.push({ id, needs });
    }
  }
  // Every open row that could be claimed on its own reserves its write paths,
  // not only the ready ones: a collision found after a sibling slice merges
  // costs an extra round, so it must fail while the spec is being written.
  // Overlap is legal only when one row already waits on the other.
  const reserving = items.filter(item => !isLarge(item.rank));
  const writes = new Map(
    reserving.map(item => [item.id, readItemWritePaths(root, item.id)])
  );
  const collisions = [];
  const ids = [...writes.keys()];
  const serialized = (left, right) =>
    left.after.includes(right.id) || right.after.includes(left.id);
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      if (serialized(open.get(ids[i]), open.get(ids[j]))) continue;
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
    ready: ready.map(({ id, rank, stream }) => ({
      id,
      rank,
      stream,
      writes: writes.get(id),
    })),
    maintainer,
    umbrellas,
    needsSplit,
    blocked,
    collisions,
    openFindings: [...new Set(items.flatMap(item => item.evidence))].sort(),
  };
}

export function validateRepo(root = defaultRoot) {
  const readRepoFile = relativePath =>
    readFileSync(join(root, relativePath), 'utf8');

  const { open, delivered } = readItems(root);
  assert(open.size + delivered.size, 'Missing BL register');
  const findings = register(readRepoFile('docs/AUDIT_REPORT.md'), 'AUD', 3);
  assert(findings.size, 'Missing AUD register');
  const isItem = id => open.has(id) || delivered.has(id);

  const covered = new Set();
  const cover = ({ id, evidence }) => {
    for (const ref of evidence) {
      assert(findings.has(ref), `Unknown finding ${ref} in ${id}`);
      covered.add(ref);
    }
  };

  function priorityOf({ id, rank }) {
    const match = /^P([0-3]) [SML]$/.exec(rank);
    assert(match, `Invalid rank ${rank} for ${id}`);
    return Number(match[1]);
  }

  for (const item of delivered.values()) {
    const { id, merged, outcome } = item;
    assert.match(
      merged,
      /^`(?:[0-9a-f]{7,40}|[\w.-]+\/[\w./-]+)`$/,
      `Delivered item ${id} must cite its branch or a commit SHA in backticks (found ${merged})`
    );
    assert(
      outcome.length <= MAX_DELIVERED_OUTCOME_LENGTH,
      `Outcome of delivered item ${id} exceeds ${MAX_DELIVERED_OUTCOME_LENGTH} chars (${outcome.length}); keep the detail in the PR`
    );
    cover(item);
  }

  const checked = new Set();
  function check(id, chain = []) {
    assert(isItem(id), `Unknown dependency ${[...chain, id].join(' -> ')}`);
    if (delivered.has(id) || checked.has(id)) return;
    assert(!chain.includes(id), `Cycle: ${[...chain, id].join(' -> ')}`);
    const item = open.get(id);
    const { rank, stream, after, outcome } = item;
    const priority = priorityOf(item);
    assert.match(
      stream,
      /^WS-[1-4]$/,
      `Invalid track ${stream} for ${id} (expected WS-1..WS-4)`
    );
    for (const dependency of after) {
      check(dependency, [...chain, id]);
      if (delivered.has(dependency)) continue;
      const needed = open.get(dependency);
      assert(
        priorityOf(needed) <= priority,
        `Priority inversion: ${id} (${rank}) -> ${dependency} (${needed.rank})`
      );
    }
    if (isLarge(rank)) {
      const children = splitIds(outcome);
      assert(
        splitField(outcome),
        `Untriaged L item ${id}: add **Split:** with child slice IDs, or a pending/none note`
      );
      assert(
        children.length !== 1,
        `L item ${id} must name at least two child slices (found 1)`
      );
      for (const childId of children) {
        assert(isItem(childId), `Unknown child slice ${childId} of ${id}`);
        const child = open.get(childId);
        if (!child) continue;
        assert(
          /^P[0-3] [SM]$/.test(child.rank),
          `Child slice ${childId} of ${id} must be S or M (found ${child.rank})`
        );
        assert.equal(
          parentId(child.outcome),
          id,
          `Child slice ${childId} must carry **Parent:** ${id}`
        );
        assert(
          !child.after.includes(id),
          `Child slice ${childId} must not wait on its umbrella ${id}`
        );
      }
    }
    const parent = parentId(outcome);
    if (parent) {
      assert(open.has(parent), `Unknown parent ${parent} for ${id}`);
      const umbrella = open.get(parent);
      assert(
        isLarge(umbrella.rank),
        `Parent ${parent} of ${id} must be an L umbrella (found ${umbrella.rank})`
      );
      assert(
        splitIds(umbrella.outcome).includes(id),
        `Parent ${parent} does not list ${id} in its **Split:** field`
      );
    }
    cover(item);
    assert(
      outcome.length <= MAX_OPEN_OUTCOME_LENGTH,
      `Outcome cell for open item ${id} exceeds ${MAX_OPEN_OUTCOME_LENGTH} chars ` +
        `(${outcome.length}); move playbook prose to docs/backlog/${id}.md`
    );
    validateOpenSpec(root, id, after);
    checked.add(id);
  }

  for (const id of open.keys()) check(id);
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
        isItem(specId),
        `Orphan backlog spec docs/backlog/${entry} for unknown item ${specId}`
      );
      assert(
        !delivered.has(specId),
        `Stale backlog spec docs/backlog/${entry} for delivered item ${specId} (delete spec on delivery)`
      );
    }
  }
  for (const ref of findings.keys()) {
    assert(covered.has(ref), `No backlog owner for ${ref}`);
  }
  for (const docPath of [...checkedDocs, ...backlogSpecDocs(root)]) {
    const content = readRepoFile(docPath);
    for (const id of content.match(/\b(?:BL|AUD)-\d+\b/g) ?? []) {
      const known = id.startsWith('BL-') ? isItem(id) : findings.has(id);
      assert(known, `Unknown reference ${id} in ${docPath}`);
    }
  }
  // Open rows that could be claimed on their own must be file-disjoint: that
  // is what lets several agents work in parallel without stepping on each
  // other.
  const { collisions } = frontier(root);
  assert.equal(
    collisions.length,
    0,
    'Open rows share write paths; serialize one behind the other with After: ' +
      collisions.map(c => `${c.a} ~ ${c.b} (${c.path})`).join('; ')
  );
  return {
    itemCount: open.size + delivered.size,
    findingCount: findings.size,
    checkedDocCount: checkedDocs.length,
  };
}

const isMain =
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const result = frontier();
  const print = (label, entries, format) =>
    console.log(
      `${label} (${entries.length}): ${entries.map(format).join(', ') || 'none'}`
    );
  const waitsOn = needs =>
    needs.length ? `; waits on ${needs.join('+')}` : '';
  print('Ready now', result.ready, i => `${i.id} ${i.rank} ${i.stream}`);
  print('Waits on maintainer', result.maintainer, i => `${i.id} (${i.note})`);
  print('Blocked', result.blocked, i => `${i.id}<-${i.needs.join('+')}`);
  print(
    'Umbrellas, claim a child',
    result.umbrellas,
    i => `${i.id} -> ${i.children.join('+') || 'all delivered, close it'}`
  );
  print(
    'Needs split',
    result.needsSplit,
    i => `${i.id} (${i.note}${waitsOn(i.needs)})`
  );
  print('Open findings', result.openFindings, id => id);
  const { itemCount, findingCount, checkedDocCount } = validateRepo();
  console.log(
    `Checked ${itemCount} backlog items, ${findingCount} findings, ` +
      `and ${checkedDocCount} documents.`
  );
}
