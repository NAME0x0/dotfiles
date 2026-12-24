import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeRepo, tmpHome, killEditedRun } from './helpers.mjs';
import { readRun, listRuns, writeRun, runFile } from '../runs.mjs';
import { shadowDir, readBlob, blobId, acquireRunLock } from '../snapshot.mjs';
import { rewind, lastRunId } from '../rewind.mjs';

const runner = fileURLToPath(new URL('../run.mjs', import.meta.url));
const command = fileURLToPath(new URL('../rewind.mjs', import.meta.url));
const tmp = fileURLToPath(new URL('./.tmp/', import.meta.url));
let sequence = 0;

function fixture(t, { space = false, nonGit = false } = {}) {
  const name = `rewind-${process.pid}-${sequence++}`;
  const previousHome = process.env.SCRIPT_MODE_HOME;
  const home = tmpHome(name);
  const repo = makeRepo(name);
  const base = path.dirname(repo.root);
  const root = space ? path.join(base, 'My Work') : repo.root;
  t.after(() => {
    if (previousHome === undefined) delete process.env.SCRIPT_MODE_HOME;
    else process.env.SCRIPT_MODE_HOME = previousHome;
    for (const dir of [base, home]) {
      assert.ok(path.resolve(dir).startsWith(`${path.resolve(tmp)}${path.sep}`));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  if (space) fs.renameSync(repo.root, root);
  if (nonGit) fs.rmSync(path.join(root, '.git'), { recursive: true });
  const claudeFile = path.join(base, 'claude.json');
  fs.writeFileSync(claudeFile, '{}');
  const env = { ...process.env, SCRIPT_MODE_HOME: home, SCRIPT_MODE_CLAUDE_JSON: claudeFile };
  const read = (rel) => fs.readFileSync(path.join(root, rel));
  const write = (rel, bytes) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), bytes);
  };
  function run(source, expected = 0) {
    const script = path.join(base, 'script naïve.mjs');
    fs.writeFileSync(script, source);
    const result = spawnSync(process.execPath, [runner, script, root], {
      cwd: base, env, encoding: 'utf8', timeout: 35_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stderr);
    assert.doesNotMatch(result.stderr, /Warning|trace-warnings/);
    const match = /script-mode: run (\d{8}-\d{6}-[0-9a-f]{4}):/.exec(result.stderr);
    return match ? readRun(match[1]) : listRuns({ root })[0];
  }
  function cli(args, cwd = base) {
    const result = spawnSync(process.execPath, [command, ...args], {
      cwd, env, encoding: 'utf8', timeout: 20_000,
    });
    assert.ifError(result.error);
    return result;
  }
  return { root, base, home, env, claudeFile, read, write, run, cli };
}

for (const selfExit of [false, true]) {
test(`C1: --list finalizes a killed runner without a second run (${selfExit ? 'abrupt exit' : 'taskkill'})`, async (t) => {
  const f = fixture(t);
  const killed = await killEditedRun(t, f, { selfExit });
  if (!killed) return;
  const { files } = killed;
  const [provisional] = listRuns({ root: f.root });
  assert.equal(provisional?.status, 'running');
  const listed = f.cli(['--list', '--root', f.root]);
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stderr, new RegExp(`script-mode: finalized interrupted run ${provisional.id}`));
  assert.equal(JSON.parse(listed.stdout)[0].status, 'interrupted');
  assert.deepEqual(readRun(provisional.id).changed.map((entry) => entry.path), files);
  assert.equal(rewind(provisional.id, { dryRun: true }).warning,
    'interrupted run: files may have changed after it stopped; review --dry-run first');
});

test(`C1: rewind directly finalizes a killed runner and warns about later edits (${selfExit ? 'abrupt exit' : 'taskkill'})`, async (t) => {
  const f = fixture(t);
  const killed = await killEditedRun(t, f, { selfExit });
  if (!killed) return;
  const { files } = killed;
  const [running] = listRuns({ root: f.root });
  const result = f.cli([running.id, '--dry-run']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readRun(running.id).status, 'interrupted');
  const preview = JSON.parse(result.stdout);
  assert.deepEqual(preview.restored, files);
  assert.equal(preview.warning, 'interrupted run: files may have changed after it stopped; review --dry-run first');
  f.write(files[0], 'later user edit');
  assert.deepEqual(rewind(running.id).conflicts, [files[0]]);
  assert.equal(f.read(files[0]).toString(), 'later user edit');
});
}

test('I4: --list --all and --last --all work from home and name the newest unrewound root', (t) => {
  const f = fixture(t);
  const first = f.run(edit('src/api.js', 'first root'));
  const otherRoot = path.join(f.base, 'other-root');
  fs.mkdirSync(otherRoot);
  fs.writeFileSync(path.join(otherRoot, 'a.txt'), 'before');
  const script = path.join(f.base, 'other.mjs');
  fs.writeFileSync(script, edit('a.txt', 'after'));
  const run = spawnSync(process.execPath, [runner, script, otherRoot], { cwd: f.base, env: f.env, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const [other] = listRuns({ root: otherRoot });
  const newest = '20990101-000000-0001';
  writeRun({ ...other, id: newest });
  writeRun({ ...first, id: '20990101-000000-0002', rewound: { conflicts: [] } });
  const local = f.cli(['--list'], os.homedir());
  assert.equal(local.status, 0, local.stderr);
  assert.deepEqual(JSON.parse(local.stdout), []);
  const all = f.cli(['--list', '--all'], os.homedir());
  assert.equal(all.status, 0, all.stderr);
  const rows = JSON.parse(all.stdout);
  assert.ok(rows.some((row) => row.root === f.root));
  assert.ok(rows.some((row) => row.root === otherRoot));
  assert.deepEqual(rows.map((row) => row.id), rows.map((row) => row.id).sort().reverse());
  const last = f.cli(['--last', '--all'], os.homedir());
  assert.equal(last.status, 0, last.stderr);
  assert.equal(JSON.parse(last.stdout).id, newest);
  assert.equal(JSON.parse(last.stdout).root, otherRoot);
  assert.equal(fs.readFileSync(path.join(otherRoot, 'a.txt'), 'utf8'), 'before');
});

test('rewind retry: a partial ignored-created rewind recognizes files it already deleted', (t) => {
  const f = fixture(t);
  const record = f.run(`import fs from 'node:fs'; fs.mkdirSync('dist');
    fs.writeFileSync('dist/a.txt', 'a'); fs.writeFileSync('dist/b.txt', 'b');`);
  f.write('dist/b.txt', 'later edit');
  const first = rewind(record.id);
  assert.deepEqual(first.deleted, ['dist/a.txt']);
  assert.deepEqual(first.conflicts, ['dist/b.txt']);
  const retry = rewind(record.id, { force: true });
  assert.deepEqual(retry.alreadyDone, ['dist/a.txt']);
  assert.deepEqual(retry.deleted, ['dist/b.txt']);
  assert.deepEqual(retry.conflicts, []);
});

const edit = (rel = 'src/api.js', text = 'after') =>
  `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(rel)}, ${JSON.stringify(text)});`;

test('lastforce: partial --last followed by --last --force stays on run2 and preserves run1 user edits', (t) => {
  const f = fixture(t);
  for (const rel of ['a.js', 'b.js', 'c.js']) f.write(rel, `${rel} pre`);
  const run1 = f.run(edit('a.js', 'A1'));
  f.write('a.js', 'USER EDIT TO a.js');
  const run2 = f.run(`import fs from 'node:fs'; fs.writeFileSync('b.js', 'B2'); fs.writeFileSync('c.js', 'C2');`);
  f.write('c.js', 'USER EDIT TO c.js');
  const partial = f.cli(['--last', '--root', f.root]);
  assert.equal(partial.status, 3, partial.stderr);
  assert.equal(JSON.parse(partial.stdout).id, run2.id);
  assert.equal(readRun(run2.id).rewound, null);
  assert.equal(lastRunId(f.root), run2.id);
  const forced = f.cli(['--last', '--force', '--root', f.root]);
  assert.equal(forced.status, 0, forced.stderr);
  const result = JSON.parse(forced.stdout);
  assert.equal(result.id, run2.id);
  assert.deepEqual(result.alreadyDone, ['b.js']);
  assert.equal(f.read('a.js').toString(), 'USER EDIT TO a.js');
  assert.equal(f.read('b.js').toString(), 'b.js pre');
  assert.equal(f.read('c.js').toString(), 'c.js pre');
  assert.equal(readRun(run1.id).rewound, null);
});

test('multi: older partial rewind names overlapping newer runs and completes after rewinding newest first', (t) => {
  const f = fixture(t);
  f.write('a.js', 'A0'); f.write('b.js', 'B0');
  const older = f.run(`import fs from 'node:fs'; fs.writeFileSync('a.js', 'A1'); fs.writeFileSync('b.js', 'B1');`);
  const newer = f.run(edit('a.js', 'A2'));
  // Additional records exercise newest-first ordering, ignored paths and fully-rewound filtering.
  writeRun({ ...newer, id: '20990101-000000-0001', changed: [], ignoredCreated: ['a.js'] });
  writeRun({ ...newer, id: '20990101-000000-0002', rewound: { conflicts: [] } });
  const first = f.cli([older.id]);
  assert.equal(first.status, 3, first.stderr);
  const partial = JSON.parse(first.stdout);
  assert.deepEqual(partial.restored, ['b.js']);
  assert.deepEqual(partial.conflicts, ['a.js']);
  assert.deepEqual(partial.newerRuns, ['20990101-000000-0001', newer.id]);
  assert.equal(first.stderr.trim(), `script-mode: rewind newer runs first: 20990101-000000-0001, ${newer.id}`);
  assert.equal(readRun(older.id).rewound, null);
  const saved = fs.readFileSync(runFile(older.id, f.root));
  assert.equal(rewind(older.id, { dryRun: true }).already, false);
  assert.deepEqual(fs.readFileSync(runFile(older.id, f.root)), saved);
  assert.deepEqual(rewind(newer.id).conflicts, []);
  const retry = f.cli([older.id]);
  assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(JSON.parse(retry.stdout).alreadyDone, ['b.js']);
  assert.deepEqual(JSON.parse(retry.stdout).restored, ['a.js']);
  assert.equal(f.read('a.js').toString(), 'A0');
  assert.equal(f.read('b.js').toString(), 'B0');
  assert.ok(readRun(older.id).rewound);
});

test('crash: retry after the second of three writes fails recognizes a.js as alreadyDone without a write', (t) => {
  const f = fixture(t);
  for (const rel of ['a.js', 'b.js', 'c.js']) f.write(rel, `${rel} pre`);
  const record = f.run(`import fs from 'node:fs'; for (const p of ['a.js','b.js','c.js']) fs.writeFileSync(p, 'post');`);
  const rename = fs.renameSync;
  let writes = 0;
  const mocked = t.mock.method(fs, 'renameSync', (...args) => {
    if (++writes === 2) throw Object.assign(new Error('EBUSY injected'), { code: 'EBUSY' });
    return rename(...args);
  });
  assert.throws(() => rewind(record.id), /EBUSY injected/);
  mocked.mock.restore();
  assert.equal(f.read('a.js').toString(), 'a.js pre');
  assert.equal(f.read('b.js').toString(), 'post');
  assert.equal(f.read('c.js').toString(), 'post');
  const before = fs.statSync(path.join(f.root, 'a.js')).mtimeMs;
  const retried = f.cli([record.id]);
  assert.equal(retried.status, 0, retried.stderr);
  const result = JSON.parse(retried.stdout);
  assert.deepEqual(result.alreadyDone, ['a.js']);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.restored, ['b.js', 'c.js']);
  assert.equal(fs.statSync(path.join(f.root, 'a.js')).mtimeMs, before);
  for (const rel of ['a.js', 'b.js', 'c.js']) assert.equal(f.read(rel).toString(), `${rel} pre`);
  assert.equal(fs.existsSync(path.join(shadowDir(f.root), 'run.lock')), false);
});

for (const failure of ['status', 'missing M blob', 'missing D blob', 'unreadable blob']) {
  test(`preflight: ${failure} on a later change blocks every write, even with force`, (t) => {
    const f = fixture(t);
    f.write('a.js', 'A0'); f.write('b.js', 'B0');
    const record = f.run(`import fs from 'node:fs'; fs.writeFileSync('a.js', 'A1'); fs.writeFileSync('b.js', 'B1');`);
    if (failure === 'status') record.changed[1].status = 'invalid';
    else if (failure === 'unreadable blob') {
      const id = blobId(f.root, record.pre.tree, 'b.js');
      // Post-run gc may have packed this blob. Unpack first so corrupting b.js leaves a.js readable.
      const dir = shadowDir(f.root);
      assert.ok(path.resolve(dir).startsWith(`${path.resolve(tmp)}${path.sep}`));
      const pack = path.join(dir, 'objects', 'pack');
      const saved = path.join(dir, 'test-original-packs');
      const packs = fs.readdirSync(pack).filter((file) => file.endsWith('.pack'));
      if (packs.length) {
        fs.renameSync(pack, saved);
        fs.mkdirSync(pack);
        for (const file of packs) execFileSync('git', ['-c', 'core.autocrlf=false', `--git-dir=${dir}`, 'unpack-objects', '-r'], {
          input: fs.readFileSync(path.join(saved, file)), stdio: ['pipe', 'pipe', 'pipe'],
        });
      }
      fs.unlinkSync(path.join(shadowDir(f.root), 'objects', id.slice(0, 2), id.slice(2)));
    } else {
      record.changed[1] = { path: 'missing.js', status: failure === 'missing M blob' ? 'M' : 'D' };
    }
    writeRun(record);
    const result = f.cli([record.id, '--force']);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /^script-mode: blocked rewind: (invalid change status|pre blob (missing|unreadable)):/);
    assert.equal(f.read('a.js').toString(), 'A1');
    assert.equal(f.read('b.js').toString(), 'B1');
    assert.equal(readRun(record.id).rewound, null);
    assert.equal(fs.existsSync(path.join(shadowDir(f.root), 'run.lock')), false);
  });
}

test('swap: a file replaced by a folder leaves an empty directory and retry restores the original bytes', (t) => {
  const f = fixture(t);
  const bytes = Buffer.from([0, 255, 13, 10, 128]);
  f.write('node.txt', bytes);
  const record = f.run(`import fs from 'node:fs'; fs.renameSync('node.txt', 'moved.txt');
    fs.mkdirSync('node.txt'); fs.writeFileSync('node.txt/inner.js', 'I');`);
  const preview = rewind(record.id, { dryRun: true });
  const first = rewind(record.id);
  assert.deepEqual(first, preview);
  assert.deepEqual(first.conflicts, ['node.txt']);
  assert.deepEqual(first.emptyDirsLeft, ['node.txt']);
  assert.equal(readRun(record.id).rewound, null);
  fs.rmdirSync(path.join(f.root, 'node.txt'));
  const retry = f.cli([record.id]);
  assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(JSON.parse(retry.stdout).conflicts, []);
  assert.deepEqual(JSON.parse(retry.stdout).alreadyDone, ['moved.txt', 'node.txt/inner.js']);
  assert.deepEqual(f.read('node.txt'), bytes);
});

test('alreadyDone covers restored M and D paths and absent A paths without writes, including force', (t) => {
  const f = fixture(t);
  f.write('a.js', 'A0'); f.write('b.js', 'B0');
  const record = f.run(`import fs from 'node:fs'; fs.writeFileSync('a.js', 'A1'); fs.renameSync('b.js', 'c.js');`);
  f.write('a.js', 'A0'); f.write('b.js', 'B0'); fs.unlinkSync(path.join(f.root, 'c.js'));
  const times = ['a.js', 'b.js'].map(rel => fs.statSync(path.join(f.root, rel)).mtimeMs);
  const mocked = t.mock.method(fs, 'renameSync', () => { throw new Error('unexpected write'); });
  const preview = rewind(record.id, { dryRun: true, force: true });
  assert.deepEqual(preview.alreadyDone, ['a.js', 'b.js', 'c.js']);
  assert.deepEqual(preview.conflicts, []);
  assert.deepEqual(preview.restored, []);
  assert.deepEqual(preview.deleted, []);
  mocked.mock.restore();
  const result = f.cli([record.id]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).alreadyDone, preview.alreadyDone);
  assert.deepEqual(['a.js', 'b.js'].map(rel => fs.statSync(path.join(f.root, rel)).mtimeMs), times);
});

test('attrs: text=auto never normalizes CRLF shadow blobs and a plain rewind restores exact bytes', (t) => {
  const f = fixture(t);
  f.write('.gitattributes', '* text=auto\n');
  const before = Buffer.from('a\r\nb\r\n');
  f.write('t.txt', before);
  const record = f.run(edit('t.txt', 'changed\r\n'));
  assert.deepEqual(readBlob(f.root, record.pre.tree, 't.txt'), before);
  const result = f.cli([record.id]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).conflicts, []);
  assert.deepEqual(f.read('t.txt'), before);
});

test('lfs: plain and forced rewinds restore raw binary bytes independent of git-lfs', (t) => {
  const f = fixture(t);
  f.write('.gitattributes', '*.bin filter=lfs diff=lfs merge=lfs -text\n');
  const before = Buffer.from([1, 2, 3, 0, 255]);
  f.write('big.bin', before);
  for (const force of [false, true]) {
    const record = f.run(edit('big.bin', 'changed'));
    assert.deepEqual(readBlob(f.root, record.pre.tree, 'big.bin'), before);
    assert.deepEqual(readBlob(f.root, record.post.tree, 'big.bin'), Buffer.from('changed'));
    const result = f.cli([record.id, ...(force ? ['--force'] : [])]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).conflicts, []);
    assert.deepEqual(f.read('big.bin'), before);
  }
});

test('run lock: a sleeping run refuses both a rewind and a second run with exit 75, then releases', async (t) => {
  const f = fixture(t);
  const earlier = f.run(edit('a.js', 'first'));
  const script = path.join(f.base, 'sleep.mjs');
  fs.writeFileSync(script, `import fs from 'node:fs'; console.log('ready');
    await new Promise(r => setTimeout(r, 3000)); fs.writeFileSync('b.js', 'second');`);
  const child = spawn(process.execPath, [runner, script, f.root, '--timeout', '10'], {
    cwd: f.base, env: f.env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = ''; let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const done = new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
  t.after(() => child.kill());
  const deadline = Date.now() + 10_000;
  while (!stdout.includes('ready')) {
    assert.ok(child.exitCode === null && Date.now() < deadline, stderr || 'sleeping run did not start');
    await new Promise(r => setTimeout(r, 20));
  }
  const lock = path.join(shadowDir(f.root), 'run.lock');
  const owner = JSON.parse(fs.readFileSync(path.join(lock, 'owner.json')));
  assert.equal(owner.pid, child.pid);
  assert.equal(owner.kind, 'run');
  const message = `script-mode: blocked run: another run or rewind is active on this root (run ${owner.id})`;
  const blockedRewind = f.cli([earlier.id]);
  assert.equal(blockedRewind.status, 75, blockedRewind.stderr);
  assert.equal(blockedRewind.stderr.trim(), message);
  const second = spawnSync(process.execPath, [runner, earlier.script, f.root], {
    cwd: f.base, env: f.env, encoding: 'utf8', timeout: 10_000,
  });
  assert.ifError(second.error);
  assert.equal(second.status, 75, second.stderr);
  assert.equal(second.stderr.trim(), message);
  assert.equal(f.read('a.js').toString(), 'first');
  assert.equal(readRun(earlier.id).rewound, null);
  assert.equal(await done, 0, stderr);
  assert.equal(fs.existsSync(lock), false);
  assert.equal(f.cli([earlier.id]).status, 0);
  assert.ok(f.run(edit('c.js', 'third')).post);
  assert.equal(fs.existsSync(lock), false);
});

test('rewind holds the run lock through file restoration and record persistence', (t) => {
  const f = fixture(t);
  const record = f.run(edit());
  const rename = fs.renameSync;
  const kinds = [];
  const mocked = t.mock.method(fs, 'renameSync', (...args) => {
    const owner = JSON.parse(fs.readFileSync(path.join(shadowDir(f.root), 'run.lock', 'owner.json')));
    kinds.push(owner.kind);
    assert.equal(owner.id, record.id);
    const result = f.cli([record.id]);
    assert.equal(result.status, 75, result.stderr);
    assert.equal(result.stderr.trim(), `script-mode: blocked run: another run or rewind is active on this root (rewind ${record.id})`);
    return rename(...args);
  });
  assert.deepEqual(rewind(record.id).conflicts, []);
  mocked.mock.restore();
  assert.deepEqual(kinds, ['rewind', 'rewind']);
  assert.equal(fs.existsSync(path.join(shadowDir(f.root), 'run.lock')), false);
});

test('--last on a busy root with empty history exits 75 before selecting a run', (t) => {
  const f = fixture(t);
  const id = '20000101-000000-ffff';
  const release = acquireRunLock(f.root, { kind: 'run', id });
  try {
    const result = f.cli(['--last', '--root', f.root]);
    assert.equal(result.status, 75, result.stderr);
    assert.equal(result.stderr.trim(), `script-mode: blocked run: another run or rewind is active on this root (run ${id})`);
  } finally {
    release();
  }
  assert.equal(f.cli(['--last', '--root', f.root]).status, 2);
  assert.equal(fs.existsSync(path.join(shadowDir(f.root), 'run.lock')), false);
});

test('19-file in-process rename, rewound: every file is byte-identical to pre, CRLF file included', (t) => {
  const f = fixture(t);
  // The 19 source files all use CRLF here, so the rename checks exact line endings too.
  const files = fs.readdirSync(path.join(f.root, 'src')).filter((p) => p.endsWith('.js')).map((p) => `src/${p}`);
  for (const rel of files) f.write(rel, f.read(rel).toString().replaceAll('\n', '\r\n'));
  const before = files.map((rel) => f.read(rel));
  const record = f.run(`import fs from 'node:fs';
    for (const file of fs.readdirSync('src').filter(p => p.endsWith('.js'))) {
      const p = 'src/' + file;
      fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replaceAll('fetchUser', 'loadUser'));
    }`);
  assert.equal(record.changed.length, 19);
  const result = rewind(record.id);
  assert.deepEqual(result.restored, record.changed.map((entry) => entry.path));
  assert.deepEqual(result.conflicts, []);
  files.forEach((rel, i) => assert.deepEqual(f.read(rel), before[i]));
  assert.equal(f.read('src/crlf.txt').toString(), 'a\r\nb\r\n');
});

test('sd edits from a child process, rewound: restored', (t) => {
  const f = fixture(t);
  const before = f.read('src/api.js');
  const record = f.run(`import { execFileSync } from 'node:child_process';
    execFileSync('sd', ['fetchUser', 'loadUser', 'src/api.js']);`);
  assert.deepEqual(rewind(record.id).restored, ['src/api.js']);
  assert.deepEqual(f.read('src/api.js'), before);
});

test('created tracked file and created ignored dist/new.js are deleted by rewind', (t) => {
  const f = fixture(t);
  const record = f.run(`import fs from 'node:fs';
    fs.mkdirSync('generated/deep', { recursive: true }); fs.mkdirSync('dist');
    fs.writeFileSync('generated/deep/new.js', 'new'); fs.writeFileSync('dist/new.js', 'ignored');`);
  const result = rewind(record.id);
  assert.deepEqual(result.deleted, ['generated/deep/new.js', 'dist/new.js']);
  assert.deepEqual(result.emptyDirsLeft, ['dist', 'generated/deep']);
  for (const rel of result.deleted) assert.equal(fs.existsSync(path.join(f.root, rel)), false);
  assert.ok(fs.statSync(path.join(f.root, 'generated')).isDirectory());
  assert.ok(fs.statSync(path.join(f.root, 'generated/deep')).isDirectory());
});

test('ignored dist/old.js modified by the run is listed in notRestorable and left as is', (t) => {
  const f = fixture(t);
  f.write('dist/old.js', 'old');
  const record = f.run(edit('dist/old.js', 'changed ignored'));
  const result = rewind(record.id, { force: true });
  assert.deepEqual(result.notRestorable, ['dist/old.js']);
  assert.equal(f.read('dist/old.js').toString(), 'changed ignored');
});

test('file edited after the run: conflict, edit kept, exit code 3; with force: restored to pre', (t) => {
  const f = fixture(t);
  const before = f.read('src/api.js');
  const record = f.run(edit());
  f.write('src/api.js', 'later edit');
  const blocked = f.cli([record.id]);
  assert.equal(blocked.status, 3, blocked.stderr);
  assert.deepEqual(JSON.parse(blocked.stdout).conflicts, ['src/api.js']);
  assert.equal(f.read('src/api.js').toString(), 'later edit');
  assert.equal(readRun(record.id).rewound, null);
  const preview = f.cli([record.id, '--dry-run', '--force']);
  assert.equal(preview.status, 0, preview.stderr);
  assert.deepEqual(JSON.parse(preview.stdout).restored, ['src/api.js']);
  assert.equal(f.read('src/api.js').toString(), 'later edit');
  assert.equal(readRun(record.id).rewound, null);
  const forced = f.cli([record.id, '--force']);
  assert.equal(forced.status, 0, forced.stderr);
  assert.deepEqual(JSON.parse(forced.stdout).restored, ['src/api.js']);
  assert.deepEqual(f.read('src/api.js'), before);
});

test('file deleted by the user after the run: conflict, not recreated; with force: recreated with pre bytes', (t) => {
  const f = fixture(t);
  const before = f.read('src/api.js');
  const record = f.run(edit());
  fs.unlinkSync(path.join(f.root, 'src/api.js'));
  assert.deepEqual(rewind(record.id).conflicts, ['src/api.js']);
  assert.equal(fs.existsSync(path.join(f.root, 'src/api.js')), false);
  assert.deepEqual(rewind(record.id, { force: true }).restored, ['src/api.js']);
  assert.deepEqual(f.read('src/api.js'), before);
});

test('second rewind of the same run: already true, no file touched', (t) => {
  const f = fixture(t);
  const record = f.run(edit());
  const first = rewind(record.id);
  const saved = fs.readFileSync(runFile(record.id, f.root));
  f.write('src/api.js', 'edit after rewind');
  const stat = fs.statSync(path.join(f.root, 'src/api.js'));
  assert.deepEqual(rewind(record.id, { force: true }), { ...first, already: true });
  assert.equal(f.read('src/api.js').toString(), 'edit after rewind');
  assert.equal(fs.statSync(path.join(f.root, 'src/api.js')).mtimeMs, stat.mtimeMs);
  assert.deepEqual(fs.readFileSync(runFile(record.id, f.root)), saved);
});

test('older run whose files a newer run changed: conflicts listed; rewinding newest first then older succeeds', (t) => {
  const f = fixture(t);
  const before = f.read('src/api.js');
  const older = f.run(edit('src/api.js', 'first'));
  const newer = f.run(edit('src/api.js', 'second'));
  assert.deepEqual(rewind(older.id).conflicts, ['src/api.js']);
  assert.deepEqual(rewind(newer.id).restored, ['src/api.js']);
  assert.equal(f.read('src/api.js').toString(), 'first');
  assert.deepEqual(rewind(older.id).restored, ['src/api.js']);
  assert.deepEqual(f.read('src/api.js'), before);
});

test('root path with a space and a non-ASCII file name round-trips', (t) => {
  const f = fixture(t, { space: true });
  const rel = 'src/naïve [é].js';
  const bytes = Buffer.from([0, 255, 13, 10, 128, 42]);
  f.write(rel, bytes);
  const record = f.run(edit(rel, 'changed'));
  assert.deepEqual(rewind(record.id).restored, [rel]);
  assert.deepEqual(f.read(rel), bytes);
});

test('non-git root: edit and rewind work', (t) => {
  const f = fixture(t, { nonGit: true });
  const before = f.read('src/api.js');
  const record = f.run(edit());
  assert.deepEqual(rewind(record.id).restored, ['src/api.js']);
  assert.deepEqual(f.read('src/api.js'), before);
  assert.equal(fs.existsSync(path.join(f.root, '.git')), false);
});

test('project .git/index unchanged after run and rewind', (t) => {
  const f = fixture(t);
  const index = path.join(f.root, '.git/index');
  const before = fs.readFileSync(index);
  const stat = fs.statSync(index);
  const status = () => execFileSync('git', ['-c', 'core.autocrlf=false', '--no-optional-locks', 'status', '--porcelain'],
    { cwd: f.root, encoding: 'utf8' });
  const originalStatus = status();
  const record = f.run(edit());
  assert.deepEqual(fs.readFileSync(index), before);
  assert.equal(fs.statSync(index).mtimeMs, stat.mtimeMs);
  rewind(record.id);
  assert.deepEqual(fs.readFileSync(index), before);
  assert.equal(fs.statSync(index).mtimeMs, stat.mtimeMs);
  assert.equal(status(), originalStatus);
});

test('--list prints runs for --root, newest first', (t) => {
  const f = fixture(t);
  const a = f.run(edit('src/api.js', 'one'));
  const b = f.run(edit('src/api.js', 'two'));
  rewind(b.id);
  writeRun({ ...a, id: '20000101-000000-0000', root: path.join(f.base, 'other') });
  const expected = listRuns({ root: f.root }).map((record) => ({
    id: record.id, started: record.started, script: record.script, exitCode: record.exitCode,
    root: record.root, status: record.status,
    changed: record.changed.length, rewound: Boolean(record.rewound),
  }));
  for (const [args, cwd] of [[['--list', '--root', f.root], f.base], [['--list'], f.root]]) {
    const result = f.cli(args, cwd);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), expected);
  }
  assert.deepEqual(expected.map((r) => r.id), [a.id, b.id].sort().reverse());
});

test('--dry-run changes nothing and reports what it would do', (t) => {
  const f = fixture(t);
  const record = f.run(`import fs from 'node:fs'; fs.writeFileSync('src/api.js', 'after');
    fs.mkdirSync('new'); fs.writeFileSync('new/file.js', 'new');
    fs.mkdirSync('dist'); fs.writeFileSync('dist/new.js', 'ignored');`);
  const saved = fs.readFileSync(runFile(record.id, f.root));
  const result = f.cli([record.id, '--dry-run']);
  assert.equal(result.status, 0, result.stderr);
  const preview = JSON.parse(result.stdout);
  assert.deepEqual(preview.restored, ['src/api.js']);
  assert.deepEqual(preview.deleted, ['new/file.js', 'dist/new.js']);
  assert.equal(f.read('src/api.js').toString(), 'after');
  assert.equal(f.read('new/file.js').toString(), 'new');
  assert.equal(f.read('dist/new.js').toString(), 'ignored');
  assert.deepEqual(fs.readFileSync(runFile(record.id, f.root)), saved);
  assert.deepEqual(rewind(record.id), preview);
});

test('deleted paths are recreated byte-exactly with missing parent folders', (t) => {
  const f = fixture(t);
  const bytes = Buffer.from([255, 0, 13, 10, 128]);
  f.write('old/deep/bytes.bin', bytes);
  const record = f.run(`import fs from 'node:fs'; fs.renameSync('old/deep/bytes.bin', 'moved.bin');`);
  fs.rmdirSync(path.join(f.root, 'old/deep'));
  fs.rmdirSync(path.join(f.root, 'old'));
  const result = rewind(record.id);
  assert.deepEqual(result.restored, ['old/deep/bytes.bin']);
  assert.deepEqual(result.deleted, ['moved.bin']);
  assert.deepEqual(f.read('old/deep/bytes.bin'), bytes);
});

test('recreated deleted path and edited added path conflict until forced', (t) => {
  const f = fixture(t);
  const before = f.read('src/api.js');
  const record = f.run(`import fs from 'node:fs'; fs.renameSync('src/api.js', 'added.js');`);
  f.write('src/api.js', 'later recreated');
  f.write('added.js', 'later added edit');
  assert.deepEqual(rewind(record.id).conflicts, ['added.js', 'src/api.js']);
  assert.equal(f.read('src/api.js').toString(), 'later recreated');
  const result = rewind(record.id, { force: true });
  assert.deepEqual(result.restored, ['src/api.js']);
  assert.deepEqual(result.deleted, ['added.js']);
  assert.deepEqual(f.read('src/api.js'), before);
});

test('ignored-created files require both matching size and mtime; force deletes them', (t) => {
  const f = fixture(t);
  const record = f.run(`import fs from 'node:fs'; fs.mkdirSync('dist');
    fs.writeFileSync('dist/size.js', 'post'); fs.writeFileSync('dist/time.js', 'post');
    fs.utimesSync('dist/size.js', 1000, 1000);`);
  f.write('dist/size.js', 'longer');
  fs.utimesSync(path.join(f.root, 'dist/size.js'), 1000, 1000);
  assert.equal(fs.statSync(path.join(f.root, 'dist/size.js')).mtimeMs, record.ignoredCreated['dist/size.js'].mtimeMs);
  const file = path.join(f.root, 'dist/time.js');
  const stat = fs.statSync(file);
  fs.utimesSync(file, stat.atime, new Date(stat.mtimeMs + 60_000));
  assert.deepEqual(rewind(record.id).conflicts, ['dist/size.js', 'dist/time.js']);
  assert.equal(readRun(record.id).rewound, null);
  assert.deepEqual(rewind(record.id, { force: true }).deleted, ['dist/size.js', 'dist/time.js']);
});

test('rewind retry: missing ignored-created files count as alreadyDone, including force', (t) => {
  const f = fixture(t);
  const record = f.run(`import fs from 'node:fs'; fs.mkdirSync('dist'); fs.writeFileSync('dist/new.js', 'post');`);
  fs.unlinkSync(path.join(f.root, 'dist/new.js'));
  const result = rewind(record.id, { dryRun: true });
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.alreadyDone, ['dist/new.js']);
  assert.deepEqual(rewind(record.id, { force: true }).alreadyDone, ['dist/new.js']);
});

test('partial rewinds save attempts and remain retryable until all conflicts are resolved', (t) => {
  const f = fixture(t);
  const record = f.run(`import fs from 'node:fs'; fs.writeFileSync('src/api.js', 'one'); fs.writeFileSync('src/mod01.js', 'two');`);
  f.write('src/mod01.js', 'later edit');
  const result = rewind(record.id);
  assert.deepEqual(result.restored, ['src/api.js']);
  assert.deepEqual(result.conflicts, ['src/mod01.js']);
  const partial = readRun(record.id);
  assert.equal(partial.rewound, null);
  assert.deepEqual(partial.rewindAttempts, [{ at: partial.rewindAttempts[0].at,
    restored: ['src/api.js'], deleted: [], conflicts: ['src/mod01.js'] }]);
  assert.ok(Number.isFinite(Date.parse(partial.rewindAttempts[0].at)));
  const retry = rewind(record.id, { force: true });
  assert.equal(retry.already, false);
  assert.deepEqual(retry.alreadyDone, ['src/api.js']);
  assert.deepEqual(retry.conflicts, []);
  assert.ok(readRun(record.id).rewound);
});

test('skipped files are notCovered and conflict-free no-ops are marked', (t) => {
  const f = fixture(t);
  const file = path.join(f.root, 'large.bin');
  const fd = fs.openSync(file, 'w');
  try {
    fs.ftruncateSync(fd, 50 * 1024 * 1024 + 1);
  } finally {
    fs.closeSync(fd);
  }
  const stat = fs.statSync(file);
  const record = f.run(`console.log('no changes');`);
  assert.deepEqual(record.skipped, ['large.bin']);
  const result = rewind(record.id);
  assert.deepEqual(result.notCovered, ['large.bin']);
  assert.deepEqual(result.restored, []);
  assert.deepEqual(result.deleted, []);
  assert.ok(readRun(record.id).rewound);
  assert.equal(fs.statSync(file).size, stat.size);
  assert.equal(fs.statSync(file).mtimeMs, stat.mtimeMs);
});

test('unknown ids and runs without post snapshots are blocked with exit code 2', (t) => {
  const f = fixture(t);
  const unknown = '20000101-000000-ffff';
  assert.throws(() => rewind(unknown), { message: 'script-mode: blocked rewind: run not found' });
  assert.equal(f.cli([unknown]).status, 2);
  const completed = f.run('console.log("no changes");');
  const record = { ...completed, status: 'refused', post: undefined };
  writeRun(record);
  const message = 'script-mode: blocked rewind: run has no post snapshot';
  assert.throws(() => rewind(record.id), { message });
  assert.equal(f.cli([record.id]).stderr.trim(), message);
  const failedPost = { ...record, snapshotError: 'post failed', id: '20000101-000000-0001' };
  writeRun(failedPost);
  assert.throws(() => rewind(failedPost.id), { message });
  assert.equal(f.cli([failedPost.id]).status, 2);
});

test('lastRunId skips no-post, rewound and empty runs and includes ignored-created runs', (t) => {
  const f = fixture(t);
  assert.equal(lastRunId(f.root), null);
  const record = f.run(`import fs from 'node:fs'; fs.mkdirSync('dist'); fs.writeFileSync('dist/new.js', 'post');`);
  const id = '20000101-000000-0001';
  writeRun({ ...record, id });
  writeRun({ ...record, id: '20990101-000000-0001', post: undefined });
  writeRun({ ...record, id: '20990101-000000-0002', rewound: { already: false } });
  writeRun({ ...record, id: '20990101-000000-0003', changed: [], ignoredCreated: [] });
  assert.equal(lastRunId(f.root), record.id);
  const result = f.cli(['--last', '--root', f.root]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).id, record.id);
  assert.equal(lastRunId(f.root), id);
});

test('invalid CLI input exits 2 and --last without an eligible run is blocked', (t) => {
  const f = fixture(t);
  for (const args of [[], ['--what'], ['bad-id'], ['--root'], ['--root', '--last'],
    ['--list', '--last'], ['--last', '--list'], ['--last', '--dry-run', '--dry-run'],
    ['--list', '--force'], ['--last', '20000101-000000-ffff'], ['--last', '--root', f.root]]) {
    const result = f.cli(args);
    assert.equal(result.status, 2, JSON.stringify(args));
    assert.match(result.stderr, /^script-mode: blocked /);
    assert.equal(result.stdout, '');
  }
});

test('pre-existing folders stay out of emptyDirsLeft and directories are never removed', (t) => {
  const f = fixture(t);
  const record = f.run(edit('assets/new.js', 'created'));
  // The pre tree proves this folder existed even though the user emptied it later.
  fs.unlinkSync(path.join(f.root, 'assets/bin.dat'));
  const result = rewind(record.id);
  assert.deepEqual(result.emptyDirsLeft, []);
  assert.ok(fs.statSync(path.join(f.root, 'assets')).isDirectory());
  assert.deepEqual(fs.readdirSync(path.join(f.root, 'assets')), []);
});

test('a failed restore rename preserves the current file and cleans its same-folder temp file and lock', (t) => {
  const f = fixture(t);
  const before = f.read('src/api.js');
  const record = f.run(edit());
  const folder = path.join(f.root, 'src');
  const entries = fs.readdirSync(folder);
  let renames = 0;
  const mocked = t.mock.method(fs, 'renameSync', (from, to) => {
    renames++;
    assert.equal(path.dirname(from), folder);
    assert.equal(to, path.join(folder, 'api.js'));
    assert.deepEqual(fs.readFileSync(from), before);
    assert.equal(f.read('src/api.js').toString(), 'after');
    throw Object.assign(new Error('injected rename failure'), { code: 'EIO' });
  });
  assert.throws(() => rewind(record.id), /injected rename failure/);
  assert.equal(renames, 1);
  assert.equal(f.read('src/api.js').toString(), 'after');
  assert.deepEqual(fs.readdirSync(folder), entries);
  assert.equal(readRun(record.id).rewound, null);
  assert.equal(fs.existsSync(path.join(shadowDir(f.root), 'snapshot.lock')), false);
  mocked.mock.restore();
  assert.deepEqual(rewind(record.id).restored, ['src/api.js']);
  assert.deepEqual(f.read('src/api.js'), before);
});

test('force leaves directory obstructions intact for tracked and ignored-created paths', (t) => {
  const f = fixture(t);
  const record = f.run(`import fs from 'node:fs'; fs.writeFileSync('added.js', 'post');
    fs.mkdirSync('dist'); fs.writeFileSync('dist/new.js', 'post');`);
  for (const rel of ['added.js', 'dist/new.js']) {
    fs.unlinkSync(path.join(f.root, rel));
    fs.mkdirSync(path.join(f.root, rel));
  }
  const result = rewind(record.id, { force: true });
  assert.deepEqual(result.conflicts, ['added.js', 'dist/new.js']);
  assert.deepEqual(result.deleted, []);
  for (const rel of result.conflicts) assert.ok(fs.statSync(path.join(f.root, rel)).isDirectory());
  assert.equal(readRun(record.id).rewound, null);
});

test('rewind uses the snapshot root lock and rereads the record after acquiring it', async (t) => {
  const f = fixture(t);
  const before = f.read('src/api.js');
  const record = f.run(edit());
  const ready = path.join(f.base, 'ready');
  const release = path.join(f.base, 'release');
  const snapshotUrl = pathToFileURL(fileURLToPath(new URL('../snapshot.mjs', import.meta.url))).href;
  const runsUrl = pathToFileURL(fileURLToPath(new URL('../runs.mjs', import.meta.url))).href;
  const owner = spawn(process.execPath, ['--input-type=module', '--eval', `
    import fs from 'node:fs'; import { withRootLock } from ${JSON.stringify(snapshotUrl)};
    import { markRewound } from ${JSON.stringify(runsUrl)};
    withRootLock(${JSON.stringify(f.root)}, () => {
      fs.writeFileSync(${JSON.stringify(ready)}, 'ready');
      const start = Date.now();
      while (!fs.existsSync(${JSON.stringify(release)})) {
        if (Date.now() - start > 8000) throw new Error('release timed out');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
      markRewound(${JSON.stringify(record.id)}, { id: ${JSON.stringify(record.id)}, restored: [], deleted: [],
        conflicts: [], notCovered: [], notRestorable: [], emptyDirsLeft: [], already: false });
    });`], { env: f.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let ownerError = '';
  owner.stderr.setEncoding('utf8').on('data', (chunk) => { ownerError += chunk; });
  const ownerDone = new Promise((resolve, reject) => { owner.on('error', reject); owner.on('close', resolve); });
  let child;
  t.after(() => { owner.kill(); child?.kill(); });
  const deadline = Date.now() + 5000;
  while (!fs.existsSync(ready)) {
    assert.ok(owner.exitCode === null && Date.now() < deadline, ownerError || 'lock owner did not start');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  child = spawn(process.execPath, [command, record.id], { env: f.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const done = new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(child.exitCode, null);
  assert.equal(stdout, '');
  assert.equal(f.read('src/api.js').toString(), 'after');
  fs.writeFileSync(release, 'release');
  assert.equal(await ownerDone, 0, ownerError);
  assert.equal(await done, 0, stderr);
  assert.equal(JSON.parse(stdout).already, true);
  assert.equal(f.read('src/api.js').toString(), 'after');
  assert.notDeepEqual(f.read('src/api.js'), before);
  assert.equal(fs.existsSync(path.join(shadowDir(f.root), 'snapshot.lock')), false);
});
