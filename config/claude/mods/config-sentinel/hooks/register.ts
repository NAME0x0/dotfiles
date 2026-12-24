import type { EngineInterface, Register } from 'claude-code'

export type Kind = 'json' | 'jsonc' | 'yaml' | 'toml' | 'ps1'

const LABEL: Record<Kind, string> = { json: 'JSON', jsonc: 'JSON with comments', yaml: 'YAML', toml: 'TOML', ps1: 'PowerShell' }

// JSON files that allow comments and trailing commas.
const JSONC = /(?:^|\/)(?:tsconfig[^/]*|jsconfig[^/]*|devcontainer|\.eslintrc|\.babelrc|\.swcrc)\.json$|\.vscode\/[^/]+\.json$|\.jsonc$/i

export const kindOf = (path: string): Kind | undefined => {
  const p = path.replace(/\\/g, '/')
  if (JSONC.test(p)) return 'jsonc'
  if (/\.json$/i.test(p)) return 'json'
  if (/\.ya?ml$/i.test(p)) return 'yaml'
  if (/\.toml$/i.test(p)) return 'toml'
  if (/\.ps[dm]?1$/i.test(p)) return 'ps1'
  return undefined
}

// Why a broken file here matters, for the files that fail loudly or silently.
export const stakes = (path: string): string => {
  const p = path.replace(/\\/g, '/').toLowerCase()
  if (/\/\.claude\/settings(\.local)?\.json$/.test(p)) return 'A settings.json that does not parse silently disables every setting in it.'
  if (p.includes('yasb')) return 'YASB exits when it reloads a config that does not parse.'
  if (p.includes('komorebi') || p.includes('whkd')) return 'komorebi/whkd will fail to load this config.'
  return 'Whatever loads this file will fail on it.'
}

// JSON with comments and trailing commas reduced to plain JSON; strings left intact.
export const stripJsonc = (text: string): string => {
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    const n = text[i + 1]
    if (inString) {
      out += c
      if (c === '\\') out += text[++i] ?? ''
      else if (c === '"') inString = false
    } else if (c === '"') {
      inString = true
      out += c
    } else if (c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else if (c === '/' && n === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++
      i++
    } else {
      out += c
    }
  }
  return out.replace(/,(\s*[}\]])/g, '$1')
}

// A JSON parse error, with its line when the message names a position.
export const jsonProblem = (text: string, kind: 'json' | 'jsonc'): string | undefined => {
  const body = text.replace(/^﻿/, '')
  try {
    JSON.parse(kind === 'jsonc' ? stripJsonc(body) : body)
    return undefined
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const at = /position (\d+)/.exec(message)?.[1]
    const line = at === undefined ? '' : ` (line ${body.slice(0, Number(at)).split('\n').length})`
    return `${message}${line}`
  }
}

const PS_PARSE =
  '$e=$null;$null=[System.Management.Automation.Language.Parser]::ParseFile($env:CS_FILE,[ref]$null,[ref]$e);' +
  'if($e){$e|Select-Object -First 3|ForEach-Object{"line $($_.Extent.StartLineNumber): $($_.Message)"};exit 1}'

const firstLine = (s: string): string => s.trim().split(/\r?\n/).filter(Boolean).slice(0, 3).join('; ')

// What is wrong with the file as it stands now, or undefined when it parses.
const problem = async ($: EngineInterface, path: string, kind: Kind): Promise<string | undefined> => {
  if (kind === 'json' || kind === 'jsonc') {
    const text = await $.fs.read(path).catch(() => undefined)
    return text === undefined ? undefined : jsonProblem(text, kind)
  }
  const argv =
    kind === 'yaml'
      ? ['yq', 'eval', '.', path]
      : kind === 'toml'
        ? ['python', '-c', 'import sys,tomllib;tomllib.load(open(sys.argv[1],"rb"))', path]
        : ['pwsh', '-NoProfile', '-NonInteractive', '-Command', PS_PARSE]
  let run = await $.process.run(argv, { timeoutMs: 20_000, env: { CS_FILE: path } }).catch(() => undefined)
  if (run === undefined && kind === 'yaml') {
    const py = 'import sys,yaml;list(yaml.safe_load_all(open(sys.argv[1],encoding="utf-8-sig")))'
    run = await $.process.run(['python', '-c', py, path], { timeoutMs: 20_000 }).catch(() => undefined)
  }
  if (run === undefined || run.exitCode === 0) return undefined
  return firstLine(`${run.stdout}\n${run.stderr}`) || `exit code ${run.exitCode}`
}

// Configs outside version control get a copy before each change; git covers the rest.
const backup = async ($: EngineInterface, path: string): Promise<void> => {
  const stat = await $.fs.stat(path).catch(() => undefined)
  if (stat === undefined || stat.kind !== 'file' || stat.size > 1_000_000) return
  const dir = path.replace(/\\/g, '/').replace(/\/[^/]*$/, '')
  const inRepo = await $.process.run(['git', '-C', dir, 'rev-parse', '--is-inside-work-tree'], { timeoutMs: 10_000 }).catch(() => undefined)
  if (inRepo?.exitCode === 0) return
  const text = await $.fs.read(path).catch(() => undefined)
  if (text === undefined || text.includes('\u0000')) return
  const home = await $.env.get('USERPROFILE')
  if (home === undefined) return
  const stamp = new Date(await $.clock.now()).toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const name = path.replace(/\\/g, '/').replace(/^[A-Za-z]:\//, '').replace(/[/:]+/g, '__').slice(-120)
  await $.fs.write(`${home.replace(/\\/g, '/')}/.claude/mods/.cache/config-sentinel/${name}.${stamp}.bak`, text).catch(() => undefined)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'config-backups', description: 'List the latest config backups config-sentinel made' })
    return next(e)
  })

  on('command.run', { command: 'config-backups' }, async $ => {
    const home = await $.env.get('USERPROFILE')
    const dir = `${(home ?? '~').replace(/\\/g, '/')}/.claude/mods/.cache/config-sentinel`
    const files = await $.fs.list(dir).catch(() => [])
    const latest = [...files].filter(f => f.kind === 'file').sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 12)
    if (latest.length === 0) return { text: 'No config backups yet.' }
    return { text: [`Backups in ${dir} (newest first):`, ...latest.map(f => `  ${f.name}`)].join('\n') }
  })

  on('tool.call', { tool: ['Edit', 'Write'] }, async ($, e, next) => {
    const kind = kindOf(e.file_path)
    if (kind === undefined) return next(e)
    // A JSON file that did not parse before this edit (a template, a JSONC we
    // did not recognise) is not this edit's fault: stay quiet about it.
    const before = kind === 'json' ? await problem($, e.file_path, kind) : undefined
    await backup($, e.file_path)
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError === true || before !== undefined) return ran
    const found = await problem($, e.file_path, kind)
    if (found === undefined) return ran
    const note =
      `config-sentinel: ${e.file_path} no longer parses as ${LABEL[kind]}: ${found}. ${stakes(e.file_path)} ` +
      'Fix it before moving on (/config-backups lists the copy taken before this edit when the file is outside git).'
    return { ...ran, context: [...(ran.context ?? []), note] }
  }).catch(($, e, next) => next(e))
}
