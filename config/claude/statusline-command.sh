#!/usr/bin/env bash
# Claude Code status line (Git Bash on Windows), two rows:
#   1  user@host  dir  branch ↑↓ ✓/✗ │ model · effort · fast │ session extras │ cpu · ram · C:
#   2  context bar │ prompt cache │ 5h / 7d limits │ cost · time · lines │ mod state
#
# Speed: a fork costs ~100 ms here, so a render forks once (jq). Everything
# else uses builtins: git is cached 5 s per session, disk 60 s, CPU comes from
# /proc/stat deltas between renders and RAM from /proc/meminfo. No $(...): a
# command substitution forks too, so helpers return through REPLY.
#
# Mod state (~/.claude/mods/*) is read from ~/.claude/mods/.state/<session>/:
#   compactions  <n>                     (compaction-counter)
#   codex        <model> <effort> <runs> (fable-gate)
#   shots        <n>                     (temp-janitor: screenshots queued for cleanup)
#   limit-eta    <window> <minutes>      (limit-pilot: time to cap at the current burn rate)
#   servers      <port> <port> ...       (server-steward: dev servers this session started)
#   codex-health ok | down               (codex-pilot)
#   saved        <tokens>                (context-diet: estimated tokens kept out of context)
#   gpu          <util%> <usedMiB> <totalMiB> (train-guard, while a training run is watched)
#   audit        <with-risk> <audited>  (answer-auditor: substantial answers that ended with risk)

IFS= read -r -d '' input

R=$'\e[0m' BOLD=$'\e[1m' DIM=$'\e[2m'
RED=$'\e[91m' GRN=$'\e[92m' YEL=$'\e[93m' BLU=$'\e[94m' MAG=$'\e[95m' CYN=$'\e[96m' WHT=$'\e[97m' GRY=$'\e[90m'
SEP=" ${GRY}│${R} "
DOT="${GRY} · ${R}"

printf -v NOW '%(%s)T' -1

# ── Session data: one jq pass, fields joined by US (0x1f) so empty ones survive ──
IFS=$'\x1f' read -r SID MODEL EFFORT FAST DIR SNAME AGENT VIM STYLE PR_NUM PR_URL PR_STATE WT \
    CTX_PCT CTX_SIZE CTX_IN CACHE_WARM CACHE_EXP CACHE_HIT CACHE_MISS \
    RL5_PCT RL5_RESET RL7_PCT RL7_RESET COST DUR_MS ADDED REMOVED < <(jq -j '
    def s: if . == null then "" else tostring | gsub("\\p{Cc}"; " ") end;
    def n: if . == null then "" else (. + 0.5 | floor | tostring) end;
    [ (.session_id | s), (.model.display_name // .model.id | s), (.effort.level | s),
      (.fast_mode == true | tostring), (.workspace.current_dir // .cwd | s),
      (.session_name | s), (.agent.name | s), (.vim.mode | s), (.output_style.name | s),
      (.pr.number | s), (.pr.url | s), (.pr.review_state | s),
      (.worktree.name // .workspace.git_worktree | s),
      (.context_window.used_percentage | n), (.context_window.context_window_size | s),
      (.context_window.total_input_tokens | s),
      (if .prompt_cache.caching_observed then (.prompt_cache.warm | tostring) else "" end),
      (.prompt_cache.expires_at | s),
      (if .prompt_cache.hit_ratio == null then "" else (.prompt_cache.hit_ratio * 100 | n) end),
      (.prompt_cache.misses | s),
      (.rate_limits.five_hour.used_percentage | n), (.rate_limits.five_hour.resets_at | s),
      (.rate_limits.seven_day.used_percentage | n), (.rate_limits.seven_day.resets_at | s),
      (.cost.total_cost_usd | s), (.cost.total_duration_ms | s),
      (.cost.total_lines_added | s), (.cost.total_lines_removed | s)
    ] | join("\u001f")' <<<"$input" 2>/dev/null)

# ── Helpers (results in REPLY / C, never via a subshell) ───────────────────────
# C = green / yellow / red as value crosses warn / crit (higher is worse).
level() { if (( ${1:-0} >= $3 )); then C=$RED; elif (( ${1:-0} >= $2 )); then C=$YEL; else C=$GRN; fi; }

dur() {
    local s=${1:-0}
    if   (( s >= 86400 )); then REPLY="$((s / 86400))d$((s % 86400 / 3600))h"
    elif (( s >= 3600 ));  then REPLY="$((s / 3600))h$((s % 3600 / 60))m"
    elif (( s >= 60 ));    then REPLY="$((s / 60))m"
    else REPLY="${s}s"; fi
}

tokens() {
    local t=${1:-0}
    if   (( t >= 1000000 )); then REPLY="$((t / 1000000)).$((t % 1000000 / 100000))M"
    elif (( t >= 1000 ));    then REPLY="$((t / 1000))k"
    else REPLY=$t; fi
}

bar() {
    local p=${1:-0} i filled
    (( p > 100 )) && p=100
    filled=$(( (p + 5) / 10 ))
    REPLY=""
    for (( i = 0; i < 10; i++ )); do
        if (( i < filled )); then REPLY+="█"; else REPLY+="░"; fi
    done
}

# ── State dirs ─────────────────────────────────────────────────────────────────
STATE="$HOME/.claude/mods/.state"
SDIR="$STATE/${SID:-nosession}"
[[ -d $SDIR ]] || mkdir -p "$SDIR" 2>/dev/null

# Once a day, drop state of sessions untouched for a week (in the background).
[[ -r $STATE/.swept ]] && read -r SWEPT < "$STATE/.swept"
if (( NOW - ${SWEPT:-0} > 86400 )); then
    printf '%s\n' "$NOW" > "$STATE/.swept"
    find "$STATE" -mindepth 1 -maxdepth 1 -type d -mtime +7 -exec rm -rf {} + >/dev/null 2>&1 &
    find "$HOME/.claude/mods/.cache/context-diet" -type f -mtime +7 -delete >/dev/null 2>&1 &
    find "$HOME/.claude/mods/.cache/config-sentinel" -type f -mtime +14 -delete >/dev/null 2>&1 &
fi

# ── Directory ──────────────────────────────────────────────────────────────────
DIR=${DIR//\\//}
HOMEP=${USERPROFILE:-$HOME}
HOMEP=${HOMEP//\\//}
DISP=$DIR
[[ -n $DIR && ${DIR,,} == "${HOMEP,,}"* ]] && DISP="~${DIR:${#HOMEP}}"

# ── Git: one `status --porcelain=v2 --branch`, cached 5 s per session ──────────
G_TS=0 G_DIR="" G_BRANCH="" G_AHEAD=0 G_BEHIND=0 G_DIRTY=0
[[ -r $SDIR/git ]] && IFS=$'\x1f' read -r G_TS G_DIR G_BRANCH G_AHEAD G_BEHIND G_DIRTY < "$SDIR/git"
if [[ -n $DIR ]] && { [[ $G_DIR != "$DIR" ]] || (( NOW - G_TS > 5 )); }; then
    G_BRANCH="" G_AHEAD=0 G_BEHIND=0 G_DIRTY=0 G_OID=""
    while IFS= read -r line; do
        case $line in
            '# branch.oid '*)  G_OID=${line#'# branch.oid '} ;;
            '# branch.head '*) G_BRANCH=${line#'# branch.head '} ;;
            '# branch.ab '*)   ab=${line#'# branch.ab +'}; G_AHEAD=${ab%% *}; G_BEHIND=${ab##*-} ;;
            '#'*) ;;
            *) (( G_DIRTY++ )) ;;
        esac
    done < <(git --no-optional-locks -C "$DIR" status --porcelain=v2 --branch 2>/dev/null)
    [[ $G_BRANCH == '(detached)' ]] && G_BRANCH="@${G_OID:0:7}"
    printf '%s\x1f%s\x1f%s\x1f%s\x1f%s\x1f%s\n' \
        "$NOW" "$DIR" "$G_BRANCH" "$G_AHEAD" "$G_BEHIND" "$G_DIRTY" > "$SDIR/git"
fi

# ── System: CPU from /proc/stat deltas, RAM from /proc/meminfo, C: cached 60 s ─
read -r _ c_user c_nice c_sys c_idle _ < /proc/stat
c_total=$(( c_user + c_nice + c_sys + c_idle ))
p_total=0 p_idle=0
[[ -r $STATE/cpu ]] && read -r p_total p_idle < "$STATE/cpu"
printf '%s %s\n' "$c_total" "$c_idle" > "$STATE/cpu"
CPU=""
dt=$(( c_total - p_total )) di=$(( c_idle - p_idle ))
(( p_total > 0 && dt > 0 && di >= 0 )) && CPU=$(( (100 * (dt - di) + dt / 2) / dt ))

m_total=0 m_free=0
while read -r key val _; do
    case $key in
        MemTotal:) m_total=$val ;;
        MemFree:)  m_free=$val; break ;;
    esac
done < /proc/meminfo
RAM=""
(( m_total > 0 )) && RAM=$(( (100 * (m_total - m_free) + m_total / 2) / m_total ))

D_TS=0 D_FREE=""
[[ -r $STATE/disk ]] && read -r D_TS D_FREE < "$STATE/disk"
if (( NOW - D_TS > 60 )); then
    { read -r _; read -r _ _ _ D_FREE _; } < <(df -BG /c 2>/dev/null)
    D_FREE=${D_FREE%G}
    printf '%s %s\n' "$NOW" "$D_FREE" > "$STATE/disk"
fi

# ── Mod state ──────────────────────────────────────────────────────────────────
M_COMPACT=0 CX_MODEL="" CX_EFFORT="" CX_RUNS=0 M_SHOTS=0 ETA_WIN="" ETA_MIN="" M_SERVERS="" CX_HEALTH="" M_SAVED=0
[[ -r $SDIR/compactions ]]  && read -r M_COMPACT < "$SDIR/compactions"
[[ -r $SDIR/codex ]]        && read -r CX_MODEL CX_EFFORT CX_RUNS < "$SDIR/codex"
[[ -r $SDIR/shots ]]        && read -r M_SHOTS < "$SDIR/shots"
[[ -r $SDIR/limit-eta ]]    && read -r ETA_WIN ETA_MIN < "$SDIR/limit-eta"
[[ -r $SDIR/servers ]]      && read -r M_SERVERS < "$SDIR/servers"
[[ -r $SDIR/codex-health ]] && read -r CX_HEALTH < "$SDIR/codex-health"
[[ -r $SDIR/saved ]]        && read -r M_SAVED < "$SDIR/saved"
G_UTIL="" G_USED=0 G_TOTAL=0 A_RISK=0 A_ALL=0
[[ -r $SDIR/gpu ]]          && read -r G_UTIL G_USED G_TOTAL < "$SDIR/gpu"
[[ -r $SDIR/audit ]]        && read -r A_RISK A_ALL < "$SDIR/audit"

# ── Row 1: where, model, extras, system ────────────────────────────────────────
ROW1="${BOLD}${CYN}${USERNAME:-$USER}${GRY}@${GRN}${COMPUTERNAME:-$HOSTNAME}${R}  ${BOLD}${BLU}${DISP:-?}${R}"
if [[ -n $G_BRANCH ]]; then
    ROW1+="  ${MAG}${G_BRANCH}${R}"
    (( G_AHEAD > 0 ))  && ROW1+=" ${YEL}↑${G_AHEAD}${R}"
    (( G_BEHIND > 0 )) && ROW1+=" ${YEL}↓${G_BEHIND}${R}"
    if (( G_DIRTY > 0 )); then ROW1+=" ${RED}✗${G_DIRTY}${R}"; else ROW1+=" ${GRN}✓${R}"; fi
fi

ROW1+="${SEP}${BOLD}${YEL}${MODEL:-?}${R}"
case $EFFORT in
    low|minimal) ROW1+="${DOT}${GRY}${EFFORT}${R}" ;;
    medium)      ROW1+="${DOT}${WHT}${EFFORT}${R}" ;;
    high)        ROW1+="${DOT}${CYN}${EFFORT}${R}" ;;
    ?*)          ROW1+="${DOT}${MAG}${EFFORT}${R}" ;;
esac
[[ $FAST == true ]] && ROW1+="${DOT}${YEL}fast${R}"

EXTRA=""
[[ -n $SNAME ]] && { (( ${#SNAME} > 28 )) && SNAME="${SNAME:0:27}…"; EXTRA+="${DOT}${WHT}${SNAME}${R}"; }
[[ -n $AGENT ]] && EXTRA+="${DOT}${CYN}agent:${AGENT}${R}"
[[ -n $VIM ]]   && EXTRA+="${DOT}${BOLD}${VIM}${R}"
[[ -n $STYLE && $STYLE != default ]] && EXTRA+="${DOT}${GRY}style:${R}${STYLE}"
[[ -n $WT ]]    && EXTRA+="${DOT}${GRY}wt:${R}${WT}"
if [[ -n $PR_NUM ]]; then
    case $PR_STATE in approved) C=$GRN ;; changes_requested) C=$RED ;; *) C=$YEL ;; esac
    PR_TEXT="PR #${PR_NUM}"
    [[ -n $PR_URL ]] && PR_TEXT=$'\e]8;;'"${PR_URL}"$'\a'"${PR_TEXT}"$'\e]8;;\a'
    EXTRA+="${DOT}${C}${PR_TEXT}${R}"
fi
[[ -n $EXTRA ]] && ROW1+="${SEP}${EXTRA#"$DOT"}"

SYS=""
[[ -n $CPU ]] && { level "$CPU" 50 80; SYS+="${GRY}cpu ${C}${CPU}%${R}"; }
if [[ -n $RAM ]]; then
    level "$RAM" 75 90
    [[ -n $SYS ]] && SYS+=$DOT
    SYS+="${GRY}ram ${C}${RAM}%${R}"
fi
if [[ -n $D_FREE ]]; then
    if (( D_FREE < 10 )); then C=$RED; elif (( D_FREE < 25 )); then C=$YEL; else C=$GRN; fi
    [[ -n $SYS ]] && SYS+=$DOT
    SYS+="${GRY}C: ${C}${D_FREE}G${R}"
fi
# train-guard: GPU load while a training run is being watched.
if [[ -n $G_UTIL ]] && (( G_TOTAL > 0 )); then
    level "$(( G_USED * 100 / G_TOTAL ))" 80 95
    [[ -n $SYS ]] && SYS+=$DOT
    SYS+="${GRY}gpu ${WHT}${G_UTIL}% ${C}$(( G_USED / 1024 )).$(( G_USED % 1024 * 10 / 1024 ))/$(( G_TOTAL / 1024 ))G${R}"
fi
[[ -n $SYS ]] && ROW1+="${SEP}${SYS}"

# ── Row 2: context, cache, limits, spend, mods ─────────────────────────────────
if [[ -n $CTX_PCT ]]; then
    level "$CTX_PCT" 60 80
    bar "$CTX_PCT"
    ROW2="${GRY}ctx ${C}${REPLY} ${CTX_PCT}%${R}"
    if [[ -n $CTX_IN && -n $CTX_SIZE ]]; then
        tokens "$CTX_IN";   used=$REPLY
        tokens "$CTX_SIZE"; ROW2+=" ${GRY}${used}/${REPLY}${R}"
    fi
else
    ROW2="${GRY}ctx —${R}"
fi
if (( M_COMPACT > 0 )); then
    if (( M_COMPACT >= 4 )); then C=$RED; else C=$GRY; fi
    ROW2+=" ${C}⟳${M_COMPACT}${R}"
fi

if [[ $CACHE_WARM == true ]]; then
    left=$(( ${CACHE_EXP:-$NOW} - NOW )); (( left < 0 )) && left=0
    dur "$left"
    if (( left < 300 )); then C=$YEL; else C=$GRN; fi
    ROW2+="${SEP}${GRY}cache ${C}● ${REPLY}${R}"
elif [[ $CACHE_WARM == false ]]; then
    ROW2+="${SEP}${GRY}cache ${RED}○ cold${R}"
fi
if [[ -n $CACHE_WARM ]]; then
    [[ -n $CACHE_HIT ]] && ROW2+=" ${GRY}${CACHE_HIT}% hit${R}"
    (( ${CACHE_MISS:-0} > 0 )) && ROW2+=" ${YEL}${CACHE_MISS} miss${R}"
fi

LIM=""
if [[ -n $RL5_PCT ]]; then
    level "$RL5_PCT" 50 80
    LIM+="${GRY}5h ${C}${RL5_PCT}%${R}"
    [[ -n $RL5_RESET ]] && { dur $(( RL5_RESET - NOW )); LIM+=" ${GRY}↻${REPLY}${R}"; }
fi
if [[ -n $RL7_PCT ]]; then
    level "$RL7_PCT" 50 80
    [[ -n $LIM ]] && LIM+=$DOT
    LIM+="${GRY}7d ${C}${RL7_PCT}%${R}"
    (( RL7_PCT >= 70 )) && [[ -n $RL7_RESET ]] && { dur $(( RL7_RESET - NOW )); LIM+=" ${GRY}↻${REPLY}${R}"; }
fi
# limit-pilot's projection: minutes until a window caps at the current burn rate.
if [[ -n $ETA_MIN && -n $LIM ]]; then
    if (( ETA_MIN < 30 )); then C=$RED; elif (( ETA_MIN < 90 )); then C=$YEL; else C=$GRY; fi
    dur $(( ETA_MIN * 60 ))
    LIM+="${DOT}${C}${ETA_WIN} cap ~${REPLY}${R}"
fi
[[ -n $LIM ]] && ROW2+="${SEP}${LIM}"

SPEND=""
[[ -n $COST ]] && printf -v SPEND '%s$%.2f%s' "$WHT" "$COST" "$R"
if [[ -n $DUR_MS ]]; then
    dur $(( DUR_MS / 1000 ))
    [[ -n $SPEND ]] && SPEND+=$DOT
    SPEND+="${WHT}${REPLY}${R}"
fi
if (( ${ADDED:-0} + ${REMOVED:-0} > 0 )); then
    [[ -n $SPEND ]] && SPEND+=$DOT
    SPEND+="${GRN}+${ADDED:-0}${R} ${RED}-${REMOVED:-0}${R}"
fi
[[ -n $SPEND ]] && ROW2+="${SEP}${SPEND}"

MODS=""
if [[ -n $M_SERVERS ]]; then
    MODS+="${GRY}srv${CYN}"
    for p in $M_SERVERS; do MODS+=" :$p"; done
    MODS+=$R
fi
if [[ $CX_HEALTH == down ]]; then
    [[ -n $MODS ]] && MODS+=$DOT
    MODS+="${RED}codex ✗${R}"
elif (( CX_RUNS > 0 )); then
    [[ -n $MODS ]] && MODS+=$DOT
    MODS+="${GRY}codex ${CYN}${CX_MODEL}/${CX_EFFORT}${GRY}×${CX_RUNS}${R}"
fi
if (( M_SHOTS > 0 )); then
    [[ -n $MODS ]] && MODS+=$DOT
    MODS+="${GRY}cleanup ${WHT}${M_SHOTS}${R}"
fi
# answer-auditor: share of substantial answers that ended with a risk paragraph.
if (( A_ALL >= 3 )); then
    [[ -n $MODS ]] && MODS+=$DOT
    if (( A_RISK * 100 / A_ALL >= 80 )); then C=$GRN; else C=$YEL; fi
    MODS+="${GRY}risk ${C}${A_RISK}/${A_ALL}${R}"
fi
if (( M_SAVED >= 1000 )); then
    [[ -n $MODS ]] && MODS+=$DOT
    tokens "$M_SAVED"
    MODS+="${GRY}saved ${GRN}${REPLY}${R}"
fi
[[ -n $MODS ]] && ROW2+="${SEP}${MODS}"

printf '%s\n%s\n' "$ROW1" "$ROW2"
