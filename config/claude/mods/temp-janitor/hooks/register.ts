import type { EngineInterface, Register } from 'claude-code'

// gstack's browse CLI, by the `$B` alias its skill sets up or its binary path,
// followed by one of the commands that write images, and that call's arguments.
const BROWSE = String.raw`(?:"?\$\{?B\}?"?|gstack[\\/]+browse[\\/]+dist[\\/]+browse"?)`
const SHOT_CALL = new RegExp(String.raw`${BROWSE}\s+(screenshot|responsive|snapshot)\b([^\n;&|]*)`, 'g')

const IMAGE = /\.(?:png|jpe?g|webp)$/i
const TEMP = /^(?:\/tmp\/|\$\{?TE?MP\}?|%TE?MP%)|AppData[\\/]+Local[\\/]+Temp(?:[\\/]|$)/i
// Only files under a folder named temp/ are ever deleted.
const UNDER_TEMP = /(?:^|\/)temp\//i
const LEADING_CD = /(?:^|\n|&&|;)\s*cd\s+("[^"]+"|'[^']+'|[^\s;&|]+)\s*(?:&&|;|\n)/
const KEEP_SESSIONS = 20

const DENY =
  'temp-janitor: screenshots go to <project>/temp/, never %TEMP%, AppData\\Local\\Temp or ' +
  '/tmp (CLAUDE.md), and gstack writes to %TEMP% when no path is given. Pass an explicit ' +
  'path with forward slashes, like `temp/<name>.png` (gstack resolves it from the folder ' +
  'its server started in, normally the project root; create temp/ and add it to ' +
  '.gitignore on first use). Outside a repo, ask the user where to save.'

const unquote = (s: string) => s.replace(/^(["'])(.*)\1$/, '$2')
const tokens = (args: string) => (args.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(unquote)

// The image paths one browse call writes, or undefined when it writes to %TEMP%.
export const outputsOf = (verb: string, args: string): string[] | undefined | null => {
  const t = tokens(args)
  if (verb === 'screenshot') {
    const out = t.find(a => IMAGE.test(a))
    return out === undefined ? undefined : [out]
  }
  if (verb === 'responsive') {
    const prefix = t.find(a => !a.startsWith('-'))
    return prefix === undefined ? undefined : ['mobile', 'tablet', 'desktop'].map(v => `${prefix}-${v}.png`)
  }
  // snapshot writes an image only when annotating.
  if (!t.includes('-a') && !t.includes('--annotate')) return null
  const at = Math.max(t.indexOf('-o'), t.indexOf('--output'))
  const out = at < 0 ? undefined : t[at + 1]
  return out === undefined ? undefined : [out]
}

// An absolute, forward-slashed Windows path, or undefined when it cannot be placed.
export const absolute = (path: string, cwd: string, root: string | undefined): string | undefined => {
  let p = path.replace(/\\/g, '/')
  if (root !== undefined) p = p.replace('$(git rev-parse --show-toplevel)', root.replace(/\\/g, '/'))
  p = p.replace(/^(?:\$PWD|\$\(pwd\))(?=\/)/, cwd.replace(/\\/g, '/'))
  if (p.includes('$') || p.startsWith('~')) return undefined
  if (/^\/[a-z]\//i.test(p)) p = `${p[1]!.toUpperCase()}:${p.slice(2)}`
  if (/^[a-z]:\//i.test(p)) return p
  return `${cwd.replace(/\\/g, '/').replace(/\/$/, '')}/${p.replace(/^\.\//, '')}`
}

const shotsKey = (sid: string) => `shots:${sid}`

const tracked = async ($: EngineInterface, sid: string): Promise<string[]> => {
  const value = await $.store.get(shotsKey(sid))
  return Array.isArray(value) ? value.filter((p): p is string => typeof p === 'string') : []
}

type Tile = { id: string; title: string; level: 'ok' | 'warn' | 'alert'; band?: string; lines: string[]; actions?: { label: string; command: string }[]; order?: number }

// This session's mod state folder: statusline files and hub tiles live here.
const stateDir = async ($: EngineInterface): Promise<string | undefined> => {
  const home = await $.env.get('USERPROFILE')
  return home === undefined ? undefined : `${home.replace(/\\/g, '/')}/.claude/mods/.state/${await $.session.id()}`
}

const writeState = async ($: EngineInterface, name: string, text: string): Promise<void> => {
  const dir = await stateDir($)
  if (dir !== undefined) await $.fs.write(`${dir}/${name}`, text).catch(() => undefined)
}

// Hub tiles are files the hub reads; an empty file clears the tile.
const hubPublish = ($: EngineInterface, tile: Tile): Promise<void> => writeState($, `tiles/${tile.id}.json`, JSON.stringify(tile))
const hubClear = ($: EngineInterface, id: string): Promise<void> => writeState($, `tiles/${id}.json`, '')

const track = async ($: EngineInterface, paths: string[]): Promise<void> => {
  const sid = await $.session.id()
  const all = [...new Set([...(await tracked($, sid)), ...paths])]
  await $.store.set(shotsKey(sid), all)
  await writeState($, 'shots', String(all.length))
  await hubPublish($, {
    id: 'cleanup',
    title: 'Screenshots',
    level: 'ok',
    order: 85,
    lines: [`${all.length} in temp/ will be deleted when the session ends`],
    actions: [{ label: 'clean now', command: 'temp-clean' }],
  })
}

const REMOVE = '$input | ForEach-Object { Remove-Item -LiteralPath $_ -Force -ErrorAction SilentlyContinue }'

const removeAll = async ($: EngineInterface, paths: string[]): Promise<void> => {
  const init = { stdin: paths.join('\n'), timeoutMs: 20_000 }
  const ran = await $.process
    .run(['pwsh', '-NoProfile', '-NonInteractive', '-Command', REMOVE], init)
    .catch(() => undefined)
  if (ran === undefined) {
    await $.process.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', REMOVE], init)
  }
}

// Deletes the session's tracked screenshots that still exist; answers how many went.
export const clean = async ($: EngineInterface, sid: string): Promise<number> => {
  const present: string[] = []
  for (const path of await tracked($, sid)) {
    if (await $.fs.exists(path).catch(() => false)) present.push(path)
  }
  if (present.length > 0) await removeAll($, present)
  let gone = 0
  for (const path of present) {
    if (!(await $.fs.exists(path).catch(() => true))) gone += 1
  }
  await $.store.delete(shotsKey(sid))
  await writeState($, 'shots', '0')
  await hubClear($, 'cleanup')
  return gone
}

const prune = async ($: EngineInterface, sid: string): Promise<void> => {
  const old = (await $.store.keys()).filter(k => k.startsWith('shots:') && k !== shotsKey(sid))
  for (const key of old.slice(0, -KEEP_SESSIONS)) await $.store.delete(key)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'temp-clean',
      description: "Delete the screenshots this session saved under a temp/ folder",
    })
    await prune($, await $.session.id())
    return next(e)
  })

  on('command.run', { command: 'temp-clean' }, async $ => {
    const gone = await clean($, await $.session.id())
    return { text: gone === 0 ? 'No session screenshots to delete.' : `Deleted ${gone} screenshot(s).` }
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const calls = [...e.command.matchAll(SHOT_CALL)]
    if (calls.length === 0) return next(e)

    const outputs: string[] = []
    for (const [, verb = '', args = ''] of calls) {
      const out = outputsOf(verb, args)
      if (out === null) continue
      if (out === undefined || out.some(p => TEMP.test(p))) return { deny: DENY }
      outputs.push(...out)
    }

    const ran = await next(e)
    const cd = LEADING_CD.exec(e.command)?.[1]
    const cwd = cd !== undefined ? unquote(cd) : await $.session.cwd()
    const root = (await $.session.repo().catch(() => null))?.root
    const placed = outputs
      .map(p => absolute(p, cwd, root))
      .filter((p): p is string => p !== undefined && UNDER_TEMP.test(p))
    if (placed.length > 0) await track($, placed)
    return ran
  }).catch(($, e, next) => next(e))

  on('session.end', async ($, e, next) => {
    await clean($, e.sessionId).catch(() => 0)
    return next(e)
  })
}
