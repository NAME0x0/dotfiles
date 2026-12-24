import type { On, ToolCallResult } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import { jsonProblem, kindOf, stripJsonc } from '../hooks/register'

const run = (stdout: string, exitCode = 0, stderr = '') => ({
  value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false },
})

// One file whose content the Edit stand-in replaces; git says whether it is in a repo.
const world = (on: On, opts: { path: string; before: string; after: string; inRepo?: boolean; checker?: { exit: number; out: string } }) => {
  let content = opts.before
  const backups: string[] = []
  mock.clock(on, { now: Date.parse('2026-10-06T08:00:00Z') })
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  on('fs.stat', () => ({ value: { kind: 'file', size: content.length, mtimeMs: 1, isLink: false } as never }))
  on('fs.read', () => ({ value: content }))
  on('fs.write', (_$, e) => (backups.push(`${e.path.replace(/\\/g, '/')}=${e.text}`), { value: undefined }))
  on('process.run', (_$, e) => {
    if (e.argv[0] === 'git') return run('', opts.inRepo === true ? 0 : 128)
    return run(opts.checker?.out ?? '', opts.checker?.exit ?? 0)
  })
  on('tool.call', { tool: 'Edit' }, () => ((content = opts.after), { result: { filePath: opts.path } as never }))
  return { backups }
}

const note = (r: ToolCallResult) => ('context' in r ? (r.context ?? []).join(' ') : '')
const edit = (file_path: string) => ({ tool: 'Edit' as const, file_path, old_string: 'a', new_string: 'b' })

describe('config-sentinel', () => {
  test('classifies files and reads JSONC', () => {
    expect(kindOf('C:\\Users\\me\\.claude\\settings.json')).toBe('json')
    expect(kindOf('D:/app/tsconfig.json')).toBe('jsonc')
    expect(kindOf('D:/app/.vscode/settings.json')).toBe('jsonc')
    expect(kindOf('C:/Users/me/.config/yasb/config.yaml')).toBe('yaml')
    expect(kindOf('D:/x/profile.ps1')).toBe('ps1')
    expect(kindOf('D:/x/readme.md')).toBeUndefined()
    expect(JSON.parse(stripJsonc('{ // c\n "a": "http://x", /* b */ "b": [1,2,], }'))).toEqual({ a: 'http://x', b: [1, 2] })
    expect(jsonProblem('{"a": 1,}', 'json')).toBeDefined()
    expect(jsonProblem('{"a": 1,}', 'jsonc')).toBeUndefined()
  })

  test('a settings.json edit that breaks it is reported at once, with the stakes', async ($, on) => {
    world(on, { path: 'C:/Users/me/.claude/settings.json', before: '{"a": 1}', after: '{"a": 1,, }' })
    const r = await $.tool.call(edit('C:/Users/me/.claude/settings.json'))
    expect(note(r)).toContain('no longer parses as JSON')
    expect(note(r)).toContain('silently disables every setting')
  })

  test('a valid edit says nothing; a file that was already broken stays quiet', async ($, on) => {
    world(on, { path: 'D:/a.json', before: '{{ template }}', after: '{{ template2 }}', inRepo: true })
    const r = await $.tool.call(edit('D:/a.json'))
    expect(note(r)).toBe('')
  })

  test('YAML goes through yq; its error comes back verbatim', async ($, on) => {
    const out = "Error: bad file 'config.yaml': yaml: line 3: mapping values are not allowed in this context"
    world(on, { path: 'C:/Users/me/.config/yasb/config.yaml', before: 'a: 1', after: 'a:\n b: [', checker: { exit: 1, out } })
    const r = await $.tool.call(edit('C:/Users/me/.config/yasb/config.yaml'))
    expect(note(r)).toContain('no longer parses as YAML: Error: bad file')
    expect(note(r)).toContain('YASB exits')
  })

  test('backs up a config outside git before editing it, not one inside a repo', async ($, on) => {
    const { backups } = world(on, { path: 'C:/Users/me/.claude/settings.json', before: '{"a": 1}', after: '{"a": 2}' })
    await $.tool.call(edit('C:/Users/me/.claude/settings.json'))
    expect(backups).toEqual([
      'C:/Users/me/.claude/mods/.cache/config-sentinel/Users__me__.claude__settings.json.2026-10-06T08-00-00.bak={"a": 1}',
    ])
  })

  test('no backup inside a git repo', async ($, on) => {
    const { backups } = world(on, { path: 'D:/repo/app.json', before: '{"a": 1}', after: '{"a": 2}', inRepo: true })
    await $.tool.call(edit('D:/repo/app.json'))
    expect(backups).toEqual([])
  })
})
