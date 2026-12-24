import crypto from 'node:crypto';
import nodeFs from 'node:fs';
import nodeOs from 'node:os';
import nodePath from 'node:path';
import url from 'node:url';

// Captured at module load; in a guarded run that is the preload, before any script runs.
const { JSON, String } = globalThis;
const path = Object.freeze({ ...nodePath });
const fs = Object.freeze({ readFileSync: nodeFs.readFileSync, statSync: nodeFs.statSync,
  realpathSync: Object.freeze({ native: nodeFs.realpathSync.native }) });
const os = Object.freeze({ homedir: nodeOs.homedir });
const { randomBytes } = crypto;
const { fileURLToPath } = url;

// Snapshots and the MCP SDK live here. Set SCRIPT_MODE_HOME to keep them on another drive.
export const HOME = process.env.SCRIPT_MODE_HOME ?? path.join(os.homedir(), '.script-mode', path.sep);
export const LIB = path.dirname(fileURLToPath(import.meta.url));

export function rootKey(root) {
  return crypto.createHash('sha1').update(path.resolve(root).toLowerCase()).digest('hex').slice(0, 16);
}

export function loadPolicy(file = process.env.SCRIPT_MODE_POLICY ?? path.join(LIB, 'policy.json')) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function rootRule(resolved) {
  const plain = resolved.replace(/^\\\\[?.]\\(?=[a-z]:\\)/i, '');
  if (plain === path.parse(plain).root) return 'drive root';
  const lower = plain.toLowerCase();
  const home = path.resolve(os.homedir()).toLowerCase();
  if (lower === home) return 'user home';
  if (home.startsWith(`${lower}${path.sep}`)) return 'ancestor of user home';
  for (const folder of [
    process.env.SystemRoot || 'C:/Windows',
    process.env.ProgramFiles || 'C:/Program Files',
    process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)',
  ]) {
    const protectedRoot = path.resolve(folder).toLowerCase();
    if (lower === protectedRoot || lower.startsWith(`${protectedRoot}${path.sep}`)) {
      return 'protected directory';
    }
  }
  return null;
}

export function checkRoot(root) {
  const deny = (rule) => ({ deny: `script-mode: blocked root: ${rule}` });
  // A bare drive letter resolves to that drive's current directory on Windows.
  if (/^[a-z]:[\\/]*$/i.test(root)) return deny('drive root');
  const resolved = path.resolve(root);
  const rule = rootRule(resolved);
  if (rule) return deny(rule);
  try {
    if (!fs.statSync(resolved).isDirectory()) return deny('root must be a folder');
    // Junctions and short names must not alias a forbidden root.
    const actualRule = rootRule(fs.realpathSync.native(resolved));
    if (actualRule) return deny(actualRule);
  } catch {
    return deny('root must exist');
  }
  return { ok: true, root: resolved };
}

export function newRunId(now = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  const date = `${String(now.getFullYear()).padStart(4, '0')}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${date}-${time}-${randomBytes(2).toString('hex')}`;
}
