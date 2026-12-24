import type { On, SessionEndInput, ToolCallResult } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

// Session s1 in repo D:/proj; files exist until pwsh's stdin names them.
const world = (on: On) => {
  const ran: string[] = []
  const removed: string[] = []
  const files = new Set<string>()
  const shots: string[] = []
  const tiles: string[] = []
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
  on('fs.write', (_$, e) => {
    const path = e.path.replace(/\\/g, '/')
    if (path === 'C:/Users/me/.claude/mods/.state/s1/shots') shots.push(e.text)
    if (path === 'C:/Users/me/.claude/mods/.state/s1/tiles/cleanup.json') tiles.push(e.text)
    return { value: undefined }
  })
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: 'D:\\proj' }))
  on('session.repo', () => ({ value: { root: 'D:/proj' } as never }))
  on('tool.call', { tool: 'Bash' }, (_$, e) => {
    ran.push(e.command)
    for (const m of e.command.matchAll(/(?:temp|docs)\/[\w.-]+\.png/g)) files.add(`D:/proj/${m[0]}`)
    return { result: { stdout: '', stderr: '', interrupted: false } }
  })
  // The engine hands fs hooks the path in Windows form.
  on('fs.exists', (_$, e) => ({ value: files.has(e.path.replace(/\\/g, '/')) }))
  on('process.run', (_$, e) => {
    for (const p of (e.init?.stdin ?? '').split('\n')) if (files.delete(p)) removed.push(p)
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  return { ran, removed, files, shots, tiles }
}

const END = { reason: 'prompt_input_exit', sessionId: 's1', resume: {} } as unknown as SessionEndInput
const said = (r: ToolCallResult) => r.deny ?? r.text ?? ''

describe('temp-janitor', () => {
  test('denies screenshots into /tmp, %TEMP% or with no path', async ($, on) => {
    const { ran } = world(on)
    for (const command of [
      '$B screenshot /tmp/after-login.png',
      '$B screenshot @e3',
      '"$B" screenshot C:/Users/me/AppData/Local/Temp/x.png',
      '$B responsive',
      '$B snapshot -a',
    ]) {
      expect(said(await $.tool.call({ tool: 'Bash', command }))).toContain('<project>/temp/')
    }
    expect(ran).toEqual([])
  })

  test('lets a plain snapshot and a temp/ screenshot through', async ($, on) => {
    const { ran } = world(on)
    await $.tool.call({ tool: 'Bash', command: '$B snapshot -i' })
    await $.tool.call({ tool: 'Bash', command: '$B screenshot temp/home.png' })
    expect(ran.length).toBe(2)
  })

  test('deletes the session temp/ screenshots when it ends, nothing else', async ($, on) => {
    const { removed, files, shots, tiles } = world(on)
    await $.tool.call({ tool: 'Bash', command: '$B goto http://localhost:3000\n$B screenshot temp/home.png' })
    await $.tool.call({ tool: 'Bash', command: '$B screenshot docs/hero.png' })
    expect(JSON.parse(tiles.at(-1) ?? 'null')?.actions?.[0]?.command).toBe('temp-clean')
    await $.session.end(END)
    expect(tiles.at(-1)).toBe('')
    expect(removed).toEqual(['D:/proj/temp/home.png'])
    expect(files.has('D:/proj/docs/hero.png')).toBe(true)
    // The status line's pending-cleanup count: one queued, then cleared.
    expect(shots).toEqual(['1', '0'])
  })

  test('/temp-clean deletes on demand', async ($, on) => {
    const { removed } = world(on)
    await $.tool.call({ tool: 'Bash', command: '$B screenshot "temp/a b.png"' })
    await $.tool.call({ tool: 'Bash', command: '$B screenshot temp/c.png' })
    const r = await $.command.run({ command: 'temp-clean', args: '' } as never)
    expect(removed).toEqual(['D:/proj/temp/c.png'])
    expect(JSON.stringify(r)).toContain('Deleted 1')
  })
})
