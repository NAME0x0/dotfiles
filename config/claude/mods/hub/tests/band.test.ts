import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import { bandText } from '../hooks/model'

const BAND = (bodyColumns = 120) => ({
  component: 'AbovePrompt' as const,
  props: { hasSurvey: false, isWorking: false, maxRows: 4, bodyColumns } as never,
})
const T = (id: string, level: 'ok' | 'warn' | 'alert', band?: string, order?: number) => ({ id, title: id, level, band, order, lines: [] })

// Session s1 whose tiles folder the test edits between refreshes.
const world = (on: On, files: Record<string, string>) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  on('session.id', () => ({ value: 's1' }))
  on('session.start', () => ({ cwd: 'C:/Users/me' }))
  on('fs.list', () => ({ value: Object.keys(files).map(name => ({ name, kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false })) }))
  on('fs.read', (_$, e) => ({ value: files[e.path.replace(/\\/g, '/').split('/').pop() ?? ''] ?? '' }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr: '', interrupted: false } }))
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Box } = $.ui.resolve(e)
    return h(Box, { key: 'engine' }) as never
  })
  return { clock }
}

describe('hub band', () => {
  test('orders alert, warn, then ok-with-band; skips quiet ok tiles and dismissed ones', () => {
    const all = [T('servers', 'ok', 'srv :5173', 20), T('limits', 'warn', '5h 84%', 10), T('codex', 'alert', 'codex down'), T('saved', 'ok')]
    expect(bandText(all, [], 120)).toBe('codex down · 5h 84% · srv :5173')
    expect(bandText([T('saved', 'ok')], [], 120)).toBeUndefined()
    expect(bandText(all, ['codex'], 120)).toBe('5h 84% · srv :5173')
  })

  test('long or multi-line band text stays one line, cut with …', () => {
    const text = bandText([T('jobs', 'warn', `82 to evaluate\n${'x'.repeat(300)}`)], [], 60)
    expect(text?.includes('\n')).toBe(false)
    expect(text?.length).toBe(50)
    expect(text?.endsWith('…')).toBe(true)
  })

  test('draws tiles from files on terminal and desktop; yields when nothing needs attention', async ($, on) => {
    const files: Record<string, string> = { 'saved.json': JSON.stringify(T('saved', 'ok')) }
    world(on, files)
    await $.session.start({ cwd: 'C:/Users/me' } as never)
    for (const surface of ['terminal', 'desktop'] as const) {
      const quiet = await $.ui.mount({ plugin: 'hub', surface, ...BAND() })
      expect(await quiet.find({ type: 'Text', text: /\/hub/ })).toBeUndefined()
      await quiet.unmount()
    }
    files['limits.json'] = JSON.stringify(T('limits', 'warn', '5h 84% cap~25m'))
    await $.session.start({ cwd: 'C:/Users/me' } as never)
    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ plugin: 'hub', surface, ...BAND() })
      expect((await ui.find({ type: 'Text', text: /5h 84%/ }))?.text).toContain('cap~25m')
      await ui.unmount()
    }
  })

  test('an emptied tile file leaves the band at the next refresh', async ($, on) => {
    const files: Record<string, string> = { 'limits.json': JSON.stringify(T('limits', 'warn', '5h 84%')) }
    const { clock } = world(on, files)
    await $.session.start({ cwd: 'C:/Users/me' } as never)
    const ui = await $.ui.mount({ plugin: 'hub', surface: 'terminal', ...BAND() })
    expect(await ui.find({ type: 'Text', text: /5h 84%/ })).toBeDefined()
    files['limits.json'] = ''
    await clock.advance(1_500)
    await $.tool.call({ tool: 'Bash', command: 'echo refresh' })
    expect(await ui.find({ type: 'Text', text: /5h 84%/ })).toBeUndefined()
  })
})
