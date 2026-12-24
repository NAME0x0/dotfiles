import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import { parseTile } from '../hooks/model'

const TILE = { id: 'servers', title: 'Dev servers', level: 'ok', band: 'srv :5173', lines: [':5173  node.exe'] }

// A session `s1` whose tiles folder holds `files`; records every folder the hub lists.
const world = (on: On, files: Record<string, string> = {}) => {
  const listed: string[] = []
  const clock = mock.clock(on, { now: 1_000_000 })
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  on('session.id', () => ({ value: 's1' }))
  on('session.start', () => ({ cwd: 'C:/Users/me' }))
  on('fs.list', (_$, e) => {
    listed.push(e.path.replace(/\\/g, '/'))
    return { value: Object.keys(files).map(name => ({ name, kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false })) }
  })
  on('fs.read', (_$, e) => ({ value: files[e.path.replace(/\\/g, '/').split('/').pop() ?? ''] ?? '' }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr: '', interrupted: false } }))
  return { listed, clock }
}

describe('hub core', () => {
  test('parseTile accepts a tile and rejects empty, malformed and wrong-shaped text', () => {
    expect(parseTile(JSON.stringify(TILE))).toEqual(TILE)
    expect(parseTile('')).toBeUndefined()
    expect(parseTile('{"id":"x","title":"y","level":"ok","lines":[')).toBeUndefined()
    expect(parseTile(JSON.stringify({ ...TILE, level: 'loud' }))).toBeUndefined()
    expect(parseTile(JSON.stringify({ ...TILE, lines: 'one' }))).toBeUndefined()
  })

  test("session start reads this session's own tiles folder", async ($, on) => {
    const { listed } = world(on, { 'servers.json': JSON.stringify(TILE) })
    await $.session.start({ cwd: 'C:/Users/me' } as never)
    expect(listed).toEqual(['C:/Users/me/.claude/mods/.state/s1/tiles'])
  })

  test('tool calls refresh at most once a second', async ($, on) => {
    const { listed, clock } = world(on)
    await $.session.start({ cwd: 'C:/Users/me' } as never)
    for (let i = 0; i < 5; i++) await $.tool.call({ tool: 'Bash', command: `echo ${i}` })
    expect(listed.length).toBe(1)
    await clock.advance(1_500)
    await $.tool.call({ tool: 'Bash', command: 'echo later' })
    expect(listed.length).toBe(2)
  })
})
