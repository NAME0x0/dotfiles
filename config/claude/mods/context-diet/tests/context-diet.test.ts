import type { On, SessionMessage, ToolCallResult } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import { imageTokens } from '../hooks/register'

const run = (stdout: string, exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})
const MSGS = [{ role: 'user', text: 'summary', toolUses: [] }] as unknown as SessionMessage[]

// Files with sizes, mtimes and (for images) dimensions; Read records what it was asked for.
const world = (on: On, files: Record<string, { size: number; mtime: number; dims?: string }>) => {
  const opened: string[] = []
  const resized: string[] = []
  const saved: string[] = []
  const tiles: string[] = []
  const norm = (p: string) => p.replace(/\\/g, '/')
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  on('session.id', () => ({ value: 's1' }))
  on('session.compact', () => ({ messages: MSGS }))
  on('fs.stat', (_$, e) => {
    const f = files[norm(e.path)]
    return f === undefined ? { deny: 'ENOENT' } : { value: { kind: 'file', size: f.size, mtimeMs: f.mtime, isLink: false } as never }
  })
  on('fs.exists', () => ({ value: false }))
  // The engine hands fs hooks Windows-form paths.
  on('fs.write', (_$, e) => {
    if (/[\\/]saved$/.test(e.path)) saved.push(e.text)
    if (/tiles[\\/]saved\.json$/.test(e.path)) tiles.push(e.text)
    return { value: undefined }
  })
  on('process.run', (_$, e) => {
    if (e.argv[1] === 'identify') return run(files[norm(e.argv[4] ?? '').replace(/\[0\]$/, '')]?.dims ?? '')
    resized.push(e.argv.join(' '))
    return run('')
  })
  on('tool.call', { tool: 'Read' }, (_$, e) => (opened.push(norm(e.file_path)), { result: { type: 'text' } as never }))
  return { opened, resized, saved, tiles, files }
}

const said = (r: ToolCallResult) => r.deny ?? ('context' in r ? (r.context ?? []).join(' ') : '')

describe('context-diet', () => {
  test('image token estimate follows the API resize rule', () => {
    expect(imageTokens(1920, 1080)).toBe(1844)
    expect(imageTokens(1280, 720)).toBe(1229)
    expect(imageTokens(600, 450)).toBe(360)
  })

  test('a big screenshot is read as a 1280px copy, with a #full way back', async ($, on) => {
    const { opened, resized, saved, tiles } = world(on, { 'D:/p/temp/home.png': { size: 900_000, mtime: 1, dims: '1920 1080' } })
    const r = await $.tool.call({ tool: 'Read', file_path: 'D:/p/temp/home.png' })
    expect(opened[0]).toMatch(/^C:\/Users\/me\/\.claude\/mods\/\.cache\/context-diet\/[0-9a-f]{8}\.png$/)
    expect(resized[0]).toContain('-resize 1280x1280>')
    expect(said(r)).toContain('showed a 1280x720 copy of D:/p/temp/home.png (original 1920x1080, ~615 fewer tokens)')
    expect(said(r)).toContain('D:/p/temp/home.png#full')
    expect(saved).toEqual(['615'])
    const tile = JSON.parse(tiles.at(-1) ?? 'null')
    expect(tile?.lines[0]).toContain('615')
    expect(tile?.band).toBeUndefined()
  })

  test('#full reads the original; small images pass untouched', async ($, on) => {
    const { opened, resized } = world(on, {
      'D:/p/a.png': { size: 900_000, mtime: 1, dims: '1920 1080' },
      'D:/p/icon.png': { size: 9_000, mtime: 1, dims: '64 64' },
    })
    await $.tool.call({ tool: 'Read', file_path: 'D:/p/a.png#full' })
    await $.tool.call({ tool: 'Read', file_path: 'D:/p/icon.png' })
    expect(opened).toEqual(['D:/p/a.png', 'D:/p/icon.png'])
    expect(resized).toEqual([])
  })

  test('re-reading an unchanged file is refused; a change, #reread or another range is not', async ($, on) => {
    const { opened, files } = world(on, { 'D:/p/notes.md': { size: 4_000, mtime: 1 } })
    await $.tool.call({ tool: 'Read', file_path: 'D:/p/notes.md' })
    const again = await $.tool.call({ tool: 'Read', file_path: 'D:/p/notes.md' })
    expect(said(again)).toContain('has not changed since you read it')
    await $.tool.call({ tool: 'Read', file_path: 'D:/p/notes.md#reread' })
    await $.tool.call({ tool: 'Read', file_path: 'D:/p/notes.md', offset: 40, limit: 20 })
    files['D:/p/notes.md'] = { size: 4_100, mtime: 2 }
    await $.tool.call({ tool: 'Read', file_path: 'D:/p/notes.md' })
    expect(opened.length).toBe(4)
  })

  test('a subagent has its own context; a compaction clears the record', async ($, on) => {
    const { opened } = world(on, { 'D:/p/spec.md': { size: 2_000, mtime: 1 } })
    await $.tool.call({ tool: 'Read', file_path: 'D:/p/spec.md' })
    await $.tool.call({ tool: 'Read', file_path: 'D:/p/spec.md', agentId: 'sub1' } as never)
    await $.session.compact({ trigger: 'auto', messages: MSGS })
    await $.tool.call({ tool: 'Read', file_path: 'D:/p/spec.md' })
    expect(opened.length).toBe(3)
  })

  test('a missing file goes straight to Read, suffix stripped', async ($, on) => {
    const { opened } = world(on, {})
    await $.tool.call({ tool: 'Read', file_path: 'D:/p/nope.md#reread' })
    expect(opened).toEqual(['D:/p/nope.md'])
  })
})
