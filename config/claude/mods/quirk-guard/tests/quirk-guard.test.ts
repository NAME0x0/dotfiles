import type { On, ToolCallResult } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

// Stands in for the real Bash tool: records each command that got through.
const bash = (on: On) => {
  const ran: string[] = []
  on('tool.call', { tool: 'Bash' }, (_$, e) => {
    ran.push(e.command)
    return { result: { stdout: '', stderr: '', interrupted: false } }
  })
  return ran
}

const said = (r: ToolCallResult) => r.deny ?? r.text ?? ''

describe('quirk-guard', () => {
  test('denies pkill and points at taskkill', async ($, on) => {
    const ran = bash(on)
    const r = await $.tool.call({ tool: 'Bash', command: 'cd x && pkill -f node' })
    expect(said(r)).toContain('taskkill')
    expect(ran).toEqual([])
  })

  test('leaves pkill mentioned as an argument alone', async ($, on) => {
    const ran = bash(on)
    await $.tool.call({ tool: 'Bash', command: 'rg pkill notes.md' })
    expect(ran).toEqual(['rg pkill notes.md'])
  })

  test('denies a heredoc carrying a doubled backslash', async ($, on) => {
    const ran = bash(on)
    const command = "python - <<'EOF'\nprint('D:\\\\CST3144\\\\frontend')\nEOF"
    const r = await $.tool.call({ tool: 'Bash', command })
    expect(said(r)).toContain('Write tool')
    expect(ran).toEqual([])
  })

  test('the allow comment passes a denied command', async ($, on) => {
    const ran = bash(on)
    await $.tool.call({ tool: 'Bash', command: 'pkill node # quirk-guard: allow' })
    expect(ran.length).toBe(1)
  })

  test('prefixes gstack browse with an out-of-repo state file', async ($, on) => {
    mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
    const ran = bash(on)
    await $.tool.call({ tool: 'Bash', command: '$B goto https://example.com' })
    expect(ran.length).toBe(1)
    expect(ran[0]).toContain('export BROWSE_STATE_FILE="C:/Users/me/.gstack-state/')
    expect(ran[0]).toContain('git rev-parse --show-toplevel')
    expect(ran[0]?.endsWith('\n$B goto https://example.com')).toBe(true)
  })

  test('keeps a gstack call that already sets its state file', async ($, on) => {
    mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
    const ran = bash(on)
    const command = 'BROWSE_STATE_FILE=/x/.gstack/b.json $B goto https://example.com'
    await $.tool.call({ tool: 'Bash', command })
    expect(ran).toEqual([command])
  })
})
