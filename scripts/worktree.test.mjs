import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

const helperPath = fileURLToPath(new URL('./worktree.sh', import.meta.url));
const hookPath = fileURLToPath(
  new URL('../.githooks/pre-push', import.meta.url)
);
const makefilePath = fileURLToPath(new URL('../Makefile', import.meta.url));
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
  return join(fixture.root, 'flowboard-worktrees', name);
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
  mkdirSync(join(hub, 'scripts'));
  copyFileSync(helperPath, join(hub, 'scripts/worktree.sh'));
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
    'if [[ " $* " == *" worktree list "* && -n ${CHECK_LOCK:-} ]]; then',
    '  if command -v flock >/dev/null; then',
    '    flock -n "$CHECK_LOCK" true && exit 42',
    '  else',
    '    test -d "$CHECK_LOCK.d" || exit 42',
    '  fi',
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

function commitFile(fixture, dir, name, content) {
  writeFileSync(join(dir, name), content);
  git(dir, ['add', '-A'], fixture.env);
  git(dir, ['commit', '-m', `edit ${name}`], fixture.env);
  return git(dir, ['rev-parse', 'HEAD'], fixture.env);
}

// Moves origin/main without the hub fetching it, as a merged PR would.
function advanceRemoteMain(fixture, name, content) {
  const clone = join(fixture.root, `other-${name}`);
  runOk(realGit, ['clone', '-q', join(fixture.root, 'remote.git'), clone], {
    env: fixture.env,
  });
  git(clone, ['checkout', '-q', '-B', 'main', 'origin/main'], fixture.env);
  commitFile(fixture, clone, name, content);
  git(clone, ['push', '-q', 'origin', 'main'], fixture.env);
}

function createFeature(fixture, slug, slot) {
  const result = runHelper(fixture, [
    'new',
    slug,
    '--slot',
    String(slot),
    '--no-verify',
  ]);
  assert.equal(result.status, 0, result.stderr);
  return worktreePath(fixture, slug);
}

test('merge-check fetches main, names conflicts, and changes nothing', t => {
  const fixture = makeFixture(t);
  const dir = createFeature(fixture, 'gate', 1);
  const check = () => runHelper(fixture, ['merge-check'], { cwd: dir });
  const head = commitFile(fixture, dir, 'shared.txt', 'branch\n');
  const synced = check();
  assert.equal(synced.status, 0, synced.stderr);
  assert.doesNotMatch(synced.stdout, /Rebase/);
  assert.ok(synced.stdout.includes(`approved ${head.slice(0, 7)}?`));

  advanceRemoteMain(fixture, 'other.txt', 'unrelated\n');
  const behind = check();
  assert.equal(behind.status, 0, behind.stderr);
  assert.match(behind.stdout, /1 commit\(s\) behind/);
  assert.match(behind.stdout, /Before the first push.*git rebase origin\/main/);
  assert.match(behind.stdout, /published.*git merge origin\/main/i);

  advanceRemoteMain(fixture, 'shared.txt', 'main\n');
  const conflict = check();
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /published.*git merge origin\/main/i);
  assert.match(conflict.stderr, /^ {2}shared\.txt$/m);
  assert.doesNotMatch(conflict.stderr, /other\.txt/);
  assert.equal(git(dir, ['rev-parse', 'HEAD'], fixture.env), head);
  assert.equal(git(dir, ['status', '--porcelain'], fixture.env), '');
});

test('merge-check refuses uncommitted work and an unreachable remote', t => {
  const fixture = makeFixture(t);
  const dir = createFeature(fixture, 'refuse', 1);
  writeFileSync(join(dir, 'draft.txt'), 'draft\n');
  const dirty = runHelper(fixture, ['merge-check'], { cwd: dir });
  assert.notEqual(dirty.status, 0);
  assert.match(dirty.stderr, /commit your work first/);

  rmSync(join(dir, 'draft.txt'));
  rmSync(join(fixture.root, 'remote.git'), { recursive: true });
  const offline = runHelper(fixture, ['merge-check'], { cwd: dir });
  assert.notEqual(offline.status, 0);
  assert.match(offline.stderr, /merge state is unknown/);
});

test('list reports conflicts from uncommitted work without staging it', t => {
  const fixture = makeFixture(t);
  const dir = createFeature(fixture, 'draft', 1);
  createFeature(fixture, 'idle', 2);
  writeFileSync(join(dir, 'shared.txt'), 'untracked\n');
  advanceRemoteMain(fixture, 'shared.txt', 'main\n');
  git(fixture.hub, ['fetch', 'origin'], fixture.env);

  const result = runHelper(fixture, ['list']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /ws\/draft .*\| CONFLICT/);
  assert.match(result.stdout, /ws\/idle .*\| ok/);
  assert.equal(
    git(dir, ['status', '--porcelain'], fixture.env),
    '?? shared.txt'
  );
});

test('make hooks blocks a conflicting push but not tags or deletions', t => {
  const fixture = makeFixture(t);
  const dir = createFeature(fixture, 'hooked', 1);
  mkdirSync(join(dir, '.githooks'));
  copyFileSync(hookPath, join(dir, '.githooks/pre-push'));
  copyFileSync(makefilePath, join(dir, 'Makefile'));
  commitFile(fixture, dir, 'shared.txt', 'branch\n');
  runOk('make', ['hooks'], { cwd: dir, env: fixture.env });
  assert.equal(
    git(dir, ['config', '--get', 'core.hooksPath'], fixture.env),
    '.githooks'
  );
  const push = (...refs) =>
    run(realGit, ['push', 'origin', ...refs], { cwd: dir, env: fixture.env });

  const clean = push('ws/hooked');
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stderr, /Merges cleanly/);

  const rewrite = push('+HEAD~1:refs/heads/ws/hooked');
  assert.notEqual(rewrite.status, 0);
  assert.match(rewrite.stderr, /published branch/);

  advanceRemoteMain(fixture, 'shared.txt', 'main\n');
  commitFile(fixture, dir, 'shared.txt', 'branch again\n');
  const blocked = push('ws/hooked');
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /shared\.txt/);

  git(dir, ['tag', 'v-test'], fixture.env);
  assert.equal(push('v-test').status, 0);
  assert.equal(push(':ws/hooked').status, 0);
});

test('make hooks keeps a hooksPath the user configured', t => {
  const fixture = makeFixture(t);
  copyFileSync(makefilePath, join(fixture.hub, 'Makefile'));
  git(fixture.hub, ['config', 'core.hooksPath', 'mine'], fixture.env);
  const result = run('make', ['hooks'], {
    cwd: fixture.hub,
    env: fixture.env,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /not active/);
  assert.equal(
    git(fixture.hub, ['config', '--get', 'core.hooksPath'], fixture.env),
    'mine'
  );
});

test('env validates every field before exporting anything and rm uses the same checks', t => {
  const fixture = makeFixture(t);
  const dir = createFeature(fixture, 'alpha', 1);
  const review = createReview(fixture, 'alpha', 2);
  const file = join(dir, '.worktree.env');
  const contents = readFileSync(file, 'utf8');
  const fields = contents.trim().split('\n');
  const load = cwd => runHelper(fixture, ['env'], { cwd });
  assert.match(load(review).stdout, /flowboard-review-alpha-slot2/);
  assert.equal(load(dir).status, 0);
  assert.equal(fields.length, 8);
  const invalid = [
    '',
    readFileSync(join(review, '.worktree.env'), 'utf8'),
    contents + 'EXTRA=unknown\n',
    contents + 'export COMPOSE_PROJECT_NAME=flowboard-other-slot2\n',
  ];
  for (const line of fields) {
    const key = line.split('=')[0];
    invalid.push(
      contents.replace(line, ''),
      contents.replace(line, key + '='),
      contents.replace(line, key + '=wrong'),
      contents + line + '\n'
    );
  }
  for (const bad of invalid) {
    writeFileSync(file, bad);
    const result = load(dir);
    assert.notEqual(result.status, 0, bad);
    assert.equal(result.stdout, '');
  }
  const log = join(fixture.root, 'docker.log');
  const result = runHelper(fixture, ['rm', 'alpha'], {
    env: { DOCKER_STUB_LOG: log },
  });
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(log), false);
  assert.ok(existsSync(dir));
  rmSync(file);
  const missing = runHelper(fixture, ['rm', 'alpha'], {
    env: { DOCKER_STUB_LOG: log },
  });
  assert.notEqual(missing.status, 0);
  assert.equal(existsSync(log), false);
  assert.ok(existsSync(dir));
  const linkTarget = join(fixture.root, 'outside');
  writeFileSync(linkTarget, contents);
  symlinkSync(linkTarget, file);
  assert.notEqual(load(dir).status, 0);
  assert.notEqual(
    runHelper(fixture, ['init-slot', '3'], { cwd: dir }).status,
    0
  );
  assert.equal(readFileSync(linkTarget, 'utf8'), contents);
});

test('slotless recovery keeps the branch and refuses ignored data or a slot file', t => {
  const fixture = makeFixture(t);
  const cwd = createFeature(fixture, 'partial', 1);
  const log = join(fixture.root, 'docker.log');
  const remove = () =>
    runHelper(fixture, ['rm', 'partial', '--no-slot'], {
      env: { DOCKER_STUB_LOG: log },
    });
  assert.notEqual(remove().status, 0);
  rmSync(join(cwd, '.worktree.env'));
  assert.notEqual(remove().status, 0);
  rmSync(join(cwd, '.env'));
  for (const slot of [1, 2, 3, 4]) createReview(fixture, 'busy-' + slot, slot);
  const result = remove();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(cwd), false);
  assert.equal(existsSync(log), false);
  assert.equal(
    git(fixture.hub, ['rev-parse', 'ws/partial'], fixture.env),
    fixture.mainSha
  );
});

test('init-slot recovers only a missing file in a linked worktree with a free slot', t => {
  const fixture = makeFixture(t);
  const busy = createFeature(fixture, 'busy', 1);
  const cwd = createReview(fixture, 'restore', 2);
  const file = join(cwd, '.worktree.env');
  const original = readFileSync(file, 'utf8');
  const init = (slot, dir = cwd) =>
    runHelper(fixture, ['init-slot', slot], { cwd: dir });
  assert.notEqual(init('3', fixture.hub).status, 0);
  assert.notEqual(init('3').status, 0);
  assert.equal(readFileSync(file, 'utf8'), original);
  rmSync(file);
  assert.notEqual(init('1').status, 0);
  assert.notEqual(init('5').status, 0);
  assert.equal(existsSync(file), false);
  const restored = runHelper(fixture, ['init-slot', '2'], {
    cwd,
    env: { CHECK_LOCK: join(fixture.hub, '.git/worktree-helper.lock') },
  });
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(readFileSync(file, 'utf8'), original);
  assert.equal(runHelper(fixture, ['env'], { cwd }).status, 0);
  // Even a manually adjusted name cannot take over an occupied port range.
  const conflict = readFileSync(join(busy, '.worktree.env'), 'utf8').replaceAll(
    'busy',
    'review-restore'
  );
  writeFileSync(file, conflict);
  const duplicate = runHelper(fixture, ['env'], { cwd });
  assert.notEqual(duplicate.status, 0);
  assert.match(duplicate.stderr, /also reserved/);
  assert.ok(duplicate.stderr.includes(busy));
});

test('the printed new command never starts agy after a failed slot load', t => {
  const fixture = makeFixture(t);
  const created = runHelper(fixture, [
    'new',
    'demo',
    '--slot',
    '3',
    '--no-verify',
  ]);
  assert.equal(created.status, 0, created.stderr);
  const next = created.stdout.match(/^Next: (.*)$/m)?.[1];
  assert.ok(next);
  writeExecutable(
    join(fixture.root, 'bin/agy'),
    '#!/bin/sh\necho "agy $COMPOSE_PROJECT_NAME"\n'
  );
  const start = () =>
    run(realBash, ['-c', next], {
      cwd: fixture.hub,
      env: fixture.helperEnv({ COMPOSE_PROJECT_NAME: 'flowboard-other-slot2' }),
    });
  assert.equal(start().stdout.trim(), 'agy flowboard-demo-slot3');
  rmSync(join(worktreePath(fixture, 'demo'), '.worktree.env'));
  const failed = start();
  assert.notEqual(failed.status, 0);
  assert.equal(failed.stdout, '');
});

test('both generated scripts reserve the requested slot and load it in the shell', t => {
  const html = readFileSync(
    new URL('../tools/worktree-command-generator.html', import.meta.url),
    'utf8'
  );
  const functions = html.slice(
    html.indexOf('function buildCommands('),
    html.indexOf('function render(')
  );
  const { raw, full, quick } = runInNewContext(
    functions + "\nbuildCommands('example', '3')"
  );
  for (const script of [raw, full]) {
    const fixture = makeFixture(t);
    writeExecutable(join(fixture.root, 'bin/make'), [
      '#!/bin/sh',
      'if [ "$1" = ws-new ]; then',
      '  exec ./scripts/worktree.sh new "${2#SLUG=}" --slot "${3#SLOT=}"',
      'fi',
      'exit 0',
    ]);
    const output = runOk(
      realBash,
      ['-c', script + ' && echo "$COMPOSE_PROJECT_NAME $DB_EXPOSE_PORT"'],
      { cwd: fixture.hub, env: fixture.helperEnv() }
    );
    assert.match(output, /flowboard-example-slot3 5732$/);
    const cwd = worktreePath(fixture, 'example');
    const loaded = runHelper(fixture, ['env'], { cwd });
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.match(loaded.stdout, /flowboard-example-slot3/);
  }
  for (const script of [raw, full, quick]) {
    const fixture = makeFixture(t);
    createFeature(fixture, 'busy', 3);
    writeExecutable(join(fixture.root, 'bin/make'), '#!/bin/sh\nexit 1\n');
    const probe =
      '\nrc=$?; echo "$COMPOSE_PROJECT_NAME:$DB_EXPOSE_PORT"; exit "$rc"';
    const result = run(realBash, ['-c', script + probe], {
      cwd: fixture.hub,
      env: fixture.helperEnv({
        COMPOSE_PROJECT_NAME: 'flowboard-busy-slot3',
        DB_EXPOSE_PORT: '5732',
      }),
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /^:$/m);
    assert.doesNotMatch(result.stdout, /flowboard-busy-slot3|5732/);
  }
});

test('documented Compose checks stop on stale settings and on failures even inside if or &&', t => {
  const fixture = makeFixture(t);
  const cwd = createFeature(fixture, 'checks', 2);
  const docs = readFileSync(
    new URL('../docs/KNOWLEDGE_MAP.md', import.meta.url),
    'utf8'
  );
  const blocks = [...docs.matchAll(/^```bash\n([\s\S]*?)\n```/gm)]
    .map(m => m[1])
    .filter(b => b.includes('down --volumes'));
  assert.equal(blocks.length, 2);
  const cleanup = docs.match(
    /^`(\.\/scripts\/worktree\.sh with-slot docker compose --env-file \.env\.example down --volumes)`$/m
  )?.[1];
  assert.ok(cleanup);
  const log = join(fixture.root, 'calls');
  const startup = join(fixture.root, 'startup.sh');
  writeFileSync(startup, 'export COMPOSE_PROJECT_NAME=flowboard-other-slot1\n');
  const file = join(cwd, '.worktree.env');
  const valid = readFileSync(file, 'utf8');
  mkdirSync(join(cwd, 'backend'));
  mkdirSync(join(cwd, 'kubernetes/scripts'), { recursive: true });
  for (const [path, action] of [
    [join(fixture.root, 'bin/docker'), '$4'],
    [join(fixture.root, 'bin/npm'), 'test'],
    [join(cwd, 'kubernetes/scripts/smoke-test.sh'), 'test'],
  ]) {
    writeExecutable(path, [
      '#!/bin/sh',
      'step=' + action,
      'echo "$step $COMPOSE_PROJECT_NAME" >> "$LOG"',
      'if [ "$FAIL" = "$step" ]; then exit 23; fi',
      'exit 0',
    ]);
  }
  for (const block of blocks) {
    const execute = (code, fail = '') => {
      writeFileSync(log, '');
      const result = run(realBash, ['-c', code], {
        cwd,
        env: fixture.helperEnv({
          LOG: log,
          BASH_ENV: startup,
          FAIL: fail,
          COMPOSE_PROJECT_NAME: 'flowboard-other-slot1',
          IMAGE_TAG: 'dev-other-slot1',
        }),
      });
      return { status: result.status, calls: readFileSync(log, 'utf8') };
    };
    rmSync(file);
    const unsafe = execute(cleanup);
    assert.notEqual(unsafe.status, 0);
    assert.equal(unsafe.calls, '');
    const missing = execute(block);
    assert.notEqual(missing.status, 0);
    assert.equal(missing.calls, '');
    writeFileSync(file, valid.replaceAll('checks', 'other'));
    const copied = execute(block);
    assert.notEqual(copied.status, 0);
    assert.equal(copied.calls, '');
    writeFileSync(file, valid);
    assert.deepEqual(execute(cleanup), {
      status: 0,
      calls: 'down flowboard-checks-slot2\n',
    });
    const ok = execute(block);
    assert.equal(ok.status, 0);
    assert.equal(
      ok.calls,
      ['config', 'up', 'test', 'down']
        .map(step => step + ' flowboard-checks-slot2\n')
        .join('')
    );
    for (const code of [
      block,
      block + ' && echo OK',
      'if ' + block + '; then exit 0; else exit 1; fi',
    ]) {
      for (const fail of ['config', 'up', 'test', 'down']) {
        const result = execute(code, fail);
        assert.notEqual(result.status, 0, fail);
        assert.ok(
          result.calls.endsWith(fail + ' flowboard-checks-slot2\n'),
          result.calls
        );
      }
    }
  }
});
