// Settings edits for install.ps1's `claude` and `liquid` components. JSON and TOML are edited here, in Node,
// because Windows PowerShell 5.1's ConvertTo-Json rewrites files it does not need to touch.
//
//   node lib/liquid.mjs mods <modsDir> <mod>...   add the mod folders to env.CLAUDE_CODE_PLUGIN_DIRS
//   node lib/liquid.mjs statusline <script>       set Claude Code's status line, only when none is set
//   node lib/liquid.mjs hooks <liquid-pulse.exe>  add the liquid-pulse hooks for codex, agy and grok
//   node lib/liquid.mjs grok-theme                set grok's terminal theme
//
// Each file that changes is first copied to <file>.bak-<yyyyMMdd-HHmmss>. Hooks and settings that are already
// there stay as they are. An agent with no config folder (never run on this machine) is skipped.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const HOME = homedir()
const say = (s) => console.log(s)

function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** Two edits in the same second share a stamp: the first backup (the older file) is the one kept. */
function backup(file) {
  const bak = `${file}.bak-${stamp()}`
  if (existsSync(file) && !existsSync(bak)) copyFileSync(file, bak)
}

function readJson(file, fallback) {
  if (!existsSync(file)) return fallback
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  return text.trim() ? JSON.parse(text) : fallback
}

function writeJson(file, value) {
  backup(file)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
}

const CLAUDE_SETTINGS = join(HOME, '.claude', 'settings.json')

function mods(modsDir, names) {
  const s = readJson(CLAUDE_SETTINGS, {})
  s.env ??= {}
  const have = (s.env.CLAUDE_CODE_PLUGIN_DIRS ?? '').split(';').map((p) => p.trim()).filter(Boolean)
  const key = (p) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const known = new Set(have.map(key))
  const added = []
  for (const n of names) {
    const dir = join(modsDir, n).replace(/\\/g, '/')
    if (!known.has(key(dir))) (have.push(dir), known.add(key(dir)), added.push(n))
  }
  if (!added.length) return say('mods: all already listed in CLAUDE_CODE_PLUGIN_DIRS')
  s.env.CLAUDE_CODE_PLUGIN_DIRS = have.join(';')
  writeJson(CLAUDE_SETTINGS, s)
  say(`mods: added ${added.join(', ')} to CLAUDE_CODE_PLUGIN_DIRS`)
}

function statusline(script) {
  const s = readJson(CLAUDE_SETTINGS, {})
  if (s.statusLine) return say('statusline: one is already set, kept')
  s.statusLine = { type: 'command', command: `bash "${script.replace(/\\/g, '/')}"`, refreshInterval: 30 }
  writeJson(CLAUDE_SETTINGS, s)
  say('statusline: set')
}

// A path with a space needs quotes where a shell reads the command (codex, agy). grok starts the program itself.
const shellCmd = (exe, arg) => `${/\s/.test(exe) ? `"${exe}"` : exe} ${arg}`
const isPulse = (h) => /liquid-pulse\.exe/i.test(`${h?.command ?? ''}`)

function codexHooks(exe) {
  const dir = join(HOME, '.codex')
  if (!existsSync(dir)) return say('hooks: codex not found, skipped')
  const file = join(dir, 'hooks.json')
  const doc = readJson(file, {})
  doc.hooks ??= {}
  let added = 0
  for (const [event, arg, timeout] of [['UserPromptSubmit', 'on', 5], ['Stop', 'off', 5], ['Interrupt', 'off', 3]]) {
    const groups = (doc.hooks[event] ??= [])
    if (groups.some((g) => (g.hooks ?? []).some(isPulse))) continue
    groups.push({ hooks: [{ type: 'command', command: shellCmd(exe, arg), timeout }] })
    added++
  }
  if (!added) return say('hooks: codex already has liquid-pulse')
  writeJson(file, doc)
  say('hooks: codex - trust them once with /hooks inside codex')
}

function agyHooks(exe) {
  const dir = join(HOME, '.gemini')
  if (!existsSync(dir)) return say('hooks: agy not found, skipped')
  const file = join(dir, 'config', 'hooks.json')
  const doc = readJson(file, {})
  if (doc['liquid-pulse']) return say('hooks: agy already has liquid-pulse')
  doc['liquid-pulse'] = {
    PreInvocation: [{ type: 'command', command: shellCmd(exe, 'on'), timeout: 5 }],
    Stop: [{ type: 'command', command: shellCmd(exe, 'off'), timeout: 5 }],
  }
  writeJson(file, doc)
  say('hooks: agy')
}

function grokHooks(exe) {
  const dir = join(HOME, '.grok')
  if (!existsSync(dir)) return say('hooks: grok not found, skipped')
  const file = join(dir, 'hooks', 'liquid.json')
  const hook = (arg) => [{ hooks: [{ type: 'command', command: exe, args: [arg], timeout: 5 }] }]
  const doc = { hooks: { UserPromptSubmit: hook('on'), Stop: hook('off'), StopFailure: hook('off'), StopCancelled: hook('off') } }
  if (existsSync(file) && JSON.stringify(readJson(file, {})) === JSON.stringify(doc)) return say('hooks: grok already has liquid-pulse')
  writeJson(file, doc)
  say('hooks: grok - user hooks run only in folders you trust')
}

/** Puts `key = value` in [section] when the key is missing. A key with another value is the user's choice: kept. */
function ensureTomlKey(lines, section, key, value) {
  const head = lines.findIndex((l) => l.trim() === `[${section}]`)
  if (head < 0) {
    if (lines.length && lines[lines.length - 1].trim() !== '') lines.push('')
    lines.push(`[${section}]`, `${key} = ${value}`)
    return 'added'
  }
  for (let i = head + 1; i < lines.length && !/^\s*\[/.test(lines[i]); i++) {
    const m = lines[i].match(new RegExp(`^\\s*${key}\\s*=\\s*(.*?)\\s*$`))
    if (m) return m[1] === value ? 'kept' : `kept (${m[1]})`
  }
  lines.splice(head + 1, 0, `${key} = ${value}`)
  return 'added'
}

function grokTheme() {
  const dir = join(HOME, '.grok')
  if (!existsSync(dir)) return say('grok-theme: grok not found, skipped')
  const file = join(dir, 'config.toml')
  const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  if (lines.length && lines[lines.length - 1] === '') lines.pop()
  const a = ensureTomlKey(lines, 'features', 'terminal_theme', 'true')
  const b = ensureTomlKey(lines, 'ui', 'theme', '"terminal"')
  if (a === 'added' || b === 'added') {
    backup(file)
    writeFileSync(file, lines.join(eol) + eol)
  }
  say(`grok-theme: terminal_theme ${a}, theme ${b}`)
}

const [cmd, ...rest] = process.argv.slice(2)
if (cmd === 'mods' && rest.length >= 2) mods(rest[0], rest.slice(1))
else if (cmd === 'statusline' && rest.length === 1) statusline(rest[0])
else if (cmd === 'hooks' && rest.length === 1) (codexHooks(rest[0]), agyHooks(rest[0]), grokHooks(rest[0]))
else if (cmd === 'grok-theme') grokTheme()
else {
  say('usage: node lib/liquid.mjs mods <modsDir> <mod>... | statusline <script> | hooks <liquid-pulse.exe> | grok-theme')
  process.exit(2)
}
