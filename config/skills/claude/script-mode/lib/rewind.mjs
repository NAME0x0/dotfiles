import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { blobId, readBlob, hashFile, shadowDir, withRootLock, acquireRunLock, finalizeStaleRuns } from './snapshot.mjs';
import { readRun, listRuns, writeRun, markRewound } from './runs.mjs';

const blocked = (rule) => new Error(`script-mode: blocked rewind: ${rule}`);

function stat(file) {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

function parents(rel) {
  const dirs = [];
  for (let dir = path.posix.dirname(rel); dir !== '.'; dir = path.posix.dirname(dir)) dirs.push(dir);
  return dirs;
}

function usablePath(root, rel) {
  // A later directory replacement must not redirect a restore outside the root.
  const abs = path.resolve(root, rel);
  const relative = path.relative(root, abs);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw blocked('path outside root');
  }
  return parents(rel).every((dir) => {
    const info = stat(path.join(root, dir));
    return !info || info.isDirectory();
  });
}

function restore(root, rel, bytes) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const temp = path.join(path.dirname(abs), `.script-mode-rewind-${process.pid}-${randomBytes(8).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(temp, bytes, { flag: 'wx' });
    fs.renameSync(temp, abs);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function emptyDirectories(record, result) {
  const candidates = new Set([...record.changed.map((entry) => entry.path), ...Object.keys(record.ignoredCreated)].flatMap(parents));
  if (!candidates.size) return [];
  // Trees contain files, not empty directories. A pre file proves all its parents existed.
  const files = execFileSync('git', [
    '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'core.longpaths=true',
    `--git-dir=${shadowDir(record.root)}`, 'ls-tree', '-r', '--name-only', '-z', record.pre.tree,
  ], { cwd: record.root, encoding: 'utf8', stdio: 'pipe', maxBuffer: 128 * 1024 * 1024 }).split('\0').filter(Boolean);
  const existed = new Set(files.flatMap(parents));
  const deleted = new Set(result.deleted);
  return [...candidates].filter((dir) => {
    if (existed.has(dir) || !usablePath(record.root, dir) || !stat(path.join(record.root, dir))?.isDirectory()) return false;
    if (result.restored.some((rel) => rel.startsWith(`${dir}/`))) return false;
    // Also predicts the dry-run result: deleted files disappear, their folders stay.
    return fs.readdirSync(path.join(record.root, dir), { withFileTypes: true })
      .every((entry) => !entry.isDirectory() && deleted.has(`${dir}/${entry.name}`));
  }).sort();
}

export function rewind(id, { dryRun = false, force = false } = {}) {
  const initial = readRun(id);
  if (!initial) throw blocked('run not found');
  return rewindRoot(initial.root, id, { dryRun, force });
}

function rewindRoot(root, id, options) {
  const release = acquireRunLock(root, { kind: 'rewind', id: id ?? '--last' });
  try {
    return withRootLock(root, () => {
      // Resolve --last while locked, including when no run has been recorded yet.
      const selected = id ?? lastRunId(root);
      if (!selected) throw blocked('run not found');
      return rewindLocked(selected, options);
    });
  } finally {
    release();
  }
}

function rewindLocked(id, { dryRun, force }) {
  // Reread after acquiring both locks, in case the snapshot lock made us wait.
  const record = readRun(id);
  if (!record) throw blocked('run not found');
  if (!record.post) throw blocked('run has no post snapshot');
  if (record.rewound) {
    const { at, ...saved } = record.rewound;
    return { ...saved, already: true };
  }
  // Validate all statuses and load every restore buffer before touching working files.
  for (const { path: rel, status } of record.changed) {
    if (!['M', 'A', 'D'].includes(status)) throw blocked(`invalid change status: ${status}`);
    usablePath(record.root, rel);
  }
  const changes = record.changed.map(({ path: rel, status }) => {
    let bytes = null;
    let preId = null;
    if (status !== 'A') {
      try {
        preId = blobId(record.root, record.pre.tree, rel);
        bytes = readBlob(record.root, record.pre.tree, rel);
      } catch {
        throw blocked(`pre blob unreadable: ${rel}`);
      }
      if (bytes === null) throw blocked(`pre blob missing: ${rel}`);
    }
    return { rel, status, preId, bytes };
  });
  const result = { id, root: record.root, restored: [], deleted: [], conflicts: [], alreadyDone: [],
    notCovered: [...record.skipped], notRestorable: [...record.ignoredModified], emptyDirsLeft: [], already: false };
  if (record.status === 'interrupted') {
    result.warning = 'interrupted run: files may have changed after it stopped; review --dry-run first';
  }
  for (const { rel, status, preId, bytes } of changes) {
    const info = stat(path.join(record.root, rel));
    // Absence also includes a parent replaced by a restored file (file/folder swaps).
    if (status === 'A' && !info) {
      result.alreadyDone.push(rel);
      continue;
    }
    if (!usablePath(record.root, rel) || (info && !info.isFile())) {
      result.conflicts.push(rel);
      continue;
    }
    const current = info ? hashFile(record.root, rel) : null;
    if (status !== 'A' && current === preId) {
      result.alreadyDone.push(rel);
      continue;
    }
    if (!force && current !== blobId(record.root, record.post.tree, rel)) {
      result.conflicts.push(rel);
      continue;
    }
    if (status === 'A') {
      if (!dryRun && info) fs.unlinkSync(path.join(record.root, rel));
      result.deleted.push(rel);
    } else {
      if (!dryRun) restore(record.root, rel, bytes);
      result.restored.push(rel);
    }
  }
  for (const [rel, post] of Object.entries(record.ignoredCreated)) {
    const info = stat(path.join(record.root, rel));
    if (!info) {
      result.alreadyDone.push(rel);
      continue;
    }
    if (!usablePath(record.root, rel) || (info && !info.isFile())
      || (!force && (!post || info.size !== post.size || info.mtimeMs !== post.mtimeMs))) {
      result.conflicts.push(rel);
      continue;
    }
    if (!dryRun && info) fs.unlinkSync(path.join(record.root, rel));
    result.deleted.push(rel);
  }
  result.emptyDirsLeft = emptyDirectories(record, result);
  if (result.conflicts.length) {
    const conflicting = new Set(result.conflicts);
    result.newerRuns = listRuns({ root: record.root }).filter((run) => run.id > id && !run.rewound
      && [...run.changed.map((entry) => entry.path), ...Object.keys(run.ignoredCreated)].some((rel) => conflicting.has(rel)))
      .map((run) => run.id);
  }
  if (!dryRun) {
    if (!result.conflicts.length) markRewound(id, result);
    else {
      record.rewound = null;
      record.rewindAttempts ??= [];
      record.rewindAttempts.push({ at: new Date().toISOString(), restored: result.restored,
        deleted: result.deleted, conflicts: result.conflicts });
      writeRun(record);
    }
  }
  return result;
}

export function lastRunId(root) {
  return listRuns({ root }).find((record) => record.post && !record.rewound
    && (record.changed.length || Object.keys(record.ignoredCreated).length))?.id ?? null;
}

function parse(args) {
  let root = process.cwd();
  let selection;
  let dryRun = false;
  let force = false;
  let all = false;
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (seen.has(arg)) throw blocked('duplicate argument');
    seen.add(arg);
    if (arg === '--root') {
      const value = args[++i];
      if (!value || value.startsWith('--')) throw blocked('expected root');
      root = path.resolve(value);
    } else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--force') force = true;
    else if (arg === '--all') all = true;
    else if (arg === '--list' || arg === '--last' || /^\d{8}-\d{6}-[0-9a-f]{4}$/.test(arg)) {
      if (selection) throw blocked('expected one run id, --last or --list');
      selection = arg;
    } else throw blocked('invalid argument');
  }
  if (!selection || (selection === '--list' && (dryRun || force))
    || (all && selection !== '--list' && selection !== '--last')) throw blocked('invalid arguments');
  return { root, selection, dryRun, force, all };
}

function main(args) {
  const { root, selection, dryRun, force, all } = parse(args);
  if (selection === '--list') {
    const filter = all ? {} : { root };
    finalizeStaleRuns(filter);
    const rows = listRuns(filter).map((record) => ({
      id: record.id, started: record.started, script: record.script, exitCode: record.exitCode,
      root: record.root, status: record.status ?? (record.post ? 'done' : 'refused'),
      changed: record.changed.length, rewound: Boolean(record.rewound),
    }));
    process.stdout.write(`${JSON.stringify(rows)}\n`);
    return 0;
  }
  let selected = selection;
  if (selection === '--last' && all) {
    finalizeStaleRuns();
    selected = lastRunId();
    if (!selected) throw blocked('run not found');
  }
  const result = selected === '--last' ? rewindRoot(root, null, { dryRun, force })
    : rewind(selected, { dryRun, force });
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (result.newerRuns?.length) process.stderr.write(`script-mode: rewind newer runs first: ${result.newerRuns.join(', ')}\n`);
  return result.conflicts.length ? 3 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = error.exitCode ?? 2;
  }
}
