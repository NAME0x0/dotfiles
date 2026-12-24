import type { EngineInterface, Register, ToolCallResult } from 'claude-code'

// A command carrying this comment starts even on a port someone else holds.
const ALLOW = /#\s*server-steward:\s*allow\b/

// Commands that start a long-running dev or preview server.
const SERVER =
  /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve|preview)\b|\bnpx\s+(?:vite|next|serve|http-server|live-server)\b|\bvite(?:\s+(?:dev|preview|serve))?(?:\s|$)|\bnext\s+(?:dev|start)\b|\bpython3?\s+-m\s+http\.server\b|\buvicorn\b|\bflask\s+run\b|\bnode\s+\S*(?:server|app|index)\.[cm]?js\b|\bphp\s+-S\b|\bhugo\s+server\b|\bastro\s+dev\b|\bng\s+serve\b/i

const WAIT_STEPS = 7

type Server = { port: number; pid: number; name: string; cmd: string; session: string; at: number }

// Sessions this process has run (a /clear starts a new one), so exit stops all of them.
const seen = new Set<string>()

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

// Port the command will bind: an explicit flag first, then the tool's default.
export const portIn = (cmd: string): number | undefined => {
  const explicit =
    /(?:--port[= ]|\s-p\s+|\bPORT=|\$env:PORT\s*=\s*['"]?|\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0):)(\d{2,5})\b/i.exec(cmd) ??
    /http\.server\s+(\d{2,5})\b/.exec(cmd)
  if (explicit?.[1] !== undefined) return Number(explicit[1])
  if (/\bastro\b/i.test(cmd)) return 4321
  if (/\bng\s+serve\b/i.test(cmd)) return 4200
  if (/\bvite\s+preview\b/i.test(cmd)) return 4173
  if (/\bvite\b|\bsvelte-kit\b/i.test(cmd)) return 5173
  if (/\bnext\b|react-scripts|\bserve\b/i.test(cmd)) return 3000
  if (/\buvicorn\b|http\.server|\bmkdocs\b/i.test(cmd)) return 8000
  if (/\bflask\b/i.test(cmd)) return 5000
  if (/\bhugo\b/i.test(cmd)) return 1313
  return undefined
}

// For `npm run dev` and kin, read the script out of package.json and look there.
const portFor = async ($: EngineInterface, cmd: string): Promise<number | undefined> => {
  const direct = portIn(cmd)
  if (direct !== undefined) return direct
  const script = /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(dev|start|serve|preview)\b/i.exec(cmd)?.[1]
  if (script === undefined) return undefined
  const cd = /(?:^|&&|;)\s*cd\s+("[^"]+"|'[^']+'|[^\s;&|]+)/.exec(cmd)?.[1]?.replace(/^["']|["']$/g, '')
  const dir = cd ?? (await $.session.cwd())
  const text = await $.fs.read(`${dir.replace(/\\/g, '/')}/package.json`).catch(() => '')
  const scripts = (() => {
    try {
      return (JSON.parse(text) as { scripts?: Record<string, string> }).scripts ?? {}
    } catch {
      return {}
    }
  })()
  const body = scripts[script.toLowerCase()]
  return body === undefined ? undefined : portIn(` ${body}`)
}

// Listening TCP ports and their owning PIDs, from `netstat -ano`.
export const parseNetstat = (out: string): Map<number, number> => {
  const found = new Map<number, number>()
  for (const line of out.split(/\r?\n/)) {
    const f = line.trim().split(/\s+/)
    const local = f[1]
    if (f[0] !== 'TCP' || f[3] !== 'LISTENING' || local === undefined) continue
    const port = Number(local.slice(local.lastIndexOf(':') + 1))
    const pid = Number(f[4])
    if (port > 0 && pid > 0 && !found.has(port)) found.set(port, pid)
  }
  return found
}

const listeners = async ($: EngineInterface): Promise<Map<number, number>> => {
  const run = await $.process.run(['netstat', '-ano'], { timeoutMs: 15_000 }).catch(() => undefined)
  return parseNetstat(run?.stdout ?? '')
}

const processName = async ($: EngineInterface, pid: number): Promise<string> => {
  const run = await $.process.run(['tasklist', '/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']).catch(() => undefined)
  return /^"([^"]+)"/.exec(run?.stdout.trim() ?? '')?.[1] ?? 'a process'
}

const kill = async ($: EngineInterface, pid: number): Promise<boolean> => {
  const run = await $.process.run(['taskkill', '/PID', String(pid), '/T', '/F']).catch(() => undefined)
  return run?.exitCode === 0
}

const records = async ($: EngineInterface): Promise<Server[]> => {
  const value = await $.store.get('servers')
  return Array.isArray(value) ? (value as Server[]) : []
}

// Tracked servers still listening on their port with their PID; the rest are dropped.
const alive = async ($: EngineInterface): Promise<Server[]> => {
  const now = await listeners($)
  const live = (await records($)).filter(s => now.get(s.port) === s.pid)
  await $.store.set('servers', live)
  return live
}

const showMine = async ($: EngineInterface, live: readonly Server[]): Promise<void> => {
  const sid = await $.session.id()
  const mine = live.filter(s => s.session === sid)
  await writeState($, 'servers', mine.map(s => s.port).join(' '))
  if (mine.length === 0) return hubClear($, 'servers')
  await hubPublish($, {
    id: 'servers',
    title: 'Dev servers',
    level: 'ok',
    order: 20,
    band: `srv ${mine.map(s => `:${s.port}`).join(' ')}`,
    lines: mine.map(s => `:${s.port}  ${s.name}  pid ${s.pid}  ${s.cmd.slice(0, 40)}`),
    actions: [{ label: 'stop all', command: 'stop-servers' }],
  })
}

const withNotes = (ran: ToolCallResult, notes: readonly string[]): ToolCallResult =>
  notes.length === 0 || ran.deny !== undefined ? ran : { ...ran, context: [...(ran.context ?? []), ...notes] }

// Stops the live servers the given sessions started; answers what was stopped.
const stopOwned = async ($: EngineInterface, sessions: ReadonlySet<string>): Promise<Server[]> => {
  const stopped: Server[] = []
  for (const s of await alive($)) {
    if (sessions.has(s.session) && (await kill($, s.pid))) stopped.push(s)
  }
  const left = (await records($)).filter(s => !stopped.some(x => x.pid === s.pid && x.port === s.port))
  await $.store.set('servers', left)
  return stopped
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    seen.add(await $.session.id())
    await $.command.register({ name: 'servers', description: 'List dev servers started by Claude sessions' })
    await $.command.register({ name: 'stop-servers', description: "Stop the dev servers this session started" })
    await showMine($, await alive($))
    return next(e)
  })

  on('command.run', { command: 'servers' }, async $ => {
    const sid = await $.session.id()
    const live = await alive($)
    if (live.length === 0) return { text: 'No tracked dev servers are running.' }
    const rows = live.map(s => `:${s.port}  pid ${s.pid}  ${s.name}${s.session === sid ? '  (this session)' : ''}  ${s.cmd.slice(0, 60)}`)
    return { text: rows.join('\n') }
  })

  on('command.run', { command: 'stop-servers' }, async $ => {
    seen.add(await $.session.id())
    const stopped = await stopOwned($, seen)
    await showMine($, await alive($))
    return { text: stopped.length === 0 ? 'Nothing to stop.' : `Stopped ${stopped.map(s => `:${s.port}`).join(' ')}.` }
  })

  on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    const cmd = e.command
    if (!SERVER.test(cmd)) return next(e)
    const sid = await $.session.id()
    seen.add(sid)
    const before = await listeners($)
    const port = await portFor($, cmd)
    const notes: string[] = []

    const holder = port === undefined ? undefined : before.get(port)
    if (port !== undefined && holder !== undefined && !ALLOW.test(cmd)) {
      const mine = (await records($)).some(s => s.port === port && s.pid === holder)
      if (!mine) {
        const name = await processName($, holder)
        return {
          deny:
            `server-steward: port ${port} is already in use by ${name} (pid ${holder}), which no Claude session ` +
            'started. Reuse that server, start on another port, or ask the user before stopping it. Add ' +
            '`# server-steward: allow` to start anyway.',
        }
      }
      await kill($, holder)
      before.delete(port)
      notes.push(`server-steward: stopped the earlier server on :${port} (pid ${holder}) before starting it again.`)
    }

    const ran = await next(e)
    const isBackground =
      (e as { run_in_background?: boolean }).run_in_background === true || /(^|[^&])&\s*$/m.test(cmd) || /Start-Process/i.test(cmd)
    if (!isBackground || ran.deny !== undefined) return withNotes(ran, notes)

    // Wait for the new listener so the model needs no sleep-and-curl loop.
    let fresh: [number, number][] = []
    for (let i = 0; i < WAIT_STEPS && fresh.length === 0; i++) {
      await $.clock.sleep(1000)
      fresh = [...(await listeners($))].filter(([p, pid]) => before.get(p) !== pid)
    }
    if (fresh.length === 0) {
      notes.push('server-steward: no new listening port after 7 s; the server may still be starting or may have failed. Check its output before assuming it is up.')
      return withNotes(ran, notes)
    }
    const at = await $.clock.now()
    const started: Server[] = []
    for (const [p, pid] of fresh) started.push({ port: p, pid, name: await processName($, pid), cmd: cmd.trim(), session: sid, at })
    await $.store.set('servers', [...(await records($)), ...started])
    await showMine($, await alive($))
    notes.push(`server-steward: up on ${started.map(s => `http://localhost:${s.port} (pid ${s.pid})`).join(', ')}. Tracked; /stop-servers stops it.`)
    return withNotes(ran, notes)
  }).catch(($, e, next) => next(e))

  // Exit, logout, signal: stop what this process started. A /clear keeps them running.
  on('session.end', async ($, e, next) => {
    if (e.reason !== 'clear') {
      seen.add(e.sessionId)
      await stopOwned($, seen).catch(() => [])
    }
    return next(e)
  })
}
