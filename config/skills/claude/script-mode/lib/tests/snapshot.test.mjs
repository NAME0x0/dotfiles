import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { newRunId } from '../config.mjs';
import { shadowDir, snapshot, changedPaths, readBlob, blobId, hashFile, prune, acquireRunLock } from '../snapshot.mjs';
import { writeRun, readRun, listRuns, markRewound, runFile } from '../runs.mjs';
import { makeRepo, tmpHome } from './helpers.mjs';

const originalHome = process.env.SCRIPT_MODE_HOME;
after(() => {
  if (originalHome === undefined) delete process.env.SCRIPT_MODE_HOME;
  else process.env.SCRIPT_MODE_HOME = originalHome;
});

function fixture(name, options) {
  const home = tmpHome(name);
  return { ...makeRepo(name, options), home };
}

function projectGit(root, ...args) {
  return execFileSync('git', ['-c', 'core.autocrlf=false', '--no-optional-locks', '-C', root, ...args], {
    encoding: 'utf8', stdio: 'pipe',
  });
}

function shadowGit(root, ...args) {
  const dir = shadowDir(root);
  return execFileSync('git', ['-c', 'core.autocrlf=false', `--git-dir=${dir}`, `--work-tree=${root}`, ...args], {
    encoding: 'utf8', stdio: 'pipe', env: { ...process.env, GIT_INDEX_FILE: path.join(dir, 'index') },
  });
}

function record(root, id = newRunId()) {
  return {
    id, root, script: 'edit.mjs', args: ['--apply'], started: '2026-11-21T09:00:00.000Z',
    ended: '2026-11-21T09:00:01.000Z', exitCode: 0, timedOut: false,
    pre: { tree: 'a'.repeat(40), skipped: [] },
    post: { tree: 'b'.repeat(40), skipped: [] },
    changed: [{ path: 'src/api.js', status: 'M' }], ignoredCreated: {}, ignoredModified: [],
    skipped: [], rewound: null,
  };
}

test('snapshot of unchanged tree twice gives the same tree id', () => {
  const { root, home } = fixture('snapshot-same', { origin: true });
  const id = newRunId();
  const expected = createHash('sha1').update(path.resolve(root).toLowerCase()).digest('hex').slice(0, 16);
  assert.equal(shadowDir(root), path.join(home, 'shadow', `${expected}.git`));
  assert.equal(fs.existsSync(shadowDir(root)), false);
  const pre = snapshot(root, id, 'pre');
  const post = snapshot(root, id, 'post');
  assert.deepEqual(pre.nested, []);
  assert.deepEqual(post.nested, []);
  assert.match(pre.tree, /^[0-9a-f]{40}$/);
  assert.equal(pre.tree, post.tree);
  assert.deepEqual(changedPaths(root, pre.tree, post.tree), []);
  for (const label of ['pre', 'post']) {
    assert.equal(shadowGit(root, 'rev-parse', `refs/runs/${id}/${label}`).trim(), pre.tree);
  }
  for (const [key, value] of Object.entries({
    'core.autocrlf': 'false', 'core.safecrlf': 'false', 'core.longpaths': 'true',
    'core.quotepath': 'off', 'gc.auto': '0',
  })) assert.equal(shadowGit(root, 'config', '--local', '--get', key).trim(), value);
  assert.deepEqual(fs.readFileSync(path.join(shadowDir(root), 'info', 'exclude'), 'utf8').trim().split('\n'),
    ['.git/', 'node_modules/', '.venv/', 'venv/', '__pycache__/', 'target/', '.next/', '.turbo/', '.cache/']);
});

test('edit, create, delete show as M, A, D in changedPaths', () => {
  const { root } = fixture('snapshot-diff');
  const id = newRunId();
  const pre = snapshot(root, id, 'pre');
  fs.appendFileSync(path.join(root, 'src', 'api.js'), '// edited\n');
  fs.writeFileSync(path.join(root, 'src', 'new.js'), 'new\n');
  fs.unlinkSync(path.join(root, 'src', 'mod01.js'));
  const post = snapshot(root, id, 'post');
  assert.deepEqual(changedPaths(root, pre.tree, post.tree), [
    { path: 'src/api.js', status: 'M' }, { path: 'src/mod01.js', status: 'D' },
    { path: 'src/new.js', status: 'A' },
  ]);
});

test('readBlob returns the exact pre bytes for a CRLF file and a binary file', () => {
  const { root } = fixture('snapshot-bytes');
  const paths = ['src/crlf.txt', 'assets/bin.dat'];
  const before = paths.map((rel) => fs.readFileSync(path.join(root, rel)));
  const pre = snapshot(root, newRunId(), 'pre');
  paths.forEach((rel, i) => {
    assert.ok(readBlob(root, pre.tree, rel).equals(before[i]));
    assert.equal(hashFile(root, rel), blobId(root, pre.tree, rel));
    fs.writeFileSync(path.join(root, rel), 'changed');
    assert.ok(readBlob(root, pre.tree, rel).equals(before[i]));
    assert.notEqual(hashFile(root, rel), blobId(root, pre.tree, rel));
  });
  assert.equal(blobId(root, pre.tree, 'missing.txt'), null);
  assert.equal(readBlob(root, pre.tree, 'missing.txt'), null);
  assert.equal(hashFile(root, 'missing.txt'), null);
});

test('ignored dist/out.js created between snapshots appears in post.ignored and not in pre.ignored', () => {
  const { root } = fixture('snapshot-ignored');
  const id = newRunId();
  const pre = snapshot(root, id, 'pre');
  for (const folder of ['dist', 'node_modules/x', 'src/node_modules/x', '.venv', 'venv', '__pycache__', 'target', '.next', '.turbo', '.cache']) {
    fs.mkdirSync(path.join(root, folder), { recursive: true });
    fs.writeFileSync(path.join(root, folder, 'y.js'), 'excluded\n');
  }
  fs.writeFileSync(path.join(root, 'dist', 'out.js'), 'output\n');
  const post = snapshot(root, id, 'post');
  const stat = fs.statSync(path.join(root, 'dist', 'out.js'));
  assert.equal(pre.ignored['dist/out.js'], undefined);
  assert.deepEqual(post.ignored['dist/out.js'], { size: stat.size, mtimeMs: stat.mtimeMs });
  assert.deepEqual(Object.keys(post.ignored).sort(), ['dist/out.js', 'dist/y.js']);
  assert.equal(post.ignored['node_modules/x/y.js'], undefined);
  assert.deepEqual(changedPaths(root, pre.tree, post.tree), []);
});

test('a 51 MB file is listed in skipped and absent from the tree', () => {
  const { root } = fixture('snapshot-big');
  const file = path.join(root, 'big.bin');
  fs.writeFileSync(file, '');
  fs.truncateSync(file, 51 * 1024 * 1024);
  try {
    const pre = snapshot(root, newRunId(), 'pre');
    assert.deepEqual(pre.skipped, ['big.bin']);
    assert.equal(blobId(root, pre.tree, 'big.bin'), null);
    assert.equal(pre.ignored['big.bin'], undefined);
    assert.deepEqual(snapshot(root, newRunId(), 'post').skipped, ['big.bin']);
  } finally {
    fs.unlinkSync(file);
  }
});

test('project .git/index bytes and git status --porcelain are identical before and after two snapshots', () => {
  const { root } = fixture('snapshot-project-index');
  fs.appendFileSync(path.join(root, 'src', 'api.js'), '// unstaged\n');
  fs.writeFileSync(path.join(root, 'staged.js'), 'staged\n');
  projectGit(root, 'add', 'staged.js');
  fs.writeFileSync(path.join(root, 'untracked.txt'), 'untracked\n');
  const index = path.join(root, '.git', 'index');
  const before = fs.readFileSync(index);
  const mtime = fs.statSync(index).mtimeMs;
  const status = projectGit(root, 'status', '--porcelain');
  const id = newRunId();
  snapshot(root, id, 'pre');
  snapshot(root, id, 'post');
  assert.ok(fs.readFileSync(index).equals(before));
  assert.equal(fs.statSync(index).mtimeMs, mtime);
  assert.equal(projectGit(root, 'status', '--porcelain'), status);
});

test('root as subfolder repo/sub: tree lists only sub files; repo/.git/index unchanged', () => {
  const { root: repo } = fixture('snapshot-subfolder');
  const root = path.join(repo, 'sub');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'inside.txt'), 'inside\n');
  projectGit(repo, 'add', 'sub');
  const index = path.join(repo, '.git', 'index');
  const before = fs.readFileSync(index);
  const mtime = fs.statSync(index).mtimeMs;
  const status = projectGit(repo, 'status', '--porcelain');
  const id = newRunId();
  const pre = snapshot(root, id, 'pre');
  snapshot(root, id, 'post');
  assert.deepEqual(shadowGit(root, 'ls-tree', '-r', '--name-only', pre.tree).trim().split('\n'), ['inside.txt']);
  assert.ok(fs.readFileSync(index).equals(before));
  assert.equal(fs.statSync(index).mtimeMs, mtime);
  assert.equal(projectGit(repo, 'status', '--porcelain'), status);
});

test('two concurrent snapshots on one root both succeed or one fails with "shadow index busy"; neither leaves index.lock behind', async () => {
  const { root } = fixture('snapshot-concurrent');
  const moduleUrl = new URL('../snapshot.mjs', import.meta.url).href;
  const run = promisify(execFile);
  const ids = [newRunId(), newRunId()];
  const results = await Promise.all(ids.map(async (id) => {
    const code = `import { snapshot } from ${JSON.stringify(moduleUrl)}; console.log(JSON.stringify(snapshot(${JSON.stringify(root)}, ${JSON.stringify(id)}, 'pre')));`;
    try {
      const result = await run(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env } });
      assert.equal(result.stderr, '');
      return JSON.parse(result.stdout);
    } catch (error) {
      assert.match(error.stderr ?? '', /script-mode: blocked snapshot: shadow index busy/);
      return null;
    }
  }));
  assert.ok(results.some(Boolean));
  assert.equal(fs.existsSync(path.join(shadowDir(root), 'index.lock')), false);
  for (let i = 0; i < results.length; i++) {
    if (results[i]) assert.equal(shadowGit(root, 'rev-parse', `refs/runs/${ids[i]}/pre`).trim(), results[i].tree);
  }
  if (results.every(Boolean)) assert.equal(results[0].tree, results[1].tree);
  shadowGit(root, 'fsck', '--no-dangling');
});

test('prune keeps the newest 200 when all are older than 14 days, and keeps all from the last 14 days', () => {
  const { root, home } = fixture('snapshot-prune');
  const now = new Date(2026, 10, 21, 12).getTime();
  const seed = newRunId(new Date(2026, 0, 1));
  const { tree } = snapshot(root, seed, 'pre');
  const ids = Array.from({ length: 205 }, (_, i) => newRunId(new Date(2026, 0, 1, 0, 0, i)));
  const add = (id) => {
    writeRun(record(root, id));
    return `update refs/runs/${id}/pre ${tree}\nupdate refs/runs/${id}/post ${tree}\n`;
  };
  execFileSync('git', ['-c', 'core.autocrlf=false', `--git-dir=${shadowDir(root)}`, `--work-tree=${root}`, 'update-ref', '--stdin'], {
    input: ids.map(add).join(''), stdio: 'pipe', env: { ...process.env, GIT_INDEX_FILE: path.join(shadowDir(root), 'index') },
  });
  shadowGit(root, 'update-ref', '-d', `refs/runs/${seed}/pre`);
  assert.deepEqual(prune(root, { now }).removed.sort(), ids.slice(0, 5).sort());
  assert.equal(listRuns({ root }).length, 200);
  for (const id of ids.slice(0, 5)) {
    assert.equal(readRun(id), null);
    assert.equal(shadowGit(root, 'for-each-ref', '--format=%(refname)', `refs/runs/${id}/`), '');
  }
  const stamp = path.join(shadowDir(root), 'last-gc');
  assert.ok(fs.existsSync(stamp));
  const stampBytes = fs.readFileSync(stamp);
  const stampTime = fs.statSync(stamp).mtimeMs;
  const recent = Array.from({ length: 205 }, (_, i) => newRunId(new Date(2026, 10, 20, 0, 0, i)));
  execFileSync('git', ['-c', 'core.autocrlf=false', `--git-dir=${shadowDir(root)}`, `--work-tree=${root}`, 'update-ref', '--stdin'], {
    input: recent.map(add).join(''), stdio: 'pipe', env: { ...process.env, GIT_INDEX_FILE: path.join(shadowDir(root), 'index') },
  });
  const other = record(path.join(home, 'other-root'), newRunId(new Date(2025, 0, 1)));
  writeRun(other);
  assert.deepEqual(prune(root, { now: now + 1000 }).removed.sort(), ids.slice(5).sort());
  assert.equal(listRuns({ root }).length, 205);
  assert.ok(readRun(other.id));
  assert.ok(fs.readFileSync(stamp).equals(stampBytes));
  assert.equal(fs.statSync(stamp).mtimeMs, stampTime);
  prune(root, { now: now + 24 * 60 * 60 * 1000 });
  assert.notDeepEqual(fs.readFileSync(stamp), stampBytes);
});

test('writeRun/readRun round-trip; listRuns filters by root, newest first', () => {
  const { root, home } = fixture('snapshot-runs');
  const older = record(root, newRunId(new Date(2026, 10, 20)));
  const newer = record(root, newRunId(new Date(2026, 10, 21)));
  const other = record(`${root}-other`, newRunId(new Date(2026, 10, 22)));
  assert.equal(readRun(older.id), null);
  assert.deepEqual(listRuns(), []);
  for (const rec of [newer, other, older]) writeRun(rec);
  assert.deepEqual(readRun(newer.id), newer);
  assert.equal(fs.readFileSync(runFile(newer.id, root), 'utf8'), `${JSON.stringify(newer)}\n`);
  assert.equal(path.basename(path.dirname(runFile(newer.id, root))), path.basename(shadowDir(root), '.git'));
  assert.deepEqual(listRuns().map(({ id }) => id), [other.id, newer.id, older.id]);
  assert.deepEqual(listRuns({ root: `${root.toUpperCase()}${path.sep}.` }).map(({ id }) => id), [newer.id, older.id]);
  const result = { restored: ['src/api.js'], deleted: [], conflicts: [] };
  const before = Date.now();
  markRewound(newer.id, result);
  const rewound = readRun(newer.id).rewound;
  assert.deepEqual({ ...rewound, at: undefined }, { ...result, at: undefined });
  assert.ok(Date.parse(rewound.at) >= before && Date.parse(rewound.at) <= Date.now());
});

test('a file that grows beyond 50 MB leaves the shadow index and can return when small', () => {
  const { root } = fixture('snapshot-big-grown');
  const rel = 'grown [x].bin';
  const file = path.join(root, rel);
  fs.writeFileSync(file, 'small');
  const id = newRunId();
  const pre = snapshot(root, id, 'pre');
  fs.truncateSync(file, 51 * 1024 * 1024);
  try {
    const post = snapshot(root, id, 'post');
    assert.deepEqual(post.skipped, [rel]);
    assert.equal(blobId(root, post.tree, rel), null);
    assert.equal(readBlob(root, pre.tree, rel).toString(), 'small');
    assert.deepEqual(snapshot(root, newRunId(), 'pre').skipped, [rel]);
    fs.writeFileSync(file, 'small again');
    const small = snapshot(root, newRunId(), 'post');
    assert.deepEqual(small.skipped, []);
    assert.equal(readBlob(root, small.tree, rel).toString(), 'small again');
  } finally {
    fs.unlinkSync(file);
  }
});

test('snapshot handles a folder without git and literal paths with spaces, Unicode, and brackets', () => {
  const { root: parent } = fixture('snapshot-naïve paths');
  const root = path.join(parent, 'My Work naïve');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'a[1] naïve.txt'), 'literal\r\n');
  fs.writeFileSync(path.join(root, 'a1 naïve.txt'), 'different\n');
  const id = newRunId();
  const pre = snapshot(root, id, 'pre');
  assert.equal(readBlob(root, pre.tree, 'a[1] naïve.txt').toString(), 'literal\r\n');
  assert.equal(hashFile(root, 'a[1] naïve.txt'), blobId(root, pre.tree, 'a[1] naïve.txt'));
  fs.renameSync(path.join(root, 'a[1] naïve.txt'), path.join(root, 'renamed naïve.txt'));
  const post = snapshot(root, id, 'post');
  assert.deepEqual(changedPaths(root, pre.tree, post.tree), [
    { path: 'a[1] naïve.txt', status: 'D' }, { path: 'renamed naïve.txt', status: 'A' },
  ]);
  assert.equal(fs.existsSync(path.join(root, '.git')), false);
});

test('snapshot waits for an existing shadow index.lock to clear', async () => {
  const { root } = fixture('snapshot-lock-clears');
  const pre = snapshot(root, newRunId(), 'pre');
  const lock = path.join(shadowDir(root), 'index.lock');
  fs.writeFileSync(lock, 'external writer');
  const helper = spawn(process.execPath, ['-e', 'setTimeout(() => require("node:fs").unlinkSync(process.argv[1]), 350)', lock], { stdio: 'pipe' });
  const done = new Promise((resolve, reject) => {
    helper.on('error', reject);
    helper.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`lock helper exited ${code}`)));
  });
  const start = Date.now();
  assert.equal(snapshot(root, newRunId(), 'post').tree, pre.tree);
  assert.ok(Date.now() - start >= 200);
  await done;
  assert.equal(fs.existsSync(lock), false);
});

test('snapshot times out on a busy shadow index without removing another writer lock', () => {
  const { root } = fixture('snapshot-lock-busy');
  snapshot(root, newRunId(), 'pre');
  const lock = path.join(shadowDir(root), 'index.lock');
  fs.writeFileSync(lock, 'external writer');
  try {
    const start = Date.now();
    assert.throws(() => snapshot(root, newRunId(), 'post'), {
      message: 'script-mode: blocked snapshot: shadow index busy',
    });
    assert.ok(Date.now() - start >= 9900);
    assert.equal(fs.readFileSync(lock, 'utf8'), 'external writer');
  } finally {
    fs.unlinkSync(lock);
  }
});

test('snapshot and run records resolve SCRIPT_MODE_HOME at call time', () => {
  const { root, home: firstHome } = fixture('snapshot-home-first');
  const first = record(root);
  snapshot(root, first.id, 'pre');
  writeRun(first);
  const firstShadow = shadowDir(root);
  const secondHome = tmpHome('snapshot-home-second');
  assert.notEqual(firstHome, secondHome);
  assert.notEqual(shadowDir(root), firstShadow);
  assert.equal(readRun(first.id), null);
  const second = record(root);
  snapshot(root, second.id, 'pre');
  writeRun(second);
  assert.deepEqual(listRuns(), [second]);
  process.env.SCRIPT_MODE_HOME = firstHome;
  assert.equal(shadowDir(root), firstShadow);
  assert.deepEqual(readRun(first.id), first);
  assert.deepEqual(listRuns(), [first]);
});

test('snapshot reports nested repositories and removes their gitlinks from the shadow index', () => {
  const { root } = fixture('snapshot-nested-repo');
  const folder = path.join(root, 'nested');
  fs.mkdirSync(folder);
  projectGit(folder, 'init', '-q');
  fs.writeFileSync(path.join(folder, 'f.txt'), 'committed\n');
  projectGit(folder, 'add', 'f.txt');
  projectGit(folder, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', 'commit', '-q', '-m', 'init');
  fs.writeFileSync(path.join(folder, 'g.txt'), 'untracked\n');
  const before = fs.readFileSync(path.join(folder, '.git', 'index'));
  const first = snapshot(root, newRunId(), 'pre');
  assert.deepEqual(first.nested, ['nested/']);
  assert.equal(readBlob(root, first.tree, 'src/api.js').equals(fs.readFileSync(path.join(root, 'src', 'api.js'))), true);
  assert.equal(blobId(root, first.tree, 'nested'), null);
  assert.doesNotMatch(shadowGit(root, 'ls-files', '--stage'), /^160000 /m);
  fs.appendFileSync(path.join(root, '.gitignore'), '!nested/\n');
  const commit = projectGit(folder, 'rev-parse', 'HEAD').trim();
  shadowGit(root, 'update-index', '--add', '--cacheinfo', `160000,${commit},nested`);
  const second = snapshot(root, newRunId(), 'post');
  assert.deepEqual(second.nested, ['nested/']);
  assert.equal(shadowGit(root, 'ls-tree', '-r', second.tree).includes('nested'), false);
  assert.doesNotMatch(shadowGit(root, 'ls-files', '--stage'), /^160000 /m);
  assert.ok(fs.readFileSync(path.join(folder, '.git', 'index')).equals(before));
  assert.equal(fs.readFileSync(path.join(folder, 'f.txt'), 'utf8'), 'committed\n');
  assert.equal(fs.readFileSync(path.join(folder, 'g.txt'), 'utf8'), 'untracked\n');
});

test('snapshot reports a nested folder containing a .git file', () => {
  const { root } = fixture('snapshot-nested-file');
  const folder = path.join(root, 'modules', 'My Work naïve');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, '.git'), 'gitdir: ../../.git/modules/example\n');
  fs.writeFileSync(path.join(folder, 'inside.txt'), 'nested\n');
  const result = snapshot(root, newRunId(), 'pre');
  assert.deepEqual(result.nested, ['modules/My Work naïve/']);
  assert.equal(blobId(root, result.tree, 'modules/My Work naïve/inside.txt'), null);
  assert.doesNotMatch(shadowGit(root, 'ls-files', '--stage'), /^160000 /m);
  assert.ok(blobId(root, result.tree, 'src/api.js'));
});

test('snapshot reports root submodule gitlinks even when their folders are absent', () => {
  const { root } = fixture('snapshot-submodule-gitlinks');
  const commit = projectGit(root, 'rev-parse', 'HEAD').trim();
  projectGit(root, 'update-index', '--add', '--cacheinfo', `160000,${commit},modules/absent`);
  const index = path.join(root, '.git', 'index');
  const before = fs.readFileSync(index);
  const mtime = fs.statSync(index).mtimeMs;
  const result = snapshot(root, newRunId(), 'pre');
  assert.deepEqual(result.nested, ['modules/absent/']);
  assert.doesNotMatch(shadowGit(root, 'ls-files', '--stage'), /^160000 /m);
  assert.ok(blobId(root, result.tree, 'src/api.js'));
  assert.ok(fs.readFileSync(index).equals(before));
  assert.equal(fs.statSync(index).mtimeMs, mtime);
});

test('nested repository detection does not walk excluded directories', (t) => {
  const { root } = fixture('snapshot-nested-excludes');
  for (const folder of ['node_modules', '.venv', 'venv', '__pycache__', 'target', '.next', '.turbo', '.cache']) {
    fs.mkdirSync(path.join(root, folder, 'vendor', '.git'), { recursive: true });
  }
  const readdir = fs.readdirSync;
  const visited = [];
  t.mock.method(fs, 'readdirSync', (dir, ...args) => {
    visited.push(path.relative(root, dir).replaceAll('\\', '/'));
    return readdir(dir, ...args);
  });
  const result = snapshot(root, newRunId(), 'pre');
  assert.deepEqual(result.nested, []);
  assert.ok(visited.length > 0);
  assert.equal(visited.some((rel) => /(?:^|\/)(?:\.git|node_modules|\.venv|venv|__pycache__|target|\.next|\.turbo|\.cache)(?:\/|$)/.test(rel)), false);
});

test('I1: a nested repo under an ignored folder is not reported or walked and its 2,000 files are absent', (t) => {
  const { root } = fixRoundFixture(t, 'snapshot-ignored-nested');
  fs.appendFileSync(path.join(root, '.gitignore'), '.tools/\n');
  const nested = path.join(root, '.tools', 'deep', 'vendor');
  fs.mkdirSync(nested, { recursive: true });
  execFileSync('git', ['-c', 'core.autocrlf=false', 'init', '-q', nested]);
  for (let i = 0; i < 2000; i++) fs.writeFileSync(path.join(nested, `${i}.txt`), 'vendor');
  const readdir = fs.readdirSync;
  t.mock.method(fs, 'readdirSync', (dir, ...args) => {
    assert.ok(!path.resolve(dir).startsWith(path.join(root, '.tools')), `walked ${dir}`);
    return readdir(dir, ...args);
  });
  const pre = snapshot(root, newRunId(), 'pre');
  assert.deepEqual(pre.nested, []);
  assert.equal(Object.keys(pre.ignored).some((rel) => rel.startsWith('.tools/')), false);
  assert.equal(shadowGit(root, 'ls-tree', '-r', '--name-only', pre.tree).includes('.tools/'), false);
});

test('I2: listRuns({ root }) does not read another root folder', (t) => {
  const { root } = fixRoundFixture(t, 'runs-isolation');
  const own = record(root);
  const other = record(`${root}-other`);
  writeRun(own); writeRun(other);
  const forbidden = path.dirname(runFile(other.id, other.root));
  for (const name of ['readdirSync', 'readFileSync']) {
    const original = fs[name];
    t.mock.method(fs, name, (file, ...args) => {
      assert.ok(!path.resolve(file).startsWith(forbidden), `read other root: ${file}`);
      return original(file, ...args);
    });
  }
  assert.deepEqual(listRuns({ root }), [own]);
});

test('I2: first use migrates flat run records and drops the ignored maps', (t) => {
  const { root, home } = fixRoundFixture(t, 'runs-migration');
  const rec = record(root);
  const ignored = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`dist/${i}.txt`, { size: i, mtimeMs: i }]));
  rec.pre.ignored = ignored;
  rec.post.ignored = { ...ignored, 'dist/new.txt': { size: 5, mtimeMs: 42 } };
  rec.ignoredCreated = ['dist/new.txt'];
  rec.ignoredModified = ['dist/0.txt'];
  fs.mkdirSync(path.join(home, 'runs'));
  const flat = path.join(home, 'runs', `${rec.id}.json`);
  fs.writeFileSync(flat, JSON.stringify(rec, null, 2));
  const [migrated] = listRuns({ root });
  assert.equal(fs.existsSync(flat), false);
  assert.equal(migrated.pre.ignored, undefined);
  assert.equal(migrated.post.ignored, undefined);
  assert.deepEqual(migrated.ignoredCreated, { 'dist/new.txt': { size: 5, mtimeMs: 42 } });
  assert.deepEqual(migrated.ignoredModified, ['dist/0.txt']);
  const bytes = fs.readFileSync(runFile(rec.id, root), 'utf8');
  assert.ok(Buffer.byteLength(bytes) < 20_000);
  assert.equal(bytes, `${JSON.stringify(migrated)}\n`);
});

test('snapshot takes over a lock owned by a dead process immediately', async (t) => {
  const { root } = fixture('snapshot-stale-dead');
  const pre = snapshot(root, newRunId(), 'pre');
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'pipe' });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`helper exited ${code}`)));
  });
  const lock = path.join(shadowDir(root), 'snapshot.lock');
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: child.pid, startedAt: Date.now() }));
  const lines = [];
  t.mock.method(process.stderr, 'write', (line) => { lines.push(line); return true; });
  const start = Date.now();
  const post = snapshot(root, newRunId(), 'post');
  assert.ok(Date.now() - start < 10_000);
  assert.equal(post.tree, pre.tree);
  assert.deepEqual(lines, [`script-mode: removed stale snapshot lock (pid ${child.pid})\n`]);
  assert.equal(fs.existsSync(lock), false);
});

test('snapshot keeps a live owner lock and reports shadow index busy after 10 seconds', () => {
  const { root } = fixture('snapshot-live-owner');
  snapshot(root, newRunId(), 'pre');
  const lock = path.join(shadowDir(root), 'snapshot.lock');
  fs.mkdirSync(lock);
  const owner = JSON.stringify({ pid: process.pid, startedAt: Date.now() });
  fs.writeFileSync(path.join(lock, 'owner.json'), owner);
  try {
    const start = Date.now();
    assert.throws(() => snapshot(root, newRunId(), 'post'), {
      message: 'script-mode: blocked snapshot: shadow index busy',
    });
    assert.ok(Date.now() - start >= 9900);
    assert.equal(fs.readFileSync(path.join(lock, 'owner.json'), 'utf8'), owner);
  } finally {
    fs.unlinkSync(path.join(lock, 'owner.json'));
    fs.rmdirSync(lock);
  }
});

for (const kind of ['missing owner', 'expired owner']) {
  test(`snapshot recovers a stale lock with ${kind}`, (t) => {
    const { root } = fixture(`snapshot-stale-${kind.replace(' ', '-')}`);
    const pre = snapshot(root, newRunId(), 'pre');
    const lock = path.join(shadowDir(root), 'snapshot.lock');
    fs.mkdirSync(lock);
    const pid = kind === 'missing owner' ? 'unknown' : process.pid;
    if (kind === 'missing owner') {
      const older = new Date(Date.now() - 31_000);
      fs.utimesSync(lock, older, older);
    } else {
      fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid, startedAt: Date.now() - 31 * 60_000 }));
    }
    const lines = [];
    t.mock.method(process.stderr, 'write', (line) => { lines.push(line); return true; });
    assert.equal(snapshot(root, newRunId(), 'post').tree, pre.tree);
    assert.deepEqual(lines, [`script-mode: removed stale snapshot lock (pid ${pid})\n`]);
    assert.equal(fs.existsSync(lock), false);
  });
}

test('snapshot repairs partial initialization before excluding node_modules', () => {
  const { root } = fixture('snapshot-repair-init');
  snapshot(root, newRunId(), 'pre');
  const dir = shadowDir(root);
  const marker = path.join(dir, 'script-mode-ready');
  fs.rmSync(marker, { force: true });
  fs.writeFileSync(path.join(dir, 'info', 'exclude'), '');
  shadowGit(root, 'config', '--local', 'core.autocrlf', 'true');
  fs.mkdirSync(path.join(root, 'node_modules'));
  fs.writeFileSync(path.join(root, 'node_modules', 'x.js'), 'excluded\n');
  const result = snapshot(root, newRunId(), 'post');
  assert.ok(fs.existsSync(marker));
  assert.equal(shadowGit(root, 'config', '--local', '--get', 'core.autocrlf').trim(), 'false');
  assert.equal(fs.readFileSync(path.join(dir, 'info', 'exclude'), 'utf8'),
    '.git/\nnode_modules/\n.venv/\nvenv/\n__pycache__/\ntarget/\n.next/\n.turbo/\n.cache/\n');
  assert.equal(blobId(root, result.tree, 'node_modules/x.js'), null);
  assert.ok(blobId(root, result.tree, 'src/api.js'));
});

function fixRoundFixture(t, name) {
  const f = fixture(name);
  const tmp = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '.tmp');
  t.after(() => {
    for (const dir of [path.dirname(f.root), f.home]) {
      assert.ok(path.resolve(dir).startsWith(`${tmp}${path.sep}`));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  return f;
}

for (const marker of [null, '', '1']) {
  test(`snapshot upgrades ready marker ${JSON.stringify(marker)}, discards the old index and preserves refs`, (t) => {
    const { root } = fixRoundFixture(t, `snapshot-raw-upgrade-${marker === null ? 'missing' : marker || 'empty'}`);
    const id = newRunId();
    const before = Buffer.from('old\r\nbytes\r\n');
    fs.writeFileSync(path.join(root, '.gitattributes'), '* text=auto\n');
    fs.writeFileSync(path.join(root, 'raw.txt'), before);
    const pre = snapshot(root, id, 'pre');
    const dir = shadowDir(root);
    const ready = path.join(dir, 'script-mode-ready');
    if (marker === null) fs.unlinkSync(ready);
    else fs.writeFileSync(ready, marker);
    fs.writeFileSync(path.join(dir, 'info', 'attributes'), '* text\n');
    // A corrupt index makes deleting it observable even without a changed worktree stat.
    fs.writeFileSync(path.join(dir, 'index'), 'old index must not be read');
    const post = snapshot(root, id, 'post');
    assert.equal(fs.readFileSync(ready, 'utf8'), '2');
    assert.equal(fs.readFileSync(path.join(dir, 'info', 'attributes'), 'utf8'),
      '* -text -filter -ident !eol !working-tree-encoding');
    assert.deepEqual(readBlob(root, post.tree, 'raw.txt'), before);
    assert.equal(shadowGit(root, 'rev-parse', `refs/runs/${id}/pre`).trim(), pre.tree);
    assert.equal(shadowGit(root, 'rev-parse', `refs/runs/${id}/post`).trim(), post.tree);
  });
}

for (const state of ['dead pid', 'missing owner', 'expired run', 'expired rewind']) {
  test(`run lock recovers ${state} using the owner's configured maximum`, async (t) => {
    const { root } = fixRoundFixture(t, `run-lock-stale-${state.replaceAll(' ', '-')}`);
    const lock = path.join(shadowDir(root), 'run.lock');
    fs.mkdirSync(lock, { recursive: true });
    const owner = { pid: process.pid, startedAt: Date.now(), kind: 'run', id: newRunId(), timeout: 1 };
    if (state === 'dead pid') {
      const child = spawn(process.execPath, ['-e', ''], { stdio: 'pipe' });
      await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
      owner.pid = child.pid;
    } else if (state === 'expired run') owner.startedAt -= 302_000;
    else if (state === 'expired rewind') {
      owner.kind = 'rewind'; owner.startedAt -= 31 * 60_000;
    }
    if (state === 'missing owner') {
      const old = new Date(Date.now() - 31_000);
      fs.utimesSync(lock, old, old);
    } else fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify(owner));
    const lines = [];
    t.mock.method(process.stderr, 'write', (line) => { lines.push(line); return true; });
    const id = newRunId();
    const release = acquireRunLock(root, { kind: 'rewind', id });
    try {
      assert.equal(JSON.parse(fs.readFileSync(path.join(lock, 'owner.json'))).id, id);
      assert.deepEqual(lines, [`script-mode: removed stale run lock (pid ${state === 'missing owner' ? 'unknown' : owner.pid})\n`]);
    } finally {
      release();
    }
    assert.equal(fs.existsSync(lock), false);
  });
}

test('run lock retains fresh ownerless locks and a long-timeout live owner; release preserves a replacement', (t) => {
  const { root } = fixRoundFixture(t, 'run-lock-retains-live');
  const lock = path.join(shadowDir(root), 'run.lock');
  fs.mkdirSync(lock, { recursive: true });
  const options = { kind: 'rewind', id: newRunId() };
  assert.throws(() => acquireRunLock(root, options), { exitCode: 75 });
  const owner = { pid: process.pid, startedAt: Date.now() - 31 * 60_000, kind: 'run', id: newRunId(), timeout: 3600 };
  const ownerFile = path.join(lock, 'owner.json');
  fs.writeFileSync(ownerFile, JSON.stringify(owner));
  assert.throws(() => acquireRunLock(root, options), { exitCode: 75,
    message: `script-mode: blocked run: another run or rewind is active on this root (run ${owner.id})` });
  assert.deepEqual(JSON.parse(fs.readFileSync(ownerFile)), owner);
  fs.unlinkSync(ownerFile); fs.rmdirSync(lock);
  const release = acquireRunLock(root, options);
  fs.writeFileSync(ownerFile, JSON.stringify(owner));
  release();
  assert.deepEqual(JSON.parse(fs.readFileSync(ownerFile)), owner);
  fs.unlinkSync(ownerFile); fs.rmdirSync(lock);
});
