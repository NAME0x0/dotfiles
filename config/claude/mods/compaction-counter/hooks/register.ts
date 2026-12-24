import type { EngineInterface, Register } from 'claude-code'

// CLAUDE.md: "After ~4 compactions: persist state to files, suggest fresh session."
const NUDGE_AT = 4
const KEEP_SESSIONS = 20

// Counts live in the store, keyed by session id, so a hot reload keeps them and
// a /clear (a new session id) starts from zero.
const countKey = (sid: string) => `count:${sid}`
const nudgeKey = (sid: string) => `nudge:${sid}`

const readCount = async ($: EngineInterface, sid: string): Promise<number> =>
  Number((await $.store.get(countKey(sid))) ?? 0)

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

// The count goes to the status line; the mod's own line only appears past the nudge.
const show = async ($: EngineInterface, n: number): Promise<void> => {
  await writeState($, 'compactions', String(n))
  $.ui.status(n >= NUDGE_AT ? `compacted ${n}x: save state, start fresh` : undefined)
  if (n === 0) return hubClear($, 'compactions')
  await hubPublish($, {
    id: 'compactions',
    title: 'Compactions',
    level: n >= NUDGE_AT ? 'alert' : 'ok',
    order: 15,
    band: n >= NUDGE_AT ? `compacted ${n}x` : undefined,
    lines: [`${n} this session${n >= NUDGE_AT ? ': persist state to files and start fresh' : ''}`],
  })
}

// Drops the counts of all but the newest sessions.
const prune = async ($: EngineInterface, sid: string): Promise<void> => {
  const counts = (await $.store.keys()).filter(k => k.startsWith('count:') && k !== countKey(sid))
  for (const key of counts.slice(0, -KEEP_SESSIONS)) {
    await $.store.delete(key)
    await $.store.delete(key.replace(/^count:/, 'nudge:'))
  }
}

export const nudgeText = (n: number): string =>
  `compaction-counter: this conversation has been compacted ${n} times. The user's ` +
  'CLAUDE.md says that after ~4 compactions you persist the current state (decisions, ' +
  'progress, open questions, next steps) to files and suggest starting a fresh session. ' +
  'Do that before continuing.'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const sid = await $.session.id()
    await show($, await readCount($, sid))
    await prune($, sid)
    return next(e)
  })

  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    // Only the main conversation's compactions that happened count.
    if (e.trigger === 'precompute' || e.agentId !== undefined || result.messages === undefined) {
      return result
    }
    const sid = await $.session.id()
    const n = (await readCount($, sid)) + 1
    await $.store.set(countKey(sid), n)
    await show($, n)
    if (n >= NUDGE_AT) {
      await $.store.set(nudgeKey(sid), n)
      $.ui.toast(`Compacted ${n} times: save state to files and start a fresh session.`, {
        timeoutMs: 10_000,
      })
    }
    return result
  }).catch(($, e, next) => next(e))

  // The model hears about it once, with the next prompt after a compaction past the line.
  on('prompt.submit', async ($, e, next) => {
    const sid = await $.session.id()
    const n = await $.store.get(nudgeKey(sid))
    if (typeof n !== 'number') return next(e)
    await $.store.delete(nudgeKey(sid))
    return next({ ...e, context: [...(e.context ?? []), nudgeText(n)] })
  })

  on('session.end', ($, e, next) => {
    $.ui.status(undefined)
    return next(e)
  })
}
