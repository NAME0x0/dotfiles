import type { On, PromptSubmitInput } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

// fable-gate's tests, kept after the merge into codex-pilot.
const world = (on: On) => {
  const contexts: (readonly string[] | undefined)[] = []
  const codex: string[] = []
  mock.store(on)
  mock.clock(on, { now: Date.parse('2026-10-05T09:00:00Z') })
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  on('session.id', () => ({ value: 's1' }))
  on('session.repo', () => ({ value: { root: 'D:/proj' } as never }))
  on('session.cwd', () => ({ value: 'D:/proj' }))
  on('prompt.submit', (_$, e) => (contexts.push(e.context), { text: e.text }))
  on('fs.write', (_$, e) => {
    if (e.path.replace(/\\/g, '/') === 'C:/Users/me/.claude/mods/.state/s1/codex') codex.push(e.text)
    return { value: undefined }
  })
  on('tool.call', () => ({ result: { text: 'ok' } as never }))
  return { contexts, codex }
}

const prompt = (text: string, kind = 'composer') => ({ text, wait: false, origin: { kind } }) as PromptSubmitInput

describe('codex-pilot (fable-gate)', () => {
  test('adds the workflow once, on the first implementation prompt', async ($, on) => {
    const { contexts } = world(on)
    await $.prompt.submit(prompt('what are claude mods?'))
    await $.prompt.submit(prompt('build all in their own respective folders'))
    await $.prompt.submit(prompt('now refactor the parser'))
    expect(contexts[0]).toBeUndefined()
    expect(contexts[1]).toEqual([expect.stringContaining('fable-gpt skill')])
    expect(contexts[2]).toBeUndefined()
  })

  test('ignores slash commands and prompts that are not the person', async ($, on) => {
    const { contexts } = world(on)
    await $.prompt.submit(prompt('/fix-it now'))
    await $.prompt.submit(prompt('fix the build', 'task-notification'))
    expect(contexts).toEqual([undefined, undefined])
  })

  test('drops the settings SessionStart echo and keeps other context', async ($, on) => {
    world(on)
    on('classic.SessionStart', () => ({
      additionalContext: ['Invoke the fable-gpt skill (Skill tool) now', 'CAVEMAN MODE ACTIVE'],
    }))
    const r = await $.classic.SessionStart({ source: 'startup' } as never)
    expect(r.additionalContext).toEqual(['CAVEMAN MODE ACTIVE'])
  })

  test('hands the Codex model, effort and run count to the status line', async ($, on) => {
    const { codex } = world(on)
    await $.tool.call({
      tool: 'Skill',
      skill: 'codex:rescue',
      args: '-m gpt-5.5-codex -c model_reasoning_effort=high fix the parser',
    })
    await $.tool.call({ tool: 'Agent', description: 'x', prompt: 'more', subagent_type: 'codex:codex-rescue' })
    await $.tool.call({ tool: 'Bash', command: 'codex exec -m gpt-5.5-codex "tidy"' })
    await $.tool.call({ tool: 'Skill', skill: 'lint-and-fix' })
    expect(codex).toEqual(['gpt-5.5-codex high 1', 'gpt-5.5-codex high 2', 'gpt-5.5-codex high 3'])
  })
})
