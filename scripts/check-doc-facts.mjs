import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DELIVERED_FILE,
  ROADMAP_FILE,
  backlogSpecDocs,
  checkedDocs,
} from './check-roadmap.mjs';

export const FACTS_FILE = 'docs/FACTS.md';
export const FACTS_START = '<!-- facts:start -->';
export const FACTS_END = '<!-- facts:end -->';
export const RELEASE_START = '<!-- release-snapshot:start -->';
export const RELEASE_END = '<!-- release-snapshot:end -->';

// Living documents that state present-tense facts. Historical registers
// (ROADMAP_BACKLOG, AUDIT_REPORT, CHANGELOG) are snapshots and stay exempt.
export const inventoryDocs = [
  'AGENTS.md',
  'README.md',
  'docs/KNOWLEDGE_MAP.md',
];

// Plans and history. Every other checked document describes `main` as it is.
const registers = new Set([
  ROADMAP_FILE,
  DELIVERED_FILE,
  'docs/AUDIT_REPORT.md',
  'CHANGELOG.md',
]);
export const livingDocs = checkedDocs.filter(doc => !registers.has(doc));

// Soft byte budgets: distillation signals, not merge walls. An overrun
// prints a `Distillation reminder` advisory and never fails docs-check,
// even under --strict; trim in a dedicated distillation pass, never by
// dropping a true fact mid-PR. Bytes matter because agents load or
// truncate by size, and without any signal the set grew by a third in a day.
export const docBudgets = {
  'AGENTS.md': 12_000,
  'README.md': 9_000,
  'KUBERNETES.md': 39_000,
  'docs/KNOWLEDGE_MAP.md': 32_000,
  [ROADMAP_FILE]: 48_000,
  'docs/WORKTREE_WORKFLOW.md': 9_000,
  'docs/REVIEW.md': 6_000,
  'docs/AWS.md': 13_500,
};

const SOURCE_ROOTS = ['backend/src', 'frontend/src'];
const SOURCE_EXT = /\.(?:ts|tsx|css)$/;
const SOURCE_EXCLUDE = /(?:\.spec\.[cm]?[jt]sx?$|\/test\/|\.d\.ts$)/;
const ROUTE_DECORATOR = /@(?:Get|Post|Patch|Put|Delete)\(/g;
const COMPOSE_TAG = /flowboard-(?:backend|frontend):\$\{IMAGE_TAG:-([^}]+)\}/g;
// Overlays replace the base tag through `newTag`, so that is what deploys.
const KUSTOMIZE_TAG =
  /(?:localhost\/digitanalogik\/flowboard-(?:backend|frontend):|\bnewTag:\s*['"]?)([\w.-]+)/g;
const MERGED_SLICE_BRANCH = /ws\/bl-?(\d{2,})/gi;
const MERGED_WS_BRANCH = /ws\/[A-Za-z0-9._-]+/g;

const posix = path => path.split(sep).join('/');
const read = path => readFileSync(path, 'utf8');
const readJson = path => JSON.parse(read(path));
const countLines = text => (text.match(/\n/g) ?? []).length;
const formatNumber = value => value.toLocaleString('en-US');
const unique = values => [...new Set(values)];

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' || entry.name === 'dist'
        ? []
        : walk(full);
    }
    return [full];
  });
}

// `it.each([...])` and `it.each<...>([...])` expand to one case per array
// item, so a source-level count has to read the literal. Verified against
// Jest and Vitest totals.
export function countTestCases(text) {
  let cases = (text.match(/^[ \t]*(?:it|test)\s*\(/gm) ?? []).length;
  for (const match of text.matchAll(/\b(?:it|test)\.each\b/g)) {
    const open = findEachArrayOpen(text, match.index + match[0].length);
    if (open === -1) continue;
    const close = findClosingBracket(text, open);
    if (close === -1) continue;
    cases += countArrayItems(text.slice(open + 1, close));
  }
  return cases;
}

function findEachArrayOpen(text, from) {
  let index = from;
  while (index < text.length && /\s/.test(text[index])) index += 1;
  if (text[index] === '<') {
    let depth = 0;
    let quote = null;
    while (index < text.length) {
      const char = text[index];
      if (quote) {
        if (char === '\\') index += 1;
        else if (char === quote) quote = null;
        index += 1;
        continue;
      }
      if (char === '"' || char === "'" || char === '`') {
        quote = char;
        index += 1;
        continue;
      }
      if (char === '<') depth += 1;
      else if (char === '>' && text[index - 1] !== '=') {
        depth -= 1;
        if (depth === 0) {
          index += 1;
          break;
        }
      }
      index += 1;
    }
    if (depth !== 0) return -1;
    while (index < text.length && /\s/.test(text[index])) index += 1;
  }
  if (text[index] !== '(') return -1;
  index += 1;
  while (index < text.length && /\s/.test(text[index])) index += 1;
  return text[index] === '[' ? index : -1;
}

function findClosingBracket(text, open) {
  let depth = 0;
  let quote = null;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }
    if (char === '[') depth += 1;
    else if (char === ']') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function countArrayItems(source) {
  let items = 0;
  let depth = 0;
  let quote = null;
  let hasContent = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      hasContent = true;
      continue;
    }
    if ('([{'.includes(char)) depth += 1;
    else if (')]}'.includes(char)) depth -= 1;
    if (char === ',' && depth === 0) {
      if (hasContent) items += 1;
      hasContent = false;
      continue;
    }
    if (!/\s/.test(char)) hasContent = true;
  }
  return hasContent ? items + 1 : items;
}

function specInventory(root, pattern) {
  const files = walk(join(root, 'backend'))
    .concat(walk(join(root, 'frontend')))
    .filter(file => pattern.test(posix(relative(root, file))));
  const cases = files.reduce(
    (sum, file) => sum + countTestCases(read(file)),
    0
  );
  return { suites: files.length, cases };
}

export function collectFacts(root) {
  const backend = readJson(join(root, 'backend/package.json'));
  const frontend = readJson(join(root, 'frontend/package.json'));
  const compose = read(join(root, 'compose.yaml'));
  const kustomize = walk(join(root, 'kubernetes')).filter(file =>
    /\.ya?ml$/.test(file)
  );
  const sourceFiles = SOURCE_ROOTS.flatMap(dir => walk(join(root, dir)))
    .map(file => posix(relative(root, file)))
    .filter(file => SOURCE_EXT.test(file) && !SOURCE_EXCLUDE.test(file))
    .sort();
  const routes = walk(join(root, 'backend/src'))
    .filter(file => /\.controller\.ts$/.test(file))
    .reduce(
      (sum, file) => sum + [...read(file).matchAll(ROUTE_DECORATOR)].length,
      0
    );

  return {
    runtime: {
      nvmrc: read(join(root, '.nvmrc')).trim(),
      engines: {
        backend: backend.engines?.node ?? '',
        frontend: frontend.engines?.node ?? '',
      },
    },
    release: {
      backend: backend.version ?? '',
      frontend: frontend.version ?? '',
      compose: unique([...compose.matchAll(COMPOSE_TAG)].map(m => m[1])),
      kustomize: unique(
        kustomize.flatMap(file =>
          [...read(file).matchAll(KUSTOMIZE_TAG)].map(m => m[1])
        )
      ),
    },
    source: {
      files: sourceFiles.length,
      loc: sourceFiles.reduce(
        (sum, file) => sum + countLines(read(join(root, file))),
        0
      ),
    },
    tests: {
      backendUnit: specInventory(root, /^backend\/test\/[^/]+\.spec\.ts$/),
      backendIntegration: specInventory(
        root,
        /^backend\/test\/integration\/[^/]+\.spec\.ts$/
      ),
      frontendUnit: specInventory(root, /^frontend\/src\/.*\.spec\.tsx?$/),
      e2e: specInventory(root, /^frontend\/e2e\/.*\.spec\.ts$/),
    },
    routes,
  };
}

const code = value => `\`${value}\``;
const joinList = values => (values.length ? values.join(', ') : 'none');
const suiteLine = inventory => {
  const suites = `${inventory.suites} suite${inventory.suites === 1 ? '' : 's'}`;
  return `${suites}; ${formatNumber(inventory.cases)} cases`;
};

export function renderFacts(facts) {
  const rows = [
    [
      'Runtime',
      `Node ${code(facts.runtime.nvmrc)} (.nvmrc); engines.node ` +
        `${code(facts.runtime.engines.backend)} backend, ` +
        `${code(facts.runtime.engines.frontend)} frontend`,
    ],
    [
      'Package versions',
      `${code(`flowboard-backend`)} ${facts.release.backend}; ` +
        `${code(`flowboard-frontend`)} ${facts.release.frontend}`,
    ],
    ['Compose image tag default', code(joinList(facts.release.compose))],
    ['Kustomize image tags', code(joinList(facts.release.kustomize))],
    ['HTTP routes', String(facts.routes)],
  ];
  return renderTable(rows);
}

// Almost every slice changes these counts, so a drift-checked copy made
// parallel branches conflict. They are recorded once per release instead.
export function renderReleaseSnapshot(facts) {
  return renderTable([
    ['Release', facts.release.backend],
    [
      'Production source',
      `${facts.source.files} files; ${formatNumber(facts.source.loc)} LOC`,
    ],
    ['Backend unit tests', suiteLine(facts.tests.backendUnit)],
    ['Backend integration tests', suiteLine(facts.tests.backendIntegration)],
    ['Frontend unit tests', suiteLine(facts.tests.frontendUnit)],
    ['Browser E2E', suiteLine(facts.tests.e2e)],
  ]);
}

function renderTable(rows) {
  return [
    '| Fact | Value |',
    '| --- | --- |',
    ...rows.map(([label, value]) => `| ${label} | ${value} |`),
    '',
  ].join('\n');
}

function blockOf(text, startMark, endMark) {
  const start = text.indexOf(startMark);
  const end = text.indexOf(endMark);
  if (start === -1 || end === -1 || end < start) return null;
  return text.slice(start + startMark.length, end).trim();
}

export const factsBlockOf = text => blockOf(text, FACTS_START, FACTS_END);

export function snapshotReleaseOf(text) {
  const block = blockOf(text, RELEASE_START, RELEASE_END);
  return /^\| Release \| (.+?) \|$/m.exec(block ?? '')?.[1] ?? null;
}

function replaceBlock(text, startMark, endMark, content) {
  const block = [startMark, content.trim(), endMark].join('\n');
  const start = text.indexOf(startMark);
  const end = text.indexOf(endMark);
  return start !== -1 && end > start
    ? text.slice(0, start) + block + text.slice(end + endMark.length)
    : `${text.trimEnd()}\n\n${block}\n`;
}

export function writeFacts(root, { release = false } = {}) {
  const path = join(root, FACTS_FILE);
  const facts = collectFacts(root);
  let text = existsSync(path) ? read(path) : '# Flowboard crystallized facts\n';
  text = replaceBlock(text, FACTS_START, FACTS_END, renderFacts(facts));
  if (release) {
    text = replaceBlock(
      text,
      RELEASE_START,
      RELEASE_END,
      renderReleaseSnapshot(facts)
    );
  }
  writeFileSync(path, text);
  return path;
}

function stripFencedCode(text) {
  let fenced = false;
  return text
    .split('\n')
    .map(line => {
      if (/^\s*```/.test(line)) {
        fenced = !fenced;
        return '';
      }
      return fenced ? '' : line;
    })
    .join('\n');
}

// GitHub's heading anchors: lower case, no punctuation, spaces as hyphens.
function headingAnchors(text) {
  const seen = new Map();
  const headings = stripFencedCode(text).matchAll(/^#{1,6}\s+(.+?)\s*$/gm);
  return new Set(
    [...headings].map(([, title]) => {
      const slug = title
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .replace(/\s/g, '-');
      const count = seen.get(slug) ?? 0;
      seen.set(slug, count + 1);
      return count ? `${slug}-${count}` : slug;
    })
  );
}

export function brokenLinks(
  root,
  docs = [...checkedDocs, ...backlogSpecDocs(root)]
) {
  const issues = [];
  for (const doc of docs) {
    const lines = stripFencedCode(read(join(root, doc))).split('\n');
    lines.forEach((line, index) => {
      for (const match of line.matchAll(
        /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
      )) {
        const target = match[1];
        if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) continue;
        const [pathPart, anchor] = target.split('#');
        const resolved = pathPart
          ? resolve(root, dirname(doc), decodeURIComponent(pathPart))
          : join(root, doc);
        const missing =
          !existsSync(resolved) ||
          (anchor &&
            resolved.endsWith('.md') &&
            !headingAnchors(read(resolved)).has(anchor));
        if (missing) issues.push({ doc, line: index + 1, target });
      }
    });
  }
  return issues;
}

// Claims in living docs that duplicate a mechanically derivable fact.
const inventoryPatterns = facts => [
  {
    label: 'production source files',
    pattern: /`?(\d[\d,]*)`?\s+production source files?/g,
    actual: facts.source.files,
  },
  {
    label: 'production LOC',
    pattern: /`?(\d[\d,]*)`?\s+LOC\b/g,
    actual: facts.source.loc,
  },
  {
    label: 'Node runtime major',
    pattern: /Node\.js\s+\*\*(\d+)\*\*/g,
    actual: Number(facts.runtime.nvmrc),
  },
];

export function inventoryClaims(root, facts) {
  const problems = [];
  for (const doc of inventoryDocs) {
    const lines = read(join(root, doc)).split('\n');
    for (const { label, pattern, actual } of inventoryPatterns(facts)) {
      lines.forEach((line, index) => {
        for (const match of line.matchAll(
          new RegExp(pattern.source, pattern.flags)
        )) {
          const claimed = Number(match[1].replace(/,/g, ''));
          if (claimed !== actual) {
            problems.push(
              `${doc}:${index + 1} claims ${label} ${match[1]}; ` +
                `the working tree has ${formatNumber(actual)}`
            );
          }
        }
      });
    }
  }
  return problems;
}

const releaseClaims = [
  {
    doc: 'README.md',
    pattern: /\|\s*`IMAGE_TAG`\s*\|\s*`([^`]+)`\s*\|/,
  },
  { doc: 'KUBERNETES.md', pattern: /^TAG=(\S+)$/m },
];

export function releaseTagClaims(root, facts) {
  const problems = [];
  const expected = facts.release.backend;
  for (const { doc, pattern } of releaseClaims) {
    const path = join(root, doc);
    if (!existsSync(path)) continue;
    const match = pattern.exec(read(path));
    if (match && match[1] !== expected) {
      problems.push(
        `${doc} documents release tag ${match[1]}; packages and manifests ` +
          `are at ${expected}`
      );
    }
  }
  return problems;
}

function deliveredRows(root) {
  return [
    ...read(join(root, DELIVERED_FILE)).matchAll(/^\|\s*(BL-\d+)\s*\|.*$/gm),
  ];
}
const deliveredIds = root => new Set(deliveredRows(root).map(m => m[1]));

// "BL-12 adds X" turns false the day BL-12 merges. Living documents therefore
// cite only open items, and the PR that delivers one has to rewrite the text.
export function deliveredCitations(root) {
  const delivered = deliveredIds(root);
  return livingDocs.flatMap(doc =>
    read(join(root, doc))
      .split('\n')
      .flatMap((line, index) =>
        unique(line.match(/\bBL-\d+\b/g) ?? [])
          .filter(id => delivered.has(id))
          .map(id => ({ doc, line: index + 1, id }))
      )
  );
}

export function overBudget(root, budgets = docBudgets) {
  return Object.entries(budgets)
    .map(([doc, budget]) => ({
      doc,
      budget,
      size: Buffer.byteLength(read(join(root, doc))),
    }))
    .filter(({ size, budget }) => size > budget);
}

// A merge that changed nothing outside `docs/` is bookkeeping (a spec or
// register PR), not a slice delivery: it must neither demand a delivered row
// nor be cited in one. Slice PRs always touch code, tests, scripts, or infra.
function mergeTouchedOnlyDocs(root, sha) {
  let files = '';
  try {
    files = execFileSync(
      'git',
      ['-C', root, 'diff', '--name-only', `${sha}^1`, sha],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
  } catch {
    return false;
  }
  const paths = files
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);
  return paths.length > 0 && paths.every(path => path.startsWith('docs/'));
}

// A rebase can leave the old object in the local database, or on another
// branch. Only commits in the current history count as delivery evidence.
export function staleDeliveryCommits(root) {
  const issues = [];
  if (!existsSync(join(root, '.git'))) return issues;
  const history = execFileSync('git', ['-C', root, 'rev-list', 'HEAD'], {
    encoding: 'utf8',
  })
    .trim()
    .split('\n');
  for (const [row, id] of deliveredRows(root)) {
    const sha = /^`([0-9a-f]{7,40})`$/.exec(row.split('|')[3]?.trim())?.[1];
    if (sha && history.filter(commit => commit.startsWith(sha)).length !== 1) {
      issues.push({ id, sha });
    }
  }
  return issues;
}

// A worktree named after "into" is the destination of a sync, not a
// delivered slice. Keep scanning the incoming PRs on the other parent.
function deliveryMerges(root) {
  if (!existsSync(join(root, '.git'))) return [];
  const log = execFileSync(
    'git',
    ['-C', root, 'log', '--merges', '--format=%H %s'],
    {
      encoding: 'utf8',
    }
  );
  return log.split('\n').filter(line => !/\binto ['"]?ws\//i.test(line));
}

export function mergedNotDelivered(root) {
  const delivered = deliveredIds(root);
  const found = new Map();
  for (const line of deliveryMerges(root)) {
    const match = /^([0-9a-f]{7,40})\s+(.*)$/.exec(line);
    if (!match) continue;
    if (mergeTouchedOnlyDocs(root, match[1])) continue;
    for (const branch of match[2].matchAll(MERGED_SLICE_BRANCH)) {
      const id = `BL-${branch[1]}`;
      if (!delivered.has(id) && !found.has(id)) {
        found.set(id, match[1].slice(0, 7));
      }
    }
  }
  return [...found]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, sha]) => ({ id, sha }));
}

// Merged before the backlog register existed (PR #1 and #2), so they have no
// BL row to map to.
const legacyMergedBranches = new Set([
  'ws/arch-review-planning',
  'ws/infra-upgrade',
]);

// A merged `ws/*` branch that carries no BL id (`ws/document-distillation`)
// cannot be matched to a row mechanically, so a delivered row has to cite it;
// otherwise its row can sit open unseen.
export function unmappedMergedBranches(root) {
  const delivered = deliveredRows(root)
    .map(match => match[0])
    .join('\n');
  const found = new Set();
  for (const line of deliveryMerges(root)) {
    const [sha, ...subjectParts] = line.split(' ');
    if (!sha) continue;
    if (mergeTouchedOnlyDocs(root, sha)) continue;
    const subject = subjectParts.join(' ');
    for (const match of subject.matchAll(MERGED_WS_BRANCH)) {
      const branch = match[0].replace(/[.,;:)]+$/, '');
      if (/^ws\/bl-?\d/i.test(branch)) continue;
      // Release branches are cut from main, not from a backlog row.
      if (/^ws\/release-/i.test(branch)) continue;
      if (legacyMergedBranches.has(branch)) continue;
      if (delivered.includes(branch)) continue;
      found.add(branch);
    }
  }
  return [...found].sort();
}

// Root markdown or tools/*.html that no checked document mentions.
export function strayRootArtifacts(root) {
  const corpus = [...checkedDocs, ...backlogSpecDocs(root), FACTS_FILE]
    .filter(doc => existsSync(join(root, doc)))
    .map(doc => read(join(root, doc)))
    .join('\n');
  const rootDocs = readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.(?:md|html)$/i.test(entry.name))
    .map(entry => entry.name);
  const toolPages = walk(join(root, 'tools')).map(file =>
    posix(relative(root, file))
  );
  return [...rootDocs, ...toolPages].filter(
    artifact => !checkedDocs.includes(artifact) && !corpus.includes(artifact)
  );
}

export function checkDocs(root, { strict = false } = {}) {
  const facts = collectFacts(root);
  const errors = [];
  const warnings = [];
  const advisories = [];

  for (const doc of checkedDocs) {
    if (!existsSync(join(root, doc))) errors.push(`missing checked ${doc}`);
  }

  const factsPath = join(root, FACTS_FILE);
  if (!existsSync(factsPath)) {
    errors.push(`${FACTS_FILE} is missing`);
  } else {
    const text = read(factsPath);
    const block = factsBlockOf(text);
    if (block === null) errors.push(`${FACTS_FILE} has no facts block`);
    else if (block !== renderFacts(facts).trim()) {
      errors.push(
        `${FACTS_FILE} drifted from the working tree ` +
          `(run node scripts/check-doc-facts.mjs --write)`
      );
    }
    const snapshot = snapshotReleaseOf(text);
    if (snapshot !== facts.release.backend) {
      errors.push(
        `${FACTS_FILE} has a release snapshot for ${snapshot ?? 'no release'}, ` +
          `packages are at ${facts.release.backend} ` +
          `(run node scripts/check-doc-facts.mjs --write-release)`
      );
    }
  }

  const expectedTag = facts.release.backend;
  const tagSources = [
    ['frontend package version', facts.release.frontend],
    ...facts.release.compose.map(value => ['compose IMAGE_TAG default', value]),
    ...facts.release.kustomize.map(value => ['kustomize image tag', value]),
  ];
  for (const [label, value] of tagSources) {
    if (value !== expectedTag) {
      errors.push(
        `release tag mismatch: ${label} is ${value}, ` +
          `backend package version is ${expectedTag}`
      );
    }
  }

  errors.push(...releaseTagClaims(root, facts));
  errors.push(...inventoryClaims(root, facts));
  for (const { doc, line, id } of deliveredCitations(root)) {
    errors.push(
      `${doc}:${line} cites delivered item ${id}; describe what the code does now`
    );
  }
  for (const { doc, size, budget } of overBudget(root)) {
    advisories.push(
      `Distillation reminder: ${doc} is ${formatNumber(size)} bytes, over ` +
        `its soft budget of ${formatNumber(budget)}. Trim it in a ` +
        `dedicated distillation pass; do not drop facts to fit.`
    );
  }
  for (const issue of brokenLinks(root, [
    ...checkedDocs,
    ...backlogSpecDocs(root),
  ])) {
    errors.push(`${issue.doc}:${issue.line} links to missing ${issue.target}`);
  }

  for (const { id, sha } of staleDeliveryCommits(root)) {
    errors.push(
      `${DELIVERED_FILE}: ${id} must cite one commit reachable from HEAD, found ${sha}. ` +
        'Check for shallow history or a rewritten commit.'
    );
  }
  for (const { id, sha } of mergedNotDelivered(root)) {
    warnings.push(`${id} merged in ${sha} but has no row in ${DELIVERED_FILE}`);
  }
  for (const branch of unmappedMergedBranches(root)) {
    warnings.push(
      `merged branch ${branch} carries no BL id; cite it in a delivered row, ` +
        `and name slice branches ws/bl<nn>-<slug>`
    );
  }
  for (const artifact of strayRootArtifacts(root)) {
    warnings.push(
      `${artifact} is not referenced by any checked document ` +
        `(document, archive, or delete it)`
    );
  }

  return { facts, errors, warnings, advisories, strict };
}

const isMain =
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const flags = new Set(process.argv.slice(2));
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const release = flags.has('--write-release');
  if (release || flags.has('--write')) {
    console.log(`Wrote ${writeFacts(root, { release })}`);
  }
  const report = checkDocs(root, { strict: flags.has('--strict') });
  const { facts } = report;
  console.log(
    `Facts: ${facts.source.files} source files / ` +
      `${formatNumber(facts.source.loc)} LOC, ` +
      `${formatNumber(facts.tests.backendUnit.cases)} backend unit cases, ` +
      `${formatNumber(facts.tests.backendIntegration.cases)} integration, ` +
      `${formatNumber(facts.tests.frontendUnit.cases)} frontend unit, ` +
      `${formatNumber(facts.tests.e2e.cases)} E2E, ` +
      `${facts.routes} routes, tag ${facts.release.backend}`
  );
  for (const error of report.errors) console.error(`ERROR ${error}`);
  for (const warning of report.warnings) console.error(`WARN  ${warning}`);
  for (const advisory of report.advisories) {
    console.error(`ADVISORY ${advisory}`);
  }
  const failed =
    report.errors.length > 0 || (report.strict && report.warnings.length > 0);
  console.log(
    `${report.errors.length} error(s), ${report.warnings.length} warning(s), ` +
      `${report.advisories.length} advisory(ies)`
  );
  process.exit(failed ? 1 : 0);
}
