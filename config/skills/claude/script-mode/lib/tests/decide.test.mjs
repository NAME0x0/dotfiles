import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decide, splitCommand } from '../decide.mjs';

const tmp = fileURLToPath(new URL('./.tmp/', import.meta.url));
fs.mkdirSync(tmp, { recursive: true });
const fixture = fs.mkdtempSync(path.join(tmp, 'decide-'));
const root = path.join(fixture, 'My Work naïve');
const sibling = `${root}2`;
const home = path.join(fixture, 'home');
for (const folder of [root, sibling, home, path.join(root, 'src'), path.join(root, 'sub'), path.join(root, 'node_modules/.bin')]) {
  fs.mkdirSync(folder, { recursive: true });
}
fs.writeFileSync(path.join(root, 'x.js'), 'const x = 1;\n');
fs.writeFileSync(path.join(root, 'package.json'), '{"scripts":{"test":"node --test"}}\n');
fs.writeFileSync(path.join(root, 'node_modules/.bin/vitest'), '');
fs.writeFileSync(path.join(root, 'node_modules/.bin/jest.cmd'), '');
fs.writeFileSync(path.join(root, 'node_modules/outside-bin'), '');

const originalHome = process.env.SCRIPT_MODE_HOME;
const originalPolicy = process.env.SCRIPT_MODE_POLICY;
process.env.SCRIPT_MODE_HOME = home;
delete process.env.SCRIPT_MODE_POLICY;
after(() => {
  if (originalHome === undefined) delete process.env.SCRIPT_MODE_HOME;
  else process.env.SCRIPT_MODE_HOME = originalHome;
  if (originalPolicy === undefined) delete process.env.SCRIPT_MODE_POLICY;
  else process.env.SCRIPT_MODE_POLICY = originalPolicy;
  fs.rmSync(fixture, { recursive: true, force: true });
});

const { HOME, LIB, checkRoot, loadPolicy, newRunId } = await import('../config.mjs');
const policy = loadPolicy();
const ctx = { root, policy };

function assertDenied(result, rule, what) {
  assert.equal(typeof result.deny, 'string');
  assert.equal('ok' in result, false);
  assert.ok(result.deny.startsWith('script-mode: blocked '), result.deny);
  assert.ok(result.deny.endsWith(`: ${rule}`), result.deny);
  if (what !== undefined) assert.equal(result.deny, `script-mode: blocked ${what}: ${rule}`);
}

const rootCases = [
  ['C:\\', 'drive root'],
  ['C:/', 'drive root'],
  ['C:', 'drive root'],
  ['X:\\', 'drive root'],
  ['X:/', 'drive root'],
  ['X:', 'drive root'],
  [os.homedir(), 'user home'],
  [os.homedir().toUpperCase(), 'user home'],
  [`${os.homedir()}/`, 'user home'],
  ['C:/Users', 'ancestor of user home'],
  [path.dirname(os.homedir()).toUpperCase(), 'ancestor of user home'],
  [`${os.homedir()}/.claude`, null],
  ['C:/Windows', 'protected directory'],
  ['C:/Windows/x', 'protected directory'],
  ['c:/WINDOWS/x/y', 'protected directory'],
  ['C:/Program Files', 'protected directory'],
  ['C:/Program Files/x', 'protected directory'],
  ['C:/Program Files (x86)', 'protected directory'],
  ['C:/Program Files (x86)/x', 'protected directory'],
  [String.raw`\\?\C:\Windows`, 'protected directory'],
  [String.raw`\\.\C:\Windows`, 'protected directory'],
  [String.raw`\\?\C:\Program Files`, 'protected directory'],
  [String.raw`\\?\C:\Program Files (x86)`, 'protected directory'],
  [path.toNamespacedPath(os.homedir()), 'user home'],
  [root, null],
  [path.relative(process.cwd(), root), null],
  [path.join(root, 'src', '..'), null],
  [path.join(root, 'missing'), 'root must exist'],
  [path.join(root, 'x.js'), 'root must be a folder'],
];
for (const [input, rule] of rootCases) {
  test(`checkRoot: ${input}`, () => {
    if (rule) assertDenied(checkRoot(input), rule, 'root');
    else assert.deepEqual(checkRoot(input), { ok: true, root: path.resolve(input) });
  });
}

for (const [name, target, rule] of [
  ['project-alias', root, null],
  ['home-alias', os.homedir(), 'user home'],
  ['windows-alias', process.env.SystemRoot || 'C:/Windows', 'protected directory'],
]) {
  test(`checkRoot: junction ${name}`, () => {
    const link = path.join(fixture, name);
    try {
      fs.symlinkSync(target, link, 'junction');
      if (rule) assertDenied(checkRoot(link), rule, 'root');
      else assert.deepEqual(checkRoot(link), { ok: true, root: path.resolve(link) });
    } finally {
      // Remove the junction itself before the outer fixture cleanup recurses.
      try {
        fs.rmdirSync(link);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  });
}

test('checkRoot: protected folders come from environment', () => {
  const saved = {};
  try {
    for (const key of ['SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)']) {
      saved[key] = process.env[key];
      const folder = path.join(fixture, key);
      fs.mkdirSync(path.join(folder, 'child'), { recursive: true });
      process.env[key] = folder;
      assertDenied(checkRoot(folder), 'protected directory', 'root');
      assertDenied(checkRoot(path.join(folder, 'child')), 'protected directory', 'root');
    }
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('newRunId(new Date(2026,10,21,9,5,7))', () => {
  assert.match(newRunId(new Date(2026, 10, 21, 9, 5, 7)), /^20261121-090507-[0-9a-f]{4}$/);
});

test('HOME, LIB and loadPolicy defaults', () => {
  assert.equal(HOME, home);
  assert.equal(LIB, fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]$/, ''));
  assert.deepEqual(policy, JSON.parse(fs.readFileSync(path.join(LIB, 'policy.json'), 'utf8')));
  assert.deepEqual(policy.net.getHosts, ['mcp.context7.com', 'context7.com', 'api.github.com']);
  assert.equal(typeof policy.mcp.servers, 'object');
  assert.equal(typeof policy.mcp.extraServers, 'object');
});

test('loadPolicy(file) and SCRIPT_MODE_POLICY override', () => {
  const custom = path.join(fixture, 'custom-policy.json');
  const explicit = path.join(fixture, 'explicit-policy.json');
  fs.writeFileSync(custom, '{"git":{"allow":["status"]}}');
  fs.writeFileSync(explicit, '{"git":{"allow":["log"]}}');
  const original = process.env.SCRIPT_MODE_POLICY;
  process.env.SCRIPT_MODE_POLICY = custom;
  try {
    assert.deepEqual(loadPolicy(), { git: { allow: ['status'] } });
    assert.deepEqual(loadPolicy(explicit), { git: { allow: ['log'] } });
  } finally {
    if (original === undefined) delete process.env.SCRIPT_MODE_POLICY;
    else process.env.SCRIPT_MODE_POLICY = original;
  }
});

const allowed = [
  ['git', 'status'],
  ['git', 'log', '-5'],
  ['git', 'diff', '--stat'],
  ['git', 'show', 'HEAD'],
  ['git', 'ls-files'],
  ['git', 'ls-tree', 'HEAD'],
  ['git', 'grep', 'foo'],
  ['git', 'rev-parse', 'HEAD'],
  ['git', 'blame', 'x.js'],
  ['git', 'cat-file', '-p', 'HEAD'],
  ['git', 'describe'],
  ['git', 'shortlog'],
  ['git', 'merge-base', 'main', 'HEAD'],
  ['git', 'branch'],
  ['git', 'branch', '-a'],
  ['git', 'branch', '--list', '--format=%(refname:short)'],
  ['git', 'branch', '--list', 'main*'],
  ['git', 'branch', '-l', 'main*', 'release/*'],
  ['git', 'branch', '--contains', 'HEAD'],
  ['git', 'branch', '--no-contains=HEAD'],
  ['git', 'branch', '--merged', 'main'],
  ['git', 'branch', '--no-merged=main'],
  ['git', 'branch', '--points-at', 'HEAD'],
  ['git', 'branch', '--sort=-committerdate'],
  ['git', 'branch', '--format', '%(refname:short)'],
  ['git', 'branch', '--abbrev'],
  ['git', 'branch', '--abbrev=7'],
  ['git', 'branch', '-vv', '--show-current', '--ignore-case'],
  ['git', 'remote'],
  ['git', 'remote', '-v'],
  ['git', 'remote', 'show', 'origin'],
  ['git', 'config', '--get', 'user.name'],
  ['git', 'config', '--get-all', 'user.name'],
  ['git', 'config', '--get-regexp', 'user.*'],
  ['git', 'config', '--list'],
  ['git', 'config', '-l'],
  ['git', 'config', '--global', '--get', 'user.name'],
  ['git', 'config', '--file', path.join(root, 'config'), '--get', 'user.name'],
  ['git', '-C', path.join(root, 'sub'), 'status'],
  ['git', '-C', '.', 'log'],
  ['git', '--no-pager', '-P', '--no-optional-locks', '--literal-pathspecs', 'log', '-5'],
  ['rg', '-n', 'x'],
  ['fd', '-e', 'js'],
  ['eza', '-la'],
  ['jq', '.'],
  ['yq', '.'],
  ['node', '--check', 'a.js'],
  ['node', '--check', 'a.js', 'b.js'],
  ['sd', 'a', 'b', path.join(root, 'x.js')],
  ['sd', 'a', 'b', 'x.js'],
  ['ruff', 'check', '--fix', 'src/x.py'],
  ['ruff', 'format', 'src'],
  ['sd', 'a', 'b', root.toUpperCase()],
  ['sd', 'a', 'b', '--x=./src/x.js'],
  ['ruff', 'check', '--output-file=./result.json', 'src'],
  ['rg', 'a'],
  ['gh', 'api', 'repos/o/r'],
  ['gh', 'api', '-X', 'GET', 'repos/o/r'],
  ['gh', 'api', '--method=GET', 'repos/o/r'],
  ['gh', 'api', '-XGET', 'repos/o/r'],
  ['gh', 'issue', 'list'],
  ['gh', 'pr', 'view', '3'],
  ['gh', 'pr', 'diff', '3'],
  ['gh', 'pr', 'checks', '3'],
  ['gh', 'repo', 'view', 'o/r'],
  ['gh', 'run', 'list'],
  ['gh', 'release', 'view'],
  ['gh', 'search', 'code', 'x'],
  ['GIT.EXE', 'status'],
  ['RG.exe', '-n', 'x'],
];
for (const argv of allowed) {
  test(argv.join(' '), () => {
    assert.deepEqual(decide(argv, { ...ctx, pkgChanged: () => false }), { ok: true });
  });
}

const gitDenied = [
  ['push'], ['commit', '-m', 'x'], ['rm', 'a'], ['reset', '--hard'],
  ['checkout', '.'], ['switch', 'main'], ['restore', 'a'], ['clean', '-fd'],
  ['rebase', 'main'], ['merge', 'x'], ['stash'], ['add', '.'],
  ['branch', '-D', 'x'], ['branch', '-m', 'a', 'b'], ['branch', 'new-name'],
  ['branch', '-rv'], ['branch', '-avD'], ['branch', '--edit-description'],
  ['branch', '--unset'], ['branch', '--edit-desc'], ['branch', '--show-cur'], ['branch', 'newname'],
  ['branch', '--abbrev', '8'], ['branch', '--abbrev', 'newname'],
  ['branch', '--set-upstream-to=origin/main'], ['remote', 'add', 'x', 'url'],
  ['remote', 'remove', 'origin'], ['remote', 'set-url', 'origin', 'url'],
  ['remote', 'show'], ['remote', '-v', 'show', 'origin'],
  ['config', 'user.name', 'x'], ['config', '--get', 'user.name', '--add'],
  ['config', '--file', '--get', 'user.name', 'x'],
  ['config', '--', 'user.name', '--get'],
];
for (const flag of ['-d', '-D', '-m', '-M', '-c', '-C', '--delete', '--move', '--copy', '-u', '--set-upstream-to', '--unset-upstream']) {
  gitDenied.push(['branch', flag]);
}
for (const args of gitDenied) {
  test(`git ${args.join(' ')} denies`, () => {
    const subcommand = args[0];
    assertDenied(decide(['git', ...args], ctx), 'git subcommand not read-only', `git ${subcommand}`);
  });
}

const globalDenied = [
  [`--git-dir=${path.join(root, '.git')}`, `--work-tree=${root}`, 'status'],
  ['--git-dir', path.join(root, '.git'), '--work-tree', root, 'status'],
  [`--git-dir=${path.join(root, '.git')}`, 'branch', '--abbrev', 'nb'],
  ['--git-dir', path.join(root, '.git'), 'status'],
  [`--work-tree=${root}`, 'status'],
  ['--work-tree', root, 'status'],
  ['-c', 'core.fsmonitor=x', 'status'],
  ['-c', 'diff.external=x', 'diff'],
  ['--config-env=core.pager=X', 'log'],
  ['--exec-path=C:/x', 'status'],
  ['-c', 'color.ui=false', '--no-pager', 'log', '-5'],
  ['-c', 'core.autocrlf=false', '--no-pager', '--git-dir=D:/x', 'commit', '-m', 'x'],
  ['-CD:/x', '-ccolor.ui=false', 'status'],
  ['--unknown', 'status'],
  ['--paginate', 'log'],
  ['-C'],
  ['-C', 'C:/other', 'status'],
  ['--git-dir=C:/o/.git', 'log'],
  ['--work-tree', '../x', 'status'],
  ['-C', 'D:/x', 'status'],
  ['--git-dir=D:/x/.git', '--work-tree=D:/x', 'status'],
  ['--git-dir', 'D:/x/.git', '--work-tree', 'D:/x', 'status'],
  ['-C', 'D:/x', 'push'],
  ['--work-tree=D:/x', 'branch', '-m', 'a', 'b'],
  ['--git-dir', '../outside/.git', 'log'],
  [`--work-tree=${sibling}`, 'status'],
];
for (const args of globalDenied) {
  test(`git ${args.join(' ')} denies git global option not allowed`, () => {
    assertDenied(decide(['git', ...args], ctx), 'git global option not allowed');
  });
}

const gitOptionDenied = [
  ['diff', '--output=C:/x'], ['diff', '--out=C:/x'],
  ['log', '--output', 'C:/x'], ['show', '--output=C:/x'],
  ['grep', '-Onode m.cjs', 'foo'], ['grep', '--open-files-in-pager=x', 'foo'],
  ['diff', '--ext-diff'], ['cat-file', '--textconv', 'HEAD:a'],
  ['grep', '--open', 'foo'], ['grep', '-O', 'foo'],
  ['diff', '--ext'], ['show', '--textc', 'HEAD:a'], ['cat-file', '--filters', 'HEAD:a'],
  ['grep', '-nOnode m.cjs', 'foo'],
];
for (const args of gitOptionDenied) {
  test(`git ${args.join(' ')} denies git option not allowed`, () => {
    assertDenied(decide(['git', ...args], ctx), 'git option not allowed', `git ${args[0]}`);
  });
}

test('git grep -O"node m.cjs" foo', () => {
  const argv = splitCommand('git grep -O"node m.cjs" foo');
  assertDenied(decide(argv, ctx), 'git option not allowed', 'git grep');
});

for (const full of ['--output', '--open-files-in-pager', '--ext-diff', '--textconv', '--filters']) {
  for (let length = 4; length <= full.length; length++) {
    const option = `${full.slice(0, length)}=x`;
    test(`git show ${option} denies dangerous option abbreviation`, () => {
      assertDenied(decide(['git', 'show', option], ctx), 'git option not allowed', 'git show');
    });
  }
}

const disabled = [
  ['node', '--test'], ['node', '--test', 'x.test.mjs'],
  ['pytest'], ['pytest', '-q'], ['python', '-m', 'pytest'], ['python', '-m', 'unittest'],
  ['python', '-m', 'py_compile', 'x.py'], ['cargo', 'check'], ['cargo', 'test'], ['cargo', 'clippy'],
  ['cargo', 'fmt', '--manifest-path', './Cargo.toml'], ['go', 'vet', './...'], ['go', 'test', './...'],
  ['tsc', '--noEmit'], ['npm', 'test'], ['npm', 'run', 'build'], ['npm.CMD', 'test'],
  ['npx', 'vitest'], ['npx', 'jest'], ['npx', 'vitest', 'run'],
  ['prettier', '--write', path.join(root, 'src')], ['prettier', '--write', './src'],
  ['prettier', '--write', root.toUpperCase()], ['eslint', '--fix', 'src/x.js'], ['PRETTIER.BAT', '--write', './src'],
];
for (const argv of disabled) {
  test(`${argv.join(' ')} disabled by default`, () => {
    assertDenied(decide(argv, { ...ctx, pkgChanged: () => false }), 'command not allowed');
  });
}

const enabled = structuredClone(policy);
enabled.tools.npm = true;
enabled.tools.npx = true;

const denied = [
  [['node', 'a.js'], 'command not allowed'],
  [['node', '-e', 'x'], 'command not allowed'],
  [['cmd', '/c', 'dir'], 'command not allowed'],
  [['powershell', '-c', 'x'], 'command not allowed'],
  [['pwsh', '-c', 'x'], 'command not allowed'],
  [['bash', '-c', 'x'], 'command not allowed'],
  [['sh', '-c', 'x'], 'command not allowed'],
  [['wsl', 'ls'], 'command not allowed'],
  [['curl', 'http://x'], 'command not allowed'],
  [['npm', 'install'], 'command not allowed'],
  [['npm', 'run'], 'command not allowed'],
  [['node', '--check', '--require', 'x', 'a.js'], 'node option not allowed'],
  [['node', '--check', '--import=u', 'a.js'], 'node option not allowed'],
  [['node', '--check'], 'node check requires files'],
  [['pip', 'install', 'x'], 'command not allowed'],
  [['python', '-c', 'x'], 'command not allowed'],
  [['python', '-m', 'pip', 'install', 'x'], 'command not allowed'],
  [['tsc'], 'command not allowed'],
  [['cargo', 'build'], 'command not allowed'],
  [['go', 'run', 'x.go'], 'command not allowed'],
  [['ruff', 'clean'], 'command not allowed'],
  [['sd', 'a', 'b', 'C:/elsewhere/x.js'], 'path outside root'],
  [['prettier', '--write', '../out'], 'command not allowed'],
  [['prettier', '--write', path.join(sibling, 'x.js')], 'command not allowed'],
  [['prettier', '--write', 'src/../../out'], 'command not allowed'],
  [['eslint', '--fix', '..\\out'], 'command not allowed'],
  [['sd', 'a', 'b', path.join(sibling, 'x.js')], 'path outside root'],
  [['sd', 'a', 'b', 'src/../../out'], 'path outside root'],
  [['sd', 'a', 'b', '..\\out'], 'path outside root'],
  [['ruff', 'check', '--output-file=C:/elsewhere/x', 'src'], 'path outside root'],
  [['sd', 'a', 'b', '--x=../o'], 'path outside root'],
  [['ruff', 'format', '../out'], 'path outside root'],
  [['cargo', 'fmt', '--manifest-path', '../Cargo.toml'], 'command not allowed'],
  [['npx', 'missing-bin'], 'command not allowed'],
  [['npx', '../outside-bin'], 'command not allowed'],
  [['npx', '-y', 'vitest'], 'command not allowed'],
  [['npx', '-p', 'x', 'y'], 'command not allowed'],
  [['npx', '--yes', 'vitest'], 'command not allowed'],
  [['npx', 'vitest', '-y'], 'command not allowed'],
  [['npx', '--yes=true', 'vitest'], 'command not allowed'],
  [['npx', '-px', 'vitest'], 'command not allowed'],
  [['npx', '--package=x', 'vitest'], 'command not allowed'],
  [['fd', '-x', 'node', 'm.cjs'], 'fd option not allowed'],
  [['fd', '-HX', 'echo'], 'fd option not allowed'],
  [['fd', '--exec=echo'], 'fd option not allowed'],
  [['fd', '--exec-batch', 'echo'], 'fd option not allowed'],
  [['fd', '-Hx', 'echo'], 'fd option not allowed'],
  [['fd', '-l'], 'fd option not allowed'],
  [['fd', '-Hl', 'x'], 'fd option not allowed'],
  [['fd', '--list-details'], 'fd option not allowed'],
  [['rg', '--pre', 'node', 'x'], 'rg option not allowed'],
  [['rg', '--pre=node', 'x'], 'rg option not allowed'],
  [['rg', '--pre-glob=*.js', 'x'], 'rg option not allowed'],
  [['rg', '-z', 'x'], 'rg option not allowed'],
  [['rg', '-nz', 'x'], 'rg option not allowed'],
  [['rg', '--search-zip', 'x'], 'rg option not allowed'],
  [['rg', '--hostname-bin', 'x', 'a'], 'rg option not allowed'],
  [['rg', '--hostname-bin=x', 'a'], 'rg option not allowed'],
  [['yq', '-i', '.a=1', 'a.yaml'], 'yq option not allowed'],
  [['yq', '--inplace', 'x'], 'yq option not allowed'],
  [['yq', '-s', 'x'], 'yq option not allowed'],
  [['yq', '-Pi', 'x'], 'yq option not allowed'],
  [['yq', '--split-exp=x'], 'yq option not allowed'],
  [['yq', '--split-exp-file', 'x'], 'yq option not allowed'],
  [['C:/x/rg.exe', '-n', 'a'], 'program must be a bare name'],
  [[path.join(root, 'rg.exe'), 'a'], 'program must be a bare name'],
  [['./rg', 'a'], 'program must be a bare name'],
  [['C:rg.exe', 'a'], 'program must be a bare name'],
  [['C:\\Program Files\\Git\\cmd\\GIT.EXE', 'status'], 'program must be a bare name'],
  [['D:/Tools/RG.exe', '-n', 'x'], 'program must be a bare name'],
  [['gh', 'api', '--hostname', 'evil.example', 'x'], 'gh command not read-only'],
  [['gh', 'api', '--hostname=evil.example', 'x'], 'gh command not read-only'],
  [['gh', 'pr', 'view', '3', '--web'], 'gh command not read-only'],
  [['gh', 'repo', 'view', 'o/r', '-w'], 'gh command not read-only'],
  [['gh', 'api', '-X', 'POST', 'x'], 'gh command not read-only'],
  [['gh', 'api', '-XPOST', 'x'], 'gh command not read-only'],
  [['gh', 'api', '-iXPOST', 'x'], 'gh command not read-only'],
  [['gh', 'api', '--method', 'DELETE', 'x'], 'gh command not read-only'],
  [['gh', 'api', '--method=PATCH', 'x'], 'gh command not read-only'],
  [['gh', 'api', '-X', 'GET', '-X', 'POST', 'x'], 'gh command not read-only'],
  [['gh', 'api', 'x', '-f', 'a=b'], 'gh command not read-only'],
  [['gh', 'api', 'x', '-Fa=b'], 'gh command not read-only'],
  [['gh', 'api', 'x', '--field=a=b'], 'gh command not read-only'],
  [['gh', 'api', 'x', '--raw-field', 'a=b'], 'gh command not read-only'],
  [['gh', 'api', 'x', '--input', 'f'], 'gh command not read-only'],
  [['gh', 'api', 'x', '--input=f'], 'gh command not read-only'],
  [['gh', 'pr', 'create'], 'gh command not read-only'],
  [['gh', 'issue', 'close', '3'], 'gh command not read-only'],
  [['gh', 'repo', 'delete', 'x'], 'gh command not read-only'],
  [[], 'empty command'],
];
for (const [argv, rule] of denied) {
  test(`${argv.join(' ') || 'empty argv'} denies ${rule}`, () => {
    const what = argv.length ? [path.basename(argv[0]).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase(), argv[1]].filter(Boolean).join(' ') : 'command';
    assertDenied(decide(argv, ctx), rule, what);
  });
}

for (const argv of [['npm', 'test'], ['npm', 'run', 'build']]) {
  test(`opt-in ${argv.join(' ')} with unchanged package.json`, () => {
    assert.deepEqual(decide(argv, { ...ctx, policy: enabled, pkgChanged: () => false }), { ok: true });
  });
  test(`opt-in ${argv.join(' ')} with changed package.json`, () => {
    assertDenied(decide(argv, { ...ctx, policy: enabled, pkgChanged: () => true }), 'package.json changed', argv.slice(0, 2).join(' '));
  });
  test(`opt-in ${argv.join(' ')} without package.json verification`, () => {
    assertDenied(decide(argv, { ...ctx, policy: enabled }), 'package.json unchanged not verified', argv.slice(0, 2).join(' '));
  });
}

test('default policy excludes project-code runners and config-loading tools', () => {
  assert.deepEqual(policy.tools.runners, [['node', '--check']]);
  assert.deepEqual(policy.tools.pathChecked, ['sd', 'ruff']);
  assert.equal(policy.tools.npm, false);
  assert.equal(policy.tools.npx, false);
});

test('npm and npx require explicit policy flags', () => {
  const missing = structuredClone(policy);
  delete missing.tools.npm;
  delete missing.tools.npx;
  for (const selected of [policy, missing]) {
    assertDenied(decide(['npm', 'test'], { root, policy: selected, pkgChanged: () => { throw new Error('callback must not run'); } }), 'command not allowed');
    assertDenied(decide(['npx', 'vitest'], { root, policy: selected }), 'command not allowed');
  }
  missing.tools.readOnly.push('npm', 'npx');
  missing.tools.runners.push(['npm'], ['npx']);
  assertDenied(decide(['npm', 'test'], { root, policy: missing }), 'command not allowed');
  assertDenied(decide(['npx', 'vitest'], { root, policy: missing }), 'command not allowed');
});

test('runner and path-checked families can be explicitly restored by policy', () => {
  const optIn = structuredClone(policy);
  optIn.tools.runners.push(['node', '--test'], ['python', '-m', 'pytest'], ['cargo', 'test']);
  optIn.tools.pathChecked.push('prettier', 'eslint', 'cargo');
  for (const argv of [['node', '--test'], ['python', '-m', 'pytest'], ['cargo', 'test'], ['prettier', '--write', './src'], ['eslint', '--fix', 'src/x.js'], ['cargo', 'fmt']]) {
    assert.deepEqual(decide(argv, { root, policy: optIn }), { ok: true });
  }
  assertDenied(decide(['prettier', '--write', '--config=../outside'], { root, policy: optIn }), 'path outside root');
});

for (const [argv, rule] of [
  [['npx', 'vitest'], null], [['npx', 'jest'], null],
  [['npx', '../outside-bin'], 'npx binary not local'], [['npx', 'missing-bin'], 'npx binary not local'],
  [['npx', '-y', 'vitest'], 'npx install options'], [['npx', '-p', 'x', 'y'], 'npx install options'],
  [['npm', 'install'], 'npm command not allowed'], [['npm', 'run'], 'npm command not allowed'],
]) {
  test(`opt-in ${argv.join(' ')}`, () => {
    const result = decide(argv, { root, policy: enabled });
    if (rule) assertDenied(result, rule);
    else assert.deepEqual(result, { ok: true });
  });
}

test('cwd outside root: sd a b x.js', () => {
  assertDenied(decide(['sd', 'a', 'b', 'x.js'], { ...ctx, cwd: 'C:/elsewhere' }), 'cwd outside root', 'sd a');
});

test('cwd inside root: sd a b ../a.js', () => {
  assert.deepEqual(decide(['sd', 'a', 'b', '../a.js'], { ...ctx, cwd: path.join(root, 'src') }), { ok: true });
  assertDenied(decide(['sd', 'a', 'b', '../../a.js'], { ...ctx, cwd: path.join(root, 'src') }), 'path outside root');
});

for (const arg of ['C:evil.txt', '--x=C:evil.txt']) {
  test(`sd a b ${arg} with root D:/x denies path outside root`, () => {
    assertDenied(decide(['sd', 'a', 'b', arg], { root: 'D:/x', policy }), 'path outside root', 'sd a');
  });
}

test('drive-relative paths on the root drive must resolve inside root', () => {
  const drive = path.parse(root).root.slice(0, 2);
  for (const arg of [`${drive}evil.txt`, `--x=${drive}evil.txt`]) {
    assert.deepEqual(decide(['sd', 'a', 'b', arg], ctx), { ok: true });
  }
  assertDenied(decide(['sd', 'a', 'b', `${drive}..`], ctx), 'path outside root');
  assertDenied(decide(['sd', 'a', 'b', `--x=${drive}..`], ctx), 'path outside root');
});

test('git location options resolve against cwd', () => {
  const cwd = path.join(root, 'src');
  assert.deepEqual(decide(['git', '-C', '..', 'status'], { ...ctx, cwd }), { ok: true });
  assertDenied(decide(['git', '--git-dir=../.git', 'log'], { ...ctx, cwd }), 'git global option not allowed');
  assertDenied(decide(['git', '-C', '../..', 'status'], { ...ctx, cwd }), 'git global option not allowed', 'git status');
});

test('git repeated -C options cannot walk outside root', () => {
  const cwd = path.join(root, 'src');
  assertDenied(decide(['git', '-C', '..', '-C', '..', 'status'], { ...ctx, cwd }), 'git global option not allowed', 'git status');
});

test('git relative repository locations remain inside root after -C', () => {
  const cwd = path.join(root, 'src');
  assertDenied(decide(['git', '--git-dir=..', '-C', root, 'status'], { ...ctx, cwd }), 'git global option not allowed', 'git status');
  assertDenied(decide(['git', '--work-tree=..', '-C', root, 'status'], { ...ctx, cwd }), 'git global option not allowed', 'git status');
  assertDenied(decide(['git', '-C', 'src', '--git-dir=../.git', 'status'], ctx), 'git global option not allowed');
});

test('cwd bare-name existence and option paths are resolved against cwd', () => {
  const cwd = path.join(root, 'src');
  assert.deepEqual(decide(['sd', 'a', 'b', 'new.js'], { ...ctx, cwd }), { ok: true });
  assert.deepEqual(decide(['sd', 'a', 'b', '--x=../x.js'], { ...ctx, cwd }), { ok: true });
  assertDenied(decide(['sd', 'a', 'b', '--x=../../out'], { ...ctx, cwd }), 'path outside root');
  assertDenied(decide(['sd', 'a', 'b', '--x=../outside=dir/x'], { ...ctx, cwd: root }), 'path outside root');
  assert.deepEqual(decide(['sd', 'a', 'b', '..'], { ...ctx, cwd }), { ok: true });
  assertDenied(decide(['sd', 'a', 'b', '..'], ctx), 'path outside root');
  assertDenied(decide(['rg', 'a'], { ...ctx, cwd: sibling }), 'cwd outside root');
});

const mcp = ['cmd.exe', '/d', '/c', 'npx', '-y', 'rea-agents@6.7.0', 'mcp'];
test('MCP argv: exact match', () => {
  assert.deepEqual(decide(mcp, { ...ctx, mcpArgv: [mcp.slice()] }), { ok: true });
});
test('MCP argv: exact path-bearing program is the identity exception', () => {
  const argv = [path.join(root, 'server.exe'), 'mcp'];
  assert.deepEqual(decide(argv, { ...ctx, mcpArgv: [argv.slice()] }), { ok: true });
  assertDenied(decide([...argv, 'extra'], { ...ctx, mcpArgv: [argv] }), 'program must be a bare name');
  assertDenied(decide(argv, { ...ctx, cwd: sibling, mcpArgv: [argv] }), 'cwd outside root');
});
for (const argv of [[...mcp, 'extra'], mcp.slice(0, -1), ['CMD.EXE', ...mcp.slice(1)], ['cmd.exe', '/d', '/c', 'npx', '-y', 'other', 'mcp']]) {
  test(`MCP argv: mismatch ${argv.join(' ')}`, () => {
    assertDenied(decide(argv, { ...ctx, mcpArgv: [mcp] }), 'command not allowed', 'cmd /d');
  });
}

test('decide reads policy data and does not mutate its inputs', () => {
  const restricted = structuredClone(policy);
  restricted.git.allow = [];
  restricted.tools.readOnly = [];
  restricted.tools.runners = [];
  restricted.tools.pathChecked = [];
  restricted.gh.allowSub = [];
  restricted.gh.allowVerbs = [];
  for (const argv of [['git', 'status'], ['rg', 'x'], ['node', '--test'], ['prettier', './src'], ['gh', 'pr', 'view', '3']]) {
    assert.ok(decide(argv, { root, policy: restricted }).deny);
  }
  const argv = Object.freeze(['git', '--no-pager', 'log', '-5']);
  const before = JSON.stringify(policy);
  assert.deepEqual(decide(argv, ctx), { ok: true });
  assert.equal(JSON.stringify(policy), before);
});

const splitCases = [
  ['git status', ['git', 'status']],
  ['git log --format="%h %s"', ['git', 'log', '--format=%h %s']],
  ["rg 'a b' src", ['rg', 'a b', 'src']],
  ['a "" \'\' b', ['a', '', '', 'b']],
  ['  a\t b  ', ['a', 'b']],
  ['a pre"mid dle"post', ['a', 'premid dlepost']],
  ['node "C:\\My Work\\naïve.js"', ['node', 'C:\\My Work\\naïve.js']],
  [String.raw`a "say \"hi\" and \\ end"`, ['a', 'say "hi" and \\ end']],
  ["a '; & | > < `b` $(b)'", ['a', '; & | > < `b` $(b)']],
  ['a "; & | > <"', ['a', '; & | > <']],
  ['a \'C:\\x\' ', ['a', 'C:\\x']],
  ['', []],
];
for (const [input, expected] of splitCases) {
  test(`splitCommand POSIX: ${JSON.stringify(input)}`, () => assert.deepEqual(splitCommand(input, { platform: 'linux' }), expected));
}
for (const input of ['git status; rm x', 'a && b', 'a | b', 'a > f', 'a < f', 'a `b`', 'a $(b)', 'a "`b`"', 'a "$(b)"', 'a\nb', "a 'b\nc'", 'a "b\rc"', 'a\r\nb', 'a \\$(b)']) {
  test(`splitCommand: ${JSON.stringify(input)} denies shell metacharacter`, () => {
    assertDenied(splitCommand(input, { platform: 'linux' }), 'shell metacharacter');
  });
}
for (const input of ['a "b', "a 'b"]) {
  test(`splitCommand: ${JSON.stringify(input)} denies unterminated quote`, () => {
    assertDenied(splitCommand(input, { platform: 'linux' }), 'unterminated quote');
  });
}

test('splitCommand and decide preserve git subcommand in deny messages', () => {
  const argv = splitCommand('git -C "D:/My Work" push');
  assertDenied(decide(argv, ctx), 'git global option not allowed', 'git push');
  const inside = splitCommand(`git -C "${root}" push`);
  assertDenied(decide(inside, ctx), 'git subcommand not read-only', 'git push');
  assertDenied(splitCommand('git status; rm x', { platform: 'linux' }), 'shell metacharacter', 'git status');
});

for (const input of [
  "git status ' & node m.cjs & '",
  String.raw`git status "x\" & node m.cjs & \""`,
  'git log --format="%h"',
  ...['&', '|', '<', '>', '^', '%', '!', '\r', '\n'].flatMap((char) => [`git log a${char}b`, `git log "a${char}b"`, `git log 'a${char}b'`]),
]) {
  test(`splitCommand win32: ${JSON.stringify(input)} denies shell metacharacter`, () => {
    assertDenied(splitCommand(input, { platform: 'win32' }), 'shell metacharacter');
  });
}
for (const [input, expected] of [
  ['git log "a b"', ['git', 'log', 'a b']],
  ["git log 'a'", ['git', 'log', "'a'"]],
  ["git log 'a b'", ['git', 'log', "'a", "b'"]],
  ['a ""', ['a', '']],
  [String.raw`a "C:\x\y"`, ['a', String.raw`C:\x\y`]],
  [String.raw`a "x\" b`, ['a', 'x\\', 'b']],
  ['git status; rm x', ['git', 'status;', 'rm', 'x']],
]) {
  test(`splitCommand win32: ${JSON.stringify(input)}`, () => {
    assert.deepEqual(splitCommand(input, { platform: 'win32' }), expected);
  });
}

test('splitCommand defaults to the host platform', () => {
  assert.deepEqual(splitCommand('git log "a b"'), splitCommand('git log "a b"', { platform: process.platform }));
  assert.deepEqual(splitCommand('git log --format="%h"'), splitCommand('git log --format="%h"', { platform: process.platform }));
});
