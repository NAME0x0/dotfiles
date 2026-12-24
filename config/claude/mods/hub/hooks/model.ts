import type { HubLevel, HubTile } from '../types'

const LEVELS = ['ok', 'warn', 'alert']
const RANK: Record<HubLevel, number> = { alert: 0, warn: 1, ok: 2 }
// Room the band's own words take: "hub " before, "  /hub" after.
const BAND_CHROME = 10

// Most urgent first, then by the producer's order, then by id for stability.
export const sortTiles = (all: readonly HubTile[]): HubTile[] =>
  [...all].sort((a, b) => RANK[a.level] - RANK[b.level] || (a.order ?? 50) - (b.order ?? 50) || a.id.localeCompare(b.id))

// One line for the band, or undefined when no tile asks for attention.
export const bandText = (all: readonly HubTile[], dismissed: readonly string[], columns: number): string | undefined => {
  const parts = sortTiles(all)
    .filter(t => !dismissed.includes(t.id) && (t.level !== 'ok' || t.band !== undefined))
    .map(t => (t.band ?? t.title).replace(/\s+/g, ' ').trim())
    .filter(p => p !== '')
  if (parts.length === 0) return undefined
  const room = Math.max(10, columns - BAND_CHROME)
  const joined = parts.join(' · ')
  return joined.length <= room ? joined : `${joined.slice(0, room - 1)}…`
}

const isTile = (t: unknown): t is HubTile => {
  if (typeof t !== 'object' || t === null) return false
  const v = t as Record<string, unknown>
  return (
    typeof v.id === 'string' &&
    v.id !== '' &&
    typeof v.title === 'string' &&
    LEVELS.includes(v.level as string) &&
    Array.isArray(v.lines) &&
    v.lines.every(l => typeof l === 'string') &&
    (v.band === undefined || typeof v.band === 'string') &&
    (v.order === undefined || typeof v.order === 'number') &&
    (v.actions === undefined ||
      (Array.isArray(v.actions) && v.actions.every(a => typeof a?.label === 'string' && typeof a?.command === 'string')))
  )
}

// The machine's calendar day, so a dismissal ends at local midnight.
export const localDay = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export const ago = (ms: number): string => {
  const m = Math.max(0, Math.round(ms / 60_000))
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`
}

export type Recent = { name: string; path: string; ago: string }

// The newest distinct projects in history.jsonl; bad or half-written lines are skipped.
export const parseRecent = (jsonl: string, now: number, limit: number): Recent[] => {
  const last = new Map<string, number>()
  for (const line of jsonl.split(/\r?\n/).slice(-2000)) {
    if (line.trim() === '') continue
    let row: { project?: unknown; timestamp?: unknown }
    try {
      row = JSON.parse(line) as typeof row
    } catch {
      continue
    }
    if (typeof row.project !== 'string' || typeof row.timestamp !== 'number') continue
    last.set(row.project, Math.max(last.get(row.project) ?? 0, row.timestamp))
  }
  return [...last]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([path, ts]) => ({ name: path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? path, path, ago: ago(now - ts) }))
}

// One tile file's text as a tile; empty (cleared), malformed or wrong-shaped text is none.
export const parseTile = (text: string): HubTile | undefined => {
  if (text.trim() === '') return undefined
  try {
    const value: unknown = JSON.parse(text)
    return isTile(value) ? value : undefined
  } catch {
    return undefined
  }
}
