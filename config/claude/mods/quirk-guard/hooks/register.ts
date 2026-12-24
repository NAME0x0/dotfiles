import type { Register } from 'claude-code'

// A command carrying this comment passes every rule here.
const ALLOW = /#\s*quirk-guard:\s*allow\b/

// `pkill` as a command word: line start, after a separator or subshell, or after sudo.
const PKILL = /(^|[;&|(`]\s*|\bsudo\s+)pkill\b/m

// A heredoc opener (<<EOF, <<'EOF', <<"EOF", <<-EOF) and a doubled backslash anywhere.
const HEREDOC = /<<-?\s*(['"]?)[A-Za-z_][\w-]*\1/
const DOUBLE_BACKSLASH = /\\\\/

// gstack's browse CLI, by its binary path or the `$B` alias its skill sets up.
const GSTACK = /gstack[\\/]+browse[\\/]+dist[\\/]+browse|(^|[\s;&|(])"?\$\{?B\}?"?\s+[a-z]/m

const PKILL_DENY =
  'quirk-guard: `pkill` does not exist in this Git Bash. Find the PID with ' +
  '`netstat -ano | rg LISTENING` (or `procs <name>`), then stop it with ' +
  '`taskkill //PID <pid> //F`. Add `# quirk-guard: allow` to run it anyway.'

const HEREDOC_DENY =
  'quirk-guard: the Bash tool collapses `\\\\` to `\\` even inside a quoted heredoc, ' +
  'which corrupts Windows paths and escapes (`\\f`, `\\b`). Write the file with the ' +
  'Write tool and run it, or build the backslash with chr(92). Add ' +
  '`# quirk-guard: allow` if the collapse is intended.'

// gstack keeps its state in <git root>/.gstack/ and appends `.gstack/` to that
// repo's .gitignore unless BROWSE_STATE_FILE is set. Point it at a per-project
// folder under the home directory instead: the browse server still starts in the
// project (so screenshots into <project>/temp/ pass its path check), but the repo
// is left untouched.
export const gstackPrefix = (home: string): string => {
  const base = `${home.replace(/\\/g, '/').replace(/\/$/, '')}/.gstack-state`
  return (
    '__qg_root=$(git rev-parse --show-toplevel 2>/dev/null || pwd); ' +
    `export BROWSE_STATE_FILE="${base}/$(printf %s "$__qg_root" | tr -c 'A-Za-z0-9' '_')/.gstack/browse.json"\n`
  )
}

export const register: Register = on => {
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const { command } = e
    if (ALLOW.test(command)) return next(e)

    if (PKILL.test(command)) return { deny: PKILL_DENY }
    if (HEREDOC.test(command) && DOUBLE_BACKSLASH.test(command)) {
      return { deny: HEREDOC_DENY }
    }

    if (GSTACK.test(command) && !command.includes('BROWSE_STATE_FILE')) {
      const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
      if (home === undefined) return next(e)
      return next({ ...e, command: gstackPrefix(home) + command })
    }

    return next(e)
  })
}
