import type { On, SessionEndInput, ToolCallResult } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine, MockClock } from 'claude-code/testing'

import { parseNetstat, portIn } from '../hooks/register'

const line = (port: number, pid: number) => `  TCP    0.0.0.0:${port}    0.0.0.0:0    LISTENING    ${pid}`
const run = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

// A machine whose listeners the test controls; Bash "starts" a server by adding one.
const world = (on: On, initial: Record<number, number> = {}) => {
  const ports = new Map<number, number>(Object.entries(initial).map(([p, pid]) => [Number(p), pid]))
  const killed: number[] = []
  const ran: string[] = []
  let pending: [number, number] | undefined
  const state: string[] = []
  const tiles: string[] = []
  const clock = mock.clock(on, { now: 1_000_000 })
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
  on('session.id', () => ({ value: 's1' }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('session.cwd', () => ({ value: 'D:/app' }))
  on('fs.read', () => ({ value: JSON.stringify({ scripts: { dev: 'vite --port 5173' } }) }))
  on('fs.write', (_$, e) => {
    if (e.path.endsWith('servers')) state.push(e.text)
    if (/tiles[\\/]servers\.json$/.test(e.path)) tiles.push(e.text)
    return { value: undefined }
  })
  on('process.run', (_$, e) => {
    const [exe, ...args] = e.argv
    if (exe === 'netstat') return run([...ports].map(([p, pid]) => line(p, pid)).join('\n'))
    if (exe === 'tasklist') return run('"node.exe","4242","Console","1","50,000 K"')
    if (exe === 'taskkill') {
      const pid = Number(args[1])
      killed.push(pid)
      for (const [p, id] of ports) if (id === pid) ports.delete(p)
      return run('SUCCESS')
    }
    return run('')
  })
  on('tool.call', { tool: 'Bash' }, (_$, e) => {
    ran.push(e.command)
    // The "server" binds its port as the command runs, after the steward's first look.
    if (pending !== undefined) ports.set(...pending)
    pending = undefined
    return { result: { stdout: '', stderr: '', interrupted: false } }
  })
  const willBind = (port: number, pid: number) => {
    pending = [port, pid]
  }
  return { ports, killed, ran, state, tiles, clock, willBind }
}

const said = (r: ToolCallResult) => r.deny ?? ('context' in r ? (r.context ?? []).join(' ') : '')

const startBg = async ($: Engine, clock: MockClock, command: string) => {
  const call = $.tool.call({ tool: 'Bash', command, run_in_background: true })
  for (let i = 0; i < 8; i++) await clock.advance(1000)
  return call
}

describe('server-steward', () => {
  test('reads ports from flags, defaults and netstat', () => {
    expect(portIn('npx vite --port 4000')).toBe(4000)
    expect(portIn('python -m http.server 8080')).toBe(8080)
    expect(portIn('pnpm next dev')).toBe(3000)
    expect(portIn('uvicorn app:app')).toBe(8000)
    expect(portIn('echo hi')).toBeUndefined()
    expect(parseNetstat([line(3000, 11), '  TCP  [::]:5173  [::]:0  LISTENING  22', '  UDP  0.0.0.0:53  *:*  33'].join('\n'))).toEqual(
      new Map([[3000, 11], [5173, 22]]),
    )
  })

  test('refuses a port another program holds', async ($, on) => {
    const { ran } = world(on, { 5173: 999 })
    const r = await $.tool.call({ tool: 'Bash', command: 'cd D:/app && npm run dev', run_in_background: true })
    expect(said(r)).toContain('port 5173 is already in use by node.exe (pid 999)')
    expect(ran).toEqual([])
  })

  test('tracks a background start, reports it, and shows it on the status line', async ($, on) => {
    const { state, tiles, clock, willBind } = world(on)
    willBind(5173, 4242)
    const r = await startBg($, clock, 'cd D:/app && npm run dev')
    expect(said(r)).toContain('up on http://localhost:5173 (pid 4242)')
    expect(state.at(-1)).toBe('5173')
    const tile = JSON.parse(tiles.at(-1) ?? 'null')
    expect(tile?.band).toBe('srv :5173')
    expect(tile?.actions?.[0]?.command).toBe('stop-servers')
  })

  test('restarting replaces its own earlier server; /stop-servers and exit stop it', async ($, on) => {
    const { killed, tiles, clock, willBind, ports } = world(on)
    willBind(5173, 4242)
    await startBg($, clock, 'npm run dev')
    willBind(5173, 4343)
    const again = await startBg($, clock, 'npm run dev')
    expect(killed).toEqual([4242])
    expect(said(again)).toContain('stopped the earlier server on :5173')
    const stop = await $.command.run({ command: 'stop-servers', args: '' } as never)
    expect(JSON.stringify(stop)).toContain('Stopped :5173')
    expect(killed).toEqual([4242, 4343])
    expect(ports.size).toBe(0)
    expect(tiles.at(-1)).toBe('')
  })

  test('exit stops tracked servers, /clear keeps them', async ($, on) => {
    const { killed, clock, willBind } = world(on)
    willBind(3000, 5555)
    await startBg($, clock, 'pnpm next dev')
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: {} } as unknown as SessionEndInput)
    expect(killed).toEqual([])
    await $.session.end({ reason: 'prompt_input_exit', sessionId: 's1', resume: {} } as unknown as SessionEndInput)
    expect(killed).toEqual([5555])
  })
})
