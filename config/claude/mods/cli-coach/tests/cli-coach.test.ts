import type { On, ToolCallResult } from 'claude-code'
import { describe, expect, test } from 'claude-code/testing'

import { breToEre, findToFd, grepToRg, rewrite, segments } from '../hooks/register'

const RG = "rg --hidden -g '!.git'"
const FD = 'fd -HI --path-separator //'

const world = (on: On) => {
  const ran: string[] = []
  on('session.id', () => ({ value: 's1' }))
  on('tool.call', { tool: 'Bash' }, (_$, e) => (ran.push(e.command), { result: { stdout: '', stderr: '', interrupted: false } }))
  on('tool.call', { tool: 'PowerShell' }, (_$, e) => (ran.push(e.command), { result: { stdout: '', stderr: '', interrupted: false } as never }))
  return { ran }
}
const note = (r: ToolCallResult) => ('context' in r ? (r.context ?? []).join(' ') : '')

describe('cli-coach', () => {
  test('basic regex becomes extended', () => {
    expect(breToEre('foo\\|bar')).toBe('foo|bar')
    expect(breToEre('a\\(b\\)\\{2\\}')).toBe('a(b){2}')
    expect(breToEre('1+1=2?')).toBe('1\\+1=2\\?')
    expect(breToEre('[a|b]x')).toBe('[a|b]x')
    expect(breToEre('\\<word\\>')).toBeUndefined()
  })

  test('recursive grep becomes rg, flag for flag, hidden files included', () => {
    expect(grepToRg('grep -rn "TODO" src')).toBe(`${RG} -n -e 'TODO' src`)
    expect(grepToRg("grep -rniI --include=*.ts 'use\\(Effect\\|Memo\\)' .")).toBe(`${RG} -n -i -g '*.ts' -e 'use(Effect|Memo)' .`)
    expect(grepToRg('grep -rlE "a|b" --exclude-dir=node_modules .')).toBe(`${RG} -l -g '!node_modules/' -e 'a|b' .`)
    expect(grepToRg('grep -R -F -- "-x" lib')).toBe(`${RG} -F -e '-x' lib`)
  })

  test('leaves grep alone when it cannot be sure', () => {
    expect(grepToRg('grep -n TODO file.txt')).toBeUndefined()
    expect(grepToRg('grep -r "$PAT" .')).toBeUndefined()
    expect(grepToRg('grep -rZ x .')).toBeUndefined()
    expect(grepToRg('grep -r -e a -e b .')).toBeUndefined()
  })

  test('plain find becomes fd; anything fancier stays find', () => {
    expect(findToFd("find src -name '*.md'")).toBe(`${FD} -g '*.md' src`)
    expect(findToFd('find . -maxdepth 2 -type f -iname "*.PNG"')).toBe(`${FD} -d 2 -t f -i -g '*.PNG' .`)
    expect(findToFd('find . -type d')).toBeUndefined()
    expect(findToFd('find src -type f')).toBe(`${FD} -t f . src`)
    expect(findToFd("find . -name '*.log' -delete")).toBeUndefined()
    expect(findToFd('find . -newer x')).toBeUndefined()
  })

  test('splits command lines at unquoted operators only', () => {
    const cmd = 'cd x && grep -r "a|b" . | head -3; echo "y;z"'
    expect(segments(cmd).map(s => cmd.slice(s.start, s.end).trim())).toEqual(['cd x', 'grep -r "a|b" .', 'head -3', 'echo "y;z"'])
  })

  test('rewrites segments in chains and pipes, never inside strings or with redirects', () => {
    expect(rewrite("cd /d/app && grep -rn 'x' src | head -5").command).toBe(`cd /d/app && ${RG} -n -e 'x' src | head -5`)
    expect(rewrite('echo "then grep -rn x ." && ls').command).toBe('echo "then grep -rn x ." && ls')
    // In basic regex an unescaped | is a literal bar, so rg needs it escaped.
    expect(rewrite('grep -r "a|b" .').command).toBe(`${RG} -e 'a\\|b' .`)
    expect(rewrite('grep -rn x . 2>/dev/null').changes).toEqual([])
    expect(rewrite("find . -name '*.ts' | wc -l").command).toBe(`${FD} -g '*.ts' . | wc -l`)
  })

  test('runs the rewritten command and says so; the off switch runs it as written', async ($, on) => {
    const { ran } = world(on)
    const r = await $.tool.call({ tool: 'Bash', command: 'grep -rn TODO src' })
    await $.tool.call({ tool: 'Bash', command: 'grep -rn TODO src # cli-coach: off' })
    expect(ran).toEqual([`${RG} -n -e 'TODO' src`, 'grep -rn TODO src # cli-coach: off'])
    expect(note(r)).toContain('cli-coach: ran `grep -rn TODO src`')
  })

  test('nudges each habit once per session', async ($, on) => {
    world(on)
    const first = await $.tool.call({ tool: 'Bash', command: 'cat package.json' })
    const second = await $.tool.call({ tool: 'Bash', command: 'cat README.md' })
    const ps = await $.tool.call({ tool: 'PowerShell', command: 'Get-Content .\\a.txt | Select-String foo' })
    expect(note(first)).toContain('read files with the Read tool')
    expect(note(second)).toBe('')
    expect(note(ps)).toContain('Get-Content')
    expect(note(ps)).toContain('Select-String')
  })
})
