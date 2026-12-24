import type { Register } from 'claude-code'

// A command carrying this comment runs exactly as written.
const OFF = /#\s*cli-coach:\s*off\b/

// Shell words: quoted strings stay whole, quotes kept.
const WORDS = /"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g
const words = (s: string): string[] => s.match(WORDS) ?? []

// The simple commands of a command line: split at unquoted && || ; | & newline $( ) and backticks.
export const segments = (cmd: string): { start: number; end: number }[] => {
  const out: { start: number; end: number }[] = []
  let start = 0
  let quote = ''
  const cut = (end: number, skip: number) => {
    out.push({ start, end })
    start = end + skip
  }
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]
    if (quote !== '') {
      if (c === quote) quote = ''
      else if (quote === '"' && c === '\\') i++
      continue
    }
    if (c === '\\') i++
    else if (c === '"' || c === "'") quote = c
    else if (cmd.startsWith('&&', i) || cmd.startsWith('||', i) || cmd.startsWith('$(', i)) cut(i++, 2)
    else if (c === ';' || c === '|' || c === '&' || c === '\n' || c === ')' || c === '`') cut(i, 1)
  }
  out.push({ start, end: cmd.length })
  return out
}

// Unquoted < or > in a segment: a redirection, which a rewrite would mangle.
const hasRedirect = (seg: string): boolean => /[<>]/.test(seg.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, ''))

const sq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

// A shell word's text, or undefined when it expands at run time (and must stay as written).
export const unquote = (w: string): string | undefined => {
  if (w.startsWith("'")) return w.slice(1, -1)
  if (w.startsWith('"')) return /[$`]/.test(w) ? undefined : w.slice(1, -1).replace(/\\([\\"])/g, '$1')
  return /[$`*?[]/.test(w) ? undefined : w.replace(/\\(.)/g, '$1')
}

// GNU basic regex to the extended syntax rg reads; undefined for what rg lacks.
export const breToEre = (p: string): string | undefined => {
  let out = ''
  let inClass = false
  for (let i = 0; i < p.length; i++) {
    const c = p[i]!
    if (inClass) {
      out += c
      if (c === ']') inClass = false
      continue
    }
    if (c === '[') {
      inClass = true
      out += c
      if (p[i + 1] === '^') out += p[++i]
      if (p[i + 1] === ']') out += p[++i]
      continue
    }
    if (c === '\\') {
      const n = p[++i]
      if (n === undefined) return undefined
      if (n === '<' || n === '>') return undefined
      out += '|(){}+?'.includes(n) ? n : `\\${n}`
      continue
    }
    out += '|(){}+?'.includes(c) ? `\\${c}` : c
  }
  return out
}

const LONG_FLAGS: Record<string, string> = {
  '--line-number': '-n', '--ignore-case': '-i', '--files-with-matches': '-l', '--count': '-c', '--word-regexp': '-w',
  '--invert-match': '-v', '--only-matching': '-o', '--with-filename': '-H', '--no-filename': '--no-filename',
  '--quiet': '-q', '--silent': '-q', '--no-messages': '--no-messages', '--files-without-match': '--files-without-match',
  '--line-regexp': '-x', '--text': '-a',
}
const SHORT_FLAGS: Record<string, string> = {
  n: '-n', i: '-i', l: '-l', c: '-c', w: '-w', v: '-v', o: '-o', H: '-H', q: '-q', x: '-x', a: '-a',
  h: '--no-filename', s: '--no-messages', L: '--files-without-match',
}

// `grep -r …` as the equivalent `rg …`; undefined unless every part is understood.
export const grepToRg = (segment: string): string | undefined => {
  const t = words(segment.trim())
  if (t[0] !== 'grep') return undefined
  const flags: string[] = []
  const paths: string[] = []
  let recursive = false
  let syntax: 'basic' | 'extended' | 'fixed' | 'perl' = 'basic'
  let pattern: string | undefined
  // Like GNU grep, options may follow the pattern; only `--` ends them.
  let endOpts = false
  for (let i = 1; i < t.length; i++) {
    const w = t[i]!
    if (!endOpts && w === '--') {
      endOpts = true
      continue
    }
    if (!endOpts && w.startsWith('--')) {
      const eq = w.indexOf('=')
      const name = eq < 0 ? w : w.slice(0, eq)
      const value = eq < 0 ? undefined : w.slice(eq + 1)
      if (name === '--recursive' || name === '--dereference-recursive') recursive = true
      else if (name === '--extended-regexp') syntax = 'extended'
      else if (name === '--fixed-strings') (syntax = 'fixed'), flags.push('-F')
      else if (name === '--perl-regexp') (syntax = 'perl'), flags.push('-P')
      else if (name === '--color' || name === '--colour' || name === '--binary-files') continue
      else if (name === '--include' && value !== undefined) flags.push('-g', sq(unquote(value) ?? value))
      else if (name === '--exclude' && value !== undefined) flags.push('-g', sq(`!${unquote(value) ?? value}`))
      else if (name === '--exclude-dir' && value !== undefined) flags.push('-g', sq(`!${unquote(value) ?? value}/`))
      else if (name === '--max-count' && value !== undefined) flags.push('-m', value)
      else if (/^--(after|before)?-?context$/.test(name) && value !== undefined) flags.push(name === '--context' ? '-C' : name.startsWith('--after') ? '-A' : '-B', value)
      else if (LONG_FLAGS[name] !== undefined) flags.push(LONG_FLAGS[name]!)
      else return undefined
      continue
    }
    if (!endOpts && /^-[ABCm]$/.test(w)) {
      flags.push(w, t[++i] ?? '')
      continue
    }
    if (!endOpts && /^-[ABCm]\d+$/.test(w)) {
      flags.push(w)
      continue
    }
    if (!endOpts && w === '-e') {
      // Several -e patterns need rg's own -e list; leave those to grep.
      if (pattern !== undefined) return undefined
      pattern = t[++i]
      continue
    }
    if (!endOpts && /^-[A-Za-z]+$/.test(w)) {
      for (const ch of w.slice(1)) {
        if (ch === 'r' || ch === 'R') recursive = true
        else if (ch === 'E') syntax = 'extended'
        else if (ch === 'F') (syntax = 'fixed'), flags.push('-F')
        else if (ch === 'P') (syntax = 'perl'), flags.push('-P')
        else if (ch === 'I') continue
        else if (SHORT_FLAGS[ch] !== undefined) flags.push(SHORT_FLAGS[ch]!)
        else return undefined
      }
      continue
    }
    if (pattern === undefined) pattern = w
    else paths.push(w)
  }
  if (!recursive || pattern === undefined) return undefined
  const text = unquote(pattern)
  if (text === undefined) return undefined
  const rx = syntax === 'basic' ? breToEre(text) : text
  if (rx === undefined) return undefined
  // grep -r reads hidden files too; rg needs --hidden for that (but never .git).
  return ['rg', '--hidden', '-g', "'!.git'", ...flags, '-e', sq(rx), ...paths].join(' ')
}

// Plain `find PATH [-maxdepth N] [-type f|d] [-name|-iname GLOB]` as `fd`.
export const findToFd = (segment: string): string | undefined => {
  const t = words(segment.trim())
  if (t[0] !== 'find') return undefined
  let i = 1
  const path = t[1] !== undefined && !t[1].startsWith('-') ? t[i++]! : '.'
  // `//`: Git Bash turns a lone `/` argument into its install path.
  const flags: string[] = ['-HI', '--path-separator', '//']
  let glob: string | undefined
  for (; i < t.length; i++) {
    const w = t[i]!
    if (w === '-maxdepth') flags.push('-d', t[++i] ?? '')
    else if (w === '-mindepth') flags.push('--min-depth', t[++i] ?? '')
    else if (w === '-type' && /^[fdl]$/.test(t[i + 1] ?? '')) flags.push('-t', t[++i]!)
    else if ((w === '-name' || w === '-iname') && glob === undefined) {
      glob = t[++i]
      if (w === '-iname') flags.push('-i')
    } else if (w === '-print') continue
    else return undefined
  }
  // fd prints directories with a trailing slash; keep listings that include them as find.
  const type = flags[flags.indexOf('-t') + 1]
  if (type === 'd' || (glob === undefined && type !== 'f')) return undefined
  if (glob === undefined) return ['fd', ...flags, '.', path].join(' ')
  const g = unquote(glob) ?? (/^[\w.*?-]+$/.test(glob) ? glob : undefined)
  return g === undefined ? undefined : ['fd', ...flags, '-g', sq(g), path].join(' ')
}

export type Rewrite = { command: string; changes: string[] }

export const rewrite = (cmd: string): Rewrite => {
  const changes: string[] = []
  let command = cmd
  // Right to left, so earlier offsets stay valid as segments change length.
  for (const { start, end } of segments(cmd).reverse()) {
    const text = cmd.slice(start, end)
    const m = /^(\s*)((?:grep|find)\s[\s\S]*?)(\s*)$/.exec(text)
    if (m?.[2] === undefined || hasRedirect(m[2])) continue
    const seg = m[2]
    const next = seg.startsWith('grep') ? grepToRg(seg) : findToFd(seg)
    if (next === undefined) continue
    changes.unshift(`\`${seg}\` → \`${next}\``)
    command = `${command.slice(0, start)}${m[1] ?? ''}${next}${m[3] ?? ''}${command.slice(end)}`
  }
  return { command, changes }
}

// Habits the rules name, nudged once each per session when not rewritten.
const NUDGES: readonly [string, RegExp, string][] = [
  ['grep', /(^|&&|;|\n)\s*grep\s+[^|;&\n]*\s\S+\.\w+(\s|$)/m, 'search files with `rg` (CLAUDE.md CLI rules: rg before grep).'],
  ['cat', /(^|&&|;|\n)\s*cat\s+(?!<<)[^\s|;&<>]+\s*($|&&|;|\n)/m, 'read files with the Read tool (or `bat` for a quick look), not `cat`.'],
  ['Get-Content', /\bGet-Content\b/i, 'read files with the Read tool (or `bat`), not Get-Content.'],
  ['Select-String', /\bSelect-String\b/i, 'search with `rg`, not Select-String.'],
  ['Get-ChildItem', /\bGet-ChildItem\b[^\n|;]*-Recurse/i, 'list files with `fd`, not Get-ChildItem -Recurse.'],
]

// Per process: habits already nudged, per session.
const nudged = new Set<string>()

export const register: Register = on => {
  on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    if (OFF.test(e.command)) return next(e)
    const isBash = e.tool === 'Bash'
    const { command, changes } = isBash ? rewrite(e.command) : { command: e.command, changes: [] }
    const ran = await next(changes.length > 0 ? { ...e, command } : e)
    if (ran.deny !== undefined) return ran

    const notes: string[] = []
    if (changes.length > 0) {
      notes.push(`cli-coach: ran ${changes.join(', ')} (your CLI rules; rg skips .gitignored files such as node_modules: add --no-ignore if they matter). Add \`# cli-coach: off\` to run a command as written.`)
    }
    const sid = await $.session.id()
    for (const [kind, rx, advice] of NUDGES) {
      const key = `${sid}:${kind}`
      if (nudged.has(key) || !rx.test(command) || (kind === 'grep' && changes.length > 0)) continue
      nudged.add(key)
      notes.push(`cli-coach: next time, ${advice}`)
    }
    return notes.length === 0 ? ran : { ...ran, context: [...(ran.context ?? []), ...notes] }
  }).catch(($, e, next) => next(e))
}
