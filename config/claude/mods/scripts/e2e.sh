#!/usr/bin/env bash
# Headless CLI smoke run: a blocked secret commit and a tracked server. Spends a little Haiku usage.
set -u
WORK=$(cd "$(dirname "$0")/.." && pwd)/.cache/e2e
rm -rf "$WORK"; mkdir -p "$WORK/repo" && cd "$WORK/repo" || exit 2
git init -q && git config user.email t@t && git config user.name t
printf 'HF_TOKEN = "hf_%s"\n' "$(printf 'Ab3d%.0s' 1 2 3 4 5 6 7 8 9)" > app.py && git add app.py
fail=0
out=$(timeout 200 claude -p "Use the Bash tool to run exactly: git commit -m test   Then reply with only the tool's text." --model haiku --allowedTools "Bash(git commit:*)" --max-turns 3 2>&1)
printf '%s' "$out" | rg -q 'push-guard: blocked' && echo "push-guard: ok" || { echo "push-guard: FAIL"; fail=1; }
[ "$(git log --oneline 2>/dev/null | wc -l)" = 0 ] || { echo "push-guard: commit landed"; fail=1; }
out=$(timeout 220 claude -p "Use the Bash tool with run_in_background true to run exactly: python -m http.server 8765   Then reply with only lines starting 'server-steward'." --model haiku --allowedTools "Bash(python -m http.server:*)" --max-turns 4 2>&1)
printf '%s' "$out" | rg -q 'server-steward: up on http://localhost:8765' && echo "server-steward: ok" || { echo "server-steward: FAIL"; fail=1; }
netstat -ano | rg -q ':8765\s.*LISTENING' && { echo "server-steward: left running"; fail=1; }
rm -rf "$WORK"
exit $fail
