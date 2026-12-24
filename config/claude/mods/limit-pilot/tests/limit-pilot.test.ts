import type { On, PromptSubmitInput, SessionMeasureInput, ToolCallResult } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import { etaMinutes, limitsTile } from '../hooks/register'

const T0 = Date.parse('2026-10-05T10:00:00Z')
const RESET = '2026-10-05T12:00:00Z'

const world = (on: On) => {
  const toasts: string[] = []
  const eta: string[] = []
  const contexts: (readonly string[] | undefined)[] = []
  const clock = mock.clock(on, { now: T0 })
  mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
  on('session.id', () => ({ value: 's1' }))
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  on('ui.toast', (_$, e) => (toasts.push(e.text), { value: undefined }))
  const tiles: string[] = []
  on('fs.write', (_$, e) => {
    if (e.path.endsWith('limit-eta')) eta.push(e.text)
    if (/tiles[\\/]limits\.json$/.test(e.path)) tiles.push(e.text)
    return { value: undefined }
  })
  on('tool.call', () => ({ result: { stdout: '', stderr: '', interrupted: false } as never }))
  on('prompt.submit', (_$, e) => (contexts.push(e.context), { text: e.text }))
  return { toasts, eta, contexts, clock, tiles }
}

const measure = (pct: number, kind = 'five_hour') =>
  ({ context: {}, rateLimits: [{ kind, percentUsed: pct, resetsAt: RESET }], changed: ['rateLimits'] }) as unknown as SessionMeasureInput

const prompt = (text: string) => ({ text, wait: false, origin: { kind: 'composer' } }) as PromptSubmitInput
const ctx = (r: ToolCallResult) => ('context' in r ? r.context : undefined)

describe('limit-pilot', () => {
  test('projects time to cap from the burn rate', () => {
    expect(etaMinutes([{ t: 0, pct: 50 }, { t: 10 * 60000, pct: 60 }])).toBe(40)
    expect(etaMinutes([{ t: 0, pct: 50 }, { t: 10 * 60000, pct: 50 }])).toBeUndefined()
    expect(etaMinutes([{ t: 0, pct: 50 }])).toBeUndefined()
  })

  test('quiet below the warn line, one toast at 80%, the eta on the status line', async ($, on) => {
    const { toasts, eta, clock } = world(on)
    await $.session.measure(measure(60))
    expect(toasts).toEqual([])
    await clock.advance(10 * 60000)
    await $.session.measure(measure(81))
    await clock.advance(5 * 60000)
    await $.session.measure(measure(84))
    expect(toasts.length).toBe(1)
    expect(toasts[0]).toContain('5h usage 81%')
    expect(toasts[0]).toContain('cap in ~')
    expect(eta.at(-1)).toMatch(/^5h \d+$/)
  })

  test('at 90% the model is told to wind down, once, at its next tool result', async ($, on) => {
    const { contexts } = world(on)
    await $.session.measure(measure(91))
    const first = await $.tool.call({ tool: 'Bash', command: 'ls' })
    const second = await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect(ctx(first)?.[0]).toContain('limit-pilot: the 5h usage limit is at 91%')
    expect(ctx(second)).toBeUndefined()
    await $.prompt.submit(prompt('next'))
    expect(contexts).toEqual([undefined])
  })

  test('without a tool call first, the next prompt carries it', async ($, on) => {
    const { contexts } = world(on)
    await $.session.measure(measure(96, 'seven_day'))
    await $.prompt.submit(prompt('go on'))
    expect(contexts[0]?.[0]).toContain('7d usage limit is at 96%')
  })

  test('a new window (reset) starts the levels over', async ($, on) => {
    const { toasts } = world(on)
    await $.session.measure(measure(82))
    const reset = {
      context: {},
      rateLimits: [{ kind: 'five_hour', percentUsed: 83, resetsAt: '2026-10-05T17:00:00Z' }],
      changed: ['rateLimits'],
    } as unknown as SessionMeasureInput
    await $.session.measure(reset)
    expect(toasts.length).toBe(2)
  })

  test('publishes a limits tile that reaches the band at 80%', async ($, on) => {
    const { tiles } = world(on)
    await $.session.measure(measure(84))
    const tile = JSON.parse(tiles.at(-1) ?? 'null')
    expect(tile?.level).toBe('warn')
    expect(tile?.band).toBe('5h 84%')
    expect(tile?.lines[0]).toContain('resets in')
  })

  test('below the warn line the tile stays quiet (ok, no band)', async ($, on) => {
    const { tiles } = world(on)
    await $.session.measure(measure(40))
    const tile = JSON.parse(tiles.at(-1) ?? 'null')
    expect(tile?.level).toBe('ok')
    expect(tile?.band).toBeUndefined()
  })

  test('no windows, no tile', () => {
    expect(limitsTile([])).toBeUndefined()
  })
})
