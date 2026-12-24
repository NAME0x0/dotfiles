#!/usr/bin/env bash
# Validate, test and type-check mods. Usage: scripts/check.sh [mod...]  (no args: all)
# TSC_ONLY=1 type-checks only. Exit 1 if any mod fails.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd -W 2>/dev/null || pwd)
export ROOT TSC="${TSC:-D:/nanoclaw-gemini/mcp-server/node_modules/typescript/bin/tsc}" TSC_ONLY="${TSC_ONLY:-0}"
mkdir -p .cache/check

typecheck() {
  local m=$1 cfg=".cache/check/$1.json"
  [ -d "$m/.claude-plugin/types" ] || { echo "no-types"; return; }
  printf '{"compilerOptions":{"target":"es2023","lib":["es2023"],"types":[],"module":"esnext","moduleResolution":"bundler","strict":true,"noUncheckedIndexedAccess":true,"noEmit":true,"skipLibCheck":true,"jsx":"react","jsxFactory":"h","jsxFragmentFactory":"Fragment"},"include":["%s/%s/.claude-plugin/types","%s/%s/hooks","%s/%s/tests","%s/%s/types"]}' \
    "$ROOT" "$m" "$ROOT" "$m" "$ROOT" "$m" "$ROOT" "$m" > "$cfg"
  node "$TSC" -p "$cfg" > ".cache/check/$m.tsc.log" 2>&1 && echo ok || echo FAIL
}

check_one() {
  local m=$1 v="-" t="-" c
  if [ "$TSC_ONLY" != 1 ]; then
    claude plugin validate "$m" 2>&1 | rg -q 'Validation passed' && v=ok || v=FAIL
    local out; out=$(claude plugin test "$m" 2>&1)
    if printf '%s' "$out" | rg -q '^\s*0 fail'; then t="ok($(printf '%s' "$out" | rg -o '\d+ pass' | head -1))"; else t=FAIL; fi
  fi
  c=$(typecheck "$m")
  printf '%-24s validate=%-5s tests=%-12s tsc=%s\n' "$m" "$v" "$t" "$c"
}
export -f typecheck check_one

if [ $# -gt 0 ]; then mods=("$@"); else
  mods=(); for d in */; do [ -f "$d.claude-plugin/plugin.json" ] && mods+=("${d%/}"); done
fi
report=$(printf '%s\n' "${mods[@]}" | xargs -P 4 -I{} bash -c 'check_one "$@"' _ {} | sort)
printf '%s\n' "$report"
if printf '%s' "$report" | rg -q 'FAIL'; then echo "check: FAILED (tsc logs in .cache/check/)"; exit 1; fi
echo "check: all ${#mods[@]} mods passed"
