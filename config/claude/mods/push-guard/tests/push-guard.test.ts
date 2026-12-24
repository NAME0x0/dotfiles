import type { On, ToolCallResult } from 'claude-code'
import { describe, expect, test } from 'claude-code/testing'

import { scanDiff, scanText } from '../hooks/register'

// Fake credentials built at run time, so no literal secret sits in this file.
const HF = 'hf_' + 'Ab3d'.repeat(9)
const GH = 'ghp_' + 'Zx9y'.repeat(9)
const utf16 = (s: string) => [...s].map(c => c + '\u0000').join('')

const run = (stdout: string, exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

// A repo whose git answers the test scripts: staged diff, log -p, untracked files.
const world = (on: On, git: { cached?: string; head?: string; upstream?: string | null; remotes?: string; untracked?: Record<string, string> }) => {
  const ran: string[] = []
  on('session.cwd', () => ({ value: 'D:/repo' }))
  on('process.run', (_$, e) => {
    const args = e.argv.slice(3).join(' ')
    if (args.startsWith('diff --cached')) return run(git.cached ?? '')
    if (args.startsWith('diff HEAD')) return run(git.head ?? '')
    if (args.startsWith('ls-files')) return run(Object.keys(git.untracked ?? {}).join('\u0000'))
    if (args.startsWith('log') && args.includes('@{u}')) return git.upstream === null ? run('', 128) : run(git.upstream ?? '')
    if (args.startsWith('log')) return run(git.remotes ?? '')
    return run('')
  })
  on('fs.read', (_$, e) => {
    const name = e.path.replace(/\\/g, '/').replace(/^D:\/repo\//, '')
    const text = git.untracked?.[name] ?? ''
    let bin = ''
    for (const ch of text) bin += String.fromCharCode(ch.charCodeAt(0) & 0xff)
    return { value: { base64: btoa(bin) } as never }
  })
  on('tool.call', { tool: 'Bash' }, (_$, e) => {
    ran.push(e.command)
    return { result: { stdout: '', stderr: '', interrupted: false } }
  })
  return { ran }
}

const said = (r: ToolCallResult) => r.deny ?? ''
const diff = (file: string, ...lines: string[]) => `diff --git a/${file} b/${file}\n+++ b/${file}\n@@ -0,0 +1,${lines.length} @@\n${lines.map(l => `+${l}`).join('\n')}\n`

describe('push-guard', () => {
  test('finds tokens, credential files and UTF-16 text; skips placeholders', () => {
    expect(scanDiff(diff('src/a.ts', 'const ok = 1', `const t = "${HF}"`)).map(f => [f.file, f.line, f.kind])).toEqual([['src/a.ts', 2, 'Hugging Face token']])
    expect(scanDiff(diff('.env', 'X=1'))[0]?.kind).toBe('Credential file')
    expect(scanDiff(diff('.env.example', 'X=1'))).toEqual([])
    expect(scanDiff(`+++ b/skin/Notes.inc\n@@ -0,0 +1 @@\n+${utf16(`token=${GH}`)}`)[0]?.kind).toBe('GitHub token')
    expect(scanText('cfg.yml', 'api_key: "your-api-key-goes-here-123"')).toEqual([])
    expect(scanText('cfg.yml', `api_key: "${'q7Rt'.repeat(5)}"`)[0]?.kind).toBe('Secret assignment')
    expect(scanText('Rainmeter/@Resources/Variables/Notes.inc', 'x')[0]?.kind).toBe('Credential file')
  })

  test('blocks a commit whose staged diff holds a token, masked in the message', async ($, on) => {
    const { ran } = world(on, { cached: diff('src/llm.py', `KEY = "${HF}"`) })
    const r = await $.tool.call({ tool: 'Bash', command: 'git commit -m "feat: llm"' })
    expect(said(r)).toContain('blocked this commit in D:/repo')
    expect(said(r)).toContain('src/llm.py:1  Hugging Face token  hf_A…')
    expect(said(r)).not.toContain(HF)
    expect(ran).toEqual([])
  })

  test('lets a clean commit through', async ($, on) => {
    const { ran } = world(on, { cached: diff('src/a.ts', 'export const x = 1') })
    await $.tool.call({ tool: 'Bash', command: 'git commit -m "x"' })
    expect(ran.length).toBe(1)
  })

  test('the allow comment overrides a finding', async ($, on) => {
    const { ran } = world(on, { cached: diff('src/a.ts', `t="${HF}"`) })
    await $.tool.call({ tool: 'Bash', command: 'git commit -m "x" # push-guard: allow' })
    expect(ran.length).toBe(1)
  })

  test('git add -A && commit scans the untracked files it will add, UTF-16 included', async ($, on) => {
    const { ran } = world(on, { untracked: { 'skin/Notes.inc': '\ufeff' + `ado pat ${'abcdefghijklmnopqrstuvwxyz234567'.repeat(2).slice(0, 52)}` } })
    const r = await $.tool.call({ tool: 'Bash', command: 'git add -A && git commit -m "skin"' })
    expect(said(r)).toContain('Azure DevOps PAT')
    expect(ran).toEqual([])
  })

  test('a push is checked commit by commit, without an upstream too', async ($, on) => {
    const { ran } = world(on, { upstream: null, remotes: `commit abc1234\n${diff('old.txt', `gh = ${GH}`)}commit def5678\n` })
    const r = await $.tool.call({ tool: 'Bash', command: 'git push -u origin feature' })
    expect(said(r)).toContain('blocked this push')
    expect(said(r)).toContain('GitHub token')
    expect(ran).toEqual([])
  })
})
