import { describe, expect, mock, test } from 'claude-code/testing'

import { parseRecent } from '../hooks/model'

const NOW = Date.parse('2026-10-07T10:00:00Z')
const line = (project: string, minutesAgo: number) => JSON.stringify({ display: 'x', timestamp: NOW - minutesAgo * 60_000, project })
const HISTORY = [
  line('D:\\AVA', 120),
  line('C:\\Users\\guest', 5),
  '{"display":"half-writ',
  'not json at all',
  line('D:\\AVA', 30),
  line('D:\\MALD', 1500),
].join('\n')

describe('hub recent', () => {
  test('newest distinct projects first; bad lines skipped', () => {
    expect(parseRecent(HISTORY, NOW, 5)).toEqual([
      { name: 'guest', path: 'C:\\Users\\guest', ago: '5m' },
      { name: 'AVA', path: 'D:\\AVA', ago: '30m' },
      { name: 'MALD', path: 'D:\\MALD', ago: '1d' },
    ])
  })

  test('session start writes the recent tile from history.jsonl', async ($, on) => {
    const writes: Record<string, string> = {}
    const clock = mock.clock(on, { now: NOW })
    mock.store(on)
    mock.env(on, { USERPROFILE: 'C:/Users/me' })
    on('session.id', () => ({ value: 's1' }))
    on('session.start', () => ({ cwd: 'C:/Users/me' }))
    on('command.register', () => ({ value: undefined as never }))
    on('fs.list', () => ({ value: [] }))
    on('fs.read', (_$, e) => ({ value: /history\.jsonl$/.test(e.path) ? HISTORY : '' }))
    on('fs.write', (_$, e) => ((writes[e.path.replace(/\\/g, '/')] = e.text), { value: undefined }))
    await $.session.start({ cwd: 'C:/Users/me' } as never)
    await clock.settle()
    const tile = JSON.parse(writes['C:/Users/me/.claude/mods/.state/s1/tiles/recent.json'] ?? 'null')
    expect(tile?.title).toBe('Recent projects')
    expect(tile?.lines[0]).toBe('guest  5m  cd "C:\\Users\\guest" && claude --continue')
  })
})
