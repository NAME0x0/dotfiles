import type { On, PromptSubmitInput } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import { parseChoice } from '../hooks/register'

const run = (stdout: string, exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

// codexState: what the CLI answers. Bare `codex` fails as on Windows; `cmd /c codex` works.
const world = (on: On, codexState: 'ok' | 'logged-out' | 'missing' = 'ok', stored: Record<string, unknown> = {}) => {
  const contexts: (readonly string[] | undefined)[] = []
  const toasts: string[] = []
  const health: string[] = []
  const clock = mock.clock(on, { now: Date.parse('2026-10-05T09:00:00Z') })
  mock.store(on, stored)
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  on('session.id', () => ({ value: 's1' }))
  on('session.start', () => ({ cwd: 'D:/proj' }))
  on('session.repo', () => ({ value: { root: 'D:/proj' } as never }))
  on('session.cwd', () => ({ value: 'D:/proj' }))
  on('command.register', () => ({ value: undefined as never }))
  on('ui.toast', (_$, e) => (toasts.push(e.text), { value: undefined }))
  const tiles: string[] = []
  const codex: string[] = []
  on('fs.write', (_$, e) => {
    if (e.path.endsWith('codex-health')) health.push(e.text)
    else if (/[\\/]codex$/.test(e.path)) codex.push(e.text)
    if (/tiles[\\/]codex\.json$/.test(e.path)) tiles.push(e.text)
    return { value: undefined }
  })
  on('process.run', (_$, e) => {
    const argv = e.argv.join(' ')
    if (codexState === 'missing' || argv.startsWith('codex')) return run('', 1)
    if (argv.endsWith('--version')) return run('codex-cli 0.159.2')
    if (argv.endsWith('login status')) return codexState === 'ok' ? run('Logged in using ChatGPT') : run('Not logged in', 1)
    return run('')
  })
  on('prompt.submit', (_$, e) => (contexts.push(e.context), { text: e.text }))
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({
    result: { answers: { 'Which Codex model?': 'gpt-5.5-codex (Recommended)', 'Reasoning effort?': 'high' } } as never,
  }))
  on('tool.call', { tool: 'Skill' }, () => ({ result: { success: true } as never }))
  return { contexts, toasts, health, tiles, codex, clock }
}

const prompt = (text: string) => ({ text, wait: false, origin: { kind: 'composer' } }) as PromptSubmitInput
const ask = {
  tool: 'AskUserQuestion' as const,
  questions: [
    { question: 'Which Codex model?', header: 'Codex model', options: [{ label: 'gpt-5.5-codex' }, { label: 'gpt-5.1-codex-mini' }], multiSelect: false },
    { question: 'Reasoning effort?', header: 'Effort', options: [{ label: 'high' }, { label: 'medium' }], multiSelect: false },
  ],
}

describe('codex-pilot', () => {
  test('parses delegation flags and plain answers', () => {
    expect(parseChoice('-m gpt-5.5-codex -c model_reasoning_effort="xhigh" fix it')).toEqual({ model: 'gpt-5.5-codex', effort: 'xhigh' })
    expect(parseChoice('gpt-5.1-codex-mini (cheaper), Medium')).toEqual({ model: 'gpt-5.1-codex-mini', effort: 'medium' })
  })

  test('remembers the answer and hands it to the next implementation prompt, once', async ($, on) => {
    const { contexts } = world(on)
    await $.tool.call(ask as never)
    await $.prompt.submit(prompt('what does this function do?'))
    await $.prompt.submit(prompt('implement the parser'))
    await $.prompt.submit(prompt('now refactor it'))
    expect(contexts[0]).toBeUndefined()
    expect(contexts[1]?.[0]).toContain('for this project are model gpt-5.5-codex, effort high (chosen 2026-10-05)')
    expect(contexts[2]).toBeUndefined()
  })

  test('a real delegation updates what is remembered', async ($, on) => {
    const { contexts } = world(on)
    await $.tool.call(ask as never)
    await $.tool.call({ tool: 'Skill', skill: 'codex:rescue', args: '-m gpt-5.1-codex-mini -c model_reasoning_effort=low tidy imports' })
    await $.prompt.submit(prompt('fix the failing tests'))
    expect(contexts[0]?.[0]).toContain('model gpt-5.1-codex-mini, effort low (last used 2026-10-05)')
  })

  test('a healthy CLI via cmd /c reports ok; a logged-out one warns and steers away', async ($, on) => {
    const { health, toasts, contexts, clock } = world(on, 'logged-out')
    await $.session.start({ cwd: 'D:/proj' } as never)
    await clock.settle()
    expect(health).toEqual(['down'])
    expect(toasts[0]).toContain('not logged in')
    await $.prompt.submit(prompt('build the endpoint'))
    expect(contexts[0]?.[0]).toContain('Codex is unavailable this session')
  })

  test('ok when installed and logged in', async ($, on) => {
    const { health, toasts, clock } = world(on, 'ok')
    await $.session.start({ cwd: 'D:/proj' } as never)
    await clock.settle()
    expect(health).toEqual(['ok'])
    expect(toasts).toEqual([])
  })

  test('/codex-forget clears the project choice', async ($, on) => {
    world(on)
    await $.tool.call(ask as never)
    await $.command.run({ command: 'codex-forget', args: '' } as never)
    const r = await $.command.run({ command: 'codex-prefs', args: '' } as never)
    expect(JSON.stringify(r)).toContain('No Codex settings remembered')
  })

  test('an implementation prompt gets one combined note: workflow plus saved settings', async ($, on) => {
    const { contexts } = world(on)
    await $.tool.call(ask as never)
    await $.prompt.submit(prompt('implement the parser'))
    await $.prompt.submit(prompt('now refactor it'))
    expect(contexts[0]?.length).toBe(1)
    expect(contexts[0]?.[0]).toContain('fable-gpt skill')
    expect(contexts[0]?.[0]).toContain('model gpt-5.5-codex, effort high')
    expect(contexts[1]).toBeUndefined()
  })

  test('a down CLI publishes an alert tile with the prefs action', async ($, on) => {
    const { tiles, clock } = world(on, 'logged-out')
    await $.session.start({ cwd: 'D:/proj' } as never)
    await clock.settle()
    const tile = JSON.parse(tiles.at(-1) ?? 'null')
    expect(tile?.level).toBe('alert')
    expect(tile?.band).toBe('codex down')
    expect(tile?.actions?.[0]?.command).toBe('codex-prefs')
  })

  test('a resumed session shows its earlier Codex runs again', async ($, on) => {
    const { codex, tiles, clock } = world(on, 'ok', { 'runs:s1': { model: 'gpt-5.5-codex', effort: 'high', runs: 2 } })
    await $.session.start({ cwd: 'D:/proj' } as never)
    await clock.settle()
    expect(codex).toEqual(['gpt-5.5-codex high 2'])
    expect(JSON.parse(tiles.at(-1) ?? 'null')?.lines[1]).toBe('gpt-5.5-codex · high · 2 run(s)')
  })

  test('pruning old session flags never drops project settings', async ($, on) => {
    const flags = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`injected:old${i}`, true]))
    const pref = { model: 'gpt-5.5-codex', effort: 'high', at: '2026-10-01', from: 'asked' }
    world(on, 'ok', { 'pref:d:/proj': pref, 'pref:last': pref, ...flags })
    await $.session.start({ cwd: 'D:/proj' } as never)
    const r = await $.command.run({ command: 'codex-prefs', args: '' } as never)
    expect(JSON.stringify(r)).toContain('model gpt-5.5-codex, effort high')
  })
})
