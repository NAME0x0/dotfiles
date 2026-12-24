#!/usr/bin/env node
// Skills helper for install.ps1.
//   own <src> <dest> <backupRoot>         copy each skill folder in <src> to <dest>. A changed
//                                         skill is first moved to <backupRoot>\<stamp>\<name>.
//                                         Backups stay out of <dest>: a copy there loads as a second skill.
//   upstream <upstream.json> [--dry-run]  install the third-party skills, gstack and plugins from
//                                         their own sources. Anything already installed is skipped.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const home = homedir()
const codexHome = process.env.CODEX_HOME || join(home, '.codex')
const isWin = process.platform === 'win32'

// install.ps1 indents these lines; a direct run shows them as they are.
const ok = (m) => console.log(`[ok]   ${m}`)
const warn = (m) => console.log(`[warn] ${m}`)
const info = (m) => console.log(m)

// Local time, the same yyyyMMdd-HHmmss form as the installer's .bak-<stamp> files.
function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) } catch { return null }
}

function files(dir, base = dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files(full, base, out)
    else out.push(full.slice(base.length + 1))
  }
  return out
}

function sameTree(a, b) {
  const fa = files(a).sort()
  const fb = files(b).sort()
  if (fa.length !== fb.length || fa.some((f, i) => f !== fb[i])) return false
  return fa.every((f) => readFileSync(join(a, f)).equals(readFileSync(join(b, f))))
}

function move(from, to) {
  mkdirSync(dirname(to), { recursive: true })
  try {
    renameSync(from, to)
  } catch (err) {
    if (err.code !== 'EXDEV') throw err
    cpSync(from, to, { recursive: true })
    rmSync(from, { recursive: true, force: true })
  }
}

function own(src, dest, backupRoot) {
  const at = stamp()
  let copied = 0, same = 0, saved = 0
  mkdirSync(dest, { recursive: true })
  for (const name of readdirSync(src)) {
    const from = join(src, name)
    if (!statSync(from).isDirectory() || !existsSync(join(from, 'SKILL.md'))) continue
    const to = join(dest, name)
    if (existsSync(to)) {
      if (sameTree(from, to)) { same++; continue }
      move(to, join(backupRoot, at, name))
      saved++
    }
    cpSync(from, to, { recursive: true })
    copied++
  }
  ok(`${dest}: ${copied} copied, ${same} already current`)
  if (saved) info(`${saved} changed skill(s) backed up to ${join(backupRoot, at)}`)
}

// --------------------------------------------------------------- upstream ---

// npx and claude are .cmd shims on Windows, so they need a shell. With a shell, Node wants one
// command string (it warns about an args array); every value here is a plain token.
function spawn(cmd, args, opts) {
  const shell = isWin && !cmd.includes('\\')
  return shell ? spawnSync([cmd, ...args].join(' '), { ...opts, shell: true }) : spawnSync(cmd, args, opts)
}

function has(cmd) {
  return spawn(cmd, ['--version'], { stdio: 'ignore' }).status === 0
}

// Git Bash, not the WSL bash.exe that can come first on PATH.
function gitBash() {
  if (!isWin) return has('bash') ? 'bash' : null
  const r = spawnSync('git', ['--exec-path'], { encoding: 'utf8' })
  if (r.status !== 0) return null
  const bash = resolve(r.stdout.trim(), '..', '..', '..', 'bin', 'bash.exe')
  return existsSync(bash) ? bash : null
}

function run(cmd, args, { dry, cwd, live } = {}) {
  const line = [cmd, ...args].join(' ')
  if (dry) { info(`[plan] ${line}${cwd ? `   (in ${cwd})` : ''}`); return true }
  const r = spawn(cmd, args, {
    cwd,
    stdio: live ? ['ignore', 'inherit', 'inherit'] : ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    timeout: 15 * 60 * 1000,
  })
  if (r.status === 0) return true
  const tail = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split(/\r?\n/).slice(-4).join(' | ')
  warn(`failed (${r.status ?? r.error?.code}): ${line}`)
  if (tail) info(`       ${tail}`)
  return false
}

function skillInstalled(agent, name) {
  if (agent === 'claude-code') return existsSync(join(home, '.claude', 'skills', name, 'SKILL.md'))
  return existsSync(join(home, '.agents', 'skills', name, 'SKILL.md'))
    || existsSync(join(codexHome, 'skills', name, 'SKILL.md'))
}

function upstream(file, dry) {
  const list = readJson(file)
  if (!list) { warn(`cannot read ${file}`); return }
  const present = []
  if (existsSync(join(home, '.claude'))) present.push('claude-code')
  if (existsSync(codexHome)) present.push('codex')
  if (!present.length) { warn('no ~/.claude or ~/.codex folder - run Claude Code or Codex once, then re-run'); return }
  info(`agents found: ${present.join(', ')}`)

  // Skills, through the skills CLI (needs Node 22.20 or newer).
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || (major === 22 && minor < 20)) {
    warn(`Node ${process.versions.node} is too old for the skills CLI (needs 22.20+) - third-party skills skipped`)
  } else {
    let done = 0, already = 0, failed = 0
    for (const s of list.skills ?? []) {
      const missing = s.agents.filter((a) => present.includes(a) && !skillInstalled(a, s.name))
      if (!missing.length) { already++; continue }
      const args = ['-y', 'skills@1', 'add', s.source, `--skill=${s.name}`, '-g',
        ...missing.flatMap((a) => ['-a', a]), '-y', '--copy', '--no-telemetry']
      if (run('npx', args, { dry })) done++; else failed++
    }
    ok(`third-party skills: ${done} ${dry ? 'planned' : 'installed'}, ${already} already there${failed ? `, ${failed} failed` : ''}`)
  }

  // gstack: clone, then its own setup script per agent.
  const g = list.gstack
  if (g) {
    const dir = join(home, '.claude', 'skills', 'gstack')
    const wantClaude = present.includes('claude-code') && !existsSync(join(dir, 'SKILL.md'))
    const wantCodex = present.includes('codex') && !existsSync(join(codexHome, 'skills', 'gstack', 'SKILL.md'))
    if (!wantClaude && !wantCodex) {
      ok('gstack already there')
    } else {
      const bash = gitBash()
      if (!bash || !has('bun')) {
        warn('gstack needs Git Bash and bun (https://bun.sh) - install them, then re-run with -Components upstream')
      } else {
        let fine = existsSync(join(dir, 'SKILL.md'))
          || run('git', ['clone', '--single-branch', '--depth', '1', `https://github.com/${g.source}.git`, dir], { dry })
        if (fine && wantClaude) fine = run(bash, ['./setup'], { dry, cwd: dir, live: true })
        if (fine && wantCodex) fine = run(bash, ['./setup', '--host', 'codex'], { dry, cwd: dir, live: true })
        if (fine) ok(`gstack ${dry ? 'planned' : 'installed'}`)
      }
    }
  }

  // Claude Code plugins.
  if (present.includes('claude-code') && (list.plugins ?? []).length) {
    if (!has('claude')) {
      warn('claude CLI not found - plugins skipped')
    } else {
      const pluginDir = join(home, '.claude', 'plugins')
      const known = readJson(join(pluginDir, 'known_marketplaces.json')) ?? {}
      const installed = readJson(join(pluginDir, 'installed_plugins.json'))?.plugins ?? {}
      for (const p of list.plugins) {
        if (installed[p.id]) { ok(`${p.id} already installed`); continue }
        const market = p.id.split('@')[1]
        if (!known[market] && !run('claude', ['plugin', 'marketplace', 'add', p.marketplace], { dry })) continue
        known[market] = true
        if (run('claude', ['plugin', 'install', p.id, '-s', 'user'], { dry })) ok(`${p.id} ${dry ? 'planned' : 'installed'}`)
      }
    }
  }

  const c = list.codexCurated
  if (c && present.includes('codex')) {
    info(`Codex curated skills (${c.source}): ${c.how}:`)
    info(`  ${c.names.join(', ')}`)
  }
}

const [cmd, ...rest] = process.argv.slice(2)
if (cmd === 'own' && rest.length === 3) own(...rest)
else if (cmd === 'upstream' && rest[0]) upstream(rest[0], rest.includes('--dry-run'))
else {
  console.error('usage: skills.mjs own <src> <dest> <backupRoot> | upstream <upstream.json> [--dry-run]')
  process.exit(2)
}
