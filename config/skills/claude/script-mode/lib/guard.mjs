import nodePath from 'node:path';
import nodeOs from 'node:os';
import crypto from 'node:crypto';
import events from 'node:events';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import url from 'node:url';
import util from 'node:util';
import { HOME, LIB, loadPolicy } from './config.mjs';
import { decide, splitCommand } from './decide.mjs';
import { findServer, mcpAllowances } from './mcpconfig.mjs';

// Module-scope copies: a script can replace any globalThis property after this preload has run.
const { AbortSignal, Array, ArrayBuffer, Boolean, Buffer, Error, Headers, JSON, Number, Object, Promise, Reflect,
  Request, String, TypeError, URL, Uint8Array } = globalThis;
const require = createRequire(import.meta.url);
const cp = require('node:child_process');
const fs = require('node:fs');
const path = Object.freeze({ ...nodePath });
const os = Object.freeze({ homedir: nodeOs.homedir });
// Node APIs that the checks call, captured before the script runs; a check never reads them from a live object.
const nodeApi = Object.freeze({
  platform: process.platform,
  cwd: process.cwd.bind(process),
  nextTick: process.nextTick.bind(process),
  writeStderr: process.stderr.write.bind(process.stderr),
  bufferFrom: Buffer.from.bind(Buffer),
  bufferText: Function.prototype.call.bind(Buffer.prototype.toString),
  isUint8Array: util.types.isUint8Array,
  isProxy: util.types.isProxy,
  realpath: fs.realpathSync.native,
  lstat: fs.lstatSync,
  readFile: fs.readFileSync,
  writeFlags: fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_APPEND | fs.constants.O_CREAT
    | fs.constants.O_TRUNC,
  fileURLToPath: url.fileURLToPath,
  urlToHttpOptions: url.urlToHttpOptions,
  sha256: ((createHash) => {
    const hashProto = Object.getPrototypeOf(createHash('sha256'));
    const update = Function.prototype.call.bind(hashProto.update);
    const digest = Function.prototype.call.bind(hashProto.digest);
    return (bytes) => digest(update(createHash('sha256'), bytes), 'hex');
  })(crypto.createHash),
  EventEmitter: events.EventEmitter,
  promisifyCustom: util.promisify.custom,
});
// Reads an accessor from the class prototype as it was at load, not as the script may have redefined it.
const getter = (Class, name) => {
  const { get } = Object.getOwnPropertyDescriptor(Class.prototype, name);
  return (value) => Reflect.apply(get, value, []);
};
const originalFetch = globalThis.fetch;
const trustedEnv = Object.freeze({ ...process.env });
const invoke = Reflect.apply;
const signalAborted = getter(AbortSignal, 'aborted');
// The approved call (a frozen { file, args, cwd, envPairs, windowsHide, windowsVerbatimArguments }) while an
// async wrapper runs.
let spawnPermit = null;
// Node 25 internal/process/permission availableFlags(), plus the flag child_process.js adds to that list.
const permissionFlags = ['--allow-fs-read', '--allow-fs-write', '--allow-addons', '--allow-child-process',
  '--allow-net', '--allow-inspector', '--allow-wasi', '--allow-worker', '--permission'];

function blocked(message) {
  nodeApi.writeStderr(`${message}\n`);
  return new Error(message);
}

export function normalizeCall(fnName, args) {
  const [command, second, third] = args;
  const exec = fnName === 'exec' || fnName === 'execSync';
  const values = !exec && Array.isArray(second) ? second : [];
  const candidate = exec ? second : Array.isArray(second) || second == null ? third : second;
  const opts = candidate && typeof candidate === 'object' ? { ...candidate } : {};
  const argv = fnName === 'fork' ? ['node', command, ...values] : [command, ...values];
  // Objects become strings once here, so the value decide() checks is the value the child gets.
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] != null) argv[i] = `${argv[i]}`;
  }
  let shellString = argv[0] ?? '';
  for (let i = 1; i < argv.length; i++) shellString += ` ${argv[i] ?? ''}`;
  return { argv, ...(exec || opts.shell ? { shellString } : {}), opts };
}

// Mirrors normalizeSpawnArguments: the permission flags copied into NODE_OPTIONS, then the win32 sort
// and case-insensitive duplicate filter.
export function envPairs(env, { args = [], execArgv = [], permission = false, platform = nodeApi.platform } = {}) {
  const vars = { __proto__: null, ...env };
  if (permission && !args.includes('--permission') && !vars.NODE_OPTIONS?.includes('--permission')) {
    for (const arg of execArgv) {
      for (const flag of permissionFlags) {
        if (arg.startsWith(flag)) vars.NODE_OPTIONS = vars.NODE_OPTIONS ? `${vars.NODE_OPTIONS} ${arg}` : arg;
      }
    }
  }
  let keys = Object.keys(vars);
  if (platform === 'win32') {
    const seen = new Set();
    keys = keys.sort().filter((key) => !seen.has(key.toUpperCase()) && seen.add(key.toUpperCase()));
  }
  return keys.filter((key) => vars[key] !== undefined).map((key) => `${key}=${vars[key]}`);
}

export function childEnv(env) {
  const clean = {};
  for (const [key, value] of Object.entries(env)) {
    if (/^(?:GIT_|npm_config_|YQ_)/i.test(key)
      || /^(?:PAGER|EDITOR|VISUAL|RIPGREP_CONFIG_PATH|NODE_OPTIONS|NODE_PATH|NoDefaultCurrentDirectoryInExePath)$/i.test(key)) continue;
    clean[key] = value;
  }
  clean.NoDefaultCurrentDirectoryInExePath = '1';
  clean.GIT_CONFIG_COUNT = '1';
  clean.GIT_CONFIG_KEY_0 = 'safe.bareRepository';
  clean.GIT_CONFIG_VALUE_0 = 'explicit';
  clean.GIT_OPTIONAL_LOCKS = '0';
  return clean;
}

export function shellPath(env) {
  const get = (name) => Object.entries(env).find(([key]) => key.toLowerCase() === name)?.[1];
  return get('comspec') || path.win32.join(get('systemroot') || 'C:\\Windows', 'System32', 'cmd.exe');
}

function windowsComponents(file) {
  return file.slice(path.parse(file).root.length).split(path.sep);
}

function normalizedSpelling(file) {
  if (nodeApi.platform !== 'win32') return file;
  return path.join(path.parse(file).root,
    ...windowsComponents(file).map((part) => part.split(':')[0].replace(/[. ]+$/, '')));
}

export function protectedWrite(absPath, root) {
  const base = normalizedSpelling(path.resolve(root)).toLowerCase();
  const file = normalizedSpelling(path.resolve(absPath)).toLowerCase();
  return file.startsWith(`${base}${path.sep}`) && path.relative(base, file).split(path.sep).includes('.git');
}

// A path argument becomes one string, and Node gets that string: a getter or a Proxy cannot answer twice.
// Bytes (Buffer or any Uint8Array) and URL-shaped objects are what Node itself accepts as paths.
function pathText(value) {
  if (value === null || typeof value !== 'object') return value;
  if (nodeApi.isUint8Array(value)) return nodeApi.bufferText(nodeApi.bufferFrom(value));
  return nodeApi.fileURLToPath(value);
}

// Windows namespaces and short names must resolve to the same protected target. Either separator opens the
// namespace. Only the drive form (X:...) and the long UNC form are stripped; writes refuse the UNC form below.
function stripNamespace(value) {
  return value.replace(/^[\\/]{2}[?.][\\/]UNC[\\/]/i, '\\\\').replace(/^[\\/]{2}[?.][\\/](?=[A-Za-z]:)/, '');
}

// \\.\nul, \\.\pipe\x, \\?\GLOBALROOT\...: a \\.\ or \\?\ path with no drive after the prefix names a device.
// As ruled, this includes the long UNC form \\?\UNC\...; only \\.\X:... and \\?\X:... stay allowed.
function devicePath(value) {
  return nodeApi.platform === 'win32' && /^[\\/]{2}[?.][\\/]/.test(value) && !/^[\\/]{2}[?.][\\/][A-Za-z]:/.test(value);
}

// Windows maps these names to devices by the base name before the first dot, without trailing spaces. Node
// writes them as literal files through \\?\, and git add then fails on the root. CONIN$, CONOUT$ and LPT0
// are beyond the ruled set: git add also failed on those literal files (round 5 probe).
const reservedName = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9\u00b9\u00b2\u00b3]|LPT[0-9\u00b9\u00b2\u00b3])$/i;
function reservedComponent(part) {
  return reservedName.test(part.split(':')[0].split('.')[0].replace(/ +$/, ''));
}

// C:x names the per-drive cwd, which path.resolve reads from the live process.env.
function driveRelative(value) {
  return nodeApi.platform === 'win32' && /^[A-Za-z]:(?![\\/])/.test(stripNamespace(value));
}

function resolvedTarget(value) {
  if (typeof value !== 'string') return null;
  // Callers deny drive-relative forms first; this stops one from reaching path.resolve.
  if (driveRelative(value)) throw blocked('script-mode: blocked write: drive-relative paths not allowed');
  // Only the captured cwd joins a relative path.
  return path.resolve(nodeApi.cwd(), stripNamespace(value));
}

function normalizeTarget(value) {
  const resolved = resolvedTarget(value);
  if (resolved === null) return null;
  let ancestor = normalizedSpelling(resolved);
  const tail = [];
  for (;;) {
    try {
      return path.join(nodeApi.realpath(ancestor), ...tail);
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
      const parent = path.dirname(ancestor);
      if (parent === ancestor) throw error;
      tail.unshift(path.basename(ancestor));
      ancestor = parent;
    }
  }
}

function deniedChild(error, callback) {
  // No OS process is started for a refusal. Deliver errors after listeners can attach.
  const child = Object.assign(new nodeApi.EventEmitter(), {
    pid: undefined, stdin: null, stdout: null, stderr: null, stdio: [null, null, null],
    killed: false, exitCode: null, signalCode: null, kill: () => false,
    ref() { return this; }, unref() { return this; },
  });
  nodeApi.nextTick(() => {
    if (callback) callback(error, '', '');
    else child.emit('error', error);
    child.emit('close', -1, null);
  });
  return child;
}

function nestedWrite(nested, target, ancestors = false) {
  const absolute = normalizeTarget(target).toLowerCase();
  const repository = nested.find(({ dir }) => {
    const base = dir.toLowerCase();
    return absolute === base || absolute.startsWith(`${base}${path.sep}`)
      || (ancestors && base.startsWith(`${absolute}${path.sep}`));
  });
  return repository ? `script-mode: blocked write: nested repository ${repository.rel} is not covered; use it as the root` : null;
}

function patchChildren(root, policy, pkgChanged, mcpArgv, claudeJson, nested) {
  const keys = ['cwd', 'encoding', 'input', 'timeout', 'maxBuffer', 'killSignal', 'stdio',
    'signal', 'windowsHide', 'shell'];
  const names = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
  const originals = Object.fromEntries(names.map((name) => [name, cp[name]]));
  // Built before script code runs, so later changes to builtins or process.env cannot alter them.
  const childVars = Object.freeze(childEnv(trustedEnv));
  const shell = shellPath(trustedEnv);
  const cmdShell = nodeApi.platform === 'win32' && /^(?:.*\\)?cmd(?:\.exe)?$/i.test(shell);
  // Node adds no NODE_OPTIONS when the child's own args already hold --permission.
  const childPairs = [false, true].map((explicit) => Object.freeze(envPairs(childVars, {
    args: explicit ? ['--permission'] : [], execArgv: process.execArgv, permission: process.permission !== undefined,
  })));
  // Configured MCP programs are trusted. Keep their env separate from Node's inherited permission flags.
  const mcpPairs = Object.create(null);
  for (const name of Object.keys(policy.mcp.servers)) {
    let server;
    try {
      server = findServer(name, { root, claudeJson, policy });
    } catch (error) {
      if (error.message === `script-mode: blocked mcp: server ${name} not configured`) continue;
      throw error;
    }
    if (server.type !== 'stdio') continue;
    const vars = childEnv({ ...trustedEnv, ...server.env });
    // Configured NODE_OPTIONS stays stripped; only the runner's original value may be restored.
    if (Object.hasOwn(trustedEnv, 'NODE_OPTIONS')) vars.NODE_OPTIONS = trustedEnv.NODE_OPTIONS;
    mcpPairs[JSON.stringify([server.command, ...server.args])] ??= Object.freeze(envPairs(vars));
  }
  // The same { file, args, windowsHide } that normalizeSpawnArguments builds for the guard's own call. The permit
  // and its arrays are frozen and never leave the guard: Node and the script only get copies.
  const permitFor = (argv, shellString, cwd, windowsHide) => {
    const args = shellString === undefined ? argv.slice()
      : cmdShell ? [shell, '/d', '/s', '/c', `"${shellString}"`] : [shell, '-c', shellString];
    let explicit = 0;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--permission') explicit = 1;
    }
    return Object.freeze({ file: args[0], args: Object.freeze(args), cwd,
      envPairs: mcpPairs[JSON.stringify(argv)] ?? childPairs[explicit],
      windowsHide, windowsVerbatimArguments: shellString !== undefined && cmdShell });
  };
  // Node appends exactly these two pairs to envPairs for an 'ipc' stdio entry. The handle gate keeps them only
  // when they are the last two and that stdio slot is Node's IPC pipe; it ignores every other caller entry.
  const ipcPairs = (env, stdio) => {
    if (!Array.isArray(env) || !Array.isArray(stdio)) return [];
    const length = env.length;
    if (typeof length !== 'number' || length < 2) return [];
    const fdPair = env[length - 2];
    const modePair = env[length - 1];
    if (typeof fdPair !== 'string' || typeof modePair !== 'string') return [];
    const fd = /^NODE_CHANNEL_FD=(\d{1,3})$/.exec(fdPair);
    if (fd === null || !/^NODE_CHANNEL_SERIALIZATION_MODE=(?:json|advanced)$/.test(modePair)) return [];
    const entry = stdio[Number(fd[1])];
    return entry !== null && typeof entry === 'object' && entry.type === 'pipe' && entry.ipc === true
      ? [fdPair, modePair] : [];
  };
  // Reads of file and args can run script getters, so callers read them before the permit. A getter that
  // consumes the permit in between makes the final check fail.
  const sameCall = (permit, file, args) => {
    let same = permit !== null && file === permit.file && args != null && args.length === permit.args.length;
    for (let i = 0; same && i < permit.args.length; i++) same = args[i] === permit.args[i];
    return same && spawnPermit === permit;
  };
  // Every async child (spawn, exec, execFile, fork) reaches the native Process handle's spawn. The permit is
  // matched and consumed there, below anything a script can replace.
  const sample = new cp.ChildProcess()._handle;
  const processHandle = Object.getPrototypeOf(sample);
  const nativeSpawn = processHandle.spawn;
  const providerType = processHandle.getProviderType;
  const processProvider = invoke(providerType, sample, []);
  // Genuine: not a Proxy, the captured prototype, and a native Process receiver (other objects throw
  // Illegal invocation). None of these checks runs script code.
  const genuineHandle = (handle) => {
    if (handle === null || typeof handle !== 'object' || nodeApi.isProxy(handle)
      || Object.getPrototypeOf(handle) !== processHandle) return false;
    try {
      return invoke(providerType, handle, []) === processProvider;
    } catch {
      return false;
    }
  };
  Object.defineProperty(processHandle, 'spawn', { writable: false, configurable: false, value: function (options) {
    // The incoming options may come from a swapped handle; they can run getters, so read them before the permit.
    const file = options?.file;
    const args = options?.args;
    const stdio = options?.stdio;
    const ipc = ipcPairs(options?.envPairs, stdio);
    const permit = spawnPermit;
    if (!genuineHandle(this) || !sameCall(permit, file, args)) {
      throw blocked('script-mode: blocked spawn: direct process handle not allowed');
    }
    spawnPermit = null;
    // The native spawn reads only these keys. All but stdio and the IPC pairs come from the permit, as fresh copies.
    return invoke(nativeSpawn, this, [{ __proto__: null, file: permit.file, args: permit.args.slice(), cwd: permit.cwd,
      envPairs: [...permit.envPairs, ...ipc], stdio, windowsHide: permit.windowsHide,
      windowsVerbatimArguments: permit.windowsVerbatimArguments, detached: false }]);
  } });
  // First gate: refuses early, but the handle above holds the authority.
  const prototypeSpawn = cp.ChildProcess.prototype.spawn;
  cp.ChildProcess.prototype.spawn = function (options) {
    const file = options?.file;
    const args = options?.args;
    const handle = this?._handle;
    const permit = spawnPermit;
    if (!genuineHandle(handle) || Object.hasOwn(handle, 'spawn')) {
      throw blocked('script-mode: blocked spawn: swapped process handle not allowed');
    }
    if (!sameCall(permit, file, args)) throw blocked('script-mode: blocked spawn: direct ChildProcess not allowed');
    // A fresh object: writes to a script-made options object can hit its setters. Every permit value is a copy:
    // Node hands args to a spawnargs setter, and the whole object to this._handle.spawn, which a script can swap.
    return invoke(prototypeSpawn, this, [{ __proto__: null, ...options, file: permit.file, args: permit.args.slice(),
      cwd: permit.cwd, envPairs: permit.envPairs.slice(), windowsHide: permit.windowsHide,
      windowsVerbatimArguments: permit.windowsVerbatimArguments, detached: false, uid: undefined, gid: undefined }]);
  };
  for (const name of names) {
    // Sync forms do not use ChildProcess.prototype.spawn, so they never arm a permit.
    const armsPermit = ['spawn', 'exec', 'execFile'].includes(name);
    cp[name] = function (...args) {
      const { argv, shellString, opts } = normalizeCall(name, args);
      const what = argv.slice(0, 2).join(' ');
      let result;
      let cwd;
      if (name === 'fork') {
        result = { deny: 'script-mode: blocked fork: fork not allowed' };
      } else if (opts.windowsVerbatimArguments === true) {
        result = { deny: `script-mode: blocked ${what}: verbatim arguments not allowed` };
      } else if (typeof opts.shell === 'string') {
        result = { deny: `script-mode: blocked ${what}: shell not allowed` };
      } else {
        const cwdText = pathText(opts.cwd ?? '.');
        if (typeof cwdText === 'string' && driveRelative(cwdText)) {
          // path.resolve would read the drive's cwd from the live process.env.
          result = { deny: `script-mode: blocked ${what}: drive-relative paths not allowed` };
        } else {
          cwd = path.resolve(nodeApi.cwd(), cwdText);
          const command = shellString === undefined ? argv : splitCommand(shellString, { platform: nodeApi.platform });
          result = Array.isArray(command) ? decide(command, {
            root, cwd, policy, pkgChanged, mcpArgv,
          }) : command;
          if (result.ok && Array.isArray(command)) {
            const tool = path.basename(command[0]).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
            if (policy.tools.pathChecked.includes(tool)) {
              const targets = command.slice(tool === 'sd' ? 3 : 2).filter((arg) => !arg.startsWith('-'));
              const message = nestedWrite(nested, cwd) || (targets.length ? targets : tool === 'sd' ? [] : ['.'])
                .map((target) => nestedWrite(nested, path.resolve(cwd, target), true)).find(Boolean);
              if (message) result = { deny: message };
            }
          }
        }
      }
      if (result.deny) {
        const error = blocked(result.deny);
        if (name.endsWith('Sync')) throw error;
        const callback = ['exec', 'execFile'].includes(name) && typeof args.at(-1) === 'function' ? args.at(-1) : null;
        return deniedChild(error, callback);
      }
      const vetted = Object.fromEntries(keys.filter((key) => Object.hasOwn(opts, key)).map((key) => [key, opts[key]]));
      vetted.cwd = cwd;
      // Coercions and getters must run before any spawn permit exists.
      for (const key of ['encoding', 'killSignal']) {
        if (vetted[key] != null) vetted[key] = String(vetted[key]);
      }
      for (const key of ['timeout', 'maxBuffer']) {
        if (vetted[key] !== undefined) vetted[key] = Number(vetted[key]);
      }
      if (Object.hasOwn(vetted, 'windowsHide')) vetted.windowsHide = Boolean(vetted.windowsHide);
      if (ArrayBuffer.isView(vetted.input)) {
        vetted.input = nodeApi.bufferFrom(new Uint8Array(vetted.input.buffer, vetted.input.byteOffset, vetted.input.byteLength));
      } else if (vetted.input != null) vetted.input = String(vetted.input);
      if (vetted.stdio != null) {
        vetted.stdio = Array.isArray(vetted.stdio) ? Array.from(vetted.stdio, (entry) => {
          if (entry == null || typeof entry === 'string' || typeof entry === 'number') return entry;
          const fd = Number(entry.fd);
          if (!Number.isInteger(fd) || fd < 0) throw blocked(`script-mode: blocked ${what}: stdio must use file descriptors`);
          return fd;
        }) : String(vetted.stdio);
      }
      const signal = vetted.signal;
      delete vetted.signal;
      try {
        if (signal instanceof AbortSignal) {
          signalAborted(signal);
          vetted.signal = signal;
        }
      } catch {
        // A prototype alone does not give a lookalike the AbortSignal internal state.
      }
      // No prototype: Node reads env with for...in, which also lists inherited keys.
      vetted.env = { __proto__: null, ...childVars };
      if (shellString !== undefined) vetted.shell = shell;
      const callback = typeof args.at(-1) === 'function' ? args.at(-1) : undefined;
      const callbacks = callback ? [callback] : [];
      // Native exec re-enters exported execFile; use its captured implementation.
      const original = name === 'exec' ? originals.execFile : originals[name];
      // A shell gets the one command string decide() split, so Node joins nothing itself.
      const callArgs = name === 'execSync' ? [shellString, vetted]
        : [shellString ?? argv[0], shellString === undefined ? argv.slice(1) : [], vetted, ...callbacks];
      if (!armsPermit) return invoke(original, this, callArgs);
      // Node turns the option into !!windowsHide for every async form.
      spawnPermit = permitFor(argv, shellString, cwd, vetted.windowsHide === true);
      try {
        return invoke(original, this, callArgs);
      } finally {
        spawnPermit = null;
      }
    };
    if (name === 'exec' || name === 'execFile') {
      // Node's own promisify.custom calls the unguarded original; this one resolves { stdout, stderr } via the wrapper.
      const wrapper = cp[name];
      Object.defineProperty(wrapper, nodeApi.promisifyCustom, { enumerable: false, value: (...args) => {
        const { promise, resolve, reject } = Promise.withResolvers();
        promise.child = wrapper(...args, (err, stdout, stderr) => {
          if (err === null) return resolve({ stdout, stderr });
          err.stdout = stdout;
          err.stderr = stderr;
          return reject(err);
        });
        return promise;
      } });
    }
  }
}

function patchFiles(root, nested) {
  const promises = fs.promises;
  const canonicalRoot = normalizeTarget(root);
  const inside = (file, base) => file.toLowerCase() === base.toLowerCase()
    || file.toLowerCase().startsWith(`${base.toLowerCase()}${path.sep}`);
  const toolDirs = [LIB, trustedEnv.SCRIPT_MODE_HOME || HOME].map(normalizeTarget)
    .filter((dir) => inside(dir, canonicalRoot));
  const writes = (flags = 'r') => typeof flags === 'number' ? (flags & nodeApi.writeFlags) !== 0 : /[wa+]/.test(flags);
  // The argument positions that name a path the call writes.
  const pathIndexes = (name) => name === 'rename' ? [0, 1] : ['copyFile', 'cp'].includes(name) ? [1] : [0];
  const trailingSeparator = nodeApi.platform === 'win32' ? /[\\/]$/ : /\/$/;
  // Node gets the absolute path the rule checked, never the relative or drive-relative text. A trailing
  // separator stays, because mkdtemp('dir/') creates inside dir. '' stays: Node rejects it.
  const forwarded = (text, resolved) => text === '' ? text
    : trailingSeparator.test(text) && !resolved.endsWith(path.sep) ? `${resolved}${path.sep}` : resolved;
  // Returns { message } for a refusal, or { args } to pass on (a file descriptor number stays as it is).
  const check = (name, raw) => {
    const args = [...raw];
    for (const index of pathIndexes(name)) {
      if (index < args.length) args[index] = pathText(args[index]);
    }
    if (['rm', 'rmdir', 'unlink'].includes(name)) return { message: 'script-mode: blocked delete: deletes stay outside scripts' };
    if (['symlink', 'link'].includes(name)) return { message: 'script-mode: blocked link: links can escape root' };
    if (name === 'open' && !writes(args[1])) return { args };
    for (const index of pathIndexes(name)) {
      const text = args[index];
      if (typeof text !== 'string') continue;
      if (devicePath(text)) return { message: 'script-mode: blocked write: device paths not allowed' };
      if (driveRelative(text)) return { message: 'script-mode: blocked write: drive-relative paths not allowed' };
      const resolved = resolvedTarget(text);
      // Before realpath: a reserved name in an ancestor would otherwise reach the device.
      if (nodeApi.platform === 'win32' && windowsComponents(resolved).some(reservedComponent)) {
        return { message: 'script-mode: blocked write: device paths not allowed' };
      }
      const absolute = normalizeTarget(resolved);
      const nestedMessage = nestedWrite(nested, absolute, name === 'rename');
      if (nestedMessage) return { message: nestedMessage };
      if (protectedWrite(absolute, canonicalRoot)) return { message: 'script-mode: blocked write: .git is protected' };
      if (toolDirs.some((dir) => inside(absolute, dir) || (name === 'rename' && inside(dir, absolute)))) {
        return { message: 'script-mode: blocked write: script-mode files are protected' };
      }
      if (nodeApi.platform === 'win32' && windowsComponents(resolved).some((part) => part.includes(':'))) {
        return { message: 'script-mode: blocked write: alternate data streams not allowed' };
      }
      if (windowsComponents(stripNamespace(text).replaceAll('/', path.sep))
        .some((part) => part !== '.' && part !== '..' && /[. ]$/.test(part))) {
        return { message: 'script-mode: blocked write: names ending in a dot or space are not allowed' };
      }
      args[index] = forwarded(text, resolved);
    }
    return { args };
  };
  const copyArgs = (args) => {
    const options = args[2] && typeof args[2] === 'object' ? args[2] : {};
    const filter = (source, destination) => {
      const { message } = check('writeFile', [destination]);
      if (message) throw blocked(message);
      // cp visits descendants internally, without going through exported fs wrappers.
      if (!options.dereference && nodeApi.lstat(source).isSymbolicLink()) {
        throw blocked('script-mode: blocked link: links can escape root');
      }
      return options.filter ? options.filter(source, destination) : true;
    };
    return [args[0], args[1], { ...options, filter },
      ...(typeof args.at(-1) === 'function' ? [args.at(-1)] : [])];
  };
  const names = ['rm', 'rmdir', 'unlink', 'symlink', 'link', 'writeFile', 'appendFile', 'open',
    'copyFile', 'cp', 'rename', 'mkdir', 'truncate', 'chmod', 'utimes',
    'mkdtemp', 'mkdtempDisposable', 'lutimes', 'lchmod', 'chown', 'lchown'];
  for (const name of names) {
    for (const sync of [false, true]) {
      const key = `${name}${sync ? 'Sync' : ''}`;
      const original = fs[key];
      if (typeof original !== 'function') continue;
      fs[key] = function (...raw) {
        const { args, message } = check(name, raw);
        if (!message) return original.apply(this, name === 'cp' ? copyArgs(args) : args);
        const error = blocked(message);
        if (sync || typeof raw.at(-1) !== 'function') throw error;
        nodeApi.nextTick(raw.at(-1), error);
      };
    }
    const original = promises[name];
    if (typeof original !== 'function') continue;
    const handleWrite = name === 'writeFile' || name === 'appendFile';
    promises[name] = async function (...raw) {
      // Any other object goes to its own method: a FileHandle writes to the fd that open() checked,
      // and Node never gets the object as a path.
      if (handleWrite && raw[0] !== null && typeof raw[0] === 'object' && !nodeApi.isUint8Array(raw[0])
        && !(raw[0] instanceof URL)) {
        return raw[0][name](...raw.slice(1));
      }
      const { args, message } = check(name, raw);
      if (message) throw blocked(message);
      return original.apply(this, name === 'cp' ? copyArgs(args) : args);
    };
  }
  const original = fs.createWriteStream;
  fs.createWriteStream = function (...raw) {
    const { args, message } = check('writeFile', raw);
    if (message) throw blocked(message);
    return original.apply(this, args);
  };
}

function patchNetwork(policy, mcpHosts) {
  const hosts = new Set([...policy.net.getHosts, ...mcpHosts].map((host) => host.toLowerCase()));
  const mcp = new Set(mcpHosts.map((host) => host.toLowerCase()));
  const hostAllowed = (host) => {
    const hostname = String(host).toLowerCase();
    if (!hosts.has(hostname)) throw blocked(`script-mode: blocked network: host ${hostname} not allowed`);
  };
  const check = (method, hostname) => {
    if (mcp.has(hostname.toLowerCase())) return;
    const upper = String(method ?? 'GET').toUpperCase();
    if (upper !== 'GET' && upper !== 'HEAD') throw blocked(`script-mode: blocked network: method ${upper} not allowed`);
    const host = hostname.toLowerCase();
    if (!policy.net.getHosts.includes(host)) throw blocked(`script-mode: blocked network: host ${host} not allowed`);
  };
  const net = require('node:net');
  const dns = require('node:dns');
  const lookup = dns.lookup;
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    // net.connect and TLS can pass Node's already-normalized [options, callback] array.
    const values = Array.isArray(args[0]) ? args[0] : args;
    const first = values[0];
    const options = first && typeof first === 'object' ? { ...first }
      : typeof first === 'string' && !/^\d+$/.test(first) ? { path: first }
        : { port: first, ...(typeof values[1] === 'string' ? { host: values[1] } : {}) };
    if (options.path != null) throw blocked('script-mode: blocked network: socket paths not allowed');
    if (options.lookup !== undefined && options.lookup !== lookup) {
      throw blocked('script-mode: blocked network: custom lookup not allowed');
    }
    hostAllowed(options.host ?? 'localhost');
    // Keep later changes to dns.lookup from redirecting an allowed name to another host.
    options.lookup = lookup;
    const callback = typeof values.at(-1) === 'function' ? values.at(-1) : null;
    return connect.call(this, options, ...(callback ? [callback] : []));
  };
  const datagrams = require('node:dgram');
  const denyDatagrams = function () {
    throw blocked('script-mode: blocked network: datagrams not allowed');
  };
  datagrams.createSocket = denyDatagrams;
  for (const name of ['bind', 'send', 'connect']) datagrams.Socket.prototype[name] = denyDatagrams;
  const denyDnsServers = function () {
    throw blocked('script-mode: blocked network: dns servers not allowed');
  };
  dns.setServers = denyDnsServers;
  dns.promises.setServers = denyDnsServers;
  dns.Resolver.prototype.setServers = denyDnsServers;
  dns.promises.Resolver.prototype.setServers = denyDnsServers;
  // The check reads the Request and URL state that the native fetch uses, not a redefined accessor.
  const request = Object.freeze(Object.fromEntries(['method', 'url', 'redirect', 'headers', 'signal', 'credentials',
    'cache', 'referrer', 'referrerPolicy', 'mode'].map((name) => [name, getter(Request, name)])));
  const urlPart = Object.freeze({ host: getter(URL, 'hostname'), origin: getter(URL, 'origin'), href: getter(URL, 'href') });
  globalThis.fetch = function (input, init) {
    const req = new Request(input, init);
    const method = request.method(req);
    check(method, urlPart.host(new URL(request.url(req))));
    return follow(req, method);
  };
  const follow = async (req, method, count = 0) => {
    const redirect = request.redirect(req);
    const response = await originalFetch(req, { redirect: redirect === 'follow' ? 'manual' : redirect });
    if (redirect !== 'follow' || ![301, 302, 303, 307, 308].includes(response.status)
      || !response.headers.has('location')) {
      if (count) Object.defineProperty(response, 'redirected', { value: true });
      return response;
    }
    const from = request.url(req);
    const target = new URL(response.headers.get('location'), from);
    // Native fetch follows redirects internally, past the exported fetch wrapper.
    try {
      check(method, urlPart.host(target));
      if (count >= 20) throw new TypeError('fetch failed: redirect count exceeded');
    } finally {
      await response.body?.cancel();
    }
    const headers = new Headers(request.headers(req));
    if (urlPart.origin(target) !== urlPart.origin(new URL(from))) {
      for (const key of ['authorization', 'proxy-authorization', 'cookie']) headers.delete(key);
    }
    return follow(new Request(urlPart.href(target), { method, headers, signal: request.signal(req), redirect,
      credentials: request.credentials(req), cache: request.cache(req), referrer: request.referrer(req),
      referrerPolicy: request.referrerPolicy(req), mode: request.mode(req) }), method, count + 1);
  };
  for (const module of ['node:http', 'node:https']) {
    const api = require(module);
    for (const name of ['request', 'get']) {
      const original = api[name];
      api[name] = function (input, ...args) {
        const url = typeof input === 'string' ? new URL(input) : input;
        const isUrl = url instanceof URL;
        const extra = isUrl && args.length && typeof args[0] !== 'function' ? args.shift() : undefined;
        // One plain copy, read once: Node gets the host and method that the check saw.
        const opts = isUrl ? { ...nodeApi.urlToHttpOptions(url), ...extra } : { ...input };
        check(opts.method, opts.hostname ?? opts.host ?? 'localhost');
        return original.call(this, opts, ...args);
      };
    }
  }
}

if (process.env.SCRIPT_MODE_ROOT) {
  const root = path.resolve(process.env.SCRIPT_MODE_ROOT);
  const policy = loadPolicy();
  let claudeJson;
  let allowances;
  try {
    try {
      claudeJson = JSON.parse(nodeApi.readFile(trustedEnv.SCRIPT_MODE_CLAUDE_JSON || path.join(os.homedir(), '.claude.json'), 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      claudeJson = {};
    }
    allowances = mcpAllowances({ root, claudeJson, policy });
  } catch (error) {
    nodeApi.writeStderr(`script-mode: MCP allowances disabled: ${error.message.replace(/[\r\n]+/g, ' ')}\n`);
    // Disable extraServers too; a partially valid config must not retain any allowances.
    policy.mcp = { servers: {}, extraServers: {} };
    claudeJson = {};
    allowances = { argv: [], hosts: [] };
  }
  const packageFile = path.join(root, 'package.json');
  const hash = () => {
    try {
      return nodeApi.sha256(nodeApi.readFile(packageFile));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  };
  const initialHash = hash();
  const nested = JSON.parse(trustedEnv.SCRIPT_MODE_NESTED ?? '[]').map((dir) => ({
    dir: normalizeTarget(dir), rel: path.relative(root, dir).replaceAll('\\', '/'),
  }));
  patchChildren(root, policy, () => hash() !== initialHash, allowances.argv, claudeJson, nested);
  patchFiles(root, nested);
  if (process.env.SCRIPT_MODE_NET === '1') patchNetwork(policy, allowances.hosts);
  syncBuiltinESMExports();
}
