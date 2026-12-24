import type { EngineInterface, Register } from 'claude-code'

// A command carrying this comment goes through whatever the scan finds.
const ALLOW = /#\s*push-guard:\s*allow\b/

const COMMIT = /\bgit\b[^\n;&|]*\bcommit\b/
const PUSH = /\bgit\b[^\n;&|]*\bpush\b/
const GH_CREATE_PUSH = /\bgh\s+repo\s+create\b[^\n]*--push\b/

export const RULES: readonly [string, RegExp][] = [
  ['Anthropic key', /sk-ant-[A-Za-z0-9_-]{20,}/g],
  ['OpenAI key', /\bsk-(?!ant-)(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/g],
  ['Hugging Face token', /\bhf_[A-Za-z0-9]{30,}/g],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}/g],
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/g],
  ['Stripe live key', /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/g],
  ['Private key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/g],
  ['Secret assignment', /\b(?:api[_-]?key|secret|token|passw(?:or)?d)\b["']?\s*[:=]\s*["']([^"'\s]{16,})["']/gi],
]
// Azure DevOps PATs are bare base32; only flag them on a line that names the service.
const ADO_PAT = /\b[a-z2-7]{52}\b/g
const ADO_HINT = /azure|devops|\bado\b|\bpat\b|dev\.azure\.com|visualstudio\.com/i
const PLACEHOLDER = /your[_-]|example|placeholder|changeme|xxxx|dummy|<[^>]+>|\$\{|process\.env|os\.environ|getenv|secrets\./i

// Files that should never be committed, whatever they hold.
export const SECRET_FILE =
  /(^|\/)(?:\.env(?:\.(?!example|sample|template|dist)[\w.-]+)?|[^/]+\.(?:pem|pfx|p12)|id_(?:rsa|ed25519|ecdsa|dsa)|\.?credentials\.json|service-account[^/]*\.json|UserVariables\.inc)$|@Resources\/Variables\/[^/]+\.inc$/i

export type Finding = { file: string; line: number; kind: string; sample: string }

export const mask = (s: string): string => `${s.slice(0, 4)}…(${s.length} chars)`

const scanLine = (file: string, line: number, text: string, out: Finding[]): void => {
  for (const [kind, rx] of RULES) {
    for (const m of text.matchAll(rx)) {
      const value = m[1] ?? m[0]
      if (PLACEHOLDER.test(value) || (kind === 'Secret assignment' && PLACEHOLDER.test(text))) continue
      out.push({ file, line, kind, sample: mask(value) })
    }
  }
  if (ADO_HINT.test(text)) {
    for (const m of text.matchAll(ADO_PAT)) out.push({ file, line, kind: 'Azure DevOps PAT', sample: mask(m[0]) })
  }
}

// Added lines of a unified diff (git diff / git log -p), NULs dropped so UTF-16 text reads.
export const scanDiff = (diff: string): Finding[] => {
  const out: Finding[] = []
  let file = '?'
  let line = 0
  for (const raw of diff.replace(/\u0000/g, '').split(/\r?\n/)) {
    if (raw.startsWith('+++ ')) {
      file = raw.slice(4).replace(/^b\//, '').trim()
      if (file !== '/dev/null' && SECRET_FILE.test(file)) out.push({ file, line: 0, kind: 'Credential file', sample: '(whole file)' })
      continue
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw)
    if (hunk?.[1] !== undefined) {
      line = Number(hunk[1])
      continue
    }
    if (raw.startsWith('+')) {
      scanLine(file, line, raw.slice(1), out)
      line += 1
    } else if (raw.startsWith(' ')) {
      line += 1
    }
  }
  return out
}

export const scanText = (file: string, text: string): Finding[] => {
  const out: Finding[] = []
  if (SECRET_FILE.test(file)) out.push({ file, line: 0, kind: 'Credential file', sample: '(whole file)' })
  text.replace(/\u0000/g, '').split(/\r?\n/).forEach((t, i) => scanLine(file, i + 1, t, out))
  return out
}

// The repository a command acts on: `git -C dir`, a leading `cd dir`, or the session's.
const repoDir = async ($: EngineInterface, cmd: string): Promise<string> => {
  const pick = /\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)/.exec(cmd)?.[1] ?? /(?:^|&&|;)\s*(?:cd|Set-Location)\s+("[^"]+"|'[^']+'|[^\s;&|]+)/.exec(cmd)?.[1]
  const dir = pick?.replace(/^["']|["']$/g, '') ?? (await $.session.cwd())
  return dir.replace(/\\/g, '/').replace(/^\/([a-z])\//i, (_, d: string) => `${d.toUpperCase()}:/`)
}

const git = async ($: EngineInterface, dir: string, args: string[]): Promise<{ ok: boolean; out: string }> => {
  const run = await $.process.run(['git', '-C', dir, ...args], { timeoutMs: 30_000 }).catch(() => undefined)
  return { ok: run?.exitCode === 0, out: run?.stdout ?? '' }
}

const DIFF = ['--text', '-U0', '--no-color', '--no-ext-diff']

const readText = async ($: EngineInterface, path: string): Promise<string> => {
  const bytes = await $.fs.read(path, { as: 'bytes' }).catch(() => undefined)
  if (bytes === undefined) return ''
  const bin = atob(bytes.base64)
  const buf = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i)
  const utf16 = (buf[0] === 0xff && buf[1] === 0xfe) || (buf.length > 3 && buf[1] === 0 && buf[3] === 0)
  return new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(buf)
}

// What a commit command would record: the index, plus what a chained `git add` / `-a` adds.
const commitFindings = async ($: EngineInterface, dir: string, cmd: string): Promise<Finding[]> => {
  const found = scanDiff((await git($, dir, ['diff', '--cached', ...DIFF])).out)
  const add = /\bgit\b[^\n;&|]*\badd\s+([^\n;&|]*)/.exec(cmd)?.[1]?.trim()
  const commitAll = /\bcommit\b[^\n;&|]*\s-(?:[a-z]*a[a-z]*|-all)\b/.test(cmd)
  if (add === undefined && !commitAll) return found
  found.push(...scanDiff((await git($, dir, ['diff', 'HEAD', ...DIFF])).out))
  if (add === undefined) return found
  const everything = /(^|\s)(-A|--all|\.|\*)(\s|$)/.test(add)
  const named = add.split(/\s+/).filter(a => a !== '' && !a.startsWith('-')).map(a => a.replace(/^["']|["']$/g, ''))
  const untracked = (await git($, dir, ['ls-files', '--others', '--exclude-standard', '-z'])).out.split('\u0000').filter(Boolean)
  const wanted = everything ? untracked : untracked.filter(f => named.some(n => f === n || f.startsWith(`${n.replace(/\/$/, '')}/`)))
  for (const f of wanted.slice(0, 300)) found.push(...scanText(f, await readText($, `${dir}/${f}`)))
  return found
}

// What a push sends: every outgoing commit's patch, so a secret added then deleted is caught.
const pushFindings = async ($: EngineInterface, dir: string): Promise<Finding[]> => {
  const log = ['log', '-p', ...DIFF, '--format=commit %h']
  const upstream = await git($, dir, [...log, '@{u}..HEAD'])
  const patch = upstream.ok ? upstream.out : (await git($, dir, [...log, 'HEAD', '--not', '--remotes'])).out
  return scanDiff(patch)
}

export const report = (what: string, dir: string, findings: readonly Finding[]): string => {
  const seen = new Set<string>()
  const rows = findings
    .filter(f => !seen.has(`${f.file}|${f.kind}|${f.sample}`) && seen.add(`${f.file}|${f.kind}|${f.sample}`))
    .slice(0, 8)
    .map(f => `  - ${f.file}${f.line > 0 ? `:${f.line}` : ''}  ${f.kind}  ${f.sample}`)
  return (
    `push-guard: blocked this ${what} in ${dir}: ${findings.length} possible secret(s).\n${rows.join('\n')}\n` +
    'Remove them from the change (and rotate any key that is real; a pushed secret stays in history), ' +
    'or add `# push-guard: allow` if these are false positives.'
  )
}

export const register: Register = on => {
  on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    const cmd = e.command
    const isPush = PUSH.test(cmd) || GH_CREATE_PUSH.test(cmd)
    const isCommit = COMMIT.test(cmd)
    if ((!isPush && !isCommit) || ALLOW.test(cmd)) return next(e)
    const dir = await repoDir($, cmd)
    const findings = [
      ...(isCommit ? await commitFindings($, dir, cmd) : []),
      ...(isPush ? await pushFindings($, dir) : []),
    ]
    if (findings.length === 0) return next(e)
    return { deny: report(isPush ? 'push' : 'commit', dir, findings) }
  })
    // A scan that crashes must not wave the push through unscanned.
    .catch(($, e, next) =>
      (!PUSH.test(e.command) && !COMMIT.test(e.command)) || ALLOW.test(e.command)
        ? next(e)
        : { deny: `push-guard: the secret scan failed (${String(next.error)}); not letting this through unscanned. Add \`# push-guard: allow\` to proceed anyway.` },
    )
}
