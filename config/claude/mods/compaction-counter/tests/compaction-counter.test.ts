import type { On, PromptSubmitInput, SessionMessage } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

const MSGS = [{ role: 'user', text: 'summary', toolUses: [] }] as unknown as SessionMessage[]
const STATE = 'C:/Users/me/.claude/mods/.state/s1/compactions'

// One session `s1`; compaction succeeds; prompts record the context they carried;
// state-file writes and the mod's own status line are recorded.
const world = (on: On, compacts: 'ok' | 'skip' = 'ok') => {
  const status: (string | undefined)[] = []
  const toasts: string[] = []
  const contexts: (readonly string[] | undefined)[] = []
  const writes: string[] = []
  const tiles: string[] = []
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:\\Users\\me' })
  on('session.id', () => ({ value: 's1' }))
  on('session.compact', () => (compacts === 'ok' ? { messages: MSGS } : { skip: 'off' }))
  on('fs.write', (_$, e) => {
    const path = e.path.replace(/\\/g, '/')
    if (path.endsWith('/tiles/compactions.json')) tiles.push(e.text)
    else writes.push(`${path}=${e.text}`)
    return { value: undefined }
  })
  on('ui.status', (_$, e) => (status.push(e.text), { value: undefined }))
  on('ui.toast', (_$, e) => (toasts.push(e.text), { value: undefined }))
  on('prompt.submit', (_$, e) => (contexts.push(e.context), { text: e.text }))
  return { status, toasts, contexts, writes, tiles }
}

const prompt = (text: string) => ({ text, wait: false, origin: { kind: 'composer' } }) as PromptSubmitInput

describe('compaction-counter', () => {
  test('hands the count to the status line, its own line stays quiet', async ($, on) => {
    const { status, toasts, writes } = world(on)
    await $.session.compact({ trigger: 'auto', messages: MSGS })
    await $.session.compact({ trigger: 'manual', messages: MSGS })
    expect(writes).toEqual([`${STATE}=1`, `${STATE}=2`])
    expect(status).toEqual([undefined, undefined])
    expect(toasts).toEqual([])
  })

  test('ignores precompute and subagent compactions', async ($, on) => {
    const { writes } = world(on)
    await $.session.compact({ trigger: 'precompute', messages: MSGS })
    await $.session.compact({ trigger: 'auto', agentId: 'a1', messages: MSGS })
    expect(writes).toEqual([])
  })

  test('at 4 it alerts and tells the model once, on the next prompt', async ($, on) => {
    const { status, toasts, contexts, tiles } = world(on)
    await $.session.compact({ trigger: 'auto', messages: MSGS })
    expect(JSON.parse(tiles.at(-1) ?? 'null')?.level).toBe('ok')
    for (let i = 0; i < 3; i++) await $.session.compact({ trigger: 'auto', messages: MSGS })
    const tile = JSON.parse(tiles.at(-1) ?? 'null')
    expect(tile?.level).toBe('alert')
    expect(tile?.band).toBe('compacted 4x')
    expect(toasts.length).toBe(1)
    expect(status.at(-1)).toContain('compacted 4x')
    await $.prompt.submit(prompt('carry on'))
    await $.prompt.submit(prompt('and again'))
    expect(contexts[0]?.[0]).toContain('compacted 4 times')
    expect(contexts[1]).toBeUndefined()
  })

  test('a skipped compaction does not count', async ($, on) => {
    const { writes } = world(on, 'skip')
    await $.session.compact({ trigger: 'auto', messages: MSGS })
    expect(writes).toEqual([])
  })
})
