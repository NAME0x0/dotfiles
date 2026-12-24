import fs from 'node:fs';
import path from 'node:path';
import { HOME, newRunId, rootKey } from './config.mjs';

const runIdPattern = /^\d{8}-\d{6}-[0-9a-f]{4}$/;
const runsDir = () => path.join(process.env.SCRIPT_MODE_HOME || HOME, 'runs');

export function runFile(id, root) {
  if (!runIdPattern.test(id)) throw new Error('script-mode: blocked run record: invalid run id');
  return path.join(runsDir(), rootKey(root), `${id}.json`);
}

function compact(rec) {
  const clean = { ...rec };
  if (Array.isArray(clean.ignoredCreated)) {
    clean.ignoredCreated = Object.fromEntries(clean.ignoredCreated.map((rel) => [rel, rec.post?.ignored?.[rel] ?? {}]));
  }
  for (const label of ['pre', 'post']) {
    if (clean[label]) {
      const { ignored, ...snapshot } = clean[label];
      clean[label] = snapshot;
    }
  }
  return clean;
}

function save(rec) {
  const file = runFile(rec.id, rec.root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}-${newRunId()}.tmp`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(compact(rec))}\n`, { flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function entries(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function migrate() {
  for (const entry of entries(runsDir())) {
    if (!entry.isFile() || !runIdPattern.test(entry.name.slice(0, -5)) || !entry.name.endsWith('.json')) continue;
    const file = path.join(runsDir(), entry.name);
    const rec = readFile(file);
    if (!rec) continue;
    // A newer record wins if migration was interrupted after the atomic save.
    if (!fs.existsSync(runFile(rec.id, rec.root))) save(rec);
    fs.rmSync(file, { force: true });
  }
}

function readFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function writeRun(rec) {
  migrate();
  save(rec);
}

export function readRun(id, { root } = {}) {
  if (!runIdPattern.test(id)) throw new Error('script-mode: blocked run record: invalid run id');
  migrate();
  if (root !== undefined) return readFile(runFile(id, root));
  for (const entry of entries(runsDir())) {
    if (!entry.isDirectory() || !/^[0-9a-f]{16}$/.test(entry.name)) continue;
    const rec = readFile(path.join(runsDir(), entry.name, `${id}.json`));
    if (rec) return rec;
  }
  return null;
}

export function listRuns({ root } = {}) {
  migrate();
  const dirs = root === undefined ? entries(runsDir()).filter((entry) => entry.isDirectory()
    && /^[0-9a-f]{16}$/.test(entry.name)).map((entry) => path.join(runsDir(), entry.name))
    : [path.join(runsDir(), rootKey(root))];
  return dirs.flatMap((dir) => entries(dir).filter((entry) => entry.isFile() && entry.name.endsWith('.json')
    && runIdPattern.test(entry.name.slice(0, -5))).map((entry) => readFile(path.join(dir, entry.name))))
    .filter(Boolean)
    .sort((a, b) => b.id.localeCompare(a.id));
}

export function markRewound(id, result) {
  const rec = readRun(id);
  if (!rec) throw new Error('script-mode: blocked rewind: run not found');
  rec.rewound = { ...result, at: new Date().toISOString() };
  writeRun(rec);
}
