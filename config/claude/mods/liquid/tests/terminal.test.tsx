import type { On, UiBlitArgs } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { expect, mock, test } from 'claude-code/testing'

import { LIQUID_PROFILE, decode } from '../hooks/signal'
import type { Signal } from '../hooks/signal'

// Task 6: the mod's terminal side, the four signal cells in the Underlay (design section 6).

const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const
const RUN = { origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 80 } } as const
const TURN = { text: 'hello', turnId: 'turn-1' }
const DONE = { answer: 'done', durationMs: 5, isAborted: false, turnId: 'turn-1', reason: 'answer', category: null, explanation: null } as const
const BASH = { tool: 'Bash', command: 'true' } as const
const AGENT = { tool: 'Agent', description: 'a helper', prompt: 'look around' } as const
const IN_PROFILE = { WT_PROFILE_ID: LIQUID_PROFILE }

/** The engine beneath the mod, as in tests/liquid.test.tsx, plus the environment and a record of each blit. */
function terminalEngine(on: On, env: Record<string, string>, entries: Record<string, unknown> = {}) {
  const blits: UiBlitArgs[] = []
  mock.store(on, entries)
  mock.env(on, env)
  const clock = mock.clock(on, { now: new Date(2026, 11, 11, 18, 30).getTime() })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('theme.set', () => ({ value: { isDrawn: true, requestId: 'test' } }))
  on('theme.clear', () => ({ value: { isDrawn: true, requestId: 'test' } }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.blit', (_, e) => {
    blits.push(e)
    return { value: {} }
  })
  return { blits, clock }
}

/** The signal in a Raster row [D, C, B, A] (bottom right: cell A is the corner, the last column). */
function signalOf(cells: string): Signal | undefined {
  const bytes = Uint8Array.from(atob(cells), ch => ch.charCodeAt(0))
  const words = new Uint32Array(bytes.buffer)
  return decode(words[11] ?? 0, words[8] ?? 0, words[5] ?? 0, words[2] ?? 0)
}

const lastSignal = (blits: UiBlitArgs[]) => {
  const last = blits.at(-1)
  return last !== undefined && 'cells' in last ? signalOf(last.cells) : undefined
}

const clocksOf = (blits: UiBlitArgs[]) => blits.map(b => ('cells' in b ? signalOf(b.cells)?.clock : undefined) ?? -1)

async function rasterOf($: Engine) {
  const ui = await $.ui.mount({
    plugin: 'liquid',
    surface: 'terminal',
    component: 'Underlay',
    props: { columns: 80, rows: 24, isWorking: false, view: {} },
  })
  const raster = await ui.find({ type: 'Raster' })
  await ui.unmount()
  return raster?.props as { key: string; columns: number; rows: number; cells: string } | undefined
}

test('no signal outside the LIQUID profile', async ($, on) => {
  const { blits } = terminalEngine(on, { WT_PROFILE_ID: '{61c54bbd-c2c6-5271-96e7-009a87ff44bf}' })
  await $.session.start(START)
  expect(await rasterOf($)).toBe(undefined)
  await $.turn.start(TURN)
  expect(blits.length).toBe(0)
})

test('a signal in a console with no terminal marker', async ($, on) => {
  // Command Prompt opened from Windows and handed to WT as the default terminal: WT sets no variables then.
  terminalEngine(on, {})
  await $.session.start(START)
  expect((await rasterOf($))?.key).toBe('liquid-signal')
})

test('no signal in a terminal that names itself', async ($, on) => {
  terminalEngine(on, { TERM_PROGRAM: 'vscode' })
  await $.session.start(START)
  expect(await rasterOf($)).toBe(undefined)
})

test('after a hooks reload, the first Underlay render starts the signal', async ($, on) => {
  // A reload loads the module afresh and session.start does not run again.
  const { clock } = terminalEngine(on, IN_PROFILE)
  // The first render starts it (and may already draw it, once the mount settles); the next one surely draws it.
  await rasterOf($)
  await clock.advance(0)
  expect((await rasterOf($))?.key).toBe('liquid-signal')
})

test('an idle signal in the LIQUID profile', async ($, on) => {
  terminalEngine(on, IN_PROFILE)
  await $.session.start(START)
  const raster = await rasterOf($)
  expect(raster?.key).toBe('liquid-signal')
  expect([raster?.columns, raster?.rows]).toEqual([4, 1])
  expect(signalOf(raster?.cells ?? '')).toMatchObject({ working: 0, helpers: 0, ringPhase: 0, clock: 0 })
})

test('the water stands still while no turn runs', async ($, on) => {
  // The shader reads no clock of its own, so WT draws a frame only when the terminal changes: no blits, no frames.
  const { blits, clock } = terminalEngine(on, IN_PROFILE)
  await $.session.start(START)
  await clock.advance(3000)
  expect(blits.length).toBe(0)
})

test('working eases to 1', async ($, on) => {
  const { blits, clock } = terminalEngine(on, IN_PROFILE)
  await $.session.start(START)
  await $.turn.start(TURN)
  await clock.advance(2000)
  expect(blits.every(b => b.requestId === 'site:underlay' && b.key === 'liquid-signal')).toBe(true)
  expect(lastSignal(blits)?.working ?? 0).toBeGreaterThanOrEqual(0.95)
  // Blits at most about 30 a second.
  expect(blits.length).toBeLessThanOrEqual(64)
  await clock.advance(1000)
  expect(lastSignal(blits)?.working).toBe(1)
})

test('a turn moves the water clock, about 30 blits a second', async ($, on) => {
  const { blits, clock } = terminalEngine(on, IN_PROFILE)
  await $.session.start(START)
  await $.turn.start(TURN)
  await clock.advance(3000)
  const before = blits.length
  const first = lastSignal(blits)?.clock ?? 0
  await clock.advance(1000)
  // At full work, the water runs at 1.3 s a second: 83 steps of 1/64 s.
  const steps = (lastSignal(blits)?.clock ?? 0) - first
  expect(steps).toBeGreaterThanOrEqual(75)
  expect(steps).toBeLessThanOrEqual(90)
  expect(blits.length - before).toBeGreaterThanOrEqual(25)
  expect(blits.length - before).toBeLessThanOrEqual(35)
  const clocks = clocksOf(blits)
  expect(clocks.every((c, i) => i === 0 || c >= (clocks[i - 1] ?? 0))).toBe(true)
})

test('after the turn, the water glides to a stop', async ($, on) => {
  const { blits, clock } = terminalEngine(on, IN_PROFILE)
  await $.session.start(START)
  await $.turn.start(TURN)
  await clock.advance(3000)
  await $.turn.complete(DONE)
  // It slows: the first second after the turn moves the clock more than the next.
  const c0 = lastSignal(blits)?.clock ?? 0
  await clock.advance(1000)
  const c1 = lastSignal(blits)?.clock ?? 0
  await clock.advance(1000)
  const c2 = lastSignal(blits)?.clock ?? 0
  expect(c1 - c0).toBeGreaterThan(c2 - c1)
  await clock.advance(2000)
  expect(lastSignal(blits)).toMatchObject({ working: 0, helpers: 0, ringPhase: 0 })
  const stopped = blits.length
  const still = lastSignal(blits)?.clock
  await clock.advance(2000)
  expect(blits.length).toBe(stopped)
  expect(lastSignal(blits)?.clock).toBe(still)
})

test('one tool result plays one ring', async ($, on) => {
  const { blits, clock } = terminalEngine(on, IN_PROFILE)
  on('tool.call', () => ({ result: {} }))
  await $.session.start(START)
  await $.tool.call(BASH)
  await clock.advance(800)
  const phases = blits.map(b => ('cells' in b ? signalOf(b.cells)?.ringPhase : undefined) ?? -1)
  expect(phases[0] ?? 1).toBeLessThanOrEqual(0.1)
  expect(Math.max(...phases)).toBeGreaterThanOrEqual(0.9)
  expect(phases.at(-1)).toBe(0)
  const first = blits[0]
  expect(first !== undefined && 'cells' in first ? signalOf(first.cells)?.ring : undefined).toBe(1)
  const count = blits.length
  await clock.advance(1000)
  expect(blits.length).toBe(count)
})

test('a deny plays no ring', async ($, on) => {
  const { blits, clock } = terminalEngine(on, IN_PROFILE)
  on('tool.call', () => ({ deny: 'no' }))
  await $.session.start(START)
  await $.tool.call(BASH).catch(() => {})
  await clock.advance(1400)
  expect(blits.length).toBe(0)
})

test('a helper eases in and out', async ($, on) => {
  const { blits, clock } = terminalEngine(on, IN_PROFILE)
  let finish: (() => void) | undefined
  on('tool.call', () => new Promise(resolve => (finish = () => resolve({ result: {} }))))
  await $.session.start(START)
  const call = $.tool.call(AGENT)
  await clock.advance(2000)
  expect(lastSignal(blits)?.helpers ?? 0).toBeGreaterThanOrEqual(0.95)
  finish?.()
  await call
  await clock.advance(4000)
  expect(lastSignal(blits)?.helpers).toBe(0)
})

test('/liquid off removes the signal', async ($, on) => {
  terminalEngine(on, IN_PROFILE)
  await $.session.start(START)
  expect(await rasterOf($)).not.toBe(undefined)
  await $.command.run({ ...RUN, command: 'liquid', args: 'off' })
  expect(await rasterOf($)).toBe(undefined)
  await $.command.run({ ...RUN, command: 'liquid', args: 'on' })
  expect(await rasterOf($)).not.toBe(undefined)
})

test('a new session resets the signal', async ($, on) => {
  const { blits, clock } = terminalEngine(on, IN_PROFILE)
  await $.session.start(START)
  await $.turn.start(TURN)
  await clock.advance(500)
  await $.session.start(START)
  expect(signalOf((await rasterOf($))?.cells ?? '')).toMatchObject({ working: 0, helpers: 0, ringPhase: 0 })
  // The water keeps its place: a new session does not jump it back to the start.
  expect(signalOf((await rasterOf($))?.cells ?? '')?.clock ?? 0).toBeGreaterThan(0)
  const count = blits.length
  await clock.advance(3000)
  expect(blits.length).toBe(count)
})
