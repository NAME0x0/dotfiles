import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { HOME, rootKey } from './config.mjs';
import { listRuns, writeRun, runFile } from './runs.mjs';

const config = [
  'core.autocrlf=false', 'core.safecrlf=false', 'core.longpaths=true',
  'core.quotepath=off', 'gc.auto=0',
];
const excludeDirs = ['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'target', '.next', '.turbo', '.cache'];
const maxSize = 50 * 1024 * 1024;
const day = 24 * 60 * 60 * 1000;
const pauseBuffer = new Int32Array(new SharedArrayBuffer(4));
const busy = () => new Error('script-mode: blocked snapshot: shadow index busy');
const splitPaths = (output) => output.split('\0').filter(Boolean);

export function shadowDir(root) {
  return path.join(process.env.SCRIPT_MODE_HOME || HOME, 'shadow', `${rootKey(root)}.git`);
}

function wait(deadline) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw busy();
  Atomics.wait(pauseBuffer, 0, 0, Math.min(100, remaining));
}

function git(root, args, { index = false, encoding = 'utf8', excludesFile, input, indexFile } = {}) {
  const dir = shadowDir(root);
  const deadline = Date.now() + 10_000;
  const settings = excludesFile ? [...config, `core.excludesFile=${excludesFile}`] : config;
  for (;;) {
    if (index) {
      while (fs.existsSync(path.join(dir, 'index.lock'))) wait(deadline);
    }
    try {
      return execFileSync('git', [
        ...settings.flatMap((setting) => ['-c', setting]),
        `--git-dir=${dir}`,
        // Bare init rejects --work-tree even when --git-dir is explicit.
        ...(args[0] === 'init' ? [] : [`--work-tree=${path.resolve(root)}`]), ...args,
      ], {
        cwd: path.resolve(root), env: { ...process.env, GIT_INDEX_FILE: indexFile || path.join(dir, 'index') },
        encoding, input, stdio: 'pipe', maxBuffer: 128 * 1024 * 1024,
      });
    } catch (error) {
      const message = error.stderr?.toString() ?? '';
      if (!index || !/index\.lock[\s\S]*file exists/i.test(message)) throw error;
      wait(deadline);
    }
  }
}

function lockOwner(lock) {
  try {
    return JSON.parse(fs.readFileSync(path.join(lock, 'owner.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

function lockState(lock, kind = 'snapshot') {
  let stat;
  try {
    stat = fs.statSync(lock);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const owner = lockOwner(lock);
  let stale = !owner && Date.now() - stat.mtimeMs > 30_000;
  if (owner) {
    const startedAt = typeof owner.startedAt === 'number' ? owner.startedAt : Date.parse(owner.startedAt);
    const maximum = kind === 'run' && owner.kind === 'run'
      ? (owner.timeout ?? 600) * 1000 + 5 * 60_000 : 30 * 60_000;
    stale = Date.now() - startedAt > maximum;
    if (Number.isInteger(owner.pid) && owner.pid > 0) {
      try {
        process.kill(owner.pid, 0);
      } catch (error) {
        if (error.code === 'ESRCH') stale = true;
        else if (error.code !== 'EPERM') throw error;
      }
    }
  }
  return { owner, stale };
}

function removeStaleLock(lock, kind = 'snapshot') {
  const state = lockState(lock, kind);
  if (!state?.stale) return false;
  const { owner } = state;
  try {
    fs.rmSync(path.join(lock, 'owner.json'), { force: true });
    fs.rmdirSync(lock);
  } catch (error) {
    if (error.code === 'ENOENT') return true;
    throw error;
  }
  process.stderr.write(`script-mode: removed stale ${kind} lock (pid ${owner?.pid ?? 'unknown'})\n`);
  return true;
}

export function acquireRunLock(root, { kind, id, timeout = 600 }) {
  const dir = shadowDir(root);
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, 'run.lock');
  const ownerFile = path.join(lock, 'owner.json');
  const active = (current) => Object.assign(new Error(`script-mode: blocked run: another run or rewind is active on this root (${current?.kind ?? 'unknown'} ${current?.id ?? 'unknown'})`), { exitCode: 75 });
  // Fail immediately for live runs, including while a rewind holds the snapshot lock.
  const state = lockState(lock, 'run');
  if (state && !state.stale) throw active(state.owner);
  const owner = { pid: process.pid, startedAt: Date.now(), kind, id,
    ...(kind === 'run' ? { timeout } : {}) };
  const release = () => {
    const current = lockOwner(lock);
    if (!current || (current.pid === owner.pid && current.startedAt === owner.startedAt
      && current.kind === kind && current.id === id)) {
      fs.rmSync(ownerFile, { force: true });
      try {
        fs.rmdirSync(lock);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  };
  try {
    // Serialize stale-lock takeover, then release the snapshot lock before recovery snapshots.
    withShadowLock(root, () => {
      for (;;) {
        try {
          fs.mkdirSync(lock);
          break;
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          if (removeStaleLock(lock, 'run')) continue;
          const current = lockOwner(lock);
          throw active(current);
        }
      }
      fs.writeFileSync(ownerFile, JSON.stringify(owner), { flag: 'wx' });
    });
    for (const rec of listRuns({ root })) {
      if (rec.status !== 'running' || pidAlive(rec.pid)) continue;
      const baseline = JSON.parse(fs.readFileSync(ignoredBaseline(root, rec.id), 'utf8'));
      const post = snapshot(root, rec.id, 'post');
      finishRun(rec, { ...rec.pre, ignored: baseline }, post, { status: 'interrupted', exitCode: null });
      process.stderr.write(`script-mode: finalized interrupted run ${rec.id}\n`);
    }
  } catch (error) {
    if (lockOwner(lock)?.pid === owner.pid && lockOwner(lock)?.startedAt === owner.startedAt) release();
    throw error;
  }
  return release;
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return true;
    throw error;
  }
}

const ignoredBaseline = (root, id) => path.join(shadowDir(root), `${id}.ignored.json`);

export function startRun(record) {
  // Recovery needs the ignored baseline only while a run is unfinished; keep it out of records.
  fs.writeFileSync(ignoredBaseline(record.root, record.id), JSON.stringify(record.pre.ignored));
  writeRun(record);
}

export function finishRun(record, pre, post, outcome) {
  const created = Object.entries(post.ignored).filter(([rel]) => !Object.hasOwn(pre.ignored, rel));
  const completed = { ...record, ...outcome, ended: new Date().toISOString(), post,
    changed: changedPaths(record.root, pre.tree, post.tree), ignoredCreated: Object.fromEntries(created),
    ignoredModified: Object.keys(post.ignored).filter((rel) => Object.hasOwn(pre.ignored, rel)
      && (post.ignored[rel].size !== pre.ignored[rel].size || post.ignored[rel].mtimeMs !== pre.ignored[rel].mtimeMs)),
    skipped: [...new Set([...pre.skipped, ...post.skipped])],
    nested: [...new Set([...(pre.nested ?? []), ...post.nested])],
  };
  writeRun(completed);
  fs.rmSync(ignoredBaseline(record.root, record.id), { force: true });
  return completed;
}

export function finalizeStaleRuns({ root } = {}) {
  const roots = new Set(listRuns({ root }).filter((rec) => rec.status === 'running' && !pidAlive(rec.pid))
    .map((rec) => rec.root));
  for (const folder of roots) acquireRunLock(folder, { kind: 'recovery', id: '--list' })();
}

function withShadowLock(root, action) {
  const dir = shadowDir(root);
  fs.mkdirSync(dir, { recursive: true });
  // Git locks each command; this lock also keeps add/write-tree and exclude-big together.
  const lock = path.join(dir, 'snapshot.lock');
  const ownerFile = path.join(lock, 'owner.json');
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (removeStaleLock(lock)) continue;
      wait(deadline);
    }
  }
  const owner = { pid: process.pid, startedAt: Date.now() };
  try {
    fs.writeFileSync(ownerFile, JSON.stringify(owner), { flag: 'wx' });
    return action(dir);
  } finally {
    // An expired owner must not release a replacement owner's lock.
    const current = lockOwner(lock);
    if (!current || (current.pid === owner.pid && current.startedAt === owner.startedAt)) {
      fs.rmSync(ownerFile, { force: true });
      try {
        fs.rmdirSync(lock);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }
}

export function withRootLock(root, fn) {
  return withShadowLock(root, fn);
}

function initialize(root, dir) {
  const ready = path.join(dir, 'script-mode-ready');
  if (fs.existsSync(ready) && fs.readFileSync(ready, 'utf8') === '2') return;
  git(root, ['init', '--bare', '-q', dir]);
  for (const setting of config) {
    const [key, value] = setting.split('=');
    git(root, ['config', '--local', key, value]);
  }
  fs.writeFileSync(path.join(dir, 'info', 'exclude'), `${excludeDirs.map((name) => `${name}/`).join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'info', 'attributes'), '* -text -filter -ident !eol !working-tree-encoding');
  // An older index can cache filtered blob ids even when file stats have not changed.
  fs.rmSync(path.join(dir, 'index'), { force: true });
  fs.writeFileSync(ready, '2');
}

function indexEntries(root, options = {}) {
  return splitPaths(git(root, ['--no-optional-locks', 'ls-files', '--stage', '-z'], options)).map((entry) => ({
    mode: entry.slice(0, 6), path: entry.slice(entry.indexOf('\t') + 1),
  }));
}

function projectGitlinks(root) {
  let folder = path.resolve(root);
  for (;;) {
    const marker = path.join(folder, '.git');
    if (fs.existsSync(marker)) {
      let dir = marker;
      if (fs.statSync(marker).isFile()) {
        const match = /^gitdir: (.+)\s*$/m.exec(fs.readFileSync(marker, 'utf8'));
        if (!match) return [];
        dir = path.resolve(folder, match[1].trim());
      }
      const indexFile = path.join(dir, 'index');
      if (!fs.existsSync(indexFile)) return [];
      const prefix = path.relative(folder, path.resolve(root)).replaceAll('\\', '/');
      // ls-files is read-only; only this inspection selects the project's index.
      return indexEntries(root, { indexFile }).filter((entry) => entry.mode === '160000')
        .filter((entry) => !prefix || entry.path.startsWith(`${prefix}/`))
        .map((entry) => `${prefix ? entry.path.slice(prefix.length + 1) : entry.path}/`);
    }
    const parent = path.dirname(folder);
    if (parent === folder) return [];
    folder = parent;
  }
}

function nestedFolders(root) {
  const nested = new Set(projectGitlinks(root));
  const excluded = new Set(excludeDirs.map((name) => name.toLowerCase()));
  const ignored = new Set(splitPaths(git(root, [
    'ls-files', '-o', '-i', '--directory', '--exclude-standard', '-z',
  ], { index: true })).filter((rel) => rel.endsWith('/')).map((rel) => rel.toLowerCase()));
  function walk(rel) {
    const entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
    if (rel && entries.some((entry) => entry.name.toLowerCase() === '.git')) {
      nested.add(`${rel}/`);
      return;
    }
    for (const entry of entries) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory() && !excluded.has(entry.name.toLowerCase()) && !ignored.has(`${child.toLowerCase()}/`)) {
        walk(child);
      }
    }
  }
  walk('');
  return nested;
}

function statFile(root, rel) {
  try {
    return fs.statSync(path.join(root, rel));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function snapshot(root, runId, label) {
  if (!/^\d{8}-\d{6}-[0-9a-f]{4}$/.test(runId)) {
    throw new Error('script-mode: blocked snapshot: invalid run id');
  }
  if (label !== 'pre' && label !== 'post') {
    throw new Error('script-mode: blocked snapshot: label must be pre or post');
  }
  return withShadowLock(root, (dir) => {
    initialize(root, dir);
    const entries = indexEntries(root, { index: true });
    const nestedSet = nestedFolders(root);
    for (const entry of entries) {
      if (entry.mode === '160000') nestedSet.add(`${entry.path}/`);
    }
    const nested = [...nestedSet].sort();
    const pathspecs = [
      ...excludeDirs.map((name) => `:(exclude,glob)**/${name}/**`),
      ...nested.map((rel) => `:(exclude,literal)${rel.slice(0, -1)}`),
    ];
    const ignoredPaths = splitPaths(git(root, [
      'ls-files', '-o', '-i', '--exclude-standard', '-z', '--', '.',
      ...pathspecs,
    ], { index: true }));
    const ignored = Object.fromEntries(ignoredPaths.flatMap((rel) => {
      const stat = statFile(root, rel);
      return stat?.isFile() ? [[rel, { size: stat.size, mtimeMs: stat.mtimeMs }]] : [];
    }));
    const candidates = new Set(splitPaths(git(root, [
      'ls-files', '-o', '-m', '--exclude-standard', '-z', '--', '.', ...pathspecs,
    ], { index: true })));
    const skipped = [...candidates].filter((rel) => (statFile(root, rel)?.size ?? 0) > maxSize).sort();
    const excludesFile = path.join(dir, 'info', 'exclude-big');
    // Anchor and escape patterns so names containing brackets or spaces remain literal.
    fs.writeFileSync(excludesFile, [...skipped, ...nested].map((rel) => `/${rel.replace(/[\\*?[\]#! ]/g, '\\$&')}\n`).join(''));
    const tracked = new Set(entries.map((entry) => entry.path));
    const removals = new Set(skipped.filter((rel) => tracked.has(rel)));
    for (const rel of nested) {
      if (entries.some((entry) => entry.path === rel.slice(0, -1) || entry.path.startsWith(rel))) removals.add(rel.slice(0, -1));
    }
    const removed = [];
    for (const rel of [...removals].sort()) {
      if (removed.some((parent) => rel.startsWith(`${parent}/`))) continue;
      // There is no HEAD commit in the shadow; force only the cached removal.
      git(root, ['--literal-pathspecs', 'rm', '--cached', '-q', '-f', '-r', '--', rel], { index: true });
      removed.push(rel);
    }
    const tooBig = new Set(skipped);
    const toAdd = [...candidates].filter((rel) => !tooBig.has(rel));
    // Explicit candidates keep .gitignore negations from re-adding nested repositories.
    if (toAdd.length) {
      git(root, ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], {
        index: true, excludesFile, input: `${toAdd.join('\0')}\0`,
      });
    }
    const tree = git(root, ['write-tree'], { index: true }).trim();
    git(root, ['update-ref', `refs/runs/${runId}/${label}`, tree]);
    return { tree, ignored, skipped, nested };
  });
}

export function changedPaths(root, preTree, postTree) {
  const fields = splitPaths(git(root, ['diff-tree', '-r', '--name-status', '--no-renames', '-z', preTree, postTree]));
  const changed = [];
  for (let i = 0; i < fields.length; i += 2) {
    const status = fields[i] === 'T' ? 'M' : fields[i];
    changed.push({ path: fields[i + 1], status });
  }
  return changed;
}

export function blobId(root, tree, relPath) {
  const entry = git(root, ['--literal-pathspecs', 'ls-tree', '-z', tree, '--', relPath]);
  if (!entry) return null;
  const [, type, id] = entry.slice(0, entry.indexOf('\t')).split(' ');
  return type === 'blob' ? id : null;
}

export function readBlob(root, tree, relPath) {
  const id = blobId(root, tree, relPath);
  return id ? git(root, ['cat-file', 'blob', id], { encoding: 'buffer' }) : null;
}

export function hashFile(root, relPath) {
  const file = path.resolve(root, relPath);
  try {
    fs.statSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  return git(root, ['hash-object', '--no-filters', '--', file]).trim();
}

function runTime(id) {
  return new Date(Number(id.slice(0, 4)), Number(id.slice(4, 6)) - 1, Number(id.slice(6, 8)),
    Number(id.slice(9, 11)), Number(id.slice(11, 13)), Number(id.slice(13, 15))).getTime();
}

export function prune(root, { days = 14, keep = 200, now = Date.now() } = {}) {
  if (!fs.existsSync(path.join(shadowDir(root), 'config'))) return { removed: [] };
  return withShadowLock(root, (dir) => {
    const refs = git(root, ['for-each-ref', '--format=%(refname)', 'refs/runs/']).trim().split('\n').filter(Boolean);
    const ids = new Set(listRuns({ root }).map((rec) => rec.id));
    for (const ref of refs) {
      const match = /^refs\/runs\/(\d{8}-\d{6}-[0-9a-f]{4})\/(?:pre|post)$/.exec(ref);
      if (match) ids.add(match[1]);
    }
    const sorted = [...ids].sort().reverse();
    const removed = sorted.filter((id, i) => i >= keep && runTime(id) < now - days * day);
    if (removed.length) {
      git(root, ['update-ref', '--stdin'], {
        input: removed.map((id) => `delete refs/runs/${id}/pre\ndelete refs/runs/${id}/post\n`).join(''),
      });
    }
    for (const id of removed) {
      fs.rmSync(runFile(id, root), { force: true });
      fs.rmSync(ignoredBaseline(root, id), { force: true });
    }
    const stamp = path.join(dir, 'last-gc');
    const lastGC = fs.existsSync(stamp) ? Number(fs.readFileSync(stamp, 'utf8')) : -Infinity;
    if (now - lastGC >= day) {
      git(root, ['gc', '--prune=now', '-q'], { index: true });
      fs.writeFileSync(stamp, `${now}\n`);
    }
    return { removed };
  });
}
