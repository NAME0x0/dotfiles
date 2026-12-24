import type { On, ThemeResult, ThemeSetArgs } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { expect, mock, test } from 'claude-code/testing'

import { ROLES, UNPAINTED } from '../hooks/look'
import { LIQUID_SVG } from '../hooks/scene.svg'
import { EMPTY_QUEUE, NEUTRAL, OWED_MAX, RING_GAP_MS, addResult, nextRelease, withHelper } from '../hooks/state'

const GLASS = { blur: 16, tint: '#0A0A0B', opacity: 0.6 }
const START = { cwd: '/', surface: 'desktop', isInteractive: true } as const
const OURS = { scene: 'liquid', plugin: 'liquid', glass: GLASS }
const RUN = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as const

const DRAWN: ThemeResult = { isDrawn: true, requestId: 'test' }
const WAITING = 'no attached desktop or mobile client draws themes yet; the theme stands and draws when one attaches'

/** Stands for the engine beneath the mod: records each theme.set and theme.clear, and each status line. */
function engine(on: On, entries: Record<string, unknown> = {}, setResult: ThemeResult = DRAWN) {
  const sets: ThemeSetArgs[] = []
  const counts = { clears: 0 }
  const statuses: (string | undefined)[] = []
  on('ui.status', (_, e) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  mock.store(on, entries)
  // A terminal that names itself: the Desktop tests never draw the terminal signal, whatever tab runs them.
  mock.env(on, { TERM_PROGRAM: 'desktop-test' })
  const clock = mock.clock(on, { now: new Date(2026, 10, 26, 18, 30).getTime() })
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
  return { sets, counts, clock, statuses }
}

async function valuesOf($: Engine) {
  const ui = await $.ui.mount({ plugin: 'liquid', surface: 'desktop', component: 'Backdrop', props: OURS })
  const values = (await ui.find({ type: 'Shader' }))?.props.values as Record<string, number> | undefined
  await ui.unmount()
  return values ?? {}
}

// Task 1: the look, the Backdrop and the /liquid command.

test('session start sets the liquid look once', async ($, on) => {
  const { sets } = engine(on)
  await $.session.start(START)
  expect(sets.length).toBe(1)
  expect(sets[0]?.backdrop).toEqual({ scene: 'liquid', glass: GLASS })
  expect(Object.keys(sets[0]?.colors?.inputs ?? {})).toEqual(['dark'])
})

test('a theme that stands for a client yet to attach puts nothing in the status line', async ($, on) => {
  const { statuses } = engine(on, {}, { isDrawn: false, requestId: 'waiting', reason: WAITING })
  await $.session.start(START)
  expect(statuses.includes(WAITING)).toBe(false)
})

test('a theme that does not stand says why in the status line', async ($, on) => {
  const { statuses } = engine(on, {}, { isDrawn: false, reason: 'refused' })
  await $.session.start(START)
  expect(statuses.includes('refused')).toBe(true)
})

test('Desktop would paint the palette', () => {
  expect(UNPAINTED).toBe(undefined)
})

test('the palette is monochrome with red for danger only', () => {
  expect(ROLES).toEqual({ accent: '#E8E6E3', danger: '#D71921', success: '#C8C8C8', warning: '#A8A8A8', pro: '#8C8C8C' })
})

test('the Backdrop is a Shader over the Svg on desktop and mobile', async ($, on) => {
  engine(on)
  for (const surface of ['desktop', 'mobile'] as const) {
    const ui = await $.ui.mount({ plugin: 'liquid', surface, component: 'Backdrop', props: OURS })
    const shader = await ui.find({ type: 'Shader' })
    // The engine reports the module relative to the plugin folder.
    expect(shader?.props.module).toBe('hooks/scene.ts')
    expect(shader?.props.values).toEqual({ working: 0, helpers: 0, ring: 0 })
    expect((await ui.find({ type: 'Svg' }))?.props.source).toBe(LIQUID_SVG)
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
    plugin: 'liquid',
    surface: 'desktop',
    component: 'Backdrop',
    props: { scene: 'olympus', plugin: 'olympus', glass: GLASS },
  })
  expect(await ui.find({ type: 'Shader' })).toBe(undefined)
  await ui.unmount()
})

test('/liquid off clears the look and keeps it off next session; on brings it back', async ($, on) => {
  const { sets, counts } = engine(on)
  await $.session.start(START)
  expect((await $.command.run({ ...RUN, command: 'liquid', args: 'off' })).text).toBe(
    'LIQUID is off. Type /liquid on to bring it back.',
  )
  expect(counts.clears).toBe(1)
  sets.length = 0
  await $.session.start(START)
  expect(sets.length).toBe(0)
  expect((await $.command.run({ ...RUN, command: 'liquid', args: 'on' })).text).toBe('LIQUID is on.')
  expect(sets.length).toBe(1)
  expect((await $.command.run({ ...RUN, command: 'liquid', args: 'maybe' })).text).toBe('Usage: /liquid on | off')
})

// Task 4: what the shader is told about the session.
const TURN = { text: 'hello', turnId: 'turn-1' }
const DONE = { answer: 'done', durationMs: 5, isAborted: false, turnId: 'turn-1', reason: 'answer', category: null, explanation: null } as const
const SUB_TURN = { text: 'look around', turnId: 'turn-2', agentId: 'agent-1' }
const SUB_DONE = { ...DONE, turnId: 'turn-2', agentId: 'agent-1' }
const AGENT_ARGS = { description: 'a helper', prompt: 'look around' }
const BASH = { tool: 'Bash', command: 'true' } as const

test('a turn sets working, and its end clears it', async ($, on) => {
  engine(on)
  await $.session.start(START)
  expect(await valuesOf($)).toEqual({ working: 0, helpers: 0, ring: 0 })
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

test('helpers never pass 3 or drop below 0', () => {
  let v = NEUTRAL
  for (let i = 0; i < 5; i++) v = withHelper(v, 1)
  expect(v.helpers).toBe(3)
  for (let i = 0; i < 5; i++) v = withHelper(v, -1)
  expect(v.helpers).toBe(0)
})

test('a burst of 10 results releases 5 rings, 700 ms apart', () => {
  let q = EMPTY_QUEUE
  const fired: number[] = []
  const waits: (number | undefined)[] = []
  const pump = (now: number) => {
    const r = nextRelease(q, now)
    q = r.queue
    if (r.fire) {
      fired.push(now)
      waits.push(r.waitMs)
    }
  }
  for (let i = 0; i < 10; i++) {
    q = addResult(q)
    pump(0)
  }
  expect(q.owed).toBe(OWED_MAX)
  for (let now = 100; now <= 4200; now += 100) pump(now)
  expect(fired).toEqual([0, RING_GAP_MS, 1400, 2100, 2800])
  // The first result leaves at once, before the rest arrive; the last release leaves nothing owed.
  expect(waits).toEqual([undefined, 700, 700, 700, undefined])
  expect(nextRelease({ owed: 1, lastMs: 0 }, 100)).toEqual({ queue: { owed: 1, lastMs: 0 }, fire: false, waitMs: 600 })
})

test('one tool result flips ring at once, through the hooks', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }))
  await $.session.start(START)
  await $.tool.call(BASH)
  expect((await valuesOf($)).ring).toBe(1)
})

test('two results 100 ms apart flip ring at 0 and at 700 ms', async ($, on) => {
  const { clock } = engine(on)
  on('tool.call', () => ({ result: {} }))
  await $.session.start(START)
  await $.tool.call(BASH)
  expect((await valuesOf($)).ring).toBe(1)
  await clock.advance(100)
  await $.tool.call(BASH)
  expect((await valuesOf($)).ring).toBe(1)
  await clock.advance(599)
  expect((await valuesOf($)).ring).toBe(1)
  await clock.advance(1)
  expect((await valuesOf($)).ring).toBe(0)
  await clock.advance(1400)
  expect((await valuesOf($)).ring).toBe(0)
})

test('a denied call sends no ring', async ($, on) => {
  const { clock } = engine(on)
  on('tool.call', () => ({ deny: 'no' }))
  await $.session.start(START)
  await $.tool.call(BASH).catch(() => {})
  expect((await valuesOf($)).ring).toBe(0)
  await clock.advance(1400)
  expect((await valuesOf($)).ring).toBe(0)
})

test('a new session starts with an empty queue', async ($, on) => {
  const { clock } = engine(on)
  on('tool.call', () => ({ result: {} }))
  await $.session.start(START)
  await $.tool.call(BASH)
  await $.tool.call(BASH)
  expect((await valuesOf($)).ring).toBe(1)
  await $.session.start(START)
  expect((await valuesOf($)).ring).toBe(0)
  await clock.advance(1400)
  expect((await valuesOf($)).ring).toBe(0)
})

test('/liquid probe is gone', async ($, on) => {
  engine(on)
  await $.session.start(START)
  expect((await $.command.run({ ...RUN, command: 'liquid', args: 'probe' })).text).toBe('Usage: /liquid on | off')
})
