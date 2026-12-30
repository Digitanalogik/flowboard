import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';

const read = name =>
  readFileSync(new URL(`../docs/${name}.md`, import.meta.url), 'utf8');
const roadmap = read('ROADMAP_BACKLOG');
const audit = read('AUDIT_REPORT');

// The first cell is the stable ID. Keep the two registers in Markdown.
function register(text, prefix, columns) {
  const rows = new Map();
  const row = new RegExp(`^\\s*\\|\\s*${prefix}-`);
  for (const line of text.split('\n')) {
    if (!row.test(line)) continue;
    const [, id, ...fields] = line.split('|').map(cell => cell.trim());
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
  assert.match(rank, /^(DONE|P[0-3] [SML])$/, `Invalid rank for ${id}`);
  if (rank !== 'DONE') assert.match(stream, /^WS-\d+$/, `No stream for ${id}`);
  for (const dependency of refs(after)) {
    check(dependency, [...chain, id]);
    if (rank === 'DONE') {
      assert.equal(
        items.get(dependency)[0],
        'DONE',
        `${id} precedes ${dependency}`
      );
    }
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
for (const id of (roadmap + audit).match(/\b(?:BL|AUD)-\d+\b/g) ?? []) {
  const rows = id.startsWith('BL-') ? items : findings;
  assert(rows.has(id), `Unknown reference ${id}`);
}
console.log(
  `Checked ${items.size} backlog items and ${findings.size} findings.`
);
