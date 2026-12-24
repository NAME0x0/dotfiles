import type { EngineInterface, FsStat, Register } from 'claude-code'

const IMAGE = /\.(?:png|jpe?g|webp)$/i
const MAX_SIDE = 1280
// Suffixes the model adds to a Read path: full resolution, or read again regardless.
const SUFFIX = /#(full|reread)$/i
const KEEP_SESSIONS = 30

type Seen = { mtime: number; size: number }
type Shrunk = { path: string; w: number; h: number; ow: number; oh: number; saved: number }

// Per process and per agent loop (each subagent has its own context): what it has read.
const reads = new Map<string, Map<string, Seen>>()
const dims = new Map<string, readonly [number, number]>()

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

// The API fits an image's long side into 1568 px, then charges about w*h/750 tokens.
export const imageTokens = (w: number, h: number): number => {
  const scale = Math.min(1, 1568 / Math.max(w, h))
  return Math.round((w * scale * (h * scale)) / 750)
}

export const fnv = (s: string): string => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0
  return h.toString(16).padStart(8, '0')
}

const addSaved = async ($: EngineInterface, tokens: number): Promise<void> => {
  const key = `saved:${await $.session.id()}`
  const total = Number((await $.store.get(key)) ?? 0) + tokens
  await $.store.set(key, total)
  await writeState($, 'saved', String(Math.round(total)))
  await hubPublish($, {
    id: 'saved',
    title: 'Context saved',
    level: 'ok',
    order: 80,
    lines: [`~${Math.round(total)} tokens kept out of context this session`],
  })
}

// A copy of the image no longer than MAX_SIDE, from a cache keyed on path, mtime and size.
const shrink = async ($: EngineInterface, path: string, stat: FsStat): Promise<Shrunk | undefined> => {
  const id = fnv(`${path}|${stat.mtimeMs}|${stat.size}`)
  let size = dims.get(id)
  if (size === undefined) {
    const run = await $.process.run(['magick', 'identify', '-format', '%w %h', `${path}[0]`], { timeoutMs: 15_000 }).catch(() => undefined)
    const m = /^(\d+) (\d+)/.exec(run?.stdout ?? '')
    if (m?.[1] === undefined || m[2] === undefined) return undefined
    size = [Number(m[1]), Number(m[2])] as const
    dims.set(id, size)
  }
  const [w, h] = size
  if (Math.max(w, h) <= MAX_SIDE) return undefined
  const home = await $.env.get('USERPROFILE')
  if (home === undefined) return undefined
  const dir = `${home.replace(/\\/g, '/')}/.claude/mods/.cache/context-diet`
  const out = `${dir}/${id}.${/\.jpe?g$/i.test(path) ? 'jpg' : 'png'}`
  if (!(await $.fs.exists(out).catch(() => false))) {
    await $.fs.write(`${dir}/.keep`, '').catch(() => undefined)
    const run = await $.process
      .run(['magick', `${path}[0]`, '-resize', `${MAX_SIDE}x${MAX_SIDE}>`, out], { timeoutMs: 30_000 })
      .catch(() => undefined)
    if (run?.exitCode !== 0) return undefined
  }
  const scale = MAX_SIDE / Math.max(w, h)
  const nw = Math.round(w * scale)
  const nh = Math.round(h * scale)
  return { path: out, w: nw, h: nh, ow: w, oh: h, saved: imageTokens(w, h) - imageTokens(nw, nh) }
}

const prune = async ($: EngineInterface, sid: string): Promise<void> => {
  const old = (await $.store.keys()).filter(k => k.startsWith('saved:') && k !== `saved:${sid}`)
  for (const key of old.slice(0, -KEEP_SESSIONS)) await $.store.delete(key)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await prune($, await $.session.id())
    return next(e)
  })

  // What a loop read before a compaction is gone from its context: it may read it again.
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.trigger !== 'precompute' && result.messages !== undefined) reads.get(e.agentId ?? 'main')?.clear()
    return result
  })

  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    const suffix = SUFFIX.exec(e.file_path)?.[1]?.toLowerCase()
    const path = e.file_path.replace(SUFFIX, '')
    const stat = await $.fs.stat(path).catch(() => undefined)
    if (stat === undefined || stat.kind !== 'file') return next({ ...e, file_path: path })

    const loop = e.agentId ?? 'main'
    const seen = reads.get(loop) ?? new Map<string, Seen>()
    reads.set(loop, seen)
    const key = `${path.replace(/\\/g, '/').toLowerCase()}|${e.offset ?? ''}|${e.limit ?? ''}|${e.pages ?? ''}`
    const prev = seen.get(key)
    if (suffix !== 'reread' && prev !== undefined && prev.mtime === stat.mtimeMs && prev.size === stat.size) {
      await addSaved($, IMAGE.test(path) ? 1500 : Math.round(Math.min(stat.size, 100_000) / 4))
      return {
        deny:
          `context-diet: ${path} has not changed since you read it earlier in this conversation (same size and ` +
          'modified time), so its content is already in your context. If it is not (old tool results can be ' +
          `cleared), Read \`${path}#reread\`.`,
      }
    }

    const notes: string[] = []
    let target = path
    if (IMAGE.test(path) && suffix !== 'full') {
      const small = await shrink($, path, stat)
      if (small !== undefined) {
        target = small.path
        await addSaved($, small.saved)
        notes.push(
          `context-diet: showed a ${small.w}x${small.h} copy of ${path} (original ${small.ow}x${small.oh}, ` +
            `~${small.saved} fewer tokens). For full resolution, Read \`${path}#full\`.`,
        )
      }
    }

    const ran = await next({ ...e, file_path: target })
    if (ran.deny !== undefined || ran.isError === true) return ran
    seen.set(key, { mtime: stat.mtimeMs, size: stat.size })
    return notes.length === 0 ? ran : { ...ran, context: [...(ran.context ?? []), ...notes] }
  }).catch(($, e, next) => next(e))
}
