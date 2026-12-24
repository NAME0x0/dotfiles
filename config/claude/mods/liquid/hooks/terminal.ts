// The mod's terminal side (design section 6): it eases the session's state and hands it to the WT shader, which has
// no memory, in four Underlay cells. Only in WT's Command Prompt profile or a console with no terminal marker (a Win+R
// or Explorer cmd that WT took over); anywhere else it draws nothing and starts no timer.
//
// The shader reads no clock of its own, so WT draws a frame only when the terminal changes. The water moves by the
// mod's water clock: it runs while work runs (a turn or a helper), glides to a stop after, and stays put at rest.
import type { EngineInterface, Timer } from 'claude-code'

import { CLOCK_STEPS, CLOCK_STEPS_PER_S, LIQUID_PROFILE, RING_LIFE_MS, RING_SLOTS, WATER_RATE, approach, cellsOf, encode } from './signal'
import type { Signal } from './signal'
import type { SceneValues } from './state'

export const SIGNAL_KEY = 'liquid-signal'
const SITE = 'site:underlay'
/** One tick, a frame at 60 a second. Time is counted in ticks, so a late timer slows the water and never skips. */
const TICK_MS = 16
/** A blit every second tick at most: about 30 a second, so WT draws about 30 frames a second while the water moves. A
 * ring blits every tick. */
const EASE_BLIT_TICKS = 2

type Terminal = {
  /** In the LIQUID profile with LIQUID on. */
  active: boolean
  target: { working: number; helpers: number }
  /** What the cells say now. */
  shown: Signal
  /** How long the ring has played; undefined when none plays. */
  ringAgeMs: number | undefined
  rings: number
  loop: Timer | undefined
  ticksSinceBlit: number
  /** The cells the surface has, from the last render or blit. */
  lastCells: string
}

/** The Raster row at the bottom-right spot: cells D, C and B, then cell A in the corner. */
function rowOf(s: Signal): number[] {
  const [a, b, c, d] = encode(s)
  return [d, c, b, a]
}

/** The water clock in steps, unwrapped to a fraction. It outlives a restart (a new session, /liquid off and on), so
 * the water does not jump back to the start. */
let waterClock = 0

function fresh(active: boolean): Terminal {
  const shown: Signal = { working: 0, helpers: 0, ringPhase: 0, ring: 0, clock: waterClock }
  return { active, target: { working: 0, helpers: 0 }, shown, ringAgeMs: undefined, rings: 0, loop: undefined, ticksSinceBlit: 0, lastCells: cellsOf(rowOf(shown)) }
}

let term = fresh(false)

/** The signal cells for the Underlay, or undefined when the mod draws none there. */
export function signalCells(): string | undefined {
  if (!term.active) return undefined
  term.lastCells = cellsOf(rowOf(term.shown))
  return term.lastCells
}

/** False until startTerminal runs in this copy of the module: a hooks reload loads it afresh, and session.start does
 * not run again, so the first Underlay render starts it instead. */
let started = false

/** True once, for the first caller, when the terminal side has not started in this copy of the module. */
export function claimStart(): boolean {
  if (started) return false
  started = true
  return true
}

/** At session start, on /liquid on or off, and after a reload: stops the loop and starts again from still water. */
export async function startTerminal($: EngineInterface, on: boolean): Promise<void> {
  started = true
  term.loop?.cancel()
  term = fresh(false)
  const profile = await $.env.get('WT_PROFILE_ID')
  const session = await $.env.get('WT_SESSION')
  const program = await $.env.get('TERM_PROGRAM')
  // WT's LIQUID tab, or a console with no terminal marker at all: Command Prompt opened from Windows and handed to WT
  // as the default terminal, where WT sets no variables (Task 7 gate). Another WT profile or a terminal that names
  // itself (VS Code) gets nothing.
  const here = profile === LIQUID_PROFILE || (profile === undefined && session === undefined && program === undefined)
  term = fresh(on && here)
}

/** New values from the hooks; a fired ring starts one in the next slot (the shader hashes it to a centre). */
export function followValues($: EngineInterface, next: SceneValues, ringFired: boolean): void {
  if (!term.active) return
  term.target = { working: next.working, helpers: next.helpers }
  if (ringFired) {
    term.rings = (term.rings + 1) % RING_SLOTS
    term.ringAgeMs = 0
    term.shown = { ...term.shown, ring: term.rings }
  }
  if (term.loop === undefined) term.loop = $.clock.every(TICK_MS, () => tick($))
}

function tick($: EngineInterface) {
  const working = approach(term.shown.working, term.target.working, TICK_MS)
  const helpers = approach(term.shown.helpers, term.target.helpers, TICK_MS)
  // The water moves while work runs (a turn, or a helper on its own), at the eased pace, so it starts and stops softly.
  const motion = Math.max(working, Math.min(1, helpers))
  waterClock = (waterClock + (TICK_MS / 1000) * CLOCK_STEPS_PER_S * WATER_RATE * motion) % CLOCK_STEPS
  let ringPhase = 0
  if (term.ringAgeMs !== undefined) {
    term.ringAgeMs += TICK_MS
    if (term.ringAgeMs >= RING_LIFE_MS) term.ringAgeMs = undefined
    else ringPhase = term.ringAgeMs / RING_LIFE_MS
  }
  term.shown = { ...term.shown, working, helpers, ringPhase, clock: waterClock }
  const ringPlays = term.ringAgeMs !== undefined
  const settled = !ringPlays && motion === 0 && working === term.target.working && helpers === term.target.helpers
  term.ticksSinceBlit++
  const cells = cellsOf(rowOf(term.shown))
  // The last change always goes out, so the shader never keeps a stale value once the loop stops.
  if (cells !== term.lastCells && (ringPlays || settled || term.ticksSinceBlit >= EASE_BLIT_TICKS)) {
    term.lastCells = cells
    term.ticksSinceBlit = 0
    // Refused while nothing is mounted (another layout, a dialog's first frame): the next render draws the cells.
    $.ui.blit({ requestId: SITE, key: SIGNAL_KEY, cells }).catch(() => undefined)
  }
  if (settled) {
    term.loop?.cancel()
    term.loop = undefined
  }
}
