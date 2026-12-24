// LIQUID intro: the start-up show of cmd.exe in Windows Terminal (started by autorun.cmd, cmd's AutoRun hook).
// A red dot grows into a Clifford torus turning in 4D, drawn as a dot matrix. winfetch's facts sit beside it. Then the
// text goes, the torus breaks into dots, and the black canvas dissolves into the LIQUID water (the WT shader) behind it.
//
//   node intro.mjs            play (in an interactive console)
//   node intro.mjs --demo     play anywhere (COLUMNS / LINES give the size when the output is not a console)
//   node intro.mjs --fast     with --demo: no waiting, 30 frames a simulated second (for checks)
//   node intro.mjs --refresh  run winfetch and store its output for the next show, then exit
//
// Any key skips to the prompt. LIQUID_INTRO=off turns it off.
//
// winfetch takes about 5 s here, so the show uses the output stored by the last show (refreshed in the background
// when older than 10 minutes) and fills in uptime, memory and disk C: live. With no stored output it runs winfetch now.
//
// The canvas is painted with an explicit background colour, so the shader treats it as a fill and draws no water on
// it; the water shows where the paint is taken off. No colour here has all three channels on the 17-step grid, so the
// shader never reads a cell as Claude Code's signal.

import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const CACHE_DIR = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'liquid-intro')
const CACHE = path.join(CACHE_DIR, 'winfetch.txt')
const args = new Set(process.argv.slice(2))

// ---------------------------------------------------------------------------------------------------- winfetch

function runWinfetch(cb) {
  const argv = ['-NoProfile', '-NonInteractive', '-Command', 'winfetch -noimage -stripansi']
  if (!cb) {
    const r = spawnSync('pwsh', argv, { encoding: 'utf8', windowsHide: true, timeout: 30000 })
    return r.status === 0 ? r.stdout : ''
  }
  let out = ''
  const p = spawn('pwsh', argv, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  p.stdout.on('data', (d) => (out += d))
  p.on('close', (code) => cb(code === 0 ? out : ''))
  p.on('error', () => cb(''))
}

function store(text) {
  if (!text.trim()) return
  fs.mkdirSync(CACHE_DIR, { recursive: true })
  fs.writeFileSync(CACHE + '.tmp', text)
  fs.renameSync(CACHE + '.tmp', CACHE)
}

function refreshLater() {
  try {
    if (Date.now() - fs.statSync(CACHE).mtimeMs < 10 * 60 * 1000) return
  } catch {}
  spawn(process.execPath, [SELF, '--refresh'], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
}

if (args.has('--refresh')) {
  store(runWinfetch())
  process.exit(0)
}

const GIB = 1024 ** 3
const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`

// winfetch's text as [key, value] rows; the first row is [title, '']. Uptime, memory and disk C: are made live.
function parseFacts(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim() && !/^-+$/.test(l.trim()))
  if (!lines.length) return null
  const rows = [[lines[0].trim(), '']]
  for (const l of lines.slice(1)) {
    const m = l.match(/^\s*(.+?):\s+(.*)$/) // "Disk (C:): 365 GiB": the key ends at the first ": "
    if (m) rows.push([m[1].trim(), m[2].trim()])
  }
  const up = os.uptime()
  const d = Math.floor(up / 86400), h = Math.floor((up % 86400) / 3600), mi = Math.floor((up % 3600) / 60)
  const live = {
    Uptime: [d && plural(d, 'day'), h && plural(h, 'hour'), plural(mi, 'minute')].filter(Boolean).join(' '),
    Memory: (() => {
      const tot = os.totalmem(), used = tot - os.freemem()
      return `${(used / GIB).toFixed(2)} GiB / ${(tot / GIB).toFixed(2)} GiB (${Math.round((used / tot) * 100)}%)`
    })(),
    Terminal: process.env.WT_SESSION ? 'Windows Terminal' : undefined,
    Shell: 'Command Prompt',
  }
  try {
    const s = fs.statfsSync('C:\\')
    const tot = s.blocks * s.bsize, used = tot - s.bfree * s.bsize
    live['Disk (C:)'] = `${Math.floor(used / GIB)} GiB / ${Math.floor(tot / GIB)} GiB (${Math.round((used / tot) * 100)}%)`
  } catch {}
  for (const r of rows) if (live[r[0]] !== undefined) r[1] = live[r[0]]
  // winfetch ran in the background, so its Terminal row is wrong; without WT_SESSION the right one is not known.
  return rows.filter((r) => r[0] !== 'Terminal' || live.Terminal !== undefined)
}

// ---------------------------------------------------------------------------------------------------- guards

const demo = args.has('--demo')
const fast = demo && args.has('--fast')
// No WT_SESSION test: a cmd.exe opened from Start or Win+R is handed to WT without it. Other terminals that mark
// themselves (VS Code, JetBrains) are skipped.
const otherTerminal = process.env.TERM_PROGRAM || process.env.TERMINAL_EMULATOR
if (!demo && (process.env.LIQUID_INTRO === 'off' || otherTerminal || !process.stdout.isTTY || !process.stdin.isTTY)) {
  process.exit(0)
}

// ---------------------------------------------------------------------------------------------------- liquid-pulse

// Tells liquid-pulse (the watcher that moves the water while a command or an agent works: mods repo,
// liquid/terminal/pulse) about this tab. This process's parent is the tab's cmd.exe. Starts the watcher when no one
// answers the pipe; a second watcher started in a race exits on its own.
const PULSE = path.join(os.homedir(), '.claude', 'mods', 'liquid', 'terminal', 'pulse', 'liquid-pulse.exe')
const PULSE_PIPE = `\\\\.\\pipe\\liquid-pulse-${os.userInfo().username}`
const registered = demo || !fs.existsSync(PULSE) ? Promise.resolve() : new Promise((done) => {
  let tries = 0
  const attempt = () => {
    const s = net.connect(PULSE_PIPE)
    s.on('connect', () => s.end(`tab ${process.ppid}\n`, () => done()))
    s.on('error', () => {
      if (tries === 0) {
        try { spawn(PULSE, [], { detached: true, stdio: 'ignore', windowsHide: true }).unref() } catch {}
      }
      if (++tries > 10) return done()
      setTimeout(attempt, 100)
    })
  }
  attempt()
})

// ---------------------------------------------------------------------------------------------------- palette

const rgb = (r, g, b) => (r << 16) | (g << 8) | b
const mix = (a, b, k) => rgb(
  Math.round(((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * k)),
  Math.round(((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * k)),
  Math.round((a & 255) + (((b & 255) - (a & 255)) * k)),
)
const GROUND = rgb(10, 10, 11) // the scheme background, painted explicitly
const RED = rgb(215, 25, 33) // #D71921
const INK = rgb(217, 217, 219)
const MUTE = rgb(98, 98, 100)
const FAINT = rgb(48, 48, 50)
// Dot sizes and greys, faint to bright. The skin uses 1-4, the rings 3-6.
const DOTS = [
  null,
  ['·', rgb(58, 58, 60)],
  ['·', rgb(100, 100, 102)],
  ['•', rgb(130, 130, 132)],
  ['•', rgb(175, 175, 177)],
  ['●', rgb(215, 215, 216)],
  ['●', rgb(240, 240, 241)],
]

// ---------------------------------------------------------------------------------------------------- screen

// A cell is about twice as tall as it is wide (Geist Mono), so 1 row = ASPECT columns on screen.
const ASPECT = 2.05

let COLS, ROWS, N, ch, fg, bg, pch, pfg, pbg, ZB, LV, LR, LB
let wide, CXc, CY, RAD, SCALE, IX

// Sizes everything to the console. Again on a resize: the next flush repaints every cell.
function layout() {
  COLS = process.stdout.columns || +process.env.COLUMNS || 120
  ROWS = process.stdout.rows || +process.env.LINES || 36
  N = COLS * ROWS
  ch = new Array(N).fill(' ')
  fg = new Int32Array(N).fill(-1)
  bg = new Int32Array(N).fill(GROUND)
  pch = new Array(N).fill(null)
  pfg = new Int32Array(N).fill(-2)
  pbg = new Int32Array(N).fill(-2)
  ZB = new Float64Array(N)
  LV = new Uint8Array(N) // dot level 0..6 per cell
  LR = new Uint8Array(N) // 1 where the red meridian won the cell
  LB = new Float32Array(N) // brightness 0..1
  // The torus reaches about 1.1 RAD from its centre (RAD in rows; a row is ASPECT columns wide). Wide: torus left,
  // facts right, the torus no wider than leaves FACTS_W columns. Narrow: a small torus over the facts.
  const FACTS_W = 58
  wide = COLS >= 96
  if (wide) {
    RAD = Math.min(ROWS * 0.42, (COLS * 0.27) / ASPECT, (COLS - FACTS_W - 11) / (2.2 * ASPECT))
    const half = Math.ceil(RAD * 1.1 * ASPECT)
    const margin = Math.max(3, Math.round((COLS - 2 * half - 5 - FACTS_W) * 0.4))
    CXc = margin + half // torus centre: column, row
    CY = Math.round(ROWS * 0.5) - 1
    IX = CXc + half + 5 // facts column
  } else {
    RAD = Math.max(3, Math.min((COLS * 0.4) / ASPECT, (ROWS - 21) / 2.2))
    CXc = Math.round(COLS / 2)
    CY = Math.round(3 + RAD * 1.1)
    IX = Math.max(3, Math.round(COLS / 2 - 26))
  }
  SCALE = RAD / 1.75
}

const out = (s) => process.stdout.write(s)

function set(i, g, color) {
  ch[i] = g
  fg[i] = color
}

// Writes the cells that changed since the last flush.
function flush() {
  let s = ''
  let curFg = -3, curBg = -3, at = -1
  for (let i = 0; i < N; i++) {
    if (ch[i] === ' ') fg[i] = -1
    if (ch[i] === pch[i] && fg[i] === pfg[i] && bg[i] === pbg[i]) continue
    if (at !== i) s += `\x1b[${((i / COLS) | 0) + 1};${(i % COLS) + 1}H`
    if (bg[i] !== curBg) {
      s += bg[i] < 0 ? '\x1b[49m' : `\x1b[48;2;${(bg[i] >> 16) & 255};${(bg[i] >> 8) & 255};${bg[i] & 255}m`
      curBg = bg[i]
    }
    if (ch[i] !== ' ' && fg[i] !== curFg) {
      s += `\x1b[38;2;${(fg[i] >> 16) & 255};${(fg[i] >> 8) & 255};${fg[i] & 255}m`
      curFg = fg[i]
    }
    s += ch[i]
    at = i % COLS === COLS - 1 ? -1 : i + 1
    pch[i] = ch[i]
    pfg[i] = fg[i]
    pbg[i] = bg[i]
  }
  if (s) out(s)
}

const hash = (n) => {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453
  return x - Math.floor(x)
}

// ---------------------------------------------------------------------------------------------------- the torus

// A flat torus in 4D: (A cos u, A sin u, B cos v, B sin v), the product of two circles. Projected 4D -> 3D (perspective
// along w, eye at D4), the view turned, then 3D -> 2D. B < A keeps the tube thinner than the hole, so it reads as a
// ring from every angle (equal radii, the Clifford torus, closes the hole). Every cell it covers gets a dot, sized and
// greyed by the light; 16 meridians and 8 parallels show brighter, one meridian red.
const U = 256, V = 128
const A = 1.0, B = 0.5, D4 = 1.8, D3 = 7.0, TILT = 0.6
const RING_U = U / 16, RING_V = V / 8
const cu = Float64Array.from({ length: U }, (_, i) => A * Math.cos((2 * Math.PI * i) / U))
const su = Float64Array.from({ length: U }, (_, i) => A * Math.sin((2 * Math.PI * i) / U))
const cv = Float64Array.from({ length: V }, (_, j) => B * Math.cos((2 * Math.PI * j) / V))
const sv = Float64Array.from({ length: V }, (_, j) => B * Math.sin((2 * Math.PI * j) / V))
const PX = new Float64Array(U * V), PY = new Float64Array(U * V), PZ = new Float64Array(U * V)
const L = (() => { const v = [-0.45, 0.62, 0.64], n = Math.hypot(...v); return v.map((x) => x / n) })()

// XY and ZW turn the torus onto itself: through the 4D projection its meridians sweep round and its parallels roll
// round the tube, swelling on the side nearer the 4D eye. A small XW sway bends the ring itself; a small wobble of the
// view (never edge-on) shows the depth.
const angles = (t) => ({ xy: 0.5 * t, zw: 0.75 * t, xw: 0.3 * Math.sin(0.42 * t), spin: 0.25 * Math.sin(0.5 * t) })

function drawTorus(t, grow) {
  const { xy, zw, xw, spin } = angles(t)
  const cxy = Math.cos(xy), sxy = Math.sin(xy), czw = Math.cos(zw), szw = Math.sin(zw), cxw = Math.cos(xw), sxw = Math.sin(xw)
  const cs = Math.cos(spin), ss = Math.sin(spin), ct = Math.cos(TILT), st = Math.sin(TILT)
  for (let i = 0; i < U; i++) {
    for (let j = 0; j < V; j++) {
      const x0 = cu[i], y0 = su[i], z0 = cv[j], w0 = sv[j]
      const x1 = x0 * cxy - y0 * sxy, y1 = x0 * sxy + y0 * cxy
      const z1 = z0 * czw - w0 * szw, w1 = z0 * szw + w0 * czw
      const x2 = x1 * cxw - w1 * sxw, w2 = x1 * sxw + w1 * cxw
      const k = D4 / (D4 - w2)
      const X = x2 * k, Y = y1 * k, Z = z1 * k
      const X1 = X * cs + Z * ss, Z1 = -X * ss + Z * cs
      const n = i * V + j
      PX[n] = X1
      PY[n] = Y * ct - Z1 * st
      PZ[n] = Y * st + Z1 * ct
    }
  }
  ZB.fill(-Infinity)
  LV.fill(0)
  LR.fill(0)
  for (let i = 0; i < U; i++) {
    for (let j = 0; j < V; j++) {
      const n = i * V + j
      const f = (D3 / (D3 - PZ[n])) * SCALE * grow
      const col = Math.round(CXc + PX[n] * f * ASPECT)
      const row = Math.round(CY - PY[n] * f)
      if (col < 0 || col >= COLS || row < 0 || row >= ROWS) continue
      const cell = row * COLS + col
      const ring = i % RING_U === 0 || j % RING_V === 0
      const z = PZ[n] + (ring ? 0.06 : 0) // a ring beats the skin on its own patch
      if (z <= ZB[cell]) continue
      ZB[cell] = z
      // Normal from the neighbours on the (u, v) grid; lit from both sides (the projection turns it inside out).
      const ia = ((i + 1) % U) * V + j, ib = ((i + U - 1) % U) * V + j
      const ja = i * V + ((j + 1) % V), jb = i * V + ((j + V - 1) % V)
      const ux = PX[ia] - PX[ib], uy = PY[ia] - PY[ib], uz = PZ[ia] - PZ[ib]
      const vx = PX[ja] - PX[jb], vy = PY[ja] - PY[jb], vz = PZ[ja] - PZ[jb]
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      const lam = Math.abs((nx * L[0] + ny * L[1] + nz * L[2]) / (Math.hypot(nx, ny, nz) || 1))
      const depth = Math.min(1, Math.max(0, (PZ[n] + 1.8) / 3.6))
      const br = 0.06 + 0.94 * lam * (0.5 + 0.5 * depth)
      LB[cell] = br
      LV[cell] = ring ? Math.min(6, 3 + Math.floor(br * 4)) : Math.min(4, 1 + Math.floor(br * 4))
      LR[cell] = i === 0 ? 1 : 0
    }
  }
}

// Puts the dots on screen. fade: 0..1, the torus rising out of the dark while the red seed dot sinks into it (no
// red-to-white blend: that reads pink).
function paintTorus(fade) {
  for (let cell = 0; cell < N; cell++) {
    const lv = LV[cell]
    if (!lv) continue
    const [g, grey] = DOTS[lv]
    const color = LR[cell] ? mix(GROUND, RED, 0.4 + 0.6 * LB[cell]) : grey
    set(cell, g, fade < 1 ? mix(GROUND, color, fade) : color)
  }
  if (fade < 0.6) set(CY * COLS + CXc, '●', mix(GROUND, RED, 1 - fade / 0.6))
}

// ---------------------------------------------------------------------------------------------------- text

const TYPE = 0.011 // s per typed character
let tOut = Infinity // the text starts to break up

// Types str at row, col from time start; from tOut each character turns into a faint dot, then goes.
function put(t, row, col, str, color, start = -1) {
  if (row < 0 || row >= ROWS) return
  const cs = [...str]
  const shown = start < 0 ? cs.length : Math.max(0, Math.min(cs.length, Math.floor((t - start) / TYPE)))
  for (let k = 0; k < shown; k++) {
    const c = col + k
    if (c < 0 || c >= COLS || cs[k] === ' ') continue
    let g = cs[k], color2 = color
    if (t >= tOut) {
      const kill = tOut + hash(row * 977 + c) * 0.3
      if (t > kill + 0.12) continue
      if (t > kill) { g = '·'; color2 = FAINT }
    }
    set(row * COLS + c, g, color2)
  }
  if (start >= 0 && shown < cs.length && t >= start && t < tOut && col + shown < COLS) set(row * COLS + col + shown, '·', RED)
}

const deg = (r) => String(Math.round((((r * 180) / Math.PI) % 360 + 360) % 360)).padStart(3, '0') + '°'

let facts = null // [[key, value]...], first row the title
let factsAt = Infinity // when the facts start to type
let tFreeze = Infinity // the torus stops turning and breaks up

function paintText(t) {
  const L0 = 1.45 // labels type in
  // Corner marks and labels, Off-White style: quoted captions, a live readout.
  if (t >= L0) {
    for (const [r, c] of [[0, 1], [0, COLS - 2], [ROWS - 1, 1], [ROWS - 1, COLS - 3]]) put(t, r, c, '+', MUTE)
    put(t, 1, 4, '"LIQUID"', INK, L0)
    const tr = '"4D TORUS"'
    put(t, 1, COLS - 4 - tr.length, tr, MUTE, L0 + 0.05)
    const { xy, zw, xw } = angles(Math.min(t, tFreeze))
    put(t, ROWS - 2, 4, `XY ${deg(xy)}  ZW ${deg(zw)}  XW ${deg(xw)}`, MUTE)
    const state = t >= tOut ? '"READY"' : facts ? '"STARTING UP"' : '"RUNNING WINFETCH"'
    const sc = COLS - 4 - state.length
    put(t, ROWS - 2, sc, state, MUTE)
    if (Math.floor(t * 2) % 2 === 0) put(t, ROWS - 2, sc - 2, '●', RED)
    // Caption under the torus (wide only: narrow, the facts sit there).
    if (wide) {
      const capRow = Math.min(ROWS - 5, Math.round(CY + RAD * 1.1) + 1)
      const cap = '"TORUS"', sub = 'S¹ × S¹ IN R⁴'
      put(t, capRow, CXc - (cap.length >> 1), cap, INK, L0 + 0.15)
      put(t, capRow + 1, CXc - (sub.length >> 1), sub, MUTE, L0 + 0.25)
    }
  }
  // winfetch's facts.
  if (facts && t >= factsAt) {
    const title = facts[0][0]
    const rows = facts.slice(1)
    const kw = Math.max(...rows.map((r) => r[0].length)) + 4
    const top = wide ? Math.max(3, Math.round(CY - (rows.length + 3) / 2)) : Math.round(CY + RAD * 1.1) + 4
    put(t, top - 2, IX, '"WINFETCH"', MUTE, factsAt)
    put(t, top, IX, '●', RED)
    put(t, top, IX + 2, title.toUpperCase(), INK, factsAt)
    put(t, top + 1, IX, '─'.repeat(Math.max(0, Math.min(title.length + 2, COLS - IX - 2))), FAINT, factsAt + 0.05)
    rows.forEach(([k, v], n) => {
      const row = top + 3 + n
      if (row >= ROWS - 3) return
      const s = factsAt + 0.12 + n * 0.045
      put(t, row, IX, `"${k.toUpperCase()}"`, MUTE, s)
      put(t, row, IX + kw, v.slice(0, Math.max(0, COLS - IX - kw - 2)), INK, s + 0.04)
    })
  }
}

// ---------------------------------------------------------------------------------------------------- the end

let parts = null
let reveal = null // per cell: when its paint comes off

function startBreakup(t) {
  parts = []
  for (let cell = 0; cell < N; cell++) {
    if (!LV[cell]) continue
    const x = cell % COLS, y = (cell / COLS) | 0
    const dx = (x - CXc) / ASPECT, dy = y - CY // in rows
    const dl = Math.hypot(dx, dy) || 1
    const ang = Math.atan2(dy, dx) + (hash(cell) - 0.5) * 0.9
    parts.push({
      x, y, lv: LV[cell], red: LR[cell], br: LB[cell],
      dx: Math.cos(ang), dy: Math.sin(ang),
      speed: 4 + hash(cell + 0.5) * 11, // rows a second at the end of its life
      delay: hash(cell + 0.25) * 0.25 + (dl / RAD) * 0.18,
      life: 0.65 + hash(cell + 0.75) * 0.7,
    })
  }
  const far = Math.hypot(Math.max(CXc, COLS - CXc) / ASPECT, Math.max(CY, ROWS - CY)) || 1
  reveal = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const r = (i / COLS) | 0, c = i % COLS
    reveal[i] = t + 0.08 + (Math.hypot((c - CXc) / ASPECT, r - CY) / far) * 1.15 + hash(i + 0.33) * 0.2
  }
}

function paintBreakup(t) {
  for (let i = 0; i < N; i++) if (bg[i] >= 0 && t >= reveal[i]) bg[i] = -1
  let alive = 0
  for (const p of parts) {
    const tau = t - tFreeze - p.delay
    let x = p.x, y = p.y, lv = p.lv, q = 0
    if (tau > 0) {
      q = tau / p.life
      if (q >= 1) continue
      const s = p.speed * p.life * q * q * 0.5 // speeds up as it goes (ease in, to leave)
      x += p.dx * s * ASPECT
      y += p.dy * s
      lv = Math.ceil(p.lv * (1 - q))
    }
    alive++
    if (!lv) continue
    const xi = Math.round(x), yi = Math.round(y)
    if (xi < 0 || xi >= COLS || yi < 0 || yi >= ROWS) continue
    const [g, grey] = DOTS[lv]
    const base = p.red ? mix(GROUND, RED, 0.4 + 0.6 * p.br) : grey
    set(yi * COLS + xi, g, mix(base, MUTE, q * 0.6))
  }
  return alive
}

// ---------------------------------------------------------------------------------------------------- run

const T_DOT = 0.45 // the red dot alone
const T_GROW = 1.5 // the dot grows into the torus
const HOLD = 2.6 // facts on screen before the end
const WAIT_MAX = 12 // longest wait for a first winfetch run
// The console starts at a default size and gets the window's a moment later (seen: 120x30 -> 186x49 at 0.09 s in a new
// WT window, 181x47 -> 186x49 at 0.17 s for a cmd.exe from Win+R). The first frame waits for the resizes to stop.
const SETTLE_MS = fast ? 0 : 120, SETTLE_MORE_MS = 100, SETTLE_MAX_MS = 600

let rawIn = false
let skipped = false
let ended = false
let started = false
let why = 'done' // why the show ended, for the log

// A short log of the last show (size, resizes, input, why it ended): %LOCALAPPDATA%\liquid-intro\last.log.
const log = []
const note = (msg) => log.push(`${(performance.now() / 1000).toFixed(3)} ${msg}`)
const size = () => `${process.stdout.columns}x${process.stdout.rows}`
note(`load ${size()} wt=${process.env.WT_SESSION ? 1 : 0}`)
function writeLog() {
  if (demo) return
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true })
    fs.writeFileSync(path.join(CACHE_DIR, 'last.log'), log.join('\n') + '\n')
  } catch {}
}

function finish() {
  if (ended) return
  ended = true
  note(`end ${why} ${size()}`)
  writeLog()
  out('\x1b[0m\x1b[2J\x1b[3J\x1b[H\x1b[?25h')
  if (rawIn) {
    try { process.stdin.setRawMode(false) } catch {}
    process.stdin.pause()
  }
  if (!demo) refreshLater()
  registered.then(() => process.stdout.write('', () => process.exit(0)))
}

const cached = (() => { try { return fs.readFileSync(CACHE, 'utf8') } catch { return '' } })()
if (cached) {
  facts = parseFacts(cached)
  factsAt = 1.9
} else if (!fast) {
  runWinfetch((text) => {
    store(text)
    facts = parseFacts(text)
    factsAt = Math.max(1.9, now())
  })
}

if (process.stdin.isTTY && !fast) {
  process.stdin.setRawMode(true)
  rawIn = true
  process.stdin.resume()
  // Any key skips. Focus reports (ESC [ I, ESC [ O) are not keys, nor is input in the first 0.3 s (whatever the
  // terminal sends while it takes over the console).
  process.stdin.on('data', (d) => {
    note(`input ${d.toString('hex').slice(0, 48)}`)
    if (/^(\x1b\[[IO])+$/.test(d.toString('latin1')) || !started || now() < 0.3) return
    why = 'key'
    skipped = true
  })
}
// A resize lays the show out again (WT's hand-over resizes once at the start); during the break-up it ends it.
process.stdout.on('resize', () => {
  note(`resize ${size()}`)
  if (!started) {
    if (performance.now() < SETTLE_MAX_MS) {
      clearTimeout(beginTimer)
      beginTimer = setTimeout(begin, SETTLE_MORE_MS)
    }
    return
  }
  if (parts) {
    why = 'resize'
    skipped = true
  } else layout()
})
process.on('SIGINT', () => {
  why = 'sigint'
  skipped = true
})

let start = 0
let frameNo = 0
const now = () => (fast ? frameNo / 30 : started ? (performance.now() - start) / 1000 : 0)

function frame() {
  const t = now()
  if (skipped) return finish()
  // When the text goes: after the hold, or without facts after the longest wait.
  if (tOut === Infinity) {
    if (facts && factsAt < Infinity) tOut = Math.max(T_DOT + T_GROW, factsAt) + 0.12 + facts.length * 0.045 + HOLD
    else if (t > WAIT_MAX || (fast && !facts)) tOut = Math.max(t, T_DOT + T_GROW + HOLD)
  }
  ch.fill(' ')
  if (t < tOut + 0.3) {
    if (t < T_DOT) {
      // The red dot breathes in.
      const g = t < 0.1 ? '' : t < 0.2 ? '·' : t < 0.3 ? '•' : '●'
      if (g) set(CY * COLS + CXc, g, RED)
    } else {
      const p = Math.min(1, (t - T_DOT) / T_GROW)
      const grow = 1 - Math.pow(1 - p, 4) // ease out: quick out of the dot, slow to its size
      drawTorus(t, Math.max(0.02, grow))
      paintTorus(Math.min(1, p * 1.6))
    }
  } else {
    if (!parts) {
      tFreeze = tOut + 0.3
      drawTorus(tFreeze, 1)
      startBreakup(t)
    }
    const alive = paintBreakup(t)
    if (!alive && t > tFreeze + 1.6) {
      ch.fill(' ')
      bg.fill(-1)
      flush()
      return finish()
    }
  }
  paintText(t)
  flush()
  if (process.env.INTRO_MARK) out(`\x1b]0;F${frameNo}\x07`) // frame marks for offline checks
  frameNo++
  if (fast) setImmediate(frame)
  else setTimeout(frame, Math.max(1, 33 - ((performance.now() - start) % 33)))
}

function begin() {
  layout()
  note(`begin ${COLS}x${ROWS}`)
  if (!demo && (COLS < 60 || ROWS < 20)) {
    note('end too-small')
    writeLog()
    if (rawIn) { try { process.stdin.setRawMode(false) } catch {} process.stdin.pause() }
    return registered.then(() => process.exit(0))
  }
  started = true
  start = performance.now()
  out('\x1b[?25l\x1b[0m')
  frame()
}
let beginTimer = setTimeout(begin, SETTLE_MS)
