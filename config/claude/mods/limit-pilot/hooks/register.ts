import type { EngineInterface, Register, SessionRateLimit } from 'claude-code'

// Usage levels that change behaviour, per window. Below `warn` nothing happens.
const LEVELS: Record<string, { warn: number; wrap: number }> = {
  five_hour: { warn: 80, wrap: 90 },
  seven_day: { warn: 85, wrap: 95 },
}
const LABEL: Record<string, string> = { five_hour: '5h', seven_day: '7d' }
const SAMPLES = 12

type Sample = { t: number; pct: number }
type Window = { resetsAt: string; level: number; samples: Sample[] }

// Per process: the windows seen and the wind-down note the model has not read yet.
const windows = new Map<string, Window>()
let pendingNudge: string | undefined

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

export const duration = (ms: number): string => {
  const m = Math.max(0, Math.round(ms / 60000))
  if (m >= 1440) return `${Math.floor(m / 1440)}d${Math.floor((m % 1440) / 60)}h`
  if (m >= 60) return `${Math.floor(m / 60)}h${m % 60}m`
  return `${m}m`
}

// Minutes until 100% at the recent burn rate; undefined while flat or too little data.
export const etaMinutes = (samples: readonly Sample[]): number | undefined => {
  const first = samples[0]
  const last = samples[samples.length - 1]
  if (first === undefined || last === undefined) return undefined
  const minutes = (last.t - first.t) / 60000
  const rise = last.pct - first.pct
  if (minutes < 2 || rise <= 0) return undefined
  return Math.max(0, Math.round(((100 - last.pct) * minutes) / rise))
}

export const wrapUpText = (label: string, pct: number, resetIn: string): string =>
  `limit-pilot: the ${label} usage limit is at ${pct}% (resets in ${resetIn}). Spend what is left ` +
  'deliberately: finish the step in progress, then write a short checkpoint (done, in flight, next ' +
  'steps, open questions) to a file outside version control so the work resumes cleanly after the ' +
  'reset. Hand heavy implementation to Codex (codex:rescue) instead of doing it here, avoid large ' +
  'reads, broad searches and web fetches, and keep replies short. Tell the user once that you are ' +
  'winding down for the limit.'

// One reading of the rate-limit windows: track the trend, act on crossings.
type Row = { label: string; pct: number; resetIn: string; minutes?: number; level: Tile['level'] }

export const limitsTile = (rows: readonly Row[]): Tile | undefined => {
  if (rows.length === 0) return undefined
  const level = rows.some(r => r.level === 'alert') ? 'alert' : rows.some(r => r.level === 'warn') ? 'warn' : 'ok'
  const worst = [...rows].sort((a, b) => b.pct - a.pct)[0]!
  const cap = (m?: number) => (m === undefined ? '' : ` cap~${duration(m * 60_000)}`)
  return {
    id: 'limits',
    title: 'Usage limits',
    level,
    order: 10,
    band: level === 'ok' ? undefined : `${worst.label} ${worst.pct}%${cap(worst.minutes)}`,
    lines: rows.map(r => `${r.label} ${r.pct}%  resets in ${r.resetIn}${cap(r.minutes)}`),
  }
}

const observe = async ($: EngineInterface, limits: readonly SessionRateLimit[]): Promise<void> => {
  const now = await $.clock.now()
  let eta = ''
  const rows: Row[] = []
  for (const rl of limits) {
    const levels = LEVELS[rl.kind]
    if (levels === undefined) continue
    const label = LABEL[rl.kind] ?? rl.kind
    const resetsAt = rl.resetsAt ?? ''
    const prev = windows.get(rl.kind)
    const win: Window = prev !== undefined && prev.resetsAt === resetsAt ? prev : { resetsAt, level: 0, samples: [] }
    win.samples = [...win.samples, { t: now, pct: rl.percentUsed }].slice(-SAMPLES)
    windows.set(rl.kind, win)

    const pct = Math.round(rl.percentUsed)
    const resetIn = resetsAt === '' ? '?' : duration(Date.parse(resetsAt) - now)
    const minutes = etaMinutes(win.samples)
    if (minutes !== undefined && pct >= 50 && eta === '') eta = `${label} ${minutes}`

    const level = pct >= levels.wrap ? 2 : pct >= levels.warn ? 1 : 0
    rows.push({ label, pct, resetIn, minutes, level: level === 2 ? 'alert' : level === 1 ? 'warn' : 'ok' })
    if (level <= win.level) continue
    win.level = level
    const pace = minutes === undefined ? '' : `, cap in ~${duration(minutes * 60000)} at this pace`
    $.ui.toast(`${label} usage ${pct}% (resets in ${resetIn}${pace})`, { timeoutMs: 10_000 })
    if (level === 2) pendingNudge = wrapUpText(label, pct, resetIn)
  }
  const tile = limitsTile(rows)
  if (tile !== undefined) await hubPublish($, tile)
  await writeState($, 'limit-eta', eta)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await writeState($, 'limit-eta', '')
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) await observe($, e.rateLimits)
    return next(e)
  })

  // A long autonomous turn hears it at its next tool result, not only at the next prompt.
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (pendingNudge === undefined || ran.deny !== undefined) return ran
    const note = pendingNudge
    pendingNudge = undefined
    return { ...ran, context: [...(ran.context ?? []), note] }
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    if (pendingNudge === undefined) return next(e)
    const note = pendingNudge
    pendingNudge = undefined
    return next({ ...e, context: [...(e.context ?? []), note] })
  })
}
