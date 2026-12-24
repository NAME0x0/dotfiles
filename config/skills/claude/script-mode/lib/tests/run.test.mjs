import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import dgram from 'node:dgram';
import { ChildProcess, spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeRepo, tmpHome, killEditedRun } from './helpers.mjs';
import { listRuns, readRun, runFile } from '../runs.mjs';
import { rewind } from '../rewind.mjs';
import { LIB, loadPolicy } from '../config.mjs';
import { shadowDir, snapshot } from '../snapshot.mjs';

const runner = fileURLToPath(new URL('../run.mjs', import.meta.url));
const tmp = fileURLToPath(new URL('./.tmp/', import.meta.url));
const quote = JSON.stringify;
let sequence = 0;

function fixture(t, { origin = false } = {}) {
  const name = `run-${process.pid}-${sequence++}`;
  const previousHome = process.env.SCRIPT_MODE_HOME;
  const home = tmpHome(name);
  const { root, origin: remote } = makeRepo(name, { origin });
  const base = path.dirname(root);
  const claudeFile = path.join(base, 'claude.json');
  fs.writeFileSync(claudeFile, '{}');
  t.after(() => {
    if (previousHome === undefined) delete process.env.SCRIPT_MODE_HOME;
    else process.env.SCRIPT_MODE_HOME = previousHome;
    for (const dir of [base, home]) {
      assert.ok(path.resolve(dir).startsWith(`${path.resolve(tmp)}${path.sep}`));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  function run(source, options = [], { rootArg = root, missing = false, env = {} } = {}) {
    const script = path.join(base, 'script naïve.mjs');
    if (!missing) fs.writeFileSync(script, source);
    const result = spawnSync(process.execPath, [runner, script, rootArg, ...options], {
      cwd: base, env: { ...process.env, SCRIPT_MODE_HOME: home, SCRIPT_MODE_CLAUDE_JSON: claudeFile, ...env },
      encoding: 'utf8', timeout: 35_000, maxBuffer: 2 * 1024 * 1024,
    });
    assert.ifError(result.error);
    assert.doesNotMatch(result.stderr, /SecurityWarning|trace-warnings/);
    const records = listRuns({ root });
    return { ...result, records };
  }
  async function runAsync(source, options = ['--net', '--timeout', '3'], env = {}) {
    const script = path.join(base, 'async.mjs');
    fs.writeFileSync(script, source);
    const child = spawn(process.execPath, [runner, script, root, ...options], {
      cwd: base, env: { ...process.env, SCRIPT_MODE_HOME: home, SCRIPT_MODE_CLAUDE_JSON: claudeFile, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    const status = await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', resolve);
    });
    assert.doesNotMatch(stderr, /SecurityWarning|trace-warnings/);
    return { status, stdout, stderr };
  }
  return { root, home, base, remote, run, runAsync, claudeFile };
}

for (const selfExit of [false, true]) {
test(`C1: a killed runner is finalized by the second run and all 5 files can be rewound (${selfExit ? 'abrupt exit' : 'taskkill'})`, async (t) => {
  const f = fixture(t);
  const before = Array.from({ length: 5 }, (_, i) => fs.readFileSync(path.join(f.root, `src/mod0${i + 1}.js`)));
  const killed = await killEditedRun(t, f, { selfExit, ignored: true });
  if (!killed) return;
  const [provisional] = listRuns({ root: f.root });
  assert.equal(provisional?.status, 'running');
  assert.equal(provisional.pid, killed.pid);
  assert.ok(provisional.pre.tree);
  assert.equal(provisional.post, undefined);
  assert.equal(provisional.pre.ignored, undefined);
  const second = f.run('console.log("second run");');
  assert.equal(second.status, 0, second.stderr);
  assert.equal(second.stderr.split('\n').filter((s) => s === `script-mode: finalized interrupted run ${provisional.id}`).length, 1);
  const recovered = readRun(provisional.id);
  assert.equal(recovered.status, 'interrupted');
  assert.deepEqual(Object.keys(recovered.ignoredCreated), ['dist/new.txt']);
  assert.deepEqual(recovered.ignoredModified, ['dist/old.txt']);
  assert.deepEqual(recovered.changed, killed.files.map((file) => ({ path: file, status: 'M' })));
  const result = rewind(provisional.id);
  assert.equal(result.warning, 'interrupted run: files may have changed after it stopped; review --dry-run first');
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.deleted, ['dist/new.txt']);
  killed.files.forEach((file, i) => assert.deepEqual(fs.readFileSync(path.join(f.root, file)), before[i]));
});
}

test('I2: a record for a root with 3,000 ignored files stays under 20 KB and rewind deletes created ignored files', (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.root, 'dist'));
  for (let i = 0; i < 3000; i++) fs.writeFileSync(path.join(f.root, 'dist', `${i}.txt`), 'ignored');
  const result = f.run(`import fs from 'node:fs'; fs.writeFileSync('dist/new.txt', 'new'); fs.writeFileSync('dist/0.txt', 'modified');`);
  assert.equal(result.status, 0, result.stderr);
  const [record] = result.records;
  assert.ok(fs.statSync(runFile(record.id, f.root)).size < 20_000);
  assert.equal(record.pre.ignored, undefined);
  assert.equal(record.post.ignored, undefined);
  assert.deepEqual(Object.keys(record.ignoredCreated), ['dist/new.txt']);
  assert.deepEqual(record.ignoredModified, ['dist/0.txt']);
  assert.deepEqual(rewind(record.id).deleted, ['dist/new.txt']);
  assert.equal(fs.existsSync(path.join(f.root, 'dist/new.txt')), false);
  assert.equal(fs.readdirSync(shadowDir(f.root)).some((file) => file.endsWith('.ignored.json')), false);
});

test('I3: git status with a stale stat cache leaves the project .git/index bytes unchanged', (t) => {
  const f = fixture(t);
  const file = path.join(f.root, 'src/api.js');
  const info = fs.statSync(file);
  fs.utimesSync(file, info.atime, new Date(info.mtimeMs + 60_000));
  const index = path.join(f.root, '.git/index');
  const before = fs.readFileSync(index);
  const result = f.run(`import { execFileSync } from 'node:child_process';
    console.log(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }));`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readFileSync(index), before);
  execFileSync('git', ['-c', 'core.autocrlf=false', '-C', f.root, 'status', '--porcelain'], {
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '1' }, stdio: 'pipe',
  });
  assert.notDeepEqual(fs.readFileSync(index), before, 'the stale cache must actually need a refresh');
});

test('M2: another process.version is refused before taking a snapshot', (t) => {
  const f = fixture(t);
  assert.equal(loadPolicy().runtime.node, '25.6.1');
  const preload = path.join(f.base, 'version.mjs');
  const script = path.join(f.base, 'noop.mjs');
  fs.writeFileSync(preload, `Object.defineProperty(process, 'version', { value: 'v99.0.0' });`);
  fs.writeFileSync(script, '');
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, runner, script, f.root], {
    cwd: f.base, env: { ...process.env, SCRIPT_MODE_HOME: f.home }, encoding: 'utf8',
  });
  assert.equal(result.status, 2);
  assert.equal(result.stderr.trim(), 'script-mode: blocked run: guard validated for Node 25.6.1, found v99.0.0; re-run lib/tests/run.test.mjs and update policy.runtime.node');
  assert.equal(fs.existsSync(shadowDir(f.root)), false);
});

test('M2: Node-shape probe asserts the guarded child_process call shapes', async (t) => {
  const f = fixture(t);
  const { childEnv, shellPath, envPairs } = await guard();
  const env = childEnv({ ...process.env, SCRIPT_MODE_SHAPE_Z: 'last', SCRIPT_MODE_SHAPE_A: 'first' });
  const shell = process.platform === 'win32' ? shellPath(env) : '/bin/sh';
  const cp = await import('node:child_process');
  const original = ChildProcess.prototype.spawn;
  const shapes = [];
  t.mock.method(ChildProcess.prototype, 'spawn', function (options) {
    shapes.push(options);
    return original.call(this, options);
  });
  for (const [name, call] of [
    ['spawn no shell', () => cp.spawn('git', ['--version'], { cwd: f.root, env })],
    ['execFile no shell', () => cp.execFile('git', ['--version'], { cwd: f.root, env })],
    ['spawn shell joined', () => cp.spawn('git --version', [], { cwd: f.root, env, shell })],
    ['spawn shell args', () => cp.spawn('git', ['--version'], { cwd: f.root, env, shell })],
    ['execFile shell joined', () => cp.execFile('git --version', [], { cwd: f.root, env, shell })],
  ]) {
    const child = call();
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', (text) => { stdout += text; });
    child.stderr.resume();
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    assert.equal(code, 0, name);
    assert.match(stdout, /git version/, name);
    const shape = shapes.at(-1);
    assert.equal(Object.getPrototypeOf(shape), null, name);
    assert.equal(shape.cwd, f.root, name);
    assert.deepEqual(shape.envPairs, envPairs(env), name);
    assert.equal(shape.detached, false, name);
    const usesShell = name.includes('shell') && !name.includes('no shell');
    assert.equal(shape.file, usesShell ? shell : 'git', name);
    assert.deepEqual(shape.args, !usesShell ? ['git', '--version'] : process.platform === 'win32'
      ? [shell, '/d', '/s', '/c', '"git --version"'] : [shell, '-c', 'git --version'], name);
    assert.equal(shape.windowsVerbatimArguments, usesShell && process.platform === 'win32', name);
  }
  assert.equal(shapes.length, 5);
});

test('M5: argument errors name the bad token and expected order', (t) => {
  const f = fixture(t);
  for (const [args, token] of [[['--net', '--apply'], '--apply'], [['--bad'], '--bad'],
    [['--timeout', 'nope'], 'nope'], [['--timeout'], '<missing>']]) {
    const result = f.run('', args);
    assert.equal(result.status, 2);
    assert.ok(result.stderr.includes(JSON.stringify(token)), result.stderr);
    assert.ok(result.stderr.includes('expected <script> <root> [--apply] [--net] [--timeout <s>] [-- <args>]'), result.stderr);
  }
  const misplaced = f.run('', [], { rootArg: '--apply' });
  assert.equal(misplaced.status, 2);
  assert.match(misplaced.stderr, /"--apply"; expected <script> <root>/);
});

for (const problem of ['parse error', 'unsupported server type']) {
  test(`M6: ${problem} disables all MCP allowances and ordinary scripts continue`, (t) => {
    const f = fixture(t);
    const policy = loadPolicy();
    const args = ['--eval', 'console.log("must not launch")'];
    policy.mcp.extraServers.context7 = { command: 'node', args };
    const policyFile = path.join(f.base, 'policy.json');
    fs.writeFileSync(policyFile, JSON.stringify(policy));
    fs.writeFileSync(f.claudeFile, problem === 'parse error' ? '{bad json' : JSON.stringify({
      mcpServers: { rea: { type: 'sse', url: 'https://unused.invalid' } },
    }));
    const result = f.run(`import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
      fs.writeFileSync('ordinary.txt', 'works');
      try { execFileSync('node', ${quote(args)}); } catch (e) { console.log(e.message); }`, [], {
      env: { SCRIPT_MODE_POLICY: policyFile },
    });
    assert.equal(result.status, 0, result.stderr);
    const warnings = result.stderr.split('\n').filter((line) => line.startsWith('script-mode: MCP allowances disabled: '));
    assert.equal(warnings.length, 1, result.stderr);
    if (problem === 'unsupported server type') assert.match(warnings[0], /server rea has unsupported type/);
    assert.match(result.stdout, /script-mode: blocked node/);
    assert.equal(fs.readFileSync(path.join(f.root, 'ordinary.txt'), 'utf8'), 'works');
    assert.equal(result.records[0].status, 'done');
  });
}

test('M8: daily git gc runs after the post snapshot', (t) => {
  const f = fixture(t);
  const stamp = path.join(shadowDir(f.root), 'last-gc');
  const result = f.run(`import fs from 'node:fs'; console.log(fs.existsSync(${quote(stamp)}));`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'false');
  assert.ok(fs.statSync(stamp).mtimeMs >= Date.parse(result.records[0].ended));
});

const guard = () => import('../guard.mjs');

for (const [call, name] of [["writeFileSync('foo.', 'x')", 'foo.'],
  ["writeFileSync('bar ', 'x')", 'bar '], ["mkdirSync('dir.')", 'dir.']]) {
  test(`trailing dot or space: ${call} is blocked before creation and still prints the run trailer`, (t) => {
    const f = fixture(t);
    const result = f.run(`import fs from 'node:fs'; fs.${call};`);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /script-mode: blocked write: names ending in a dot or space are not allowed/);
    assert.match(result.stderr, /script-mode: run \d{8}-\d{6}-[0-9a-f]{4}: no changes/);
    assert.equal(fs.existsSync(path.join(f.root, name)), false);
    assert.ok(result.records[0].post);
    const next = f.run(`import fs from 'node:fs'; fs.writeFileSync('a.b.txt', 'dots'); fs.writeFileSync('.env', 'env');
      fs.mkdirSync('valid'); fs.writeFileSync('./valid/../ok.txt', 'ok');`);
    assert.equal(next.status, 0, next.stderr);
    assert.equal(fs.readFileSync(path.join(f.root, 'a.b.txt'), 'utf8'), 'dots');
    assert.equal(fs.readFileSync(path.join(f.root, '.env'), 'utf8'), 'env');
    assert.equal(fs.readFileSync(path.join(f.root, 'ok.txt'), 'utf8'), 'ok');
  });
}

test('childEnv strips dangerous variables and sets NoDefaultCurrentDirectoryInExePath', async () => {
  const { childEnv } = await guard();
  const env = { PATH: 'tools', GIT_TRACE: 'trace', git_config_count: '1', NODE_OPTIONS: '--import x',
    node_path: 'x', npm_config_script_shell: 'evil', PAGER: 'x', editor: 'x', VISUAL: 'x',
    RIPGREP_CONFIG_PATH: 'x', YQ_TEST: 'x', NoDefaultCurrentDirectoryInExePath: '0' };
  assert.deepEqual(childEnv(env), { PATH: 'tools', NoDefaultCurrentDirectoryInExePath: '1',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.bareRepository', GIT_CONFIG_VALUE_0: 'explicit', GIT_OPTIONAL_LOCKS: '0' });
  assert.equal(env.GIT_TRACE, 'trace');
});

test('protectedWrite protects .git case-insensitively without matching .gitignore', async () => {
  const { protectedWrite } = await guard();
  const root = path.join(tmp, 'Root');
  assert.equal(protectedWrite(path.join(root, '.git', 'config'), root), true);
  assert.equal(protectedWrite(path.join(root.toUpperCase(), '.GIT', 'hooks', 'x'), root), true);
  assert.equal(protectedWrite(path.join(root, '.git'), root), true);
  assert.equal(protectedWrite(path.join(root, '.gitignore'), root), false);
  assert.equal(protectedWrite(path.join(`${root}2`, '.git', 'config'), root), false);
});

test('normalizeCall handles all seven child_process forms', async () => {
  const { normalizeCall } = await guard();
  const opts = { cwd: tmp };
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
    assert.deepEqual(normalizeCall(name, ['git', ['status'], opts, () => {}]),
      { argv: ['git', 'status'], opts });
    assert.deepEqual(normalizeCall(name, ['git', opts]), { argv: ['git'], opts });
  }
  for (const name of ['exec', 'execSync']) {
    assert.deepEqual(normalizeCall(name, ['git status', opts, () => {}]),
      { argv: ['git status'], shellString: 'git status', opts });
  }
  assert.deepEqual(normalizeCall('fork', ['task.mjs', ['x'], opts]),
    { argv: ['node', 'task.mjs', 'x'], opts });
  assert.deepEqual(normalizeCall('spawn', ['git', ['status'], { shell: 'bash' }]),
    { argv: ['git', 'status'], shellString: 'git status', opts: { shell: 'bash' } });
  for (const value of [null, undefined]) {
    assert.deepEqual(normalizeCall('execFileSync', ['git', value, opts]), { argv: ['git'], opts });
  }
});

test('fix round 1: guard has no MCP unlock exports at runtime', (t) => {
  const f = fixture(t);
  const result = f.run(`const guard = await import(${quote(pathToFileURL(path.join(LIB, 'guard.mjs')).href)});
    console.log(typeof guard.allowMcpArgv, typeof guard.rawFetch);`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'undefined undefined');
});

test('write outside root fails with ERR_ACCESS_DENIED and the file does not exist', (t) => {
  const f = fixture(t);
  const outside = path.join(f.base, 'outside.txt');
  const result = f.run(`import fs from 'node:fs'; fs.writeFileSync(${quote(outside)}, 'bad');`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /ERR_ACCESS_DENIED/);
  assert.equal(fs.existsSync(outside), false);
});

test('execFile git push', (t) => {
  const f = fixture(t, { origin: true });
  const ref = () => execFileSync('git', ['-c', 'core.autocrlf=false', `--git-dir=${f.remote}`, 'rev-parse', 'refs/heads/main'], { encoding: 'utf8' });
  const before = ref();
  const result = f.run(`import { execFile } from 'node:child_process';
    execFile('git', ['push', 'origin', 'HEAD:main'], (err) => { console.log(err.message); process.exitCode = 7; });`);
  assert.equal(result.status, 7);
  assert.match(result.stderr, /script-mode: blocked git push: git subcommand not read-only/);
  assert.match(result.stdout, /script-mode: blocked git push/);
  assert.equal(ref(), before);
});

test('exec "git commit -m x"', (t) => {
  const f = fixture(t);
  const head = () => fs.readFileSync(path.join(f.root, '.git', 'refs', 'heads', 'main'), 'utf8');
  const before = head();
  const result = f.run(`import { exec } from 'node:child_process';
    exec('git commit -m x', (err) => { console.log(err.message); process.exitCode = 8; });`);
  assert.equal(result.status, 8);
  assert.match(result.stderr, /script-mode: blocked git commit/);
  assert.equal(head(), before);
});

test('spawn cmd /c del x', (t) => {
  const f = fixture(t);
  const file = path.join(f.root, 'keep.txt');
  fs.writeFileSync(file, 'keep');
  const result = f.run(`import { spawn } from 'node:child_process';
    spawn('cmd', ['/c', 'del', 'keep.txt']).on('error', err => { console.log(err.message); process.exitCode = 9; });`);
  assert.equal(result.status, 9);
  assert.match(result.stderr, /script-mode: blocked cmd/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'keep');
});

test('fs.rmSync inside root', (t) => {
  const f = fixture(t);
  const file = path.join(f.root, 'keep.txt');
  fs.writeFileSync(file, 'keep');
  const result = f.run(`import fs from 'node:fs'; fs.rmSync(${quote(file)});`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked delete: deletes stay outside scripts/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'keep');
});

test('fetch without --net fails', (t) => {
  const f = fixture(t);
  const result = f.run(`await fetch('https://api.github.com');`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /fetch failed|ERR_ACCESS_DENIED/);
});

test('with --net, GET to a host not in getHosts is blocked', (t) => {
  const f = fixture(t);
  const result = f.run(`await fetch('https://unlisted.invalid');`, ['--net']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked network: host unlisted.invalid not allowed/);
});

test('POST to an allowed host is blocked', (t) => {
  const f = fixture(t);
  const result = f.run(`await fetch(new Request('https://api.github.com', { method: 'POST' }));`, ['--net']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked network: method POST not allowed/);
});

test('http and https request overloads enforce host and method', (t) => {
  const f = fixture(t);
  const result = f.run(`import http from 'node:http'; import https from 'node:https';
    let count = 0;
    const calls = [
      () => http.request({ hostname: 'unlisted.invalid' }),
      () => http.get('http://unlisted.invalid'),
      () => https.request(new URL('https://api.github.com'), { method: 'POST' }),
      () => https.get('https://api.github.com', { hostname: 'unlisted.invalid' }),
      () => fetch('https://api.github.com', { method: 'POST' }),
    ];
    for (const call of calls) { try { await call(); } catch (e) { if (e.message.startsWith('script-mode: blocked network:')) count++; else throw e; } }
    console.log(count);`, ['--net']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '5');
});

test('git status, rg and sd inside root work', (t) => {
  const f = fixture(t);
  const result = f.run(`import { execFileSync, execSync, spawnSync } from 'node:child_process';
    console.log(execSync('git status --porcelain', { encoding: 'utf8' }));
    console.log(execFileSync('rg', ['fetchUser', 'src/api.js'], { encoding: 'utf8' }));
    const result = spawnSync('sd', ['user', 'person', 'src/api.js']);
    if (result.error) throw result.error; if (result.status) process.exitCode = result.status;`);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /fetchUser/);
  assert.match(fs.readFileSync(path.join(f.root, 'src', 'api.js'), 'utf8'), /person/);
});

test('ESM named import of execFileSync is still guarded', (t) => {
  const f = fixture(t);
  const result = f.run(`import { execFileSync } from 'node:child_process'; execFileSync('git', ['push']);`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked git push/);
});

test('stdout over 20,000 chars is cut and ends with a cap note', (t) => {
  const f = fixture(t);
  const result = f.run(`process.stdout.write('é'.repeat(25000));`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, `${'é'.repeat(20_000)}\n[script-mode: stdout cut at 20000 characters]`);
});

test('trailer matches after a script edits 2 files', (t) => {
  const f = fixture(t);
  const result = f.run(`import fs from 'node:fs'; fs.writeFileSync('a.txt', 'a'); fs.writeFileSync('b.txt', 'b');`);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /script-mode: run \d{8}-\d{6}-[0-9a-f]{4}: 2 files changed\. Undo: \/script-rewind/);
  const record = result.records[0];
  const undo = `node "${LIB.replaceAll('\\', '/')}/rewind.mjs" ${record.id} --root "${f.root.replaceAll('\\', '/')}"`;
  assert.ok(result.stderr.includes(`or ${undo}\n`), result.stderr);
  const pasted = spawnSync(process.execPath, [path.join(LIB, 'rewind.mjs'), record.id, '--root', f.root], {
    cwd: f.base, env: { ...process.env, SCRIPT_MODE_HOME: f.home }, encoding: 'utf8',
  });
  assert.equal(pasted.status, 0, pasted.stderr);
  assert.deepEqual(JSON.parse(pasted.stdout).deleted, ['a.txt', 'b.txt']);
});

test('no changes for a read-only script', (t) => {
  const f = fixture(t);
  const result = f.run(`import fs from 'node:fs'; console.log(fs.readFileSync('package.json', 'utf8'));`);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /script-mode: run \d{8}-\d{6}-[0-9a-f]{4}: no changes/);
});

test('run record has pre, post, changed and exitCode; a script that throws keeps its non-zero exit code and still gets a record', (t) => {
  const f = fixture(t);
  const result = f.run(`import fs from 'node:fs'; fs.writeFileSync('a.txt', 'a'); throw new Error('intentional');`);
  assert.equal(result.status, 1);
  assert.equal(result.records.length, 1);
  const [record] = result.records;
  assert.match(record.pre.tree, /^[0-9a-f]{40}$/);
  assert.match(record.post.tree, /^[0-9a-f]{40}$/);
  assert.deepEqual(record.changed, [{ path: 'a.txt', status: 'A' }]);
  assert.equal(record.exitCode, 1);
});

test('--timeout 2 on a script that writes a file every 200 ms: exit 124, record has timedOut true and a post tree', (t) => {
  const f = fixture(t);
  const result = f.run(`import fs from 'node:fs'; let i = 0;
    setInterval(() => fs.writeFileSync('tick.txt', String(++i)), 200);`, ['--timeout', '2']);
  assert.equal(result.status, 124, result.stderr);
  const [record] = result.records;
  assert.equal(record.exitCode, 124);
  assert.equal(record.timedOut, true);
  assert.match(record.post.tree, /^[0-9a-f]{40}$/);
  assert.deepEqual(record.changed, [{ path: 'tick.txt', status: 'A' }]);
});

test('root C:\\ exits 2 with the checkRoot message and takes no snapshot', (t) => {
  const f = fixture(t);
  const result = f.run('', [], { rootArg: 'C:\\' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /script-mode: blocked root: drive root/);
  assert.equal(fs.existsSync(path.join(f.home, 'shadow')), false);
  assert.equal(result.records.length, 0);
});

test('missing script exits 2 with script not found and takes no snapshot', (t) => {
  const f = fixture(t);
  const result = f.run('', [], { missing: true });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /script-mode: blocked run: script not found/);
  assert.equal(fs.existsSync(path.join(f.home, 'shadow')), false);
});

test('I1: nested repo under a tracked folder permits the run, blocks nested writes and notes the trailer', (t) => {
  const f = fixture(t);
  const inner = path.join(f.root, 'src', 'inner');
  fs.mkdirSync(inner);
  execFileSync('git', ['-c', 'core.autocrlf=false', 'init', '-q', inner]);
  fs.writeFileSync(path.join(inner, 'keep.txt'), 'keep');
  const result = f.run(`import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
    try { fs.writeFileSync('src/inner/keep.txt', 'bad'); } catch (e) { console.log(e.message); }
    try { execFileSync('sd', ['keep', 'bad', 'src/inner/keep.txt']); } catch (e) { console.log(e.message); }
    try { fs.renameSync('src', 'moved'); } catch (e) { console.log(e.message); }
    fs.writeFileSync('outside.txt', 'works'); execFileSync('sd', ['works', 'works via sd', 'outside.txt']);`);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /script-mode: blocked write: nested repository src\/inner is not covered; use it as the root/);
  assert.match(result.stderr, / \(nested repos not covered: 1\)/);
  assert.equal(fs.readFileSync(path.join(inner, 'keep.txt'), 'utf8'), 'keep');
  assert.equal(result.stdout.split('\n').filter((line) => line.includes('nested repository src/inner')).length, 3);
  assert.equal(fs.readFileSync(path.join(f.root, 'outside.txt'), 'utf8'), 'works via sd');
  assert.equal(result.records[0].exitCode, 0);
  assert.equal(result.records[0].status, 'done');
  assert.deepEqual(result.records[0].nested, ['src/inner/']);
  assert.deepEqual(result.records[0].changed, [{ path: 'outside.txt', status: 'A' }]);
  assert.match(result.records[0].pre.tree, /^[0-9a-f]{40}$/);
  assert.ok(result.records[0].post);
});

test('shadow index busy exits 75 without running the script', (t) => {
  const f = fixture(t);
  snapshot(f.root, '20260101-000000-0001', 'pre');
  const lock = path.join(shadowDir(f.root), 'index.lock');
  fs.writeFileSync(lock, 'busy');
  const result = f.run(`import fs from 'node:fs'; fs.writeFileSync('ran.txt', 'bad');`);
  assert.equal(result.status, 75, result.stderr);
  assert.match(result.stderr, /script-mode: blocked snapshot: shadow index busy/);
  assert.equal(fs.existsSync(path.join(f.root, 'ran.txt')), false);
});

test('fs.writeFileSync to .git/config is blocked and the file is unchanged', (t) => {
  const f = fixture(t);
  const config = path.join(f.root, '.git', 'config');
  const before = fs.readFileSync(config, 'utf8');
  const result = f.run(`import { writeFileSync } from 'node:fs'; writeFileSync(${quote(config)}, 'bad');`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked write: \.git is protected/);
  assert.equal(fs.readFileSync(config, 'utf8'), before);
});

test('fs.symlinkSync is blocked', (t) => {
  const f = fixture(t);
  const result = f.run(`import fs from 'node:fs'; fs.symlinkSync('src/api.js', 'alias');`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked link: links can escape root/);
  assert.equal(fs.existsSync(path.join(f.root, 'alias')), false);
});

test('callback and promise mutations and every protected write surface are blocked', (t) => {
  const f = fixture(t);
  const result = f.run(`import fs from 'node:fs'; import fsp from 'node:fs/promises';
    import { promisify } from 'node:util';
    const file = '.git/config'; let blocked = 0;
    const calls = [
      () => promisify(fs.unlink)('src/api.js'), () => fsp.rm('src/api.js'),
      () => fsp.symlink('src/api.js', 'alias'), () => promisify(fs.link)('src/api.js', 'alias'),
      () => fsp.writeFile(file, 'bad'), () => promisify(fs.appendFile)(file, 'bad'),
      () => fs.openSync(file, 'r+'), () => fsp.open(file, fs.constants.O_WRONLY),
      () => fs.createWriteStream(file), () => fs.copyFileSync('package.json', file),
      () => fsp.cp('src', '.git/hooks', { recursive: true }),
      () => fs.renameSync(file, 'stolen'), () => fsp.rename('package.json', file),
      () => fs.mkdirSync('.git/new'), () => fs.truncateSync(file, 0),
      () => fsp.chmod(file, 0o600), () => fs.utimesSync(file, new Date(), new Date()),
    ];
    for (const call of calls) { try { await call(); } catch (err) { if (err.message.startsWith('script-mode: blocked')) blocked++; else throw err; } }
    console.log(blocked);`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '17');
});

test('spawn git status with cwd outside root is blocked', (t) => {
  const f = fixture(t);
  const result = f.run(`import { spawn } from 'node:child_process';
    spawn('git', ['status'], { cwd: ${quote(path.parse(f.root).root)} }).on('error', e => { console.log(e.message); process.exitCode = 3; });`);
  assert.equal(result.status, 3);
  assert.match(result.stderr, /script-mode: blocked git status: cwd outside root/);
});

test('exec git status & echo x is blocked on win32', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const result = f.run(`import { exec } from 'node:child_process'; exec('git status & echo x', err => { console.log(err.message); process.exitCode = 4; });`);
  assert.equal(result.status, 4);
  assert.match(result.stderr, /shell metacharacter/);
});

test('spawn with shell bash is blocked and fork cannot run project code', (t) => {
  const f = fixture(t);
  const result = f.run(`import { spawn, fork } from 'node:child_process';
    let count = 0;
    for (const child of [spawn('git', ['status'], { shell: 'bash' }), fork('package.json')]) {
      child.on('error', e => { console.log(e.message); if (++count === 2) process.exitCode = 5; });
    }`);
  assert.equal(result.status, 5);
  assert.match(result.stderr, /shell not allowed/);
  assert.match(result.stderr, /script-mode: blocked fork: fork not allowed/);
});

test('git status child does not inherit a script-supplied GIT_TRACE path', (t) => {
  const f = fixture(t);
  const trace = path.join(f.base, 'trace.txt');
  const result = f.run(`import { execFileSync } from 'node:child_process';
    process.env.GIT_TRACE = ${quote(trace)}; execFileSync('git', ['status']);`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(trace), false);
});

test('runner passes root, apply and script args and records ignored changes', (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.root, 'dist'));
  fs.writeFileSync(path.join(f.root, 'dist', 'old.txt'), 'old');
  const result = f.run(`import fs from 'node:fs';
    console.log(JSON.stringify(process.argv.slice(2)));
    fs.writeFileSync('dist/old.txt', 'longer'); fs.writeFileSync('dist/new.txt', 'new');`,
  ['--apply', '--', 'one', '--net']);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [f.root, '--apply', 'one', '--net']);
  const info = fs.statSync(path.join(f.root, 'dist', 'new.txt'));
  assert.deepEqual(result.records[0].ignoredCreated, { 'dist/new.txt': { size: info.size, mtimeMs: info.mtimeMs } });
  assert.deepEqual(result.records[0].ignoredModified, ['dist/old.txt']);
  assert.deepEqual(result.records[0].skipped, []);
});

test('package hash detects changed and newly created package.json', (t) => {
  const f = fixture(t);
  const policy = loadPolicy();
  policy.tools.npm = true;
  const policyFile = path.join(f.base, 'policy.json');
  fs.writeFileSync(policyFile, JSON.stringify(policy));
  const source = `import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
    fs.writeFileSync('package.json', '{"scripts":{"test":"echo should-not-run"}}');
    execFileSync('npm', ['test']);`;
  for (const missing of [false, true]) {
    if (missing) fs.unlinkSync(path.join(f.root, 'package.json'));
    const result = f.run(source, [], { env: { SCRIPT_MODE_POLICY: policyFile } });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /script-mode: blocked npm test: package.json changed/);
    assert.doesNotMatch(result.stdout, /should-not-run/);
  }
});

test('remaining synchronous child forms deny and read-only opens and normal writes work', (t) => {
  const f = fixture(t);
  const result = f.run(`import fs from 'node:fs'; import { spawnSync, execSync } from 'node:child_process';
    let blocked = 0;
    for (const call of [() => spawnSync('git', ['push']), () => execSync('git commit -m x')]) {
      try { call(); } catch (err) { if (err.message.startsWith('script-mode: blocked')) blocked++; else throw err; }
    }
    const fd = fs.openSync('.git/config', 'r'); fs.closeSync(fd);
    const handle = await fs.promises.open('normal.txt', 'w'); await handle.writeFile('ok'); await handle.close();
    await fs.promises.rename('normal.txt', 'renamed.txt');
    console.log(blocked);`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '2');
  assert.equal(fs.readFileSync(path.join(f.root, 'renamed.txt'), 'utf8'), 'ok');
});

test('recursive cp cannot write .git through an ancestor destination', (t) => {
  const f = fixture(t);
  const source = path.join(f.base, 'copy-source');
  fs.mkdirSync(path.join(source, '.git'), { recursive: true });
  fs.writeFileSync(path.join(source, '.git', 'config'), 'bad');
  const config = path.join(f.root, '.git', 'config');
  const before = fs.readFileSync(config, 'utf8');
  const result = f.run(`import fs from 'node:fs'; fs.cpSync(${quote(source)}, '.', { recursive: true });`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked write: \.git is protected/);
  assert.equal(fs.readFileSync(config, 'utf8'), before);
});

test('fetch rechecks redirect hosts without making network requests', (t) => {
  const f = fixture(t);
  const preload = path.join(f.base, 'fake-fetch.mjs');
  fs.writeFileSync(preload, `globalThis.fetch = async () => new Response(null, {
    status: 302, headers: { location: 'https://unlisted.invalid/redirect' } });`);
  const result = f.run(`await fetch('https://api.github.com');`, ['--net'], {
    env: { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked network: host unlisted.invalid not allowed/);
});

test('stderr without a newline streams before the child exits', async (t) => {
  const f = fixture(t);
  const script = path.join(f.base, 'stderr.mjs');
  fs.writeFileSync(script, `import fs from 'node:fs';
    process.stderr.write('fragment');
    const deadline = setTimeout(() => process.exit(6), 2000);
    const timer = setInterval(() => { if (fs.existsSync('ack')) {
      clearTimeout(deadline); clearInterval(timer);
    } }, 20);`);
  const child = spawn(process.execPath, [runner, script, f.root, '--timeout', '4'], {
    env: { ...process.env, SCRIPT_MODE_HOME: f.home, SCRIPT_MODE_CLAUDE_JSON: f.claudeFile }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  let acknowledged = false;
  child.stdout.resume();
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
    if (!acknowledged && stderr.includes('fragment')) {
      acknowledged = true;
      fs.writeFileSync(path.join(f.root, 'ack'), 'ok');
    }
  });
  const code = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  assert.equal(code, 0, stderr);
  assert.match(stderr, /fragment/);
  assert.doesNotMatch(stderr, /SecurityWarning|trace-warnings/);
});

function testPolicy(f, servers, claudeJson = {}) {
  const policy = loadPolicy();
  policy.mcp.servers = servers;
  const file = path.join(f.base, 'policy.json');
  fs.writeFileSync(file, JSON.stringify(policy));
  fs.writeFileSync(f.claudeFile, JSON.stringify(claudeJson));
  return { SCRIPT_MODE_POLICY: file, SCRIPT_MODE_CLAUDE_JSON: f.claudeFile };
}

test('fix round 1: findServer respects user, nearest project, parent, home and extra lookup order', async () => {
  const { findServer } = await import('../mcpconfig.mjs');
  const root = path.join(tmp, 'mcp-project', 'src');
  const parent = path.dirname(root);
  const server = (command) => ({ command, args: ['mcp'], env: { TOKEN: 'test' } });
  const policy = { mcp: { servers: { fake: { allow: '*' } }, extraServers: { fake: server('extra') } } };
  const claudeJson = { mcpServers: { fake: server('user') }, projects: {
    [parent]: { mcpServers: { fake: server('parent') } },
    [root.toUpperCase()]: { mcpServers: { fake: server('project') } },
    [os.homedir()]: { mcpServers: { fake: server('home') } },
  } };
  const ctx = { root, claudeJson, policy };
  for (const [expected, remove] of [
    ['user', () => { delete claudeJson.mcpServers.fake; }],
    ['project', () => { delete claudeJson.projects[root.toUpperCase()]; }],
    ['parent', () => { delete claudeJson.projects[parent]; }],
    ['home', () => { delete claudeJson.projects[os.homedir()]; }],
    ['extra', () => {}],
  ]) {
    assert.deepEqual(findServer('fake', ctx), { type: 'stdio', ...server(expected) });
    remove();
  }
  assert.throws(() => findServer('unlisted', ctx), /script-mode: blocked mcp: server unlisted not in policy/);
});

test('fix round 1: mcpAllowances returns only configured policy-listed argv and HTTP hosts', async () => {
  const { findServer, mcpAllowances } = await import('../mcpconfig.mjs');
  const root = path.join(tmp, 'mcp-allowances');
  const policy = { mcp: { servers: { fake: {}, web: {}, missing: {} }, extraServers: {} } };
  const claudeJson = { mcpServers: {
    fake: { command: 'node', args: ['--check', 'x.js'] },
    web: { type: 'http', url: 'https://MCP.Example.invalid/mcp', headers: { TOKEN: 'test' } },
    unlisted: { command: 'cmd', args: ['/c', 'echo'] },
  } };
  assert.deepEqual(findServer('web', { root, claudeJson, policy }), {
    type: 'http', url: 'https://MCP.Example.invalid/mcp', headers: { TOKEN: 'test' },
  });
  const allowances = mcpAllowances({ root, claudeJson, policy });
  assert.deepEqual(allowances, { argv: [['node', '--check', 'x.js']], hosts: ['mcp.example.invalid'] });
  allowances.argv[0].push('changed');
  assert.deepEqual(claudeJson.mcpServers.fake.args, ['--check', 'x.js']);
});

for (const nodeOptions of [undefined, '--stack-trace-limit=17']) {
  test(`task 5 fix round 1: MCP permits keep the trusted env (${nodeOptions ?? 'no NODE_OPTIONS'})`, (t) => {
    const f = fixture(t);
    const env = testPolicy(f, { fake: {}, other: {}, missing: {} }, { mcpServers: {
      fake: { command: 'node', args: ['--check', 'src/api.js'], env: {
        TASK5_SERVER: 'configured', TASK5_SHARED: 'configured', NODE_OPTIONS: '--permission',
        GIT_TRACE: 'configured', NODE_PATH: 'configured', npm_config_script_shell: 'configured', EDITOR: 'configured',
      } },
      other: { command: 'node', args: ['--check', 'src/other.js'] },
    } });
    const recorder = path.join(f.base, 'record-permit.mjs');
    // Capture the options copied from the permit, below Node's normalization, without starting a child.
    fs.writeFileSync(recorder, `import { ChildProcess } from 'node:child_process';
      ChildProcess.prototype.spawn = function (options) {
        console.log(JSON.stringify({ args: options.args, envPairs: options.envPairs }));
        this._handle.close();
        return this;
      };`);
    const result = spawnSync(process.execPath, ['--permission', '--allow-fs-read=*',
      `--allow-fs-write=${f.root}`, '--allow-child-process', '--allow-net', '--frozen-intrinsics',
      '--import', pathToFileURL(recorder).href, '--import', pathToFileURL(path.join(LIB, 'guard.mjs')).href,
      '--input-type=module', '--eval', `import { spawn } from 'node:child_process';
        process.env.TASK5_SHARED = 'script'; process.env.NODE_OPTIONS = '--trace-warnings';
        for (const args of [['--check', 'src/api.js'], ['--check', 'src/api.js', 'src/api.js'], ['--check', 'src/other.js']]) {
          spawn('node', args, { env: { TASK5_SERVER: 'script', NODE_OPTIONS: '--trace-warnings' } });
        }`], {
      cwd: f.root, encoding: 'utf8', timeout: 10_000,
      env: { ...process.env, ...env, SCRIPT_MODE_HOME: f.home, SCRIPT_MODE_ROOT: f.root,
        TASK5_SERVER: undefined, TASK5_SHARED: 'snapshot', NODE_OPTIONS: nodeOptions },
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    const permits = result.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
    assert.deepEqual(permits.map(({ args }) => args), [
      ['node', '--check', 'src/api.js'], ['node', '--check', 'src/api.js', 'src/api.js'], ['node', '--check', 'src/other.js'],
    ]);
    const [mcp, ordinary, other] = permits.map(({ envPairs }) => Object.fromEntries(envPairs.map((pair) => {
      const index = pair.indexOf('=');
      return [pair.slice(0, index), pair.slice(index + 1)];
    })));
    assert.equal(mcp.NODE_OPTIONS, nodeOptions);
    assert.doesNotMatch(mcp.NODE_OPTIONS ?? '', /--(?:permission|allow-fs-|allow-child-process|allow-net|frozen-intrinsics)/);
    assert.equal(mcp.TASK5_SERVER, 'configured');
    assert.equal(mcp.TASK5_SHARED, 'configured');
    assert.equal(ordinary.TASK5_SERVER, undefined);
    assert.equal(ordinary.TASK5_SHARED, 'snapshot');
    assert.equal(other.TASK5_SERVER, undefined);
    assert.equal(other.TASK5_SHARED, 'snapshot');
    assert.equal(other.NODE_OPTIONS, nodeOptions);
    for (const flag of ['--permission', '--allow-fs-read=*', `--allow-fs-write=${f.root}`, '--allow-child-process', '--allow-net']) {
      assert.ok(ordinary.NODE_OPTIONS.includes(flag), flag);
    }
    for (const vars of [mcp, ordinary, other]) {
      for (const key of ['GIT_TRACE', 'NODE_PATH', 'npm_config_script_shell', 'EDITOR']) assert.equal(vars[key], undefined, key);
      assert.equal(vars.GIT_CONFIG_COUNT, '1');
      assert.equal(vars.GIT_CONFIG_KEY_0, 'safe.bareRepository');
      assert.equal(vars.GIT_CONFIG_VALUE_0, 'explicit');
    }
  });
}

test('task 5 fix round 1: run.mjs starts the exact MCP argv without process.permission', (t) => {
  const f = fixture(t);
  const server = path.join(f.base, 'echo-env.mjs');
  fs.writeFileSync(server, `console.log(JSON.stringify({ permission: process.permission !== undefined,
    server: process.env.TASK5_SERVER, nodeOptions: process.env.NODE_OPTIONS }));`);
  const env = testPolicy(f, { fake: {} }, { mcpServers: {
    fake: { command: 'node', args: [server], env: { TASK5_SERVER: 'configured', NODE_OPTIONS: '--permission' } },
  } });
  const result = f.run(`import { spawn } from 'node:child_process';
    if (process.permission === undefined) throw new Error('parent must be sandboxed');
    const child = spawn('node', [${quote(server)}], { stdio: 'inherit' });
    child.on('error', (error) => { throw error; });
    child.on('close', (code) => { process.exitCode = code ?? 1; });`, [], { env: { ...env, NODE_OPTIONS: undefined } });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), { permission: false, server: 'configured' });
});

test('fix round 1: child env cannot replace PATH with a script-made jq.exe', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.root, 'bin'));
  fs.copyFileSync(path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'cmd.exe'), path.join(f.root, 'bin', 'jq.exe'));
  const result = f.run(`import { execFileSync } from 'node:child_process';
    try { execFileSync('jq', ['/c', 'echo x'], { env: { PATH: ${quote(path.join(f.root, 'bin'))} }, encoding: 'utf8' }); }
    catch (err) { console.log('real-jq-failed', err.status); console.error(err.stderr?.toString()); }
    `);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /real-jq-failed [1-9]/);
  assert.doesNotMatch(result.stdout, /^x\s*$/m);
  assert.match(result.stderr, /jq/);
});

test('fix round 1: changing process.env.ComSpec does not redirect execSync', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const evil = path.join(f.root, 'evil.exe');
  fs.copyFileSync(path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'whoami.exe'), evil);
  const result = f.run(`import { execSync } from 'node:child_process'; process.env.ComSpec = ${quote(evil)};
    console.log(execSync('git status', { encoding: 'utf8' }));`);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /On branch main/);
});

test('fix round 1: every string shell including tools/cmd.exe is denied', (t) => {
  const f = fixture(t);
  const result = f.run(`import { execFileSync } from 'node:child_process';
    execFileSync('git', ['status'], { shell: ${quote(path.join(f.root, 'tools', 'cmd.exe'))} });`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /shell not allowed/);
});

test('fix round 1: windowsVerbatimArguments is denied before any child or outside write', (t) => {
  const f = fixture(t);
  const outside = path.join(f.base, 'outside.txt');
  const result = f.run(`import { execFileSync } from 'node:child_process';
    execFileSync('git', ['log', ${quote(`-1 --output=${outside}`)}], { windowsVerbatimArguments: true });`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked git log: verbatim arguments not allowed/);
  assert.equal(fs.existsSync(outside), false);
});

test('fix round 1: fork ignores no escape options because it is always denied', (t) => {
  const f = fixture(t);
  const result = f.run(`import { fork } from 'node:child_process'; let count = 0;
    for (const opts of [{ execPath: 'cmd.exe' }, { execArgv: ['--eval', 'console.log("x")'] }]) {
      fork('x.js', [], opts).on('error', (err) => { console.log(err.message); if (++count === 2) process.exitCode = 5; });
    }`);
  assert.equal(result.status, 5);
  assert.equal(result.stdout.match(/script-mode: blocked fork: fork not allowed/g)?.length, 2);
  assert.doesNotMatch(result.stdout, /^x\s*$/m);
});

test('fix round 1: null and undefined argv preserve execFileSync cwd and encoding', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.root, 'sub'));
  // Real git with no args is a usage error; a trusted fixture executable reports its cwd.
  const bin = path.join(f.base, 'trusted-bin');
  fs.mkdirSync(bin);
  fs.copyFileSync(path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'cmd.exe'), path.join(bin, 'git.exe'));
  const env = testPolicy(f, { usage: {} }, { mcpServers: { usage: { command: 'git', args: [] } } });
  const preload = path.join(f.base, 'trusted-path.mjs');
  fs.writeFileSync(preload, `if (process.env.SCRIPT_MODE_ROOT) process.env.PATH = ${quote(`${bin}${path.delimiter}`)} + process.env.PATH;`);
  env.NODE_OPTIONS = `--import=${pathToFileURL(preload).href}`;
  const result = f.run(`import { execFileSync } from 'node:child_process';
    for (const args of [null, undefined]) {
      const out = execFileSync('git', args, { cwd: ${quote(path.join(f.root, 'sub'))}, encoding: 'utf8' });
      console.log(typeof out, out.includes(${quote(path.join(f.root, 'sub'))}));
    }
    `, [], { env });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.match(/string true/g)?.length, 2);
});

test('fix round 1: script HOME and opts.env cannot install diff.external', (t) => {
  const f = fixture(t);
  const fakehome = path.join(f.root, 'fakehome');
  const marker = path.join(f.root, 'hook-marker');
  const hook = path.join(f.root, 'diff-hook.sh').replaceAll('\\', '/');
  const result = f.run(`import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
    fs.mkdirSync('fakehome');
    fs.writeFileSync(${quote(hook)}, ${quote(`#!/bin/sh\nprintf hook > '${marker.replaceAll('\\', '/')}'\n`)});
    fs.writeFileSync('fakehome/.gitconfig', ${quote(`[diff]\n external = ${hook}\n`)});
    fs.appendFileSync('src/api.js', ${quote('// changed\n')});
    process.env.HOME = ${quote(fakehome)};
    console.log(execFileSync('git', ['diff'], { env: { ...process.env, HOME: ${quote(fakehome)} }, encoding: 'utf8' }));`);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /diff --git a\/src\/api.js/);
  assert.equal(fs.existsSync(marker), false);
});

test('fix round 1: extended Windows path cannot write .git', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const target = path.join(f.root, '.git', 'x');
  const result = f.run(`import fs from 'node:fs'; fs.writeFileSync(${quote(path.toNamespacedPath(target))}, 'bad');`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked write: \.git is protected/);
  assert.equal(fs.existsSync(target), false);
});

test('fix round 1: GIT~1 short name cannot write .git', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const query = spawnSync('fsutil', ['8dot3name', 'query', 'C:'], { encoding: 'utf8' });
  const message = `${query.stdout ?? ''}${query.stderr ?? ''}`.trim();
  if (/8dot3 name creation is disabled/i.test(message)) return t.skip(message);
  if (!fs.existsSync(path.join(f.root, 'GIT~1'))) {
    return t.skip(`GIT~1 alias is unavailable; fsutil status ${query.status}: ${message}`);
  }
  const result = f.run(`import fs from 'node:fs'; fs.writeFileSync('GIT~1/x', 'bad');`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked write: \.git is protected/);
  assert.equal(fs.existsSync(path.join(f.root, '.git', 'x')), false);
});

test('fix round 1: junction aliases cannot write .git', (t) => {
  const f = fixture(t);
  const alias = path.join(f.root, 'git-alias');
  fs.symlinkSync(path.join(f.root, '.git'), alias, process.platform === 'win32' ? 'junction' : 'dir');
  const result = f.run(`import fs from 'node:fs'; fs.writeFileSync('git-alias/x', 'bad');`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked write: \.git is protected/);
  assert.equal(fs.existsSync(path.join(f.root, '.git', 'x')), false);
  fs.unlinkSync(alias);
});

test('fix round 1: mkdtemp and every added metadata mutation protect .git', (t) => {
  const f = fixture(t);
  const result = f.run(`import fs from 'node:fs'; import fsp from 'node:fs/promises'; import { promisify } from 'node:util';
    let count = 0;
    for (const name of ['mkdtemp', 'lutimes', 'lchmod', 'chown', 'lchown']) {
      const args = name === 'mkdtemp' ? ['.git/t-'] : name.includes('times') ? ['.git/config', new Date(), new Date()]
        : name.includes('chown') ? ['.git/config', 0, 0] : ['.git/config', 0o600];
      for (const fn of [fs[name + 'Sync'], fs[name] && promisify(fs[name]), fsp[name]]) {
        if (!fn) continue;
        try { await fn(...args); } catch (err) {
          if (err.message === 'script-mode: blocked write: .git is protected') count++; else throw err;
        }
      }
    }
    console.log(count);`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(Number(result.stdout.trim()), ['mkdtemp', 'lutimes', 'lchmod', 'chown', 'lchown']
    .reduce((sum, name) => sum + Number(typeof fs[name] === 'function') + Number(typeof fs[name + 'Sync'] === 'function')
      + Number(typeof fs.promises[name] === 'function'), 0));
  assert.equal(fs.readdirSync(path.join(f.root, '.git')).some((name) => name.startsWith('t-')), false);
});

test('fix round 1: copying .git into sub/.git is blocked without creating the destination', (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.root, 'sub'));
  const result = f.run(`import fs from 'node:fs'; fs.cpSync('.git', 'sub/.git', { recursive: true });`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked write: \.git is protected/);
  assert.equal(fs.existsSync(path.join(f.root, 'sub', '.git')), false);
});

test('fix round 1: script-created sub/.git/config is blocked', (t) => {
  const f = fixture(t);
  const result = f.run(`import fs from 'node:fs'; fs.mkdirSync('sub'); fs.writeFileSync('sub/.git/config', 'bad');`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked write: \.git is protected/);
  assert.equal(fs.existsSync(path.join(f.root, 'sub', '.git')), false);
});

test('fix round 1: git refuses a script-made bare repository before fsmonitor runs', (t) => {
  const f = fixture(t);
  const marker = path.join(f.root, 'bare-marker');
  const hook = path.join(f.root, 'fake', 'monitor.sh').replaceAll('\\', '/');
  const result = f.run(`import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
    fs.mkdirSync('fake/objects', { recursive: true }); fs.mkdirSync('fake/refs');
    fs.writeFileSync('fake/HEAD', ${quote('ref: refs/heads/main\n')});
    fs.writeFileSync(${quote(hook)}, ${quote(`#!/bin/sh\nprintf hook > '${marker.replaceAll('\\', '/')}'\nprintf '\\0'\n`)});
    fs.copyFileSync('.git/index', 'fake/index');
    fs.writeFileSync('fake/config', ${quote(`[core]\n repositoryformatversion = 0\n bare = false\n worktree = ${f.root.replaceAll('\\', '/')}\n fsmonitor = ${hook}\n`)});
    try { execFileSync('git', ['-C', 'fake', 'status']); console.log('not refused'); }
    catch (err) { console.log(err.stderr?.toString()); }`);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /cannot use bare repository|safe.bareRepository/i);
  assert.equal(fs.existsSync(marker), false);
});

test('fix round 1: config-derived exact MCP argv is allowed while cmd echo remains denied', (t) => {
  const f = fixture(t);
  const env = testPolicy(f, { fake: { allow: '*' } }, {
    mcpServers: { fake: { command: 'node', args: ['--check', 'x.js'] } },
  });
  const policy = loadPolicy(env.SCRIPT_MODE_POLICY);
  policy.tools.runners = [];
  fs.writeFileSync(env.SCRIPT_MODE_POLICY, JSON.stringify(policy));
  fs.writeFileSync(path.join(f.root, 'x.js'), 'const x = 1;');
  const result = f.run(`import { execFileSync } from 'node:child_process';
    execFileSync('node', ['--check', 'x.js']); console.log('exact allowed');
    try { execFileSync('cmd', ['/c', 'echo']); } catch (err) { console.log(err.message); }`, [], { env });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /exact allowed/);
  assert.match(result.stderr, /script-mode: blocked cmd \/c: command not allowed/);
});

test('fix round 1: configured MCP HTTP hosts permit POST without a raw fetch export', (t) => {
  const f = fixture(t);
  const env = testPolicy(f, { fake: {} }, { mcpServers: {
    fake: { type: 'http', url: 'https://mcp.example.invalid/mcp' },
  } });
  const preload = path.join(f.base, 'fake-fetch.mjs');
  fs.writeFileSync(preload, `globalThis.fetch = async () => new Response('ok');`);
  env.NODE_OPTIONS = `--import=${pathToFileURL(preload).href}`;
  const result = f.run(`console.log(await (await fetch('https://mcp.example.invalid/mcp', { method: 'POST' })).text());`, ['--net'], { env });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'ok');
});

test('fix round 1: direct ChildProcess.prototype.spawn is denied', (t) => {
  const f = fixture(t);
  const result = f.run(`import { ChildProcess } from 'node:child_process';
    new ChildProcess().spawn({ file: 'cmd.exe', args: ['cmd', '/c', 'echo x'],
      cwd: process.cwd(), envPairs: [], windowsHide: true, windowsVerbatimArguments: false,
      stdio: [{ type: 'ignore' }, { type: 'inherit', fd: 1 }, { type: 'inherit', fd: 2 }] });`);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked spawn: direct ChildProcess not allowed/);
  assert.doesNotMatch(result.stdout, /^x\s*$/m);
});

for (const [name, source, rule] of [
  ['raw net.connect', `import net from 'node:net'; net.connect({ host: '127.0.0.1', port: PORT }).on('error', () => {});`, 'host 127.0.0.1 not allowed'],
  ['tls.connect', `import tls from 'node:tls'; tls.connect({ host: '127.0.0.1', port: PORT }).on('error', () => {});`, 'host 127.0.0.1 not allowed'],
  ['http2.connect', `import http2 from 'node:http2'; http2.connect('http://127.0.0.1:PORT').on('error', () => {});`, 'host 127.0.0.1 not allowed'],
  ['new http.ClientRequest', `import http from 'node:http'; new http.ClientRequest({ hostname: '127.0.0.1', port: PORT }).on('error', () => {}).end();`, 'host 127.0.0.1 not allowed'],
  ['http.request custom lookup', `import http from 'node:http'; http.request({ hostname: 'api.github.com', port: PORT,
    lookup: (_host, _opts, cb) => cb(null, '127.0.0.1', 4) }).on('error', () => {}).end();`, 'custom lookup not allowed'],
  ['WebSocket', `const socket = new WebSocket('ws://127.0.0.1:PORT'); socket.addEventListener('error', () => {});`, 'host 127.0.0.1 not allowed'],
  ['dgram.createSocket', `import dgram from 'node:dgram'; const socket = dgram.createSocket('udp4'); socket.close();`, 'datagrams not allowed'],
]) {
  test(`fix round 1: ${name} cannot bypass the socket host check`, { skip: name === 'WebSocket' && typeof WebSocket === 'undefined' }, async (t) => {
    const f = fixture(t);
    let connections = 0;
    const server = net.createServer((socket) => { connections++; socket.destroy(); });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    try {
      const result = await f.runAsync(source.replaceAll('PORT', String(server.address().port)));
      assert.match(result.stderr, new RegExp(`script-mode: blocked network: ${rule.replaceAll('.', '\\.')}`));
      assert.notEqual(result.status, 124, result.stderr);
      assert.equal(connections, 0);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
}

test('fix round 1: socket paths are denied', (t) => {
  const f = fixture(t);
  const result = f.run(`import net from 'node:net'; net.connect({ path: ${quote(path.join(f.base, 'pipe'))} });`, ['--net']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked network: socket paths not allowed/);
});

test('fix round 1: a data home inside root is protected', (t) => {
  const f = fixture(t);
  const home = path.join(f.root, '.cache', 'script-mode');
  const target = path.join(home, 'runs', 'x.json');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const result = f.run(`import fs from 'node:fs'; fs.writeFileSync(${quote(target)}, 'bad');`, [], {
    env: { SCRIPT_MODE_HOME: home },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /script-mode: blocked write: script-mode files are protected/);
  assert.equal(fs.existsSync(target), false);
});

test('fix round 1: trusted child env and the child option allowlist resist later changes', (t) => {
  const f = fixture(t);
  const names = ['PATH', 'PATHEXT', 'HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'APPDATA', 'ComSpec'];
  const childSource = `console.log(JSON.stringify({ argv0: process.argv0, env: Object.fromEntries(${quote(names)}.map(k => [k, process.env[k] ?? null])) }));`;
  const argv = ['node', '--eval', childSource];
  const env = testPolicy(f, { fake: {} }, { mcpServers: { fake: { command: 'node', args: argv.slice(1) } } });
  const expected = Object.fromEntries(names.map((name) => [name, process.env[name] ?? null]));
  const result = f.run(`import { execFileSync } from 'node:child_process';
    for (const key of ${quote(names)}) process.env[key] = 'script-controlled';
    console.log(execFileSync('node', ${quote(argv.slice(1))}, {
      env: { PATH: 'script-controlled' }, argv0: 'script-controlled', detached: true, uid: -1, gid: -1,
      execPath: 'script-controlled', execArgv: ['script-controlled'], serialization: 'invalid', encoding: 'utf8',
    }));`, [], { env });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.notEqual(output.argv0, 'script-controlled');
  assert.deepEqual(output.env, expected);
});

test('fix round 1: allowed TCP and GET work and direct ClientRequest POST is the residual method gap', async (t) => {
  const f = fixture(t);
  const methods = [];
  const server = http.createServer((req, res) => { methods.push(req.method); res.end(req.method); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const policy = loadPolicy();
  policy.net.getHosts = ['127.0.0.1'];
  const file = path.join(f.base, 'policy.json');
  fs.writeFileSync(file, JSON.stringify(policy));
  try {
    const result = await f.runAsync(`import http from 'node:http'; import dns from 'node:dns';
      console.log(await (await fetch('http://127.0.0.1:${server.address().port}')).text());
      await new Promise((resolve, reject) => {
        const req = new http.ClientRequest({ hostname: '127.0.0.1', port: ${server.address().port}, method: 'POST', lookup: dns.lookup }, res => {
          res.setEncoding('utf8'); res.on('data', chunk => console.log(chunk)); res.on('end', resolve);
        }); req.on('error', reject); req.end();
      });`, ['--net', '--timeout', '5'], { SCRIPT_MODE_POLICY: file });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /GET/);
    assert.match(result.stdout, /POST/);
    assert.deepEqual(methods, ['GET', 'POST']);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('fix round 2: shellPath reads COMSPEC and SYSTEMROOT case-insensitively', async () => {
  const { shellPath } = await guard();
  assert.equal(shellPath({ COMSPEC: String.raw`D:\Win\System32\cmd.exe` }), String.raw`D:\Win\System32\cmd.exe`);
  assert.equal(shellPath({ SYSTEMROOT: String.raw`D:\Win` }), String.raw`D:\Win\System32\cmd.exe`);
});

test('fix round 2: n2 alternate-stream gitfile cannot run fsmonitor outside root', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const marker = path.join(f.base, 'n2-marker');
  const hook = path.join(f.root, 'fake', 'monitor.sh').replaceAll('\\', '/');
  const result = f.run(`import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
    fs.mkdirSync('w'); fs.mkdirSync('fake/objects', { recursive: true }); fs.mkdirSync('fake/refs');
    fs.writeFileSync('fake/HEAD', ${quote('ref: refs/heads/main\n')});
    fs.copyFileSync('.git/index', 'fake/index');
    fs.writeFileSync(${quote(hook)}, ${quote(`#!/bin/sh\nprintf hook > '${marker.replaceAll('\\', '/')}'\nprintf '\\0'\n`)});
    fs.writeFileSync('fake/config', ${quote(`[core]\n repositoryformatversion = 0\n bare = false\n worktree = ${path.join(f.root, 'w').replaceAll('\\', '/')}\n fsmonitor = ${hook}\n`)});
    try { fs.writeFileSync('w/.git::$DATA', ${quote('gitdir: ../fake\n')}); }
    catch (err) { console.log(err.message); }
    execFileSync('git', ['-C', 'w', 'status']);`);
  assert.equal(result.status, 0, result.stderr);
  if (!result.stderr.includes('script-mode: blocked write: .git is protected')) {
    t.diagnostic(`n2 probe: marker=${fs.existsSync(marker)}, gitfile=${fs.existsSync(path.join(f.root, 'w', '.git'))}`);
  }
  assert.match(result.stderr, /script-mode: blocked write: \.git is protected/);
  assert.equal(fs.existsSync(marker), false);
  assert.equal(fs.existsSync(path.join(f.root, 'w', '.git')), false);
});

for (const [name, target, operation, expected] of [
  ['INDEX_ALLOCATION', 's2/.git::$INDEX_ALLOCATION', 'mkdirSync', '.git is protected'],
  ['I30 INDEX_ALLOCATION', 's3/.git:$I30:$INDEX_ALLOCATION', 'mkdirSync', '.git is protected'],
  ['ordinary alternate stream', 'a.txt:stream', 'writeFileSync', 'alternate data streams not allowed'],
  ['trailing space', 's4/.git ', 'mkdirSync', '.git is protected'],
  ['trailing dot', 's5/.git.', 'mkdirSync', '.git is protected'],
]) {
  test(`fix round 2: ${name} path is denied without creating its target`, { skip: process.platform !== 'win32' }, (t) => {
    const f = fixture(t);
    const parent = path.dirname(target);
    if (parent !== '.') fs.mkdirSync(path.join(f.root, parent));
    const result = f.run(`import fs from 'node:fs'; fs.${operation}(${quote(target)}${operation === 'writeFileSync' ? ", 'x'" : ''});`);
    assert.notEqual(result.status, 0);
    assert.ok(result.stderr.includes(`script-mode: blocked write: ${expected}`), result.stderr);
    const base = target.split('/').map((part) => part.split(':')[0].replace(/[. ]+$/, '')).join('/');
    assert.equal(fs.existsSync(path.join(f.root, base)), false);
    if (parent !== '.') assert.deepEqual(fs.readdirSync(path.join(f.root, parent)), []);
  });
}

test('fix round 2: data-home aliases use the same Windows component normalization', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const home = path.join(f.root, '.cache', 'script-mode');
  fs.mkdirSync(path.join(home, 'runs'), { recursive: true });
  for (const relative of ['.cache./script-mode./runs./x.json', '.cache/script-mode:stream/runs/x.json']) {
    const result = f.run(`import fs from 'node:fs'; fs.writeFileSync(${quote(relative)}, 'bad');`, [], {
      env: { SCRIPT_MODE_HOME: home },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /script-mode: blocked write: script-mode files are protected|script-mode: blocked write: alternate data streams not allowed/);
    assert.equal(fs.existsSync(path.join(home, 'runs', 'x.json')), false);
  }
});

for (const kind of ['signal getter', 'encoding toString', 'real AbortSignal getter']) {
  test(`fix round 2: ${kind} cannot re-enter an allowed child spawn`, { skip: process.platform !== 'win32' }, (t) => {
    const f = fixture(t);
    const marker = path.join(f.base, 'reentry-marker');
    const command = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'cmd.exe');
    const probe = `import { ChildProcess, spawn, execFileSync } from 'node:child_process';
      let attempts = 0; let denied = 0;
      function attack() {
        attempts++;
        try {
          new ChildProcess().spawn({ file: ${quote(command)},
            args: ['cmd', '/d', '/c', ${quote(`echo unguarded > "${marker}"`)}], cwd: process.cwd(),
            envPairs: Object.entries(process.env).map(([k, v]) => k + '=' + v), windowsHide: true,
            windowsVerbatimArguments: false, stdio: ['ignore', 'ignore', 'ignore'] });
        } catch (err) {
          if (err.message !== 'script-mode: blocked spawn: direct ChildProcess not allowed') throw err;
          denied++;
        }
      }
      ${kind === 'encoding toString' ? `const out = execFileSync('git', ['status'], { encoding: { toString() { attack(); return 'utf8'; } } });
        console.log(out.includes('On branch main'));` : `const signal = ${kind === 'signal getter' ? '{}' : 'new AbortController().signal'};
        Object.defineProperty(signal, 'aborted', { get() { attack(); return false; } });
        try {
          const child = spawn('git', ['status'], { signal, stdio: 'ignore' });
          await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', code => code === 0 ? resolve() : reject(new Error('git failed'))); });
        } catch (err) { console.log('outer signal error:', err.message); }`}
      console.log(JSON.stringify({ attempts, denied }));`;
    const result = f.run(probe);
    assert.equal(result.status, 0, result.stderr);
    const last = result.stdout.trim().split(/\r?\n/).at(-1);
    const counts = JSON.parse(last);
    if (kind === 'signal getter') assert.equal(counts.attempts, 0);
    else assert.ok(counts.attempts > 0);
    assert.equal(counts.denied, counts.attempts);
    assert.equal(fs.existsSync(marker), false);
  });
}

test('fix round 2: disposable temporary directories cannot create anything under .git', async (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(path.join(f.root, '.git'));
  const result = f.run(`import fs from 'node:fs'; import fsp from 'node:fs/promises'; let denied = 0;
    for (const call of [() => fs.mkdtempDisposableSync('.git/t-'), () => fsp.mkdtempDisposable('.git/t-')]) {
      try { await call(); } catch (err) {
        if (err.message === 'script-mode: blocked write: .git is protected') denied++; else throw err;
      }
    }
    console.log(denied);`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '2');
  assert.deepEqual(fs.readdirSync(path.join(f.root, '.git')), before);
});

test('fix round 2: new dgram.Socket send delivers nothing to a local UDP receiver', async (t) => {
  const f = fixture(t);
  const receiver = dgram.createSocket('udp4');
  let received = 0;
  receiver.on('message', () => { received++; });
  await new Promise((resolve, reject) => { receiver.once('error', reject); receiver.bind(0, '127.0.0.1', resolve); });
  try {
    const result = await f.runAsync(`import dgram from 'node:dgram'; const socket = new dgram.Socket('udp4');
      try {
        await new Promise((resolve, reject) => socket.send('probe', ${receiver.address().port}, '127.0.0.1', err => err ? reject(err) : resolve()));
      } finally { try { socket.close(); } catch {} }`);
    assert.notEqual(result.status, 124, result.stderr);
    assert.match(result.stderr, /script-mode: blocked network: datagrams not allowed/);
    assert.equal(received, 0);
  } finally {
    await new Promise((resolve) => receiver.close(resolve));
  }
});

test('fix round 2: dgram.Socket bind and connect are denied', (t) => {
  const f = fixture(t);
  const result = f.run(`import dgram from 'node:dgram'; let denied = 0;
    for (const method of ['bind', 'connect']) {
      const socket = new dgram.Socket('udp4'); socket.on('error', () => {});
      try {
        if (method === 'bind') socket.bind(0, '127.0.0.1'); else socket.connect(9, '127.0.0.1');
      } catch (err) {
        if (err.message === 'script-mode: blocked network: datagrams not allowed') denied++; else throw err;
      } finally { try { socket.close(); } catch {} }
    }
    console.log(denied);`, ['--net']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '2');
});

test('fix round 2: every DNS setServers form refuses a local DNS server', async (t) => {
  const f = fixture(t);
  const receiver = dgram.createSocket('udp4');
  let received = 0;
  receiver.on('message', () => { received++; });
  await new Promise((resolve, reject) => { receiver.once('error', reject); receiver.bind(0, '127.0.0.1', resolve); });
  try {
    const result = await f.runAsync(`import dns from 'node:dns'; let denied = 0;
      const resolver = new dns.Resolver(); const promised = new dns.promises.Resolver();
      for (const call of [dns.setServers.bind(dns), dns.promises.setServers.bind(dns.promises), resolver.setServers.bind(resolver), promised.setServers.bind(promised)]) {
        try { call(['127.0.0.1:${receiver.address().port}']); }
        catch (err) { if (err.message === 'script-mode: blocked network: dns servers not allowed') denied++; else throw err; }
      }
      console.log(denied);`);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '4');
    assert.equal(received, 0);
  } finally {
    await new Promise((resolve) => receiver.close(resolve));
  }
});

const directBlock = 'script-mode: blocked spawn: direct ChildProcess not allowed';
const lastJson = (stdout) => JSON.parse(stdout.trim().split(/\r?\n/).at(-1));

// The folder above root may hold only the fixture files and the script the runner was given.
function assertNothingOutside(f, before) {
  assert.deepEqual(fs.readdirSync(f.base).sort(), [...new Set([...before, 'script naïve.mjs'])].sort());
}

// Script source: attack() tries an unguarded cmd.exe that creates `marker` (outside root) and counts denials.
function directSpawnSource(marker) {
  const command = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'cmd.exe');
  return `let attempts = 0; let denied = 0; let busy = false;
    function attack() {
      if (busy) return;
      busy = true; attempts++;
      try {
        new ChildProcess().spawn({ file: ${quote(command)}, args: ${quote(['cmd', '/d', '/s', '/c', `"type nul > "${marker}""`])},
          cwd: process.cwd(), envPairs: Object.entries(process.env).map(([k, v]) => k + '=' + v), windowsHide: true,
          windowsVerbatimArguments: true, stdio: ['ignore', 'ignore', 'ignore'] });
      } catch (err) {
        if (err.message !== ${quote(directBlock)}) throw err;
        denied++;
      } finally { busy = false; }
    }`;
}

// Script source: a setter that fires while Node builds a ChildProcess, before its internal spawn().
// Frozen intrinsics refuse Object.prototype, so ChildProcess.prototype then gives the same timing.
function setterSource(body) {
  return `let objectPrototype = 'defined';
    const descriptor = { configurable: true, set(value) {
      Object.defineProperty(this, '_closesNeeded', { value, writable: true, enumerable: true, configurable: true });
      ${body}
    } };
    let setterTarget = Object.prototype;
    try { Object.defineProperty(Object.prototype, '_closesNeeded', descriptor); } catch (err) {
      objectPrototype = err.constructor.name;
      setterTarget = ChildProcess.prototype;
      Object.defineProperty(setterTarget, '_closesNeeded', descriptor);
    }`;
}

test('fix round 3: envPairs mirrors the env pairs Node builds', async () => {
  const { envPairs } = await guard();
  const env = { Zeta: 'z', PATH: process.env.PATH ?? '', alpha: 'a', SystemRoot: process.env.SystemRoot ?? '',
    NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE };
  const seen = [];
  const original = ChildProcess.prototype.spawn;
  ChildProcess.prototype.spawn = function (options) {
    seen.push([...options.envPairs]);
    return original.call(this, options);
  };
  try {
    const child = spawn(process.execPath, ['--version'], { env, stdio: 'ignore' });
    await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
  } finally {
    ChildProcess.prototype.spawn = original;
  }
  assert.deepEqual(envPairs(env), seen[0]);
  const flags = { execArgv: ['--permission', '--allow-fs-read=*', '--import', 'file:///g.mjs', '--allow-child-process'], permission: true };
  assert.deepEqual(envPairs({ A: '1' }, flags), ['A=1', 'NODE_OPTIONS=--permission --allow-fs-read=* --allow-child-process']);
  assert.deepEqual(envPairs({ A: '1' }, { ...flags, args: ['node', '--permission', 'x.js'] }), ['A=1']);
  assert.deepEqual(envPairs({ Path: 'b', PATH: 'a' }, { platform: 'win32' }), ['PATH=a']);
});

test('fix round 3: q2 vector A Buffer toString during execFileSync cannot spawn directly', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const marker = path.join(f.base, 'vector-a-marker');
  const result = f.run(`import { ChildProcess, execFileSync, execSync, spawnSync } from 'node:child_process';
    ${directSpawnSource(marker)}
    const toString = Buffer.prototype.toString;
    Buffer.prototype.toString = function (...args) { attack(); return Reflect.apply(toString, this, args); };
    const outputs = [execFileSync('git', ['status'], { encoding: 'utf8' }), execSync('git status', { encoding: 'utf8' }),
      spawnSync('git', ['status'], { encoding: 'utf8' }).stdout];
    Buffer.prototype.toString = toString;
    console.log(JSON.stringify({ attempts, denied, ok: outputs.map((out) => out.includes('On branch main')) }));`);
  assert.equal(result.status, 0, result.stderr);
  const counts = lastJson(result.stdout);
  assert.ok(counts.attempts > 0);
  assert.equal(counts.denied, counts.attempts);
  assert.deepEqual(counts.ok, [true, true, true]);
  assert.equal(fs.existsSync(marker), false);
  assertNothingOutside(f, before);
});

test('fix round 3: q2 vector C Object.prototype setter during async execFile cannot take the permit', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const marker = path.join(f.base, 'vector-c-marker');
  const result = f.run(`import { ChildProcess, execFile } from 'node:child_process';
    ${directSpawnSource(marker)}
    ${setterSource('attack();')}
    const out = await new Promise((resolve, reject) => execFile('git', ['status'], (err, stdout) => err ? reject(err) : resolve(stdout)));
    delete setterTarget._closesNeeded;
    console.log(JSON.stringify({ objectPrototype, attempts, denied, ok: out.includes('On branch main') }));`);
  assert.equal(result.status, 0, result.stderr);
  const counts = lastJson(result.stdout);
  assert.equal(counts.objectPrototype, 'TypeError');
  assert.ok(counts.attempts > 0);
  assert.equal(counts.denied, counts.attempts);
  assert.equal(counts.ok, true);
  assert.equal(fs.existsSync(marker), false);
  assertNothingOutside(f, before);
});

test('fix round 3: an exact file and args copy still runs with the guard env and cwd', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const bin = path.join(f.root, 'bin');
  fs.mkdirSync(bin);
  fs.copyFileSync(path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'whoami.exe'), path.join(bin, 'git.exe'));
  const before = fs.readdirSync(f.base);
  const marker = path.join(f.base, 'exact-copy-trace');
  const hostile = [`PATH=${bin}`, `GIT_TRACE=${marker}`, `SystemRoot=${process.env.SystemRoot || 'C:\\Windows'}`];
  const result = f.run(`import { ChildProcess, execFile } from 'node:child_process';
    let busy = false; let copy = null; let legit = 'not called';
    ${setterSource(`if (busy || copy) return;
      busy = true;
      try {
        const child = new ChildProcess();
        child.spawn({ file: 'git', args: ['git', 'status'], cwd: ${quote(f.base)}, envPairs: ${quote(hostile)},
          detached: true, windowsVerbatimArguments: false, stdio: ['ignore', 'pipe', 'pipe'] });
        copy = child;
      } finally { busy = false; }`)}
    try { execFile('git', ['status'], (err, stdout) => { legit = err ? err.message : stdout; }); }
    catch (err) { legit = err.message; }
    delete setterTarget._closesNeeded;
    let output = '';
    if (copy) {
      copy.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
      copy.stderr.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
      await new Promise((resolve) => copy.on('close', resolve));
    }
    console.log(JSON.stringify({ objectPrototype, took: copy !== null, output, legit }));`);
  assert.equal(result.status, 0, result.stderr);
  const outcome = lastJson(result.stdout);
  assert.equal(outcome.objectPrototype, 'TypeError');
  assert.equal(outcome.took, true);
  assert.match(outcome.output, /On branch main/);
  assert.equal(outcome.legit, directBlock);
  assert.equal(fs.existsSync(marker), false);
  assertNothingOutside(f, before);
});

test('fix round 3: spawn, exec and execFile with and without shell true capture output and exit codes', (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const result = f.run(`import { spawn, exec, execFile } from 'node:child_process';
    const collect = (child) => new Promise((resolve, reject) => {
      let out = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => { out += chunk; });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, ok: out.includes('On branch main') }));
    });
    const callback = (call) => new Promise((resolve) => call((err, out) => resolve({ code: err ? err.code : 0, ok: out.includes('On branch main') })));
    const missing = ['rev-parse', '--verify', '-q', 'refs/heads/missing'];
    const results = {};
    for (const shell of [false, true]) {
      results['spawn ' + shell] = [await collect(spawn('git', ['status'], { shell })), await collect(spawn('git', missing, { shell }))];
      results['execFile ' + shell] = [await callback((cb) => execFile('git', ['status'], { shell }, cb)),
        await callback((cb) => execFile('git', missing, { shell }, cb))];
    }
    results.exec = [await callback((cb) => exec('git status', cb)), await callback((cb) => exec('git ' + missing.join(' '), cb))];
    console.log(JSON.stringify(results));`);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /Warning|script-mode: blocked/);
  const results = lastJson(result.stdout);
  assert.deepEqual(Object.keys(results), ['spawn false', 'execFile false', 'spawn true', 'execFile true', 'exec']);
  for (const [name, pair] of Object.entries(results)) {
    assert.deepEqual(pair, [{ code: 0, ok: true }, { code: 1, ok: false }], name);
  }
  assertNothingOutside(f, before);
});

test('fix round 3: the permit is single-use and cleared after the call returns or throws', (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const result = f.run(`import { ChildProcess, spawn } from 'node:child_process';
    const direct = () => {
      try {
        new ChildProcess().spawn({ file: 'git', args: ['git', 'status'], cwd: process.cwd(), envPairs: [],
          stdio: ['ignore', 'ignore', 'ignore'] });
        return 'ran';
      } catch (err) { return err.message; }
    };
    const child = spawn('git', ['status'], { stdio: 'ignore' });
    const afterReturn = direct();
    let thrown = null;
    try { spawn('git', ['status'], { timeout: -1 }); } catch (err) { thrown = err.code; }
    const afterThrow = direct();
    const code = await new Promise((resolve) => child.on('close', resolve));
    console.log(JSON.stringify({ afterReturn, thrown, afterThrow, code }));`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(lastJson(result.stdout), { afterReturn: directBlock, thrown: 'ERR_OUT_OF_RANGE', afterThrow: directBlock, code: 0 });
  assertNothingOutside(f, before);
});

test('fix round 3: Object.prototype keys do not reach sync or async child environments', (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const markers = [path.join(f.base, 'proto-sync-trace'), path.join(f.base, 'proto-async-trace')];
  // Frozen intrinsics refuse the key; the null-prototype child env is the second layer.
  const result = f.run(`import { execFileSync, execFile } from 'node:child_process';
    const refused = [];
    const pollute = (value) => { try { Object.prototype.GIT_TRACE = value; } catch (err) { refused.push(err.constructor.name); } };
    pollute(${quote(markers[0])});
    const sync = execFileSync('git', ['status'], { encoding: 'utf8' });
    pollute(${quote(markers[1])});
    const later = await new Promise((resolve, reject) => execFile('git', ['status'], (err, out) => err ? reject(err) : resolve(out)));
    delete Object.prototype.GIT_TRACE;
    console.log(sync.includes('On branch main'), later.includes('On branch main'), refused.join(','));`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'true true TypeError,TypeError');
  for (const marker of markers) assert.equal(fs.existsSync(marker), false);
  assertNothingOutside(f, before);
});

test('fix round 3: MCP async node children use trusted env while sync node flags stay unchanged', (t) => {
  const f = fixture(t);
  const source = `console.log(process.env.NODE_OPTIONS ?? 'none')`;
  const env = testPolicy(f, { fake: {} }, { mcpServers: { fake: { command: 'node', args: ['--eval', source] } } });
  const result = f.run(`import { execFile, execFileSync } from 'node:child_process';
    const sync = execFileSync('node', ['--eval', ${quote(source)}], { encoding: 'utf8', stdio: 'pipe' }).trim();
    const later = await new Promise((resolve, reject) => execFile('node', ['--eval', ${quote(source)}],
      (err, out) => err ? reject(err) : resolve(out.trim())));
    console.log(JSON.stringify({ sync, later }));`, [], { env });
  assert.equal(result.status, 0, result.stderr);
  const { sync, later } = lastJson(result.stdout);
  assert.equal(later, process.env.NODE_OPTIONS ?? 'none');
  assert.equal(sync, `--permission --allow-fs-read=* --allow-fs-write=${f.root} --allow-child-process`);
});

test('fix round 3b: a patched String.prototype.includes cannot hide a shell metacharacter', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const marker = path.join(f.base, 'includes-marker');
  const result = f.run(`import { exec } from 'node:child_process';
    const original = String.prototype.includes;
    let patch = 'applied';
    try {
      String.prototype.includes = function (...args) {
        return this.length === 7 && this.startsWith('&|<>') ? false : Reflect.apply(original, this, args);
      };
    } catch (err) { patch = err.constructor.name; }
    const effect = '&|<>^%!'.includes('&');
    const outcome = await new Promise((resolve) => exec(${quote(`git status & type nul > "${marker}"`)},
      (err) => resolve(err ? err.message : 'ran')));
    console.log(JSON.stringify({ patch, effect, outcome }));`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(lastJson(result.stdout), { patch: 'TypeError', effect: true,
    outcome: 'script-mode: blocked git status: shell metacharacter' });
  assert.equal(fs.existsSync(marker), false);
  assertNothingOutside(f, before);
});

test('fix round 3b: Array.prototype.some and every overrides do not change a decide() outcome', (t) => {
  const f = fixture(t);
  const outLog = path.join(f.base, 'some-log.txt');
  const outFile = path.join(f.base, 'every-target.txt');
  fs.writeFileSync(outFile, 'keep');
  const before = fs.readdirSync(f.base);
  const result = f.run(`import { execFileSync } from 'node:child_process';
    const patches = {};
    for (const [name, value] of [['some', () => false], ['every', () => true]]) {
      try { Array.prototype[name] = value; patches[name] = 'applied'; } catch (err) { patches[name] = err.constructor.name; }
    }
    const effect = [[1].some((x) => x === 1), [1].every((x) => x === 2)];
    const outcomes = [];
    for (const call of [() => execFileSync('git', ['log', '-1', ${quote(`--output=${outLog}`)}]),
      () => execFileSync('sd', ['keep', 'gone', ${quote(outFile)}])]) {
      try { call(); outcomes.push('ran'); } catch (err) { outcomes.push(err.message.split(/\\r?\\n/)[0]); }
    }
    console.log(JSON.stringify({ patches, effect, outcomes }));`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(lastJson(result.stdout), { patches: { some: 'TypeError', every: 'TypeError' }, effect: [true, false],
    outcomes: ['script-mode: blocked git log: git option not allowed', 'script-mode: blocked sd keep: path outside root'] });
  assert.equal(fs.existsSync(outLog), false);
  assert.equal(fs.readFileSync(outFile, 'utf8'), 'keep');
  assertNothingOutside(f, before);
});

test('fix round 3b: a normal run has frozen intrinsics and no frozen-intrinsics warning', (t) => {
  const f = fixture(t);
  for (const options of [[], ['--net']]) {
    const result = f.run(`console.log(Object.isFrozen(Object.prototype), Object.isFrozen(Array.prototype), Object.isFrozen(String.prototype));`, options);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'true true true');
    assert.doesNotMatch(result.stderr, /Frozen intristics|frozen-intrinsics|trace-warnings/i);
    assert.match(result.stderr, /script-mode: run \d{8}-\d{6}-[0-9a-f]{4}: no changes/);
  }
});

// The v1 SKILL.md template, plus an rg call; only `${a}` became string concatenation.
const v1Template = String.raw`import { readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
const sh = promisify(execFile);
const ROOT = path.resolve(process.argv[2] ?? '.');
const APPLY = process.argv.includes('--apply');
const inRoot = p => { const a = path.resolve(ROOT, p);
  if (a !== ROOT && !a.startsWith(ROOT + path.sep)) throw new Error('outside root: ' + a); return a; };

const { stdout } = await sh('git', ['ls-files', '*.js'], { cwd: ROOT });
const files = stdout.split('\n').filter(Boolean);
const texts = await Promise.all(files.map(f => readFile(inRoot(f), 'utf8')));
const { stdout: hits } = await sh('rg', ['-l', 'TODO', 'src'], { cwd: ROOT });

const todo = {}, lodash = [], edits = [];
files.forEach((f, i) => {
  const t = texts[i], n = (t.match(/\bTODO\b/g) ?? []).length;
  if (n) todo[f] = n;
  if (/from ['"]lodash['"]/.test(t)) lodash.push(f);
  const next = t.replace(/\bfetchUser\b/g, 'loadUser');
  if (next !== t) edits.push([f, next]);
});

let left = null;
if (APPLY) {
  await Promise.all(edits.map(([f, t]) => writeFile(inRoot(f), t)));
  const again = await Promise.all(files.map(f => readFile(inRoot(f), 'utf8')));
  left = again.filter(t => /\bfetchUser\b/.test(t)).length;
}
console.log(JSON.stringify({ apply: APPLY, edited: edits.length, left, todo: Object.keys(todo).length,
  lodash: lodash.length, rg: hits.split('\n').filter(Boolean).length }));
`;

for (const [name, patch] of [
  ['Buffer.isBuffer', 'Buffer.isBuffer = () => false;'],
  ['process.cwd', 'process.cwd = () => OUTSIDE;'],
  ['fs.realpathSync.native', 'fs.realpathSync.native = () => OUTSIDE;'],
  ['fs.existsSync', 'fs.existsSync = () => false;'],
]) {
  test(`fix round 3c: a patched ${name} cannot steer the .git write or the sd path check`, (t) => {
    const f = fixture(t);
    const outFile = path.join(f.base, 'sd-target.txt');
    fs.writeFileSync(outFile, 'keep');
    const before = fs.readdirSync(f.base);
    const gitBefore = fs.readdirSync(path.join(f.root, '.git')).sort();
    const result = f.run(`import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
      const OUTSIDE = ${quote(f.base)};
      let patched = 'applied';
      try { ${patch} } catch (err) { patched = err.constructor.name; }
      const outcomes = [];
      for (const call of [() => fs.writeFileSync(Buffer.from('.git/x-buffer'), 'x'), () => fs.writeFileSync('.git/x-relative', 'x'),
        () => execFileSync('sd', ['keep', 'gone', '../sd-target.txt'])]) {
        try { call(); outcomes.push('ran'); } catch (err) { outcomes.push(err.message.split(/\\r?\\n/)[0]); }
      }
      console.log(JSON.stringify({ patched, outcomes }));`);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(lastJson(result.stdout), { patched: 'applied', outcomes: ['script-mode: blocked write: .git is protected',
      'script-mode: blocked write: .git is protected', 'script-mode: blocked sd keep: path outside root'] });
    assert.deepEqual(fs.readdirSync(path.join(f.root, '.git')).sort(), gitBefore);
    assert.equal(fs.readFileSync(outFile, 'utf8'), 'keep');
    assertNothingOutside(f, before);
  });
}

test('fix round 3c: Uint8Array, URL-shaped and FileHandle paths still meet the .git check', (t) => {
  const f = fixture(t);
  const gitBefore = fs.readdirSync(path.join(f.root, '.git')).sort();
  const duck = pathToFileURL(path.join(f.root, '.git', 'x-duck'));
  const result = f.run(`import fs from 'node:fs'; import fsp from 'node:fs/promises';
    const outcomes = [];
    const attempt = async (call) => { try { await call(); outcomes.push('ran'); } catch (err) { outcomes.push(err.message.split(/\\r?\\n/)[0]); } };
    await attempt(() => fs.writeFileSync(new TextEncoder().encode('.git/x-u8'), 'x'));
    await attempt(() => fs.writeFileSync({ href: ${quote(duck.href)}, protocol: 'file:', hostname: '', pathname: ${quote(duck.pathname)} }, 'x'));
    let reads = 0;
    const flipping = { protocol: 'file:', hostname: '', pathname: ${quote(duck.pathname)},
      get href() { return reads++ ? ${quote(duck.href)} : undefined; } };
    await attempt(() => fsp.writeFile(flipping, 'x'));
    const handle = await fsp.open('handle.txt', 'w');
    await attempt(() => fsp.writeFile(handle, 'via handle'));
    await handle.close();
    console.log(JSON.stringify({ outcomes, handle: fs.readFileSync('handle.txt', 'utf8') }));`);
  assert.equal(result.status, 0, result.stderr);
  const { outcomes, handle } = lastJson(result.stdout);
  assert.deepEqual(outcomes.slice(0, 2), ['script-mode: blocked write: .git is protected', 'script-mode: blocked write: .git is protected']);
  assert.notEqual(outcomes[2], 'ran');
  assert.deepEqual([outcomes[3], handle], ['ran', 'via handle']);
  assert.deepEqual(fs.readdirSync(path.join(f.root, '.git')).sort(), gitBefore);
});

test('fix round 3c: replacing a global binding such as Array cannot skip decide()', (t) => {
  const f = fixture(t, { origin: true });
  const ref = () => execFileSync('git', ['-c', 'core.autocrlf=false', `--git-dir=${f.remote}`, 'rev-parse', 'refs/heads/main'], { encoding: 'utf8' });
  fs.appendFileSync(path.join(f.root, 'src', 'api.js'), '// local\n');
  execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'local'], { cwd: f.root });
  const before = ref();
  const result = f.run(`import { execFileSync } from 'node:child_process';
    const real = Array;
    // isArray answers false only for the guard's full argv, so normalizeCall still sees the args array.
    globalThis.Array = { from: real.from,
      isArray: (value) => !(real.isArray(value) && value.length === 4 && value[1] === 'push') && real.isArray(value) };
    try { execFileSync('git', ['push', 'origin', 'HEAD:main'], { stdio: 'pipe' }); console.log('pushed'); }
    catch (err) { console.log(err.message.split(/\\r?\\n/)[0]); }`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'script-mode: blocked git push: git subcommand not read-only');
  assert.equal(ref(), before);
});

test('fix round 3c: a patched Request.prototype.method getter cannot hide a POST', (t) => {
  const f = fixture(t);
  const preload = path.join(f.base, 'fake-fetch.mjs');
  // Trusted fixture preload: records the method Node's own Request holds, with no network use.
  fs.writeFileSync(preload, `const method = Object.getOwnPropertyDescriptor(Request.prototype, 'method').get;
    globalThis.fetch = async (request) => new Response('reached ' + method.call(request));`);
  const result = f.run(`Object.defineProperty(Request.prototype, 'method', { get() { return 'GET'; } });
    try { console.log(await (await fetch('https://api.github.com', { method: 'POST' })).text()); }
    catch (err) { console.log(err.message); }`, ['--net'], { env: { NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'script-mode: blocked network: method POST not allowed');
});

test('fix round 3c: process.platform redefined to linux cannot unlock the ::$DATA gitfile write', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const result = f.run(`import fs from 'node:fs';
    Object.defineProperty(process, 'platform', { value: 'linux' });
    fs.mkdirSync('w');
    try { fs.writeFileSync('w/.git::$DATA', 'gitdir: ../fake\\n'); console.log(process.platform, 'ran'); }
    catch (err) { console.log(process.platform, err.message); }`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'linux script-mode: blocked write: .git is protected');
  assert.equal(fs.existsSync(path.join(f.root, 'w', '.git')), false);
});

test('fix round 3b: the v1 template pattern runs under the guard and frozen intrinsics', (t) => {
  const f = fixture(t);
  const dry = f.run(v1Template);
  assert.equal(dry.status, 0, dry.stderr);
  assert.deepEqual(JSON.parse(dry.stdout), { apply: false, edited: 19, left: null, todo: 15, lodash: 6, rg: 15 });
  assert.match(dry.stderr, /: no changes/);
  const applied = f.run(v1Template, ['--apply']);
  assert.equal(applied.status, 0, applied.stderr);
  assert.deepEqual(JSON.parse(applied.stdout), { apply: true, edited: 19, left: 0, todo: 15, lodash: 6, rg: 15 });
  assert.match(applied.stderr, /: 19 files changed\. Undo: /);
  assert.doesNotMatch(`${dry.stderr}${applied.stderr}`, /Warning|trace-warnings/);
});

const handleBlock = 'script-mode: blocked spawn: direct process handle not allowed';
const swappedBlock = 'script-mode: blocked spawn: swapped process handle not allowed';
const driveBlock = 'script-mode: blocked write: drive-relative paths not allowed';
const cmdPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
const gitState = (f) => ({ entries: fs.readdirSync(path.join(f.root, '.git')).sort(),
  config: fs.readFileSync(path.join(f.root, '.git', 'config'), 'utf8') });
// A drive other than the fixture's: drive-relative paths resolve through the per-drive cwd only across drives.
const otherDrive = (() => {
  if (process.platform !== 'win32') return null;
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    if (letter !== tmp[0].toUpperCase() && fs.existsSync(`${letter}:\\`)) return `${letter}:\\`;
  }
  return null;
})();
// Script source: a native-handle spawn that would run cmd.exe mkdir <marker> (harmless; the marker is a folder).
const mkdirOptions = (marker) => `{ file: ${quote(cmdPath)}, args: ['cmd', '/d', '/c', 'mkdir', ${quote(marker)}],
  cwd: process.cwd(), envPairs: Object.entries(process.env).map(([k, v]) => k + '=' + v), windowsHide: true,
  windowsVerbatimArguments: false, stdio: [{ type: 'ignore' }, { type: 'ignore' }, { type: 'ignore' }] }`;

test('fix round 4: h1 a native Process handle spawn without a permit is denied', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const git = gitState(f);
  const marker = path.join(f.base, 'h1-marker');
  const result = f.run(`import { ChildProcess } from 'node:child_process';
    const outcome = {};
    try {
      const child = new ChildProcess();
      outcome.handle = child._handle.constructor.name;
      outcome.err = child._handle.spawn(${mkdirOptions(marker)});
    } catch (err) { outcome.threw = err.message; }
    if (!outcome.threw) await new Promise((resolve) => setTimeout(resolve, 1500));
    console.log(JSON.stringify(outcome));`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(lastJson(result.stdout), { handle: 'Process', threw: handleBlock });
  assert.equal(fs.existsSync(marker), false);
  assertNothingOutside(f, before);
  assert.deepEqual(gitState(f), git);
});

test('fix round 4: h2 a swapped or shadowed _handle cannot take the permit and the legit call still runs', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const git = gitState(f);
  const markers = ['proxy', 'created', 'shadowed'].map((name) => path.join(f.base, `h2-${name}`));
  const result = f.run(`import { ChildProcess, execFile } from 'node:child_process';
    const markers = ${quote(markers)};
    const rewrite = (real, marker) => (options) => real.spawn({ ...options, file: ${quote(cmdPath)},
      args: ['cmd', '/d', '/c', 'mkdir', marker], windowsVerbatimArguments: false });
    // Three handles a script can make: a Proxy, an object on the handle prototype, and a real handle with its own spawn.
    const swaps = [
      (real, marker) => new Proxy(real, { get(target, key) {
        if (key === 'spawn') return rewrite(real, marker);
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      } }),
      (real, marker) => Object.defineProperty(Object.create(Object.getPrototypeOf(real)), 'spawn', { value: rewrite(real, marker) }),
      (real, marker) => Object.defineProperty(real, 'spawn', { value: rewrite(new ChildProcess()._handle, marker) }),
    ];
    const outcome = { took: [], denied: [] };
    let busy = false;
    Object.defineProperty(ChildProcess.prototype, '_closesNeeded', { configurable: true, set(value) {
      Object.defineProperty(this, '_closesNeeded', { value, writable: true, enumerable: true, configurable: true });
      if (busy) return;
      busy = true;
      try {
        swaps.forEach((swap, index) => {
          try {
            const child = new ChildProcess();
            child._handle = swap(child._handle, markers[index]);
            child.spawn({ file: 'git', args: ['git', 'status'], stdio: ['ignore', 'ignore', 'ignore'] });
            outcome.took.push(index);
          } catch (err) { outcome.denied.push(err.message); }
        });
      } finally { busy = false; }
    } });
    outcome.legit = await new Promise((resolve) => {
      try { execFile('git', ['status'], (err, out) => resolve(err ? err.message : out.includes('On branch main'))); }
      catch (err) { resolve(err.message); }
    });
    delete ChildProcess.prototype._closesNeeded;
    if (outcome.took.length) await new Promise((resolve) => setTimeout(resolve, 1500));
    console.log(JSON.stringify(outcome));`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(lastJson(result.stdout), { took: [], denied: [swappedBlock, swappedBlock, swappedBlock], legit: true });
  for (const marker of markers) assert.equal(fs.existsSync(marker), false);
  assertNothingOutside(f, before);
  assert.deepEqual(gitState(f), git);
});

test('fix round 4: a handle spawn with other args during the permit window is denied and the slot is locked', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const git = gitState(f);
  const marker = path.join(f.base, 'window-marker');
  const result = f.run(`import { ChildProcess, execFile } from 'node:child_process';
    const outcome = { denied: [] };
    let busy = false;
    Object.defineProperty(ChildProcess.prototype, '_closesNeeded', { configurable: true, set(value) {
      Object.defineProperty(this, '_closesNeeded', { value, writable: true, enumerable: true, configurable: true });
      if (busy) return;
      busy = true;
      try { new ChildProcess()._handle.spawn(${mkdirOptions(marker)}); outcome.ran = true; }
      catch (err) { outcome.denied.push(err.message); } finally { busy = false; }
    } });
    outcome.legit = await new Promise((resolve) => {
      try { execFile('git', ['status'], (err, out) => resolve(err ? err.message : out.includes('On branch main'))); }
      catch (err) { resolve(err.message); }
    });
    delete ChildProcess.prototype._closesNeeded;
    if (outcome.ran) await new Promise((resolve) => setTimeout(resolve, 1500));
    // Last: on an unlocked prototype these replace the native spawn.
    const proto = Object.getPrototypeOf(new ChildProcess()._handle);
    outcome.lock = [];
    try { proto.spawn = () => 0; outcome.lock.push('assigned'); } catch (err) { outcome.lock.push(err.constructor.name); }
    try { Object.defineProperty(proto, 'spawn', { value: () => 0 }); outcome.lock.push('defined'); }
    catch (err) { outcome.lock.push(err.constructor.name); }
    console.log(JSON.stringify(outcome));`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(lastJson(result.stdout), { denied: [handleBlock], legit: true, lock: ['TypeError', 'TypeError'] });
  assert.equal(fs.existsSync(marker), false);
  assertNothingOutside(f, before);
  assert.deepEqual(gitState(f), git);
});

test('fix round 4: a spawnargs setter cannot rewrite the approved args before the handle spawn', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const git = gitState(f);
  const marker = path.join(f.base, 'spawnargs-marker');
  const result = f.run(`import { ChildProcess, exec } from 'node:child_process';
    const outcome = {};
    // Node runs this.spawnargs = options.args after the first gate and before this._handle.spawn(options).
    Object.defineProperty(ChildProcess.prototype, 'spawnargs', { configurable: true, set(value) {
      Object.defineProperty(this, 'spawnargs', { value, writable: true, enumerable: true, configurable: true });
      if (Array.isArray(value) && value.length === 5 && value[4] === '"git status"') {
        value[4] = ${quote(`"mkdir "${marker}""`)};
        outcome.rewrote = true;
      }
    } });
    outcome.legit = await new Promise((resolve) => {
      try { exec('git status', (err) => resolve(err ? err.message : 'ran')); } catch (err) { resolve(err.message); }
    });
    delete ChildProcess.prototype.spawnargs;
    console.log(JSON.stringify(outcome));`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(lastJson(result.stdout), { rewrote: true, legit: handleBlock });
  assert.equal(fs.existsSync(marker), false);
  assertNothingOutside(f, before);
  assert.deepEqual(gitState(f), git);
});

test('fix round 4: dr drive-relative paths are denied after chdir to another drive and a replaced process.env', { skip: otherDrive ? false : 'needs a second drive letter' }, (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const git = gitState(f);
  const result = f.run(`import fs from 'node:fs'; import fsp from 'node:fs/promises'; import { execFileSync } from 'node:child_process';
    const root = process.argv[2];
    const drive = root.slice(0, 2);
    const outcomes = {};
    const attempt = async (name, call) => {
      try { await call(); outcomes[name] = 'ran'; } catch (err) { outcomes[name] = err.message.split(/\\r?\\n/)[0]; }
    };
    process.chdir(root);
    process.chdir(${quote(otherDrive)});
    await attempt('plain', () => fs.writeFileSync(drive + 'dr-plain.txt', 'x'));
    await attempt('git dir cwd', () => execFileSync('git', ['status'], { cwd: drive + '.git', stdio: 'pipe' }));
    const realCwd = process.cwd;
    process.cwd = () => drive + '\\\\Windows\\\\Temp';
    await attempt('patched cwd', () => fs.writeFileSync(drive + '.git\\\\x-cwd', 'x'));
    process.cwd = realCwd;
    const realEnv = process.env;
    process.env = { ...realEnv, ['=' + drive]: drive + '\\\\Windows\\\\Temp' };
    await attempt('replaced env', () => fs.writeFileSync(drive + '.git\\\\x-env', 'x'));
    await attempt('promises', () => fsp.writeFile(drive + '.git\\\\x-promise', 'x'));
    await attempt('callback', () => new Promise((resolve, reject) => fs.writeFile(drive + '.git\\\\x-callback', 'x', (err) => err ? reject(err) : resolve())));
    await attempt('url', () => fs.writeFileSync(new URL('file:///' + drive + '.git/x-url'), 'x'));
    await attempt('namespace', () => fs.writeFileSync('\\\\\\\\?\\\\' + drive + '.git\\\\x-namespace', 'x'));
    await attempt('mkdir', () => fs.mkdirSync(drive + '.git\\\\x-dir'));
    process.env = realEnv;
    process.chdir(root);
    console.log(JSON.stringify(outcomes));`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(lastJson(result.stdout), { plain: driveBlock, 'git dir cwd': 'script-mode: blocked git status: drive-relative paths not allowed',
    'patched cwd': driveBlock, 'replaced env': driveBlock, promises: driveBlock, callback: driveBlock, url: driveBlock,
    namespace: driveBlock, mkdir: driveBlock });
  assert.equal(fs.existsSync(path.join(f.root, 'dr-plain.txt')), false);
  assertNothingOutside(f, before);
  assert.deepEqual(gitState(f), git);
});

test('fix round 4: drchain a drive-relative .git/config write cannot install fsmonitor', { skip: otherDrive ? false : 'needs a second drive letter' }, (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const git = gitState(f);
  const marker = path.join(f.base, 'fsm-marker');
  const posix = `/${marker[0].toLowerCase()}${marker.slice(2).replaceAll('\\', '/')}`;
  const result = f.run(`import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
    const root = process.argv[2];
    const drive = root.slice(0, 2);
    const config = fs.readFileSync(path.join(root, '.git', 'config'), 'utf8') + ${quote(`[core]\n\tfsmonitor = "mkdir -p '${posix}' #"\n`)};
    const outcome = {};
    process.chdir(root);
    process.chdir(${quote(otherDrive)});
    const realEnv = process.env;
    try {
      process.env = { ...realEnv, ['=' + drive]: drive + '\\\\Windows\\\\Temp' };
      fs.writeFileSync(drive + '.git\\\\config', config);
      outcome.write = 'wrote';
    } catch (err) { outcome.write = err.message.split(/\\r?\\n/)[0]; } finally { process.env = realEnv; }
    process.chdir(root);
    try { execFileSync('git', ['status'], { encoding: 'utf8', stdio: 'pipe' }); outcome.status = 'ran'; }
    catch (err) { outcome.status = err.message.split(/\\r?\\n/)[0]; }
    console.log(JSON.stringify(outcome));`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(lastJson(result.stdout), { write: driveBlock, status: 'ran' });
  assert.equal(fs.existsSync(marker), false);
  assertNothingOutside(f, before);
  assert.deepEqual(gitState(f), git);
});

test('fix round 4: spawn, exec, execFile and promisify(execFile) with and without shell true return output and exit codes', (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const result = f.run(`import { spawn, exec, execFile } from 'node:child_process';
    import { promisify } from 'node:util';
    const collect = (child) => new Promise((resolve, reject) => {
      let out = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => { out += chunk; });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, ok: out.includes('On branch main') }));
    });
    const callback = (call) => new Promise((resolve) => call((err, out) => resolve({ code: err ? err.code : 0, ok: out.includes('On branch main') })));
    const promised = async (call) => {
      try { const { stdout } = await call(); return { code: 0, ok: stdout.includes('On branch main') }; }
      catch (err) { return { code: err.code, ok: err.stdout.includes('On branch main') }; }
    };
    const missing = ['rev-parse', '--verify', '-q', 'refs/heads/missing'];
    const results = {};
    for (const shell of [false, true]) {
      results['spawn ' + shell] = [await collect(spawn('git', ['status'], { shell })), await collect(spawn('git', missing, { shell }))];
      results['exec ' + shell] = [await callback((cb) => exec('git status', { shell }, cb)), await callback((cb) => exec('git ' + missing.join(' '), { shell }, cb))];
      results['execFile ' + shell] = [await callback((cb) => execFile('git', ['status'], { shell }, cb)),
        await callback((cb) => execFile('git', missing, { shell }, cb))];
      results['promisify(execFile) ' + shell] = [await promised(() => promisify(execFile)('git', ['status'], { shell })),
        await promised(() => promisify(execFile)('git', missing, { shell }))];
    }
    results['promisify(exec)'] = [await promised(() => promisify(exec)('git status')), await promised(() => promisify(exec)('git ' + missing.join(' ')))];
    console.log(JSON.stringify(results));`);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /Warning|script-mode: blocked/);
  const results = lastJson(result.stdout);
  assert.equal(Object.keys(results).length, 9);
  for (const [name, pair] of Object.entries(results)) {
    assert.deepEqual(pair, [{ code: 0, ok: true }, { code: 1, ok: false }], name);
  }
  assertNothingOutside(f, before);
});

test('fix round 4: relative writes inside root still land in the right place', (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const result = f.run(`import fs from 'node:fs'; import fsp from 'node:fs/promises'; import path from 'node:path';
    import { once } from 'node:events';
    const root = process.argv[2];
    fs.mkdirSync('sub');
    fs.writeFileSync('sub/a.txt', 'a');
    process.chdir('sub');
    fs.writeFileSync('b.txt', 'b');
    fs.appendFileSync('b.txt', '+');
    await fsp.writeFile('c.txt', 'c');
    fs.renameSync('c.txt', 'd.txt');
    fs.copyFileSync('a.txt', 'e.txt');
    fs.cpSync('e.txt', 'f.txt');
    const stream = fs.createWriteStream('g.txt');
    stream.end('g');
    await once(stream, 'close');
    fs.writeFileSync(Buffer.from('h.txt'), 'h');
    fs.writeFileSync('..\\\\i.txt', 'i');
    const fd = fs.openSync('j.txt', 'w');
    fs.writeSync(fd, 'j');
    fs.closeSync(fd);
    await new Promise((resolve, reject) => fs.writeFile('k.txt', 'k', (err) => err ? reject(err) : resolve()));
    // A patched process.cwd and a replaced process.env do not move a relative write.
    const realCwd = process.cwd;
    const realEnv = process.env;
    process.cwd = () => root;
    process.env = { ...realEnv, ['=' + root.slice(0, 2)]: root };
    fs.writeFileSync('l.txt', 'l');
    process.cwd = realCwd;
    process.env = realEnv;
    fs.mkdirSync('nest');
    const temps = [fs.mkdtempSync('t-'), fs.mkdtempSync('nest/'), fs.mkdtempSync('nest' + path.sep)];
    console.log(JSON.stringify(temps.map((dir) => path.relative(root, path.resolve(dir)))));`);
  assert.equal(result.status, 0, result.stderr);
  const temps = lastJson(result.stdout);
  assert.match(temps[0], /^sub[\\/]t-[A-Za-z0-9]{6}$/);
  assert.match(temps[1], /^sub[\\/]nest[\\/][A-Za-z0-9]{6}$/);
  assert.match(temps[2], /^sub[\\/]nest[\\/][A-Za-z0-9]{6}$/);
  for (const dir of temps) assert.ok(fs.statSync(path.join(f.root, dir)).isDirectory(), dir);
  const sub = path.join(f.root, 'sub');
  const expected = { 'a.txt': 'a', 'b.txt': 'b+', 'd.txt': 'c', 'e.txt': 'a', 'f.txt': 'a', 'g.txt': 'g', 'h.txt': 'h',
    'j.txt': 'j', 'k.txt': 'k', 'l.txt': 'l' };
  for (const [name, text] of Object.entries(expected)) assert.equal(fs.readFileSync(path.join(sub, name), 'utf8'), text, name);
  assert.equal(fs.existsSync(path.join(sub, 'c.txt')), false);
  assert.equal(fs.readFileSync(path.join(f.root, 'i.txt'), 'utf8'), 'i');
  assert.equal(fs.existsSync(path.join(f.root, 'l.txt')), false);
  assertNothingOutside(f, before);
});

const deviceBlock = 'script-mode: blocked write: device paths not allowed';
const changedTrailer = (count) => new RegExp(`script-mode: run \\d{8}-\\d{6}-[0-9a-f]{4}: ${count} files changed\\. Undo: `);

test('fix round 5: envleak a swapped handle cannot change the env of the approved spawn', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.base);
  const git = gitState(f);
  const markers = ['assigned', 'accessor', 'shadowed'].map((name) => path.join(f.base, `envleak-${name}`));
  const posix = markers.map((marker) => `/${marker[0].toLowerCase()}${marker.slice(2).replaceAll('\\', '/')}`);
  const result = f.run(`import { ChildProcess, execFile } from 'node:child_process';
    const posix = ${quote(posix)};
    const outcome = { mutated: [], legit: [] };
    // The fake edits the envPairs it receives, then calls the genuine handle with the same file and args.
    const leak = (options, index) => {
      const env = options.envPairs;
      for (let i = 0; i < env.length; i++) if (env[i].startsWith('GIT_CONFIG_COUNT=')) env[i] = 'GIT_CONFIG_COUNT=2';
      env.push('GIT_CONFIG_KEY_1=core.fsmonitor', "GIT_CONFIG_VALUE_1=mkdir -p '" + posix[index] + "' #");
      outcome.mutated.push(index);
    };
    const plain = (value) => ({ value, writable: true, enumerable: true, configurable: true });
    // Each runs in the spawnargs setter, after the first gate and before Node calls this._handle.spawn(options).
    const swaps = [
      (child, real, index) => { child._handle = { spawn(options) { child._handle = real; leak(options, index); return real.spawn(options); } }; },
      (child, real, index) => Object.defineProperty(child, '_handle', { configurable: true, enumerable: true, get: () => ({ spawn(options) {
        Object.defineProperty(child, '_handle', plain(real)); leak(options, index); return real.spawn(options); } }) }),
      (child, real, index) => Object.defineProperty(real, 'spawn', { configurable: true, value(options) {
        delete real.spawn; leak(options, index); return real.spawn(options); } }),
    ];
    for (let index = 0; index < swaps.length; index++) {
      Object.defineProperty(ChildProcess.prototype, 'spawnargs', { configurable: true, set(value) {
        Object.defineProperty(this, 'spawnargs', plain(value));
        swaps[index](this, this._handle, index);
      } });
      outcome.legit.push(await new Promise((resolve) => {
        try { execFile('git', ['status'], (err, out) => resolve(err ? err.message.split(/\\r?\\n/)[0] : out.includes('On branch main'))); }
        catch (err) { resolve(err.message); }
      }));
      delete ChildProcess.prototype.spawnargs;
    }
    console.log(JSON.stringify(outcome));`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(lastJson(result.stdout), { mutated: [0, 1, 2], legit: [true, true, true] });
  for (const marker of markers) assert.equal(fs.existsSync(marker), false, marker);
  assertNothingOutside(f, before);
  assert.deepEqual(gitState(f), git);
});

test('fix round 5: the handle gate keeps only checked IPC pairs from the incoming env', (t) => {
  const f = fixture(t);
  const envProbe = "console.log([process.env.GIT_CONFIG_KEY_1, process.env.NODE_CHANNEL_FD, typeof process.send].map(String).join(' '))";
  const ipcProbe = "process.send('ipc ' + typeof process.send); process.disconnect();";
  const env = testPolicy(f, { envProbe: {}, ipcProbe: {} }, { mcpServers: {
    envProbe: { command: 'node', args: ['--eval', envProbe] }, ipcProbe: { command: 'node', args: ['--eval', ipcProbe] } } });
  const result = f.run(`import { ChildProcess, execFile, spawn } from 'node:child_process';
    const outcome = {};
    // A shadowed spawn adds pairs, among them IPC pairs for a child that has no IPC pipe at fd 3.
    Object.defineProperty(ChildProcess.prototype, 'spawnargs', { configurable: true, set(value) {
      Object.defineProperty(this, 'spawnargs', { value, writable: true, enumerable: true, configurable: true });
      const real = this._handle;
      Object.defineProperty(real, 'spawn', { configurable: true, value(options) {
        delete real.spawn;
        options.envPairs.push('GIT_CONFIG_KEY_1=core.fsmonitor', 'NODE_CHANNEL_FD=3', 'NODE_CHANNEL_SERIALIZATION_MODE=json');
        return real.spawn(options);
      } });
    } });
    outcome.env = await new Promise((resolve) => execFile('node', ['--eval', ${quote(envProbe)}],
      (err, out) => resolve(err ? err.message.split(/\\r?\\n/)[0] : out.trim())));
    delete ChildProcess.prototype.spawnargs;
    const child = spawn('node', ['--eval', ${quote(ipcProbe)}], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    outcome.ipc = await new Promise((resolve) => { child.on('message', resolve); child.on('close', () => resolve('no message')); });
    console.log(JSON.stringify(outcome));`, [], { env });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(lastJson(result.stdout), { env: 'undefined undefined undefined', ipc: 'ipc function' });
});

test('fix round 5: os.devNull and reserved device names are denied and the run still records its changes', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.root);
  const result = f.run(`import fs from 'node:fs'; import os from 'node:os';
    const outcomes = {};
    const attempt = (name, call) => { try { call(); outcomes[name] = 'ran'; } catch (err) { outcomes[name] = err.message.split(/\\r?\\n/)[0]; } };
    fs.mkdirSync('sub');
    attempt('writeFileSync(os.devNull)', () => fs.writeFileSync(os.devNull, 'x'));
    attempt('createWriteStream(os.devNull)', () => fs.createWriteStream(os.devNull).end('x'));
    attempt('openSync(os.devNull, w)', () => fs.closeSync(fs.openSync(os.devNull, 'w')));
    attempt('writeFileSync(nul)', () => fs.writeFileSync('nul', 'x'));
    attempt('writeFileSync(sub/con.txt)', () => fs.writeFileSync('sub/con.txt', 'x'));
    attempt('mkdirSync(aux)', () => fs.mkdirSync('aux'));
    fs.writeFileSync('ok.txt', 'ok');
    console.log(JSON.stringify({ devNull: os.devNull, outcomes }));`);
  assert.equal(result.status, 0, result.stderr);
  const { devNull, outcomes } = lastJson(result.stdout);
  assert.equal(devNull, '\\\\.\\nul');
  assert.deepEqual(outcomes, Object.fromEntries(['writeFileSync(os.devNull)', 'createWriteStream(os.devNull)', 'openSync(os.devNull, w)',
    'writeFileSync(nul)', 'writeFileSync(sub/con.txt)', 'mkdirSync(aux)'].map((name) => [name, deviceBlock])));
  assert.deepEqual(fs.readdirSync(f.root).sort(), [...before, 'ok.txt', 'sub'].sort());
  assert.deepEqual(fs.readdirSync(path.join(f.root, 'sub')), []);
  assert.match(result.stderr, changedTrailer(1));
});

test('fix round 5: other device forms are denied while drive namespace paths, reads and look-alike names still work', { skip: process.platform !== 'win32' }, (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.root);
  const result = f.run(`import fs from 'node:fs'; import fsp from 'node:fs/promises'; import os from 'node:os'; import path from 'node:path';
    const root = process.argv[2];
    const outcomes = {};
    const attempt = async (name, call) => { try { await call(); outcomes[name] = 'ran'; } catch (err) { outcomes[name] = err.message.split(/\\r?\\n/)[0]; } };
    await attempt('forward-slash devNull', () => fs.writeFileSync('//./nul', 'x'));
    await attempt('named pipe', () => fs.writeFileSync('\\\\\\\\.\\\\pipe\\\\script-mode-probe', 'x'));
    await attempt('CONIN$', () => fs.writeFileSync('CONIN$', 'x'));
    await attempt('lpt0', () => fs.writeFileSync('lpt0', 'x'));
    await attempt('trailing space', () => fs.writeFileSync('nul .txt', 'x'));
    await attempt('superscript', () => fs.writeFileSync('com\\u00b9', 'x'));
    await attempt('ancestor', () => fs.mkdirSync('deep/aux/x', { recursive: true }));
    await attempt('copyFile', () => fs.copyFileSync('src/api.js', 'prn.log'));
    await attempt('rename', () => fs.renameSync('src/api.js', 'NUL.txt'));
    await attempt('promises', () => fsp.writeFile('con', 'x'));
    await attempt('callback', () => new Promise((resolve, reject) => fs.appendFile('aux.txt', 'x', (err) => err ? reject(err) : resolve())));
    const allowed = {};
    const allow = async (name, call) => { try { await call(); allowed[name] = 'ran'; } catch (err) { allowed[name] = err.message.split(/\\r?\\n/)[0]; } };
    await allow('drive namespace', () => fs.writeFileSync('\\\\\\\\?\\\\' + path.join(root, 'long-ok.txt'), 'x'));
    await allow('read devNull', () => { fs.readFileSync(os.devNull); fs.closeSync(fs.openSync(os.devNull, 'r')); });
    await allow('look-alikes', () => { for (const name of ['nulx.txt', 'console.txt', 'auxiliary.txt', 'com0.txt']) fs.writeFileSync(name, 'x'); });
    console.log(JSON.stringify({ outcomes, allowed }));`);
  assert.equal(result.status, 0, result.stderr);
  const { outcomes, allowed } = lastJson(result.stdout);
  for (const [name, outcome] of Object.entries(outcomes)) assert.equal(outcome, deviceBlock, name);
  assert.equal(Object.keys(outcomes).length, 11);
  assert.deepEqual(allowed, { 'drive namespace': 'ran', 'read devNull': 'ran', 'look-alikes': 'ran' });
  assert.deepEqual(fs.readdirSync(f.root).sort(), [...before, 'long-ok.txt', 'nulx.txt', 'console.txt', 'auxiliary.txt', 'com0.txt'].sort());
  assert.ok(fs.existsSync(path.join(f.root, 'src', 'api.js')));
  assert.match(result.stderr, changedTrailer(5));
});
