import type { On, ThemeResult, ThemeSetArgs } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { expect, mock, test } from 'claude-code/testing'

import { UNPAINTED } from '../hooks/look'
import { OLYMPUS_ALT, OLYMPUS_SVG } from '../hooks/scene.svg'
import { NEUTRAL, withHelper } from '../hooks/state'

const GLASS = { blur: 16, tint: '#0A0A0B', opacity: 0.6 }
const START = { cwd: '/', surface: 'desktop', isInteractive: true } as const
const OURS = { scene: 'olympus', plugin: 'olympus', glass: GLASS }

const DRAWN: ThemeResult = { isDrawn: true, requestId: 'test' }
const WAITING = 'no attached desktop or mobile client draws themes yet; the theme stands and draws when one attaches'

/** Stands for the engine beneath the mod: records each theme.set and theme.clear, and each status line. */
function engine(
  on: On,
  entries: Record<string, unknown> = {},
  { clock = true, setResult = DRAWN }: { clock?: boolean; setResult?: ThemeResult } = {},
) {
  const sets: ThemeSetArgs[] = []
  const counts = { clears: 0 }
  const statuses: (string | undefined)[] = []
  on('ui.status', (_, e) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  const now = new Date(2026, 10, 23, 18, 30).getTime()
  mock.store(on, entries)
  if (clock) mock.clock(on, { now })
  else on('clock.now', () => ({ value: now }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('theme.set', (_, e) => {
    sets.push(e)
    return { value: setResult }
  })
  on('theme.clear', () => {
    counts.clears++
    return { value: { isDrawn: true, requestId: 'test' } }
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return { sets, counts, statuses }
}

test('session start sets the olympus look once', async ($, on) => {
  const { sets } = engine(on)
  await $.session.start(START)
  expect(sets.length).toBe(1)
  expect(sets[0]?.backdrop).toEqual({ scene: 'olympus', glass: GLASS })
  expect(Object.keys(sets[0]?.colors?.inputs ?? {})).toEqual(['dark'])
})

test('a theme that stands for a client yet to attach puts nothing in the status line', async ($, on) => {
  const { statuses } = engine(on, {}, { setResult: { isDrawn: false, requestId: 'waiting', reason: WAITING } })
  await $.session.start(START)
  expect(statuses.includes(WAITING)).toBe(false)
})

test('a theme that does not stand says why in the status line', async ($, on) => {
  const { statuses } = engine(on, {}, { setResult: { isDrawn: false, reason: 'refused' } })
  await $.session.start(START)
  expect(statuses.includes('refused')).toBe(true)
})

test('Desktop would paint the palette', () => {
  expect(UNPAINTED).toBe(undefined)
})

test('the Backdrop is a Shader over the Svg on desktop and mobile', async ($, on) => {
  engine(on)
  for (const surface of ['desktop', 'mobile'] as const) {
    const ui = await $.ui.mount({ plugin: 'olympus', surface, component: 'Backdrop', props: OURS })
    const shader = await ui.find({ type: 'Shader' })
    // The engine reports the module relative to the plugin folder.
    expect(shader?.props.module).toBe('hooks/scene.ts')
    expect(shader?.props.values).toEqual({ working: 0, hour: 12, helpers: 0, trouble: 0 })
    expect((await ui.find({ type: 'Svg' }))?.props.source).toBe(OLYMPUS_SVG)
    await ui.unmount()
  }
})

test("another plugin's Backdrop is left alone", async ($, on) => {
  engine(on)
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })
  const ui = await $.ui.mount({
    plugin: 'olympus',
    surface: 'desktop',
    component: 'Backdrop',
    props: { scene: 'koi-pond', plugin: 'theme-examples', glass: false },
  })
  expect(await ui.find({ type: 'Shader' })).toBe(undefined)
  await ui.unmount()
})

test('the picture describes itself for screen readers', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount({ plugin: 'olympus', surface: 'desktop', component: 'Backdrop', props: OURS })
  const alt = (await ui.find({ type: 'Svg' }))?.props.alt
  expect(alt).toBe(OLYMPUS_ALT)
  for (const word of ['Zeus', 'Athena']) expect(String(alt)).toContain(word)
  // Clawd is in the picture, and named, only when private/clawd.json is there.
  expect(String(alt).includes('Clawd')).toBe(OLYMPUS_SVG.includes('<rect', OLYMPUS_SVG.indexOf('olympus-clawd')))
  await ui.unmount()
})

// Task 4: what the shader is told, and the /olympus command.
const TURN = { text: 'hello', turnId: 'turn-1' }
const DONE = { answer: 'done', durationMs: 5, isAborted: false, turnId: 'turn-1', reason: 'answer', category: null, explanation: null } as const
const SUB_TURN = { text: 'look around', turnId: 'turn-2', agentId: 'agent-1' }
const SUB_DONE = { ...DONE, turnId: 'turn-2', agentId: 'agent-1' }
const AGENT_ARGS = { description: 'a helper', prompt: 'look around' }
const RUN = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as const

async function valuesOf($: Engine) {
  const ui = await $.ui.mount({ plugin: 'olympus', surface: 'desktop', component: 'Backdrop', props: OURS })
  const values = (await ui.find({ type: 'Shader' }))?.props.values as Record<string, number> | undefined
  await ui.unmount()
  return values ?? {}
}

test('a turn sets working, and its end clears it', async ($, on) => {
  engine(on)
  await $.session.start(START)
  expect(await valuesOf($)).toEqual({ working: 0, hour: 18.5, helpers: 0, trouble: 0 })
  await $.turn.start(TURN)
  expect((await valuesOf($)).working).toBe(1)
  await $.turn.complete(DONE)
  expect((await valuesOf($)).working).toBe(0)
})

test("a subagent's turn leaves the main turn working", async ($, on) => {
  engine(on)
  await $.session.start(START)
  await $.turn.start(TURN)
  await $.turn.start(SUB_TURN)
  await $.turn.complete(SUB_DONE)
  expect((await valuesOf($)).working).toBe(1)
})

test('helpers count while an Agent call runs and come back to 0 when it fails', async ($, on) => {
  engine(on)
  let during: number | undefined
  on('tool.call', async () => {
    during = (await valuesOf($)).helpers
    throw new Error('agent failed')
  })
  await $.session.start(START)
  await $.tool.call({ tool: 'Agent', ...AGENT_ARGS }).catch(() => {})
  expect(during).toBe(1)
  expect((await valuesOf($)).helpers).toBe(0)
})

test('helpers never pass 4 or drop below 0', () => {
  let v = NEUTRAL
  for (let i = 0; i < 6; i++) v = withHelper(v, 1)
  expect(v.helpers).toBe(4)
  for (let i = 0; i < 6; i++) v = withHelper(v, -1)
  expect(v.helpers).toBe(0)
})

test('an error sets trouble and a good result clears it', async ($, on) => {
  engine(on)
  let isError = true
  // A good result carries no isError at all; an error carries isError: true.
  on('tool.call', () => (isError ? { result: {}, isError: true as const } : { result: {} }))
  await $.session.start(START)
  await $.tool.call({ tool: 'Bash', command: 'false' })
  expect((await valuesOf($)).trouble).toBe(1)
  isError = false
  await $.tool.call({ tool: 'Bash', command: 'true' })
  expect((await valuesOf($)).trouble).toBe(0)
})

test('/olympus off clears the look and keeps it off next session; on brings it back', async ($, on) => {
  const { sets, counts } = engine(on)
  await $.session.start(START)
  expect((await $.command.run({ ...RUN, command: 'olympus', args: 'off' })).text).toBe(
    'Olympus is off. Type /olympus on to bring it back.',
  )
  expect(counts.clears).toBe(1)
  sets.length = 0
  await $.session.start(START)
  expect(sets.length).toBe(0)
  expect((await $.command.run({ ...RUN, command: 'olympus', args: 'on' })).text).toBe('Olympus is on.')
  expect(sets.length).toBe(1)
  expect((await $.command.run({ ...RUN, command: 'olympus', args: 'maybe' })).text).toBe('Usage: /olympus on | off')
})

test('the mod sets no timers', async ($, on) => {
  engine(on, {}, { clock: false })
  let timers = 0
  on('clock.every', () => {
    timers++
    return { value: undefined }
  })
  on('clock.after', () => {
    timers++
    return { value: undefined }
  })
  await $.session.start(START)
  await $.turn.start(TURN)
  await $.turn.complete(DONE)
  expect(timers).toBe(0)
})
