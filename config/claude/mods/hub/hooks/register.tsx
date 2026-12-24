import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { HubTile, HubTiles } from '../types'
import { bandText, localDay, parseRecent, parseTile, sortTiles } from './model'

const PANE = 'hub'
const READ_EVERY_MS = 10_000
const RECENT_EVERY_MS = 5 * 60_000
const THROTTLE_MS = 1_000
const MAX_LINES = 6
const MARK = { alert: '■', warn: '▲', ok: '·' } as const

const tiles = atom({ plugin: 'hub', key: 'tiles' } as const, {})
const dismissed = atom({ plugin: 'hub', key: 'dismissed' } as const, [])

// Per process: when tiles/ was last read, so a burst of tool calls reads it once.
let lastRead = 0

// This session's mod state folder; producers write their tiles into its tiles/.
const stateDir = async ($: EngineInterface): Promise<string | undefined> => {
  const home = await $.env.get('USERPROFILE')
  return home === undefined ? undefined : `${home.replace(/\\/g, '/')}/.claude/mods/.state/${await $.session.id()}`
}

const readTiles = async ($: EngineInterface, force = false): Promise<void> => {
  const now = await $.clock.now()
  if (!force && now - lastRead < THROTTLE_MS) return
  lastRead = now
  const dir = await stateDir($)
  if (dir === undefined) return
  const entries = await $.fs.list(`${dir}/tiles`).catch(() => [])
  const next: HubTiles = {}
  for (const f of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    if (f.kind !== 'file' || !f.name.endsWith('.json')) continue
    const tile = parseTile(await $.fs.read(`${dir}/tiles/${f.name}`).catch(() => ''))
    if (tile !== undefined) next[tile.id] = tile
  }
  await update($, tiles, () => next)
}

// The hub's own tiles go through the same files as everyone else's.
const writeTile = async ($: EngineInterface, tile: HubTile): Promise<void> => {
  const dir = await stateDir($)
  if (dir !== undefined) await $.fs.write(`${dir}/tiles/${tile.id}.json`, JSON.stringify(tile)).catch(() => undefined)
}

const refreshRecent = async ($: EngineInterface): Promise<void> => {
  const home = await $.env.get('USERPROFILE')
  if (home === undefined) return
  const text = await $.fs.read(`${home.replace(/\\/g, '/')}/.claude/history.jsonl`).catch(() => '')
  const items = parseRecent(text, await $.clock.now(), 5)
  if (items.length === 0) return
  await writeTile($, {
    id: 'recent',
    title: 'Recent projects',
    level: 'ok',
    order: 90,
    lines: items.map(i => `${i.name}  ${i.ago}  cd "${i.path}" && claude --continue`),
  })
  await readTiles($, true)
}

// Dismissals are kept per local day, so they lapse at midnight.
const dismissKey = (day: string) => `dismissed:${day}`

const loadDismissed = async ($: EngineInterface): Promise<void> => {
  const value = await $.store.get(dismissKey(localDay(await $.clock.now())))
  const list = Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : []
  await update($, dismissed, () => list)
}

const dismiss = async ($: EngineInterface, id: string): Promise<void> => {
  const list = [...new Set([...(await read($, dismissed)), id])]
  await $.store.set(dismissKey(localDay(await $.clock.now())), list)
  await update($, dismissed, () => list)
}

const restore = async ($: EngineInterface): Promise<void> => {
  await $.store.delete(dismissKey(localDay(await $.clock.now())))
  await update($, dismissed, () => [])
}

// A tile's action is a slash command; a mod that is off leaves it unanswered.
const runAction = async ($: EngineInterface, command: string): Promise<void> => {
  const ran = await $.command.run({ command }).catch(() => undefined)
  $.ui.toast(ran?.text ?? `/${command} is not available`)
}

const openPanel = async ($: EngineInterface): Promise<void> => {
  await $.ui.open({ id: PANE, title: 'Hub', focus: true })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // Tiles first: a failed command registration or store read must not blank the hub.
    await readTiles($, true).catch(() => undefined)
    await $.command.register({ name: 'hub', description: 'Open the hub panel: everything that needs attention' }).catch(() => undefined)
    await loadDismissed($).catch(() => undefined)
    $.clock.every(READ_EVERY_MS, () => {
      void readTiles($, true)
      void loadDismissed($)
    })
    // Off the startup path: history.jsonl is large.
    $.clock.after(0, () => void refreshRecent($))
    $.clock.every(RECENT_EVERY_MS, () => void refreshRecent($))
    return next(e)
  })

  on('command.run', { command: 'hub' }, async $ => {
    await openPanel($)
    return { text: 'Hub opened.' }
  })

  // Producers publish while tools run, turns end and usage moves: read right after.
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    await readTiles($)
    return ran
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    await readTiles($)
    return result
  }).catch(($, e, next) => next(e))

  on('session.measure', async ($, e, next) => {
    const result = await next(e)
    await readTiles($)
    return result
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    await readTiles($)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const text = bandText(Object.values(await read($, tiles)), await read($, dismissed), e.props.bodyColumns)
    if (text === undefined) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box>
        <Text dimColor>hub </Text>
        <Text>{text}</Text>
        <Text dimColor>{'  /hub '}</Text>
        <Button key="open" label="open" onPress={() => openPanel($)} />
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const hidden = await read($, dismissed)
    const shown = sortTiles(Object.values(await read($, tiles))).filter(t => !hidden.includes(t.id))
    // Rows left for tile bodies; each tile costs a heading and an action row besides its lines.
    let room = Math.max(6, (e.viewport?.rows ?? 30) - 4)
    return (
      <Box flexDirection="column">
        {shown.length === 0 && <Text dimColor>Nothing to show yet.</Text>}
        {shown.map(t => {
          const lines = t.lines.slice(0, Math.min(MAX_LINES, Math.max(0, room - 2)))
          room -= 2 + lines.length
          return (
            <Box key={t.id} flexDirection="column">
              <Text bold color={t.level === 'alert' ? 'red' : t.level === 'warn' ? 'yellow' : undefined}>
                {`${MARK[t.level]} ${t.title}`}
              </Text>
              {lines.map(line => (
                <Text>{`  ${line}`}</Text>
              ))}
              <Box>
                {(t.actions ?? []).map(a => (
                  <Button key={`${t.id}:${a.command}`} label={a.label} onPress={() => runAction($, a.command)} />
                ))}
                <Button key={`${t.id}:dismiss`} label="dismiss today" onPress={() => dismiss($, t.id)} />
              </Box>
            </Box>
          )
        })}
        {hidden.length > 0 && (
          <Box>
            <Text dimColor>{`${hidden.length} dismissed until midnight `}</Text>
            <Button key="restore" label="restore" onPress={() => restore($)} />
          </Box>
        )}
      </Box>
    )
  })
}
