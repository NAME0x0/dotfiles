import nodeFs from 'node:fs';
import nodePath from 'node:path';

// Captured at module load (the guard preload, before any script): checks never read a script-writable object.
const { Boolean } = globalThis;
const fs = Object.freeze({ existsSync: nodeFs.existsSync });
const path = Object.freeze({ ...nodePath });
const hostPlatform = process.platform;

const commandName = (command) => path.basename(command).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();

function gitCommand(args) {
  let index = 0;
  let globalDenied = false;
  const locations = [];
  while (index < args.length) {
    const arg = args[index];
    if (!arg.startsWith('-')) break;
    if (['-C', '--git-dir', '--work-tree'].includes(arg)) {
      if (arg !== '-C' || index + 1 >= args.length) globalDenied = true;
      else locations.push([arg, args[index + 1]]);
      index += 2;
    } else if (/^--(?:git-dir|work-tree)=/.test(arg)) {
      globalDenied = true;
      index++;
    } else if (['--no-pager', '-P', '--no-optional-locks', '--literal-pathspecs'].includes(arg)) {
      index++;
    } else {
      globalDenied = true;
      // Consume known rejected option values so the message still names the subcommand.
      index += ['-c', '--config-env'].includes(arg) ? 2 : 1;
    }
  }
  return { subcommand: args[index], args: args.slice(index + 1), globalDenied, locations };
}

function gitLocationsInsideRoot(locations, root, cwd) {
  let gitCwd = cwd;
  for (const [option, value] of locations) {
    const resolved = path.resolve(gitCwd, value);
    if (!insideRoot(resolved, root)) return false;
    if (option === '-C') gitCwd = resolved;
  }
  return true;
}

function blocked(argv, rule) {
  const name = argv.length ? commandName(argv[0]) : 'command';
  const first = name === 'git' ? gitCommand(argv.slice(1)).subcommand : argv[1];
  const what = [name, first].filter(Boolean).join(' ');
  return { deny: `script-mode: blocked ${what}: ${rule}` };
}

export function splitCommand(cmd, { platform = hostPlatform } = {}) {
  const win32 = platform === 'win32';
  const argv = [];
  let token = '';
  let started = false;
  let quote = null;
  const deny = (rule) => blocked(started ? [...argv, token] : argv, rule);
  for (let index = 0; index < cmd.length; index++) {
    const char = cmd[index];
    if (char === '\n' || char === '\r' || (win32 && '&|<>^%!'.includes(char))) {
      return deny('shell metacharacter');
    }
    if (!win32 && quote === "'") {
      if (char === "'") quote = null;
      else token += char;
    } else if (!win32 && (char === '`' || (char === '$' && cmd[index + 1] === '('))) {
      return deny('shell metacharacter');
    } else if (quote === '"') {
      if (char === '"') quote = null;
      else if (!win32 && char === '\\' && ['"', '\\'].includes(cmd[index + 1])) token += cmd[++index];
      else token += char;
    } else if (!win32 && ';&|><'.includes(char)) {
      return deny('shell metacharacter');
    } else if (char === '"' || (!win32 && char === "'")) {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) argv.push(token);
      token = '';
      started = false;
    } else {
      token += char;
      started = true;
    }
  }
  if (quote !== null) return deny('unterminated quote');
  if (started) argv.push(token);
  return argv;
}

function readOnlyConfig(args) {
  let read = false;
  const reads = ['--get', '--get-all', '--get-regexp', '--list', '-l'];
  const flags = [
    '--global', '--system', '--local', '--worktree', '--includes', '--no-includes',
    '--show-origin', '--show-scope', '--null', '-z', '--name-only', '--fixed-value',
    '--bool', '--int', '--bool-or-int', '--path', '--expiry-date',
  ];
  const values = ['--file', '-f', '--blob', '--type', '-t', '--default'];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--') break;
    if (reads.includes(arg)) read = true;
    else if (values.includes(arg)) {
      if (++index >= args.length) return false;
    } else if (flags.includes(arg) || /^--(?:file|blob|type|default)=/.test(arg) || /^-[ft].+/.test(arg)) {
      continue;
    } else if (arg.startsWith('-')) return false;
  }
  return read;
}

function readOnlyBranch(args) {
  const flags = [
    '-a', '--all', '-r', '--remotes', '-l', '--list', '-v', '-vv', '--verbose',
    '--show-current', '--contains', '--no-contains', '--merged', '--no-merged',
    '--points-at', '--sort', '--format', '--column', '--no-column', '--color',
    '--no-color', '-i', '--ignore-case', '--abbrev', '--no-abbrev',
  ];
  const values = ['--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--sort', '--format'];
  let list = false;
  let positional = false;
  let options = true;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (options && arg === '--') {
      options = false;
    } else if (options && arg.startsWith('-')) {
      const name = arg.split('=')[0];
      if (!flags.includes(name)) return false;
      if (name === '-l' || name === '--list') list = true;
      if (arg.includes('=')) {
        if (!values.includes(name) && !['--column', '--color', '--abbrev'].includes(name)) return false;
      } else if (values.includes(name) && args[index + 1] !== undefined && !args[index + 1].startsWith('-')) {
        index++;
      }
    } else {
      positional = true;
    }
  }
  return !positional || list;
}

function gitOptionDenied(args) {
  const dangerous = ['--output', '--open-files-in-pager', '--ext-diff', '--textconv', '--filters'];
  return args.some((arg) => {
    const name = arg.split('=')[0];
    return (/^-[^-]/.test(arg) && arg.slice(1).includes('O')) || (name.startsWith('--') && name.length >= 4
      && dangerous.some((option) => option.startsWith(name)));
  });
}

function readOnlyGit(subcommand, args) {
  if (subcommand === 'branch') return readOnlyBranch(args);
  if (subcommand === 'remote') {
    return args.length === 0 || (args.length === 1 && args[0] === '-v')
      || (args.length === 2 && args[0] === 'show' && args[1] !== '' && !args[1].startsWith('-'));
  }
  if (subcommand === 'config') return readOnlyConfig(args);
  return true;
}

function insideRoot(candidate, root) {
  const normalize = (value) => hostPlatform === 'win32' ? value.toLowerCase() : value;
  const normalizedRoot = normalize(root);
  const normalized = normalize(candidate);
  return normalized === normalizedRoot || normalized.startsWith(`${normalizedRoot}${path.sep}`);
}

function pathsInsideRoot(args, root, cwd) {
  let options = true;
  return args.every((arg) => {
    if (options && arg === '--') {
      options = false;
      return true;
    }
    if (options && arg.startsWith('-')) {
      const equals = arg.indexOf('=');
      if (equals === -1) return true;
      arg = arg.slice(equals + 1);
    }
    const resolved = path.resolve(cwd, arg);
    if (!/[\\/:]/.test(arg) && !fs.existsSync(resolved)) return true;
    return insideRoot(resolved, root);
  });
}

function toolOptionDenied(name, args) {
  const denied = {
    rg: { long: ['--pre', '--pre-glob', '--search-zip', '--hostname-bin'], short: 'z' },
    fd: { long: ['--exec', '--exec-batch', '--list-details'], short: 'xXl' },
    yq: { long: ['--inplace', '--split-exp', '--split-exp-file'], short: 'is' },
  }[name];
  return denied !== undefined && args.some((arg) => {
    return denied.long.includes(arg.split('=')[0])
      || (/^-[^-]/.test(arg) && [...arg.slice(1)].some((flag) => denied.short.includes(flag)));
  });
}

function readOnlyApi(args) {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (/^--(?:field|raw-field|input)(?:=|$)/.test(arg)) return false;
    if (arg === '--method') {
      if (args[++index] !== 'GET') return false;
    } else if (arg.startsWith('--method=')) {
      if (arg.slice('--method='.length) !== 'GET') return false;
    } else if (/^-[^-]/.test(arg)) {
      for (let offset = 1; offset < arg.length; offset++) {
        const flag = arg[offset];
        if (flag === 'f' || flag === 'F') return false;
        if (flag === 'X') {
          const method = arg.slice(offset + 1).replace(/^=/, '') || args[++index];
          if (method !== 'GET') return false;
          break;
        }
        if (['q', 'H', 't'].includes(flag)) {
          if (offset === arg.length - 1) index++;
          break;
        }
      }
    }
  }
  return true;
}

export function decide(argv, { root, cwd = root, policy, pkgChanged, mcpArgv = [] }) {
  if (argv.length === 0 || !argv[0]) return blocked([], 'empty command');
  const resolvedRoot = path.resolve(root);
  const resolvedCwd = path.resolve(cwd);
  if (!insideRoot(resolvedCwd, resolvedRoot)) return blocked(argv, 'cwd outside root');
  // MCP may legitimately start a shell; this exception requires the complete argv.
  if (mcpArgv.some((allowed) => allowed.length === argv.length && allowed.every((arg, index) => arg === argv[index]))) {
    return { ok: true };
  }
  const name = commandName(argv[0]);
  const args = argv.slice(1);
  const deny = (rule) => blocked(argv, rule);
  // Drive-relative paths such as C:rg.exe also select a program by path.
  if (/[\\/:]/.test(argv[0])) return deny('program must be a bare name');
  if (name === 'git') {
    const git = gitCommand(args);
    if (git.globalDenied || !gitLocationsInsideRoot(git.locations, resolvedRoot, resolvedCwd)) {
      return deny('git global option not allowed');
    }
    if (gitOptionDenied(git.args)) return deny('git option not allowed');
    return policy.git.allow.includes(git.subcommand) && readOnlyGit(git.subcommand, git.args)
      ? { ok: true } : deny('git subcommand not read-only');
  }
  if (name === 'npm') {
    if (policy.tools.npm !== true) return deny('command not allowed');
    if (!(args[0] === 'test' || (args[0] === 'run' && args[1] && !args[1].startsWith('-')))) {
      return deny('npm command not allowed');
    }
    if (!pkgChanged) return deny('package.json unchanged not verified');
    return pkgChanged() ? deny('package.json changed') : { ok: true };
  }
  if (name === 'npx') {
    if (policy.tools.npx !== true) return deny('command not allowed');
    if (args.some((arg) => /^-[yp]/.test(arg) || /^--(?:yes|package)(?:=|$)/.test(arg))) {
      return deny('npx install options');
    }
    const bin = args[0];
    if (!bin || bin.startsWith('-') || /[\\/]/.test(bin) || bin === '.' || bin === '..') {
      return deny('npx binary not local');
    }
    const local = path.join(root, 'node_modules', '.bin', bin);
    return fs.existsSync(local) || fs.existsSync(`${local}.cmd`) ? { ok: true } : deny('npx binary not local');
  }
  if (policy.tools.readOnly.includes(name)) {
    return toolOptionDenied(name, args) ? deny(`${name} option not allowed`) : { ok: true };
  }
  const normalized = [name, ...args];
  if (policy.tools.runners.some((prefix) => prefix.length > 0 && prefix.every((arg, index) => arg === normalized[index]))) {
    if (name === 'node' && args[0] === '--check') {
      if (args.slice(1).some((arg) => arg.startsWith('-'))) return deny('node option not allowed');
      if (args.length < 2) return deny('node check requires files');
    }
    return { ok: true };
  }
  if (policy.tools.pathChecked.includes(name)
    && (name !== 'ruff' || ['check', 'format'].includes(args[0]))
    && (name !== 'cargo' || args[0] === 'fmt')) {
    return pathsInsideRoot(args, resolvedRoot, resolvedCwd) ? { ok: true } : deny('path outside root');
  }
  if (name === 'gh') {
    if (args.some((arg) => /^--(?:hostname|web)(?:=|$)/.test(arg)
      || (/^-[^-]/.test(arg) && arg.slice(1).includes('w')))) {
      return deny('gh command not read-only');
    }
    const allowed = args[0] === 'api' ? readOnlyApi(args.slice(1))
      : args[0] === 'search' || (policy.gh.allowSub.includes(args[0]) && policy.gh.allowVerbs.includes(args[1]));
    return allowed ? { ok: true } : deny('gh command not read-only');
  }
  return deny('command not allowed');
}
