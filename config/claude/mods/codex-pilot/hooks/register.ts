import type { EngineInterface, Register } from 'claude-code'

// Prompts that ask for code to be written or changed.
export const IMPL =
  /\b(?:build|implement|refactor|fix|debug|port|migrate|rewrite|scaffold|integrate|optimi[sz]e|wire\s+up|add\s+(?:a\s+|an\s+|the\s+)?(?:feature|endpoint|tests?|support|route|page|component)|write\s+(?:a\s+|the\s+|some\s+)?(?:code|function|script|tests?|module|class)|failing\s+tests?|make\s+(?:it|this|them)\s+work)\b/i
// The person's own prompts (terminal, remote control, SDK host), not notifications or peers.
const PERSON = ['composer', 'bridge', 'sdk']
const CODEX_QUESTION = /codex|reasoning effort|\beffort\b/i
const KEEP_SESSIONS = 20

export const FABLE_CONTEXT =
  'Invoke the fable-gpt skill (Skill tool) before writing implementation code: it defines the ' +
  'orchestrator/executor split (Claude plans, reviews and accepts; Codex executes heavy implementation ' +
  'via codex:rescue).'
// What the settings SessionStart hook says today; dropped here, so the instruction arrives
// only with a prompt that needs it.
const SETTINGS_ECHO = /\bfable-gpt skill\b/

type Pref = { model?: string; effort?: string; at: string; from: 'asked' | 'used' }
type Runs = { model?: string; effort?: string; runs: number }

// Per-session store keys. Pruning touches only these, never the per-project settings.
const injectedKey = (sid: string) => `injected:${sid}`
const runsKey = (sid: string) => `runs:${sid}`
const SESSION_KEY = /^(?:injected|runs):/

// Per process: the CLI health verdict.
let health = 'unchecked'

type Tile = { id: string; title: string; level: 'ok' | 'warn' | 'alert'; band?: string; lines: string[]; actions?: { label: string; command: string }[]; order?: number }

// This session's mod state folder: statusline files and hub tiles live here.
const stateDir = async ($: EngineInterface): Promise<string | undefined> => {
  const home = await $.env.get('USERPROFILE')
  return home === undefined ? undefined : `${home.replace(/\\/g, '/')}/.claude/mods/.state/${await $.session.id()}`
}

const writeState = async ($: EngineInterface, name: string, text: string): Promise<void> => {
  const dir = await stateDir($)
  if (dir !== undefined) await $.fs.write(`${dir}/${name}`, text).catch(() => undefined)
}

// Hub tiles are files the hub reads; an empty file clears the tile.
const hubPublish = ($: EngineInterface, tile: Tile): Promise<void> => writeState($, `tiles/${tile.id}.json`, JSON.stringify(tile))

// Model and effort named in a delegation (flags) or an answer (bare words).
export const parseChoice = (text: string): { model?: string; effort?: string } => {
  const model =
    /(?:^|\s)(?:-m|--model)(?:=|\s+)["']?([\w.:-]+)/.exec(text)?.[1] ?? /\b(gpt-[\w.-]+|o\d(?:-[\w.-]+)?)\b/i.exec(text)?.[1]
  const effort =
    /model_reasoning_effort\s*=\s*["']?(\w+)/.exec(text)?.[1] ??
    /--effort(?:=|\s+)["']?(\w+)/.exec(text)?.[1] ??
    /\b(xhigh|high|medium|low|minimal)\b/i.exec(text)?.[1]?.toLowerCase()
  return { model, effort }
}

const projectKey = async ($: EngineInterface): Promise<string> => {
  const repo = await $.session.repo().catch(() => null)
  return `pref:${(repo?.root ?? (await $.session.cwd())).replace(/\\/g, '/').toLowerCase()}`
}

const readPref = async ($: EngineInterface, key: string): Promise<Pref | undefined> => {
  const value = await $.store.get(key)
  return typeof value === 'object' && value !== null && 'at' in value ? (value as Pref) : undefined
}

const remember = async ($: EngineInterface, text: string, from: Pref['from']): Promise<void> => {
  const { model, effort } = parseChoice(text)
  if (model === undefined && effort === undefined) return
  const key = await projectKey($)
  const prev = await readPref($, key)
  const at = new Date(await $.clock.now()).toISOString().slice(0, 10)
  const pref: Pref = { model: model ?? prev?.model, effort: effort ?? prev?.effort, at, from }
  await $.store.set(key, pref)
  await $.store.set('pref:last', pref)
}

const runOk = async ($: EngineInterface, argv: string[]): Promise<string | undefined> => {
  const run = await $.process.run(argv, { timeoutMs: 15_000 }).catch(() => undefined)
  return run?.exitCode === 0 ? `${run.stdout}\n${run.stderr}` : undefined
}

// `codex` is an npm .cmd shim on Windows, which only a shell can start.
export const checkHealth = async ($: EngineInterface): Promise<string> => {
  const via = (await runOk($, ['codex', '--version'])) !== undefined ? [] : ['cmd', '/c']
  if (via.length > 0 && (await runOk($, [...via, 'codex', '--version'])) === undefined) return 'down: the codex CLI is not installed or not on PATH'
  const status = await runOk($, [...via, 'codex', 'login', 'status'])
  if (status === undefined || !/logged in/i.test(status)) return 'down: codex is not logged in (run `codex login`)'
  return 'ok'
}

export const describePref = (p: Pref): string =>
  `model ${p.model ?? '(not set)'}, effort ${p.effort ?? '(not set)'} (${p.from === 'asked' ? 'chosen' : 'last used'} ${p.at})`

// The one note an implementation prompt gets: the workflow, then the Codex settings (or why not).
export const combinedNote = (health: string, pref: Pref | undefined, whose: string): string => {
  if (health.startsWith('down')) {
    return `codex-pilot: Codex is unavailable this session (${health.slice(6)}). Do not delegate to it; do the work directly and tell the user once.`
  }
  const settings =
    pref === undefined
      ? 'Ask the user for the Codex model and reasoning effort before the first delegation.'
      : `The user's Codex settings ${whose} are ${describePref(pref)}; use them without asking again unless this task is clearly much harder or easier than the work they were chosen for.`
  return `codex-pilot: this prompt asks for implementation work. ${FABLE_CONTEXT} ${settings}`
}

const readRuns = async ($: EngineInterface, sid: string): Promise<Runs | undefined> => {
  const value = await $.store.get(runsKey(sid))
  return typeof value === 'object' && value !== null && 'runs' in value ? (value as Runs) : undefined
}

// `<model> <effort> <runs>` for the status line's codex segment.
const runsText = (r: Runs): string => `${r.model ?? '?'} ${r.effort ?? '?'} ${r.runs}`

// The hub tile: CLI health plus this session's delegations.
const publishCodex = async ($: EngineInterface): Promise<void> => {
  const down = health.startsWith('down')
  const runs = await readRuns($, await $.session.id())
  await hubPublish($, {
    id: 'codex',
    title: 'Codex',
    level: down ? 'alert' : 'ok',
    order: 40,
    band: down ? 'codex down' : undefined,
    lines: [
      down ? `unavailable: ${health.slice(6)}` : `CLI ${health}`,
      runs === undefined ? 'no delegations this session' : `${runs.model ?? '?'} · ${runs.effort ?? '?'} · ${runs.runs} run(s)`,
    ],
    actions: [{ label: 'prefs', command: 'codex-prefs' }],
  })
}

// One Codex delegation: keep the last model and effort it named, count it.
const noteRun = async ($: EngineInterface, text: string): Promise<void> => {
  const sid = await $.session.id()
  const prev = (await readRuns($, sid)) ?? { runs: 0 }
  const seen = parseChoice(text)
  const now: Runs = { model: seen.model ?? prev.model, effort: seen.effort ?? prev.effort, runs: prev.runs + 1 }
  await $.store.set(runsKey(sid), now)
  await writeState($, 'codex', runsText(now))
  await publishCodex($)
}

// Per-session flags and run counts pile up; keep the newest sessions' worth.
const prune = async ($: EngineInterface, sid: string): Promise<void> => {
  const old = (await $.store.keys()).filter(k => SESSION_KEY.test(k) && !k.endsWith(`:${sid}`))
  for (const key of old.slice(0, -KEEP_SESSIONS * 2)) await $.store.delete(key)
}

export const register: Register = on => {
  on('classic.SessionStart', async ($, e, next) => {
    const result = await next(e)
    return { ...result, additionalContext: result.additionalContext?.filter(text => !SETTINGS_ECHO.test(text)) }
  })

  on('session.start', async ($, e, next) => {
    const sid = await $.session.id()
    await $.command.register({ name: 'codex-prefs', description: 'Show the Codex model and effort remembered for this project' })
    await $.command.register({ name: 'codex-forget', description: 'Forget the Codex model and effort for this project' })
    // A resumed session shows its earlier delegations again.
    const runs = await readRuns($, sid)
    if (runs !== undefined) await writeState($, 'codex', runsText(runs))
    await prune($, sid).catch(() => undefined)
    // Off the startup path: the CLI check takes a moment.
    $.clock.after(0, () => {
      void checkHealth($).then(async verdict => {
        health = verdict
        await writeState($, 'codex-health', verdict === 'ok' ? 'ok' : 'down')
        await publishCodex($)
        if (verdict !== 'ok') $.ui.toast(`Codex ${verdict.replace(/^down: /, 'unavailable: ')}`, { timeoutMs: 10_000 })
      })
    })
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (!PERSON.includes(e.origin.kind) || e.text.startsWith('/') || !IMPL.test(e.text)) return next(e)
    const sid = await $.session.id()
    if ((await $.store.get(injectedKey(sid))) === true) return next(e)
    await $.store.set(injectedKey(sid), true)
    const own = await readPref($, await projectKey($))
    const pref = own ?? (await readPref($, 'pref:last'))
    const whose = own !== undefined ? 'for this project' : 'most recently used (in another project)'
    return next({ ...e, context: [...(e.context ?? []), combinedNote(health, pref, whose)] })
  })

  // Learn the choice from the question that asked it...
  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const ran = await next(e)
    const asked = e.questions.filter(q => CODEX_QUESTION.test(`${q.header} ${q.question}`)).map(q => q.question)
    if (asked.length === 0 || ran.deny !== undefined) return ran
    const answers = (ran.result as { answers?: Record<string, unknown> } | undefined)?.answers ?? {}
    const text = asked.map(q => String(answers[q] ?? '')).join(' ')
    await remember($, text, 'asked')
    return ran
  }).catch(($, e, next) => next(e))

  // ...and from the delegations that use it.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    if (/^codex:(?:codex-)?rescue$/.test(e.skill)) {
      await remember($, e.args ?? '', 'used')
      await noteRun($, e.args ?? '')
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    if (e.subagent_type === 'codex:codex-rescue') {
      await remember($, e.prompt, 'used')
      await noteRun($, e.prompt)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: ['Bash', 'PowerShell'], command: /\bcodex\s+(?:exec|e)\b/ }, async ($, e, next) => {
    await remember($, e.command, 'used')
    await noteRun($, e.command)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'codex-prefs' }, async $ => {
    const pref = await readPref($, await projectKey($))
    return { text: `${pref === undefined ? 'No Codex settings remembered for this project.' : `Codex: ${describePref(pref)}.`} CLI: ${health}.` }
  })

  on('command.run', { command: 'codex-forget' }, async $ => {
    await $.store.delete(await projectKey($))
    return { text: 'Forgot the Codex settings for this project; the next delegation will ask again.' }
  })
}
