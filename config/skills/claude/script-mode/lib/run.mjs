import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { checkRoot, LIB, newRunId, loadPolicy } from './config.mjs';
import { snapshot, prune, acquireRunLock, startRun, finishRun } from './snapshot.mjs';
import { writeRun } from './runs.mjs';

const expectedOrder = '<script> <root> [--apply] [--net] [--timeout <s>] [-- <args>]';
const badArgument = (token, reason) => new Error(`script-mode: blocked run: ${reason}: ${JSON.stringify(token ?? '<missing>')}; expected ${expectedOrder}`);

function parse(args) {
  const [script, root, ...rest] = args;
  if (!script || script.startsWith('--')) throw badArgument(script, 'expected script');
  if (!root || root.startsWith('--')) throw badArgument(root, 'expected root');
  let apply = false;
  let net = false;
  let timeout = 600;
  let scriptArgs = [];
  let previous = -1;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--') {
      scriptArgs = rest.slice(i + 1);
      break;
    }
    const order = ['--apply', '--net', '--timeout'].indexOf(arg);
    if (order < 0 || order <= previous) throw badArgument(arg, 'invalid argument order');
    previous = order;
    if (arg === '--apply') apply = true;
    else if (arg === '--net') net = true;
    else {
      const token = rest[++i];
      timeout = Number(token);
      if (!Number.isFinite(timeout) || timeout <= 0 || timeout * 1000 > 2_147_483_647) {
        throw badArgument(token, 'invalid timeout');
      }
    }
  }
  return { script: path.resolve(script), root, apply, net, timeout, scriptArgs };
}

function execute({ script, root, apply, net, timeout, scriptArgs }, id, nested) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(process.execPath, [
        '--permission', '--allow-fs-read=*', `--allow-fs-write=${root}`, '--allow-child-process',
        // Frozen intrinsics stop a script from patching the builtins that decide() and the guard call.
        ...(net ? ['--allow-net'] : []), '--frozen-intrinsics', '--import', pathToFileURL(path.join(LIB, 'guard.mjs')).href,
        script, root, ...(apply ? ['--apply'] : []), ...scriptArgs,
      ], {
        cwd: root,
        env: { ...process.env, SCRIPT_MODE_ROOT: root, SCRIPT_MODE_RUN: id,
          SCRIPT_MODE_NESTED: JSON.stringify(nested.map((rel) => path.resolve(root, rel))),
          SCRIPT_MODE_POLICY: process.env.SCRIPT_MODE_POLICY ?? path.join(LIB, 'policy.json'),
          SCRIPT_MODE_NET: net ? '1' : '0' },
        stdio: ['inherit', 'pipe', 'pipe'],
      });
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      resolve({ exitCode: 1, timedOut: false });
      return;
    }
    let characters = 0;
    let cut = false;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text) => {
      const output = text.slice(0, 20_000 - characters);
      process.stdout.write(output);
      characters += output.length;
      if (!cut && output.length < text.length) {
        cut = true;
        process.stdout.write('\n[script-mode: stdout cut at 20000 characters]');
      }
    });
    let pending = '';
    let warning = false;
    let lineOpen = false;
    const stderrLine = (line) => {
      if (lineOpen) {
        process.stderr.write(line);
        lineOpen = false;
        warning = false;
        return;
      }
      if (/^\(node:\d+\) SecurityWarning: The flag --allow-child-process must be used with extreme caution\. It could invalidate the permission model\.\r?\n?$/.test(line)
        || /^\(node:\d+\) ExperimentalWarning: Frozen intristics is an experimental feature and might change at any time\r?\n?$/.test(line)) {
        warning = true;
        return;
      }
      if (warning && /^\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)\r?\n?$/.test(line)) {
        warning = false;
        return;
      }
      warning = false;
      process.stderr.write(line);
    };
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (text) => {
      pending += text;
      let newline;
      while ((newline = pending.indexOf('\n')) !== -1) {
        stderrLine(pending.slice(0, newline + 1));
        pending = pending.slice(newline + 1);
      }
      // Only possible warning prefixes need buffering; ordinary partial lines stream now.
      if (pending && (lineOpen || !pending.startsWith('(') || pending.length > 512)) {
        process.stderr.write(pending);
        pending = '';
        lineOpen = true;
        warning = false;
      }
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32') {
        const result = spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'pipe' });
        if (result.error || result.status !== 0) child.kill('SIGKILL');
      } else child.kill('SIGKILL');
    }, timeout * 1000);
    child.on('error', (error) => process.stderr.write(`${error.message}\n`));
    child.on('close', (code) => {
      clearTimeout(timer);
      if (pending) stderrLine(pending);
      resolve({ exitCode: timedOut ? 124 : code ?? 1, timedOut });
    });
  });
}

function trailer(id, root, changed, nested) {
  const suffix = nested.length ? ` (nested repos not covered: ${nested.length})` : '';
  process.stderr.write(changed.length
    ? `script-mode: run ${id}: ${changed.length} files changed. Undo: /script-rewind ${id} or node "${LIB.replaceAll('\\', '/')}/rewind.mjs" ${id} --root "${root.replaceAll('\\', '/')}"${suffix}\n`
    : `script-mode: run ${id}: no changes${suffix}\n`);
}

async function main() {
  // Tool-policy overrides do not change which runtime this guard implementation was validated against.
  const validated = loadPolicy(path.join(LIB, 'policy.json')).runtime.node;
  if (process.version !== `v${validated}`) {
    process.stderr.write(`script-mode: blocked run: guard validated for Node ${validated}, found ${process.version}; re-run lib/tests/run.test.mjs and update policy.runtime.node\n`);
    return 2;
  }
  const options = parse(process.argv.slice(2));
  const checked = checkRoot(options.root);
  if (checked.deny) {
    process.stderr.write(`${checked.deny}; root ${JSON.stringify(options.root)}; expected ${expectedOrder}\n`);
    return 2;
  }
  const root = checked.root;
  options.root = root;
  try {
    if (!fs.statSync(options.script).isFile()) throw new Error('not a file');
  } catch {
    process.stderr.write(`${badArgument(options.script, 'script not found').message}\n`);
    return 2;
  }
  const id = newRunId();
  const started = new Date().toISOString();
  const release = acquireRunLock(root, { kind: 'run', id, timeout: options.timeout });
  try {
    const pre = snapshot(root, id, 'pre');
    const record = { id, root, script: options.script,
      args: [root, ...(options.apply ? ['--apply'] : []), ...options.scriptArgs],
      started, status: 'running', pid: process.pid, pre, changed: [], ignoredCreated: {}, ignoredModified: [], skipped: pre.skipped,
      nested: pre.nested,
      timedOut: false, rewound: null };
    startRun(record);
    const result = await execute(options, id, pre.nested);
    let post;
    try {
      post = snapshot(root, id, 'post');
    } catch (error) {
      // Preserve the pre tree and outcome even when the post snapshot is unavailable.
      writeRun({ ...record, ...result, ended: new Date().toISOString(), snapshotError: error.message });
      throw error;
    }
    const completed = finishRun(record, pre, post, { ...result, status: 'done' });
    trailer(id, root, completed.changed, completed.nested);
    prune(root);
    return result.exitCode;
  } finally {
    release();
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = error.exitCode ?? (error.message.includes('shadow index busy') ? 75 : 2);
}
