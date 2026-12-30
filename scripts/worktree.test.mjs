import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const helperPath = fileURLToPath(new URL('./worktree.sh', import.meta.url));
const originalPath = process.env.PATH ?? '';

function commandPath(command) {
  return execFileSync('sh', ['-c', `command -v ${command}`], {
    encoding: 'utf8',
  }).trim();
}

const realBash = commandPath('bash');
const realGit = commandPath('git');

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    ...options,
  });
  if (result.error) {
    throw result.error;
  }
  return result;
}

function runOk(command, args, options = {}) {
  const result = run(command, args, options);
  assert.equal(
    result.status,
    0,
    `${command} ${args.join(' ')}\n${result.stderr}`
  );
  return result.stdout.trim();
}

function git(cwd, args, env) {
  return runOk(realGit, ['-C', cwd, ...args], { env });
}

function writeExecutable(path, lines) {
  writeFileSync(path, Array.isArray(lines) ? lines.join('\n') : lines);
  chmodSync(path, 0o755);
}

function worktreePath(fixture, name) {
  return join(fixture.root, 'Kanban-worktrees', name);
}

function makeFixture(t, { gitDelay = '0' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'flowboard-worktree-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const hub = join(root, 'hub');
  const remote = join(root, 'remote.git');
  const bin = join(root, 'bin');
  mkdirSync(hub, { recursive: true });
  mkdirSync(bin);

  const env = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_COMMON_DIR;
  delete env.GIT_INDEX_FILE;

  runOk(realGit, ['init', '--bare', remote], { env });
  runOk(realGit, ['init', '-b', 'main', hub], { env });
  writeFileSync(join(hub, '.gitignore'), '.env\n.worktree.env\n');
  writeFileSync(join(hub, '.env.example'), 'FIXTURE=value\n');
  git(hub, ['add', '.'], env);
  git(
    hub,
    [
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '-m',
      'initial',
    ],
    env
  );
  git(hub, ['remote', 'add', 'origin', remote], env);
  git(hub, ['push', '-u', 'origin', 'main'], env);
  git(hub, ['fetch', 'origin'], env);
  const mainSha = git(hub, ['rev-parse', 'HEAD'], env);

  writeExecutable(join(bin, 'make'), '#!/usr/bin/env bash\nexit 0\n');
  writeExecutable(join(bin, 'git'), [
    '#!/usr/bin/env bash',
    'if [[ " $* " == *" worktree add "* ]]; then',
    '  sleep "${GIT_STUB_DELAY:-0}"',
    'fi',
    'exec "$REAL_GIT" "$@"',
    '',
  ]);
  writeExecutable(join(bin, 'docker'), [
    '#!/usr/bin/env bash',
    'if [[ -n ${DOCKER_STUB_LOG:-} ]]; then',
    '  printf \'project=%s args=%s\\n\' "${COMPOSE_PROJECT_NAME-}" "$*" >> "${DOCKER_STUB_LOG}"',
    'fi',
    'if [[ ${DOCKER_STUB_FAIL:-0} == 1 ]]; then',
    '  exit 42',
    'fi',
    'exit 0',
    '',
  ]);

  const helperEnv = (extra = {}) => ({
    ...env,
    ...extra,
    PATH: `${bin}:${originalPath}`,
    REAL_GIT: realGit,
    GIT_STUB_DELAY: gitDelay,
  });
  return { root, hub, env, helperEnv, mainSha };
}

function runHelper(fixture, args, { cwd = fixture.hub, env = {} } = {}) {
  return run(realBash, [helperPath, ...args], {
    cwd,
    env: fixture.helperEnv(env),
  });
}

function startHelper(fixture, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(realBash, [helperPath, ...args], {
      cwd: fixture.hub,
      env: fixture.helperEnv(env),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      stdout += chunk;
    });
    child.stderr.on('data', chunk => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`helper timed out: ${args.join(' ')}`));
    }, 15000);
    child.on('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr });
    });
  });
}

function createReview(fixture, slug, slot) {
  const result = runHelper(fixture, [
    'review',
    slug,
    fixture.mainSha,
    '--slot',
    String(slot),
    '--no-verify',
  ]);
  assert.equal(result.status, 0, result.stderr);
  return worktreePath(fixture, `review-${slug}`);
}

test('serializes concurrent slot selection and reservation', async t => {
  const fixture = makeFixture(t, { gitDelay: '0.5' });
  const results = await Promise.all([
    startHelper(fixture, [
      'review',
      'slot-one',
      fixture.mainSha,
      '--slot',
      '1',
      '--no-verify',
    ]),
    startHelper(fixture, [
      'review',
      'slot-two',
      fixture.mainSha,
      '--slot',
      '1',
      '--no-verify',
    ]),
  ]);

  assert.equal(
    results.filter(result => result.status === 0).length,
    1,
    JSON.stringify(results)
  );
  const failure = results.find(result => result.status !== 0);
  assert.ok(failure);
  assert.match(failure.stderr, /slot 1 is already in use/);
  const first = worktreePath(fixture, 'review-slot-one');
  const second = worktreePath(fixture, 'review-slot-two');
  assert.equal(
    Number(existsSync(first)) + Number(existsSync(second)),
    1,
    'only one review checkout may be created'
  );
  const created = existsSync(first) ? first : second;
  assert.match(
    readFileSync(join(created, '.worktree.env'), 'utf8'),
    /^WORKTREE_SLOT=1$/m
  );
});

test('refuses removal when a detached HEAD has no persistent ref', t => {
  const fixture = makeFixture(t);
  const dir = createReview(fixture, 'detached', 1);
  writeFileSync(join(dir, 'detached.txt'), 'keep this commit\n');
  git(dir, ['add', 'detached.txt'], fixture.env);
  git(
    dir,
    [
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '-m',
      'detached only',
    ],
    fixture.env
  );
  const detachedSha = git(dir, ['rev-parse', 'HEAD'], fixture.env);
  const containingRefs = git(
    fixture.hub,
    ['for-each-ref', `--contains=${detachedSha}`, '--format=%(refname)'],
    fixture.env
  );
  assert.doesNotMatch(containingRefs, /refs\/(heads|remotes|tags)\//);

  const dockerLog = join(fixture.root, 'docker.log');
  const result = runHelper(fixture, ['rm', 'review-detached'], {
    env: { DOCKER_STUB_LOG: dockerLog },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unreferenced HEAD/);
  assert.equal(existsSync(dir), true);
  assert.equal(existsSync(dockerLog), false, 'Docker must not be called');
  git(fixture.hub, ['cat-file', '-e', `${detachedSha}^{commit}`], fixture.env);
});

test('rejects a Compose project that does not belong to the target', t => {
  const fixture = makeFixture(t);
  const dir = createReview(fixture, 'compose-mismatch', 2);
  const envPath = join(dir, '.worktree.env');
  const original = readFileSync(envPath, 'utf8');
  const updated = original.replace(
    /^COMPOSE_PROJECT_NAME=.*$/m,
    'COMPOSE_PROJECT_NAME=flowboard-other-slot2'
  );
  assert.notEqual(updated, original);
  writeFileSync(envPath, updated);

  const dockerLog = join(fixture.root, 'docker.log');
  const result = runHelper(fixture, ['rm', 'review-compose-mismatch'], {
    env: { DOCKER_STUB_LOG: dockerLog },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /does not match/);
  assert.equal(existsSync(dir), true);
  assert.equal(existsSync(dockerLog), false, 'Docker must not be called');
});

test('keeps the checkout and slot reservation when teardown fails', t => {
  const fixture = makeFixture(t);
  const dir = createReview(fixture, 'teardown-failure', 3);
  const dockerLog = join(fixture.root, 'docker.log');
  const result = runHelper(fixture, ['rm', 'review-teardown-failure'], {
    env: { DOCKER_STUB_LOG: dockerLog, DOCKER_STUB_FAIL: '1' },
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /teardown failed/i);
  assert.equal(existsSync(dir), true);
  assert.match(
    readFileSync(join(dir, '.worktree.env'), 'utf8'),
    /^WORKTREE_SLOT=3$/m
  );
  assert.match(
    readFileSync(dockerLog, 'utf8'),
    /project=flowboard-review-teardown-failure-slot3 args=compose down/
  );

  const occupant = runHelper(fixture, [
    'review',
    'slot-occupant',
    fixture.mainSha,
    '--slot',
    '3',
    '--no-verify',
  ]);
  assert.notEqual(occupant.status, 0);
  assert.match(occupant.stderr, /slot 3 is already in use/);
});

test('removes a detached review whose HEAD is reachable', t => {
  const fixture = makeFixture(t);
  const dir = createReview(fixture, 'reachable', 1);
  const dockerLog = join(fixture.root, 'docker.log');
  const result = runHelper(fixture, ['rm', 'review-reachable'], {
    env: { DOCKER_STUB_LOG: dockerLog },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(dir), false);
  assert.match(
    readFileSync(dockerLog, 'utf8'),
    /project=flowboard-review-reachable-slot1 args=compose down/
  );
});

test('requires an explicit review target on repeated removal', t => {
  const fixture = makeFixture(t);
  const featureResult = runHelper(fixture, [
    'new',
    'abc',
    '--slot',
    '1',
    '--no-verify',
  ]);
  assert.equal(featureResult.status, 0, featureResult.stderr);
  const featureDir = worktreePath(fixture, 'abc');
  const reviewDir = createReview(fixture, 'abc', 2);
  const dockerLog = join(fixture.root, 'docker.log');

  const firstRemoval = runHelper(fixture, ['rm', 'abc'], {
    env: { DOCKER_STUB_LOG: dockerLog },
  });
  assert.equal(firstRemoval.status, 0, firstRemoval.stderr);
  assert.equal(existsSync(featureDir), false);
  assert.equal(existsSync(reviewDir), true);
  assert.match(
    readFileSync(dockerLog, 'utf8'),
    /project=flowboard-abc-slot1 args=compose down/
  );
  assert.doesNotMatch(
    readFileSync(dockerLog, 'utf8'),
    /flowboard-review-abc-slot2/
  );

  const repeatedRemoval = runHelper(fixture, ['rm', 'abc'], {
    env: { DOCKER_STUB_LOG: dockerLog },
  });
  assert.notEqual(repeatedRemoval.status, 0);
  assert.match(repeatedRemoval.stderr, /worktree directory not found/);
  assert.equal(existsSync(reviewDir), true);
  assert.doesNotMatch(
    readFileSync(dockerLog, 'utf8'),
    /flowboard-review-abc-slot2/
  );

  const reviewRemoval = runHelper(fixture, ['rm', 'review-abc'], {
    env: { DOCKER_STUB_LOG: dockerLog },
  });
  assert.equal(reviewRemoval.status, 0, reviewRemoval.stderr);
  assert.equal(existsSync(reviewDir), false);
  assert.match(
    readFileSync(dockerLog, 'utf8'),
    /project=flowboard-review-abc-slot2 args=compose down/
  );
});
