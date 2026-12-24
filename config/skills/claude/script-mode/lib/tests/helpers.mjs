import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const tmp = fileURLToPath(new URL('./.tmp/', import.meta.url));

function reset(name) {
  const dir = path.resolve(tmp, name);
  if (!dir.startsWith(`${path.resolve(tmp)}${path.sep}`)) {
    throw new Error('fixture must be inside lib/tests/.tmp');
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function tmpHome(name) {
  const home = reset(`${name}-home`);
  process.env.SCRIPT_MODE_HOME = home;
  return home;
}

export function makeRepo(name, { origin = false } = {}) {
  const base = reset(name);
  const root = path.join(base, 'root');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'assets'));
  const git = (args) => execFileSync('git', [
    '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false',
    '-c', `core.hooksPath=${path.join(base, 'empty-hooks')}`, ...args,
  ], { cwd: root, encoding: 'utf8', stdio: 'pipe' });

  for (let i = 1; i <= 18; i++) {
    const n = String(i).padStart(2, '0');
    const lodash = i % 3 === 0 ? "import _ from 'lodash';\n" : '';
    const todos = Array.from({ length: i % 4 }, (_, k) => `// TODO: tidy part ${k + 1}\n`).join('');
    fs.writeFileSync(path.join(root, 'src', `mod${n}.js`),
      `${lodash}import { fetchUser } from './api.js';\n\n${todos}` +
      `export async function handler${n}(id) {\n  const u = await fetchUser(id);\n  return u?.name ?? 'anon-${n}';\n}\n`);
  }
  fs.writeFileSync(path.join(root, 'src', 'api.js'),
    "export async function fetchUser(id) {\n  // TODO: real endpoint\n  return { id, name: 'user' + id };\n}\n");
  fs.writeFileSync(path.join(root, 'package.json'), `${JSON.stringify({ name: 'fixture', type: 'module', private: true }, null, 2)}\n`);
  fs.writeFileSync(path.join(root, 'src', 'crlf.txt'), 'a\r\nb\r\n');
  fs.writeFileSync(path.join(root, 'assets', 'bin.dat'), Buffer.from(Array.from({ length: 256 }, (_, i) => i)));
  fs.writeFileSync(path.join(root, '.gitignore'), 'dist/\n');
  git(['init', '-q', '-b', 'main']);
  git(['config', 'core.autocrlf', 'false']);
  git(['config', 'user.name', 'fixture']);
  git(['config', 'user.email', 'fixture@example.invalid']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'init']);
  const originPath = origin ? path.join(base, 'origin.git') : null;
  if (origin) {
    git(['init', '--bare', '-q', originPath]);
    git(['remote', 'add', 'origin', originPath]);
    git(['push', '-q', '-u', 'origin', 'main']);
  }
  return { root, origin: originPath };
}

export async function killEditedRun(t, { root, home, claudeFile }, { selfExit = false, ignored = false } = {}) {
  const script = path.join(path.dirname(root), 'interrupted.mjs');
  const files = Array.from({ length: 5 }, (_, i) => `src/mod0${i + 1}.js`);
  if (ignored) {
    fs.mkdirSync(path.join(root, 'dist'));
    fs.writeFileSync(path.join(root, 'dist', 'old.txt'), 'old ignored');
  }
  fs.writeFileSync(script, `import fs from 'node:fs';
    for (const file of ${JSON.stringify(files)}) fs.writeFileSync(file, 'interrupted edit');
    ${ignored ? "fs.writeFileSync('dist/old.txt', 'modified ignored'); fs.writeFileSync('dist/new.txt', 'created ignored');" : ''}
    console.log('EDITS_READY'); setTimeout(() => process.exit(0), 3000);`);
  const preload = path.join(path.dirname(root), 'abrupt-exit.mjs');
  if (selfExit) fs.writeFileSync(preload, `const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = (text, ...args) => {
      const result = write(text, ...args);
      if (String(text).includes('EDITS_READY')) setImmediate(() => process.exit(137));
      return result;
    };`);
  const child = spawn(process.execPath, [...(selfExit ? ['--import', pathToFileURL(preload).href] : []),
    fileURLToPath(new URL('../run.mjs', import.meta.url)), script, root], {
    cwd: root, env: { ...process.env, SCRIPT_MODE_HOME: home, SCRIPT_MODE_CLAUDE_JSON: claudeFile },
    stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
  const closed = new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
  let taskkillDenied = false;
  const kill = () => {
    if (selfExit) return;
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (process.platform === 'win32') {
      try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'pipe', windowsHide: true }); }
      catch (error) {
        if (!/Access (?:is )?denied/i.test(error.stderr?.toString() ?? '')) throw error;
        taskkillDenied = true;
        // The sandbox can forbid opening another process; the fixture child also has a bounded life.
        try { child.kill('SIGKILL'); } catch (failure) { if (failure.code !== 'EPERM') throw failure; }
      }
    }
    else process.kill(-child.pid, 'SIGKILL');
  };
  t.after(kill);
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`interrupted fixture never edited files: ${stderr}`)), 20_000);
      child.stdout.on('data', (text) => {
        stdout += text;
        if (stdout.includes('EDITS_READY')) { clearTimeout(timer); resolve(); }
      });
      closed.then(() => { clearTimeout(timer); reject(new Error(`runner exited before kill: ${stderr}`)); }, reject);
    });
  } finally {
    kill();
    await closed;
  }
  if (taskkillDenied) {
    t.skip('sandbox denies taskkill /T /F; run this regression outside the sandbox');
    return null;
  }
  return { files, pid: child.pid };
}
