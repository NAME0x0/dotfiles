import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

const PANE = { component: 'Pane' as const, requestId: 'hub', props: { title: 'Hub', isFocused: true, bodyColumns: 60, placement: 'dock' } as never }
const BAND = { component: 'AbovePrompt' as const, props: { hasSurvey: false, isWorking: false, maxRows: 4, bodyColumns: 120 } as never }

type Tile = { id: string; title: string; level: 'ok' | 'warn' | 'alert'; band?: string; lines: string[]; actions?: { label: string; command: string }[] }

// Session s1 with tile files, a store, slash commands that answer, and recorded toasts/opens.
const world = (on: On, tiles: Tile[], commands: Record<string, string> = {}) => {
  const files = Object.fromEntries(tiles.map(t => [`${t.id}.json`, JSON.stringify(t)]))
  const toasts: string[] = []
  const ran: string[] = []
  const opened: string[] = []
  mock.store(on)
  mock.clock(on, { now: Date.parse('2026-10-07T10:00:00+04:00') })
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  on('session.id', () => ({ value: 's1' }))
  on('session.start', () => ({ cwd: 'C:/Users/me' }))
  on('command.register', () => ({ value: undefined as never }))
  on('fs.list', () => ({ value: Object.keys(files).map(name => ({ name, kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false })) }))
  on('fs.read', (_$, e) => ({ value: files[e.path.replace(/\\/g, '/').split('/').pop() ?? ''] ?? '' }))
  on('ui.toast', (_$, e) => (toasts.push(e.text), { value: undefined }))
  on('ui.open', (_$, e) => (opened.push(e.id), { value: { isOpen: true } as never }))
  on('command.run', (_$, e) => {
    ran.push(e.command)
    // Like the engine, an unknown command rejects.
    if (!(e.command in commands)) throw new Error(`unknown command /${e.command}`)
    return { text: commands[e.command]! }
  })
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Box } = $.ui.resolve(e)
    return h(Box, { key: 'engine' }) as never
  })
  return { toasts, ran, opened }
}

const texts = async (ui: { findAll: (q: { type: 'Text' }) => Promise<{ text: string }[]> }) => (await ui.findAll({ type: 'Text' })).map(t => t.text)

describe('hub panel', () => {
  test('shows every tile, most urgent first, at most 6 lines each', async ($, on) => {
    world(on, [
      { id: 'saved', title: 'Context saved', level: 'ok', lines: ['~18k tokens'] },
      { id: 'limits', title: 'Limits', level: 'warn', lines: Array.from({ length: 9 }, (_, i) => `row ${i}`) },
    ])
    await $.session.start({ cwd: 'C:/Users/me' } as never)
    const ui = await $.ui.mount({ plugin: 'hub', surface: 'terminal', ...PANE })
    const all = await texts(ui)
    expect(all.findIndex(t => t.includes('Limits'))).toBeLessThan(all.findIndex(t => t.includes('Context saved')))
    expect(all.filter(t => t.includes('row ')).length).toBe(6)
  })

  test('an action runs its command and toasts the answer; a missing one says so', async ($, on) => {
    const { toasts, ran } = world(
      on,
      [
        { id: 'servers', title: 'Servers', level: 'ok', lines: [':5173'], actions: [{ label: 'stop all', command: 'stop-servers' }] },
        { id: 'jobs', title: 'Jobs', level: 'ok', lines: ['82'], actions: [{ label: 'details', command: 'jobs' }] },
      ],
      { 'stop-servers': 'Stopped :5173.' },
    )
    await $.session.start({ cwd: 'C:/Users/me' } as never)
    const ui = await $.ui.mount({ plugin: 'hub', surface: 'terminal', ...PANE })
    await ui.press({ key: 'servers:stop-servers' })
    await ui.press({ key: 'jobs:jobs' })
    expect(ran).toEqual(['stop-servers', 'jobs'])
    expect(toasts).toEqual(['Stopped :5173.', '/jobs is not available'])
  })

  test('dismiss today hides a tile in panel and band; restore brings it back', async ($, on) => {
    world(on, [{ id: 'jobs', title: 'Jobs', level: 'warn', band: '82 to evaluate', lines: ['82'] }])
    await $.session.start({ cwd: 'C:/Users/me' } as never)
    const pane = await $.ui.mount({ plugin: 'hub', surface: 'terminal', ...PANE })
    await pane.press({ key: 'jobs:dismiss' })
    expect(await pane.find({ type: 'Text', text: /Jobs/ })).toBeUndefined()
    expect((await pane.find({ type: 'Text', text: /dismissed until midnight/ }))?.text).toContain('1')
    const band = await $.ui.mount({ plugin: 'hub', surface: 'terminal', ...BAND })
    expect(await band.find({ type: 'Text', text: /82 to evaluate/ })).toBeUndefined()
    await pane.press({ key: 'restore' })
    expect(await pane.find({ type: 'Text', text: /Jobs/ })).toBeDefined()
  })

  test("the band's open button and /hub both open the panel", async ($, on) => {
    const { opened } = world(on, [{ id: 'limits', title: 'Limits', level: 'warn', band: '5h 84%', lines: [] }])
    await $.session.start({ cwd: 'C:/Users/me' } as never)
    const band = await $.ui.mount({ plugin: 'hub', surface: 'terminal', ...BAND })
    await band.press({ key: 'open' })
    await $.command.run({ command: 'hub', args: '' } as never)
    expect(opened).toEqual(['hub', 'hub'])
  })
})
