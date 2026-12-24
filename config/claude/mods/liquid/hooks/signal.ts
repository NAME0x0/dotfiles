// The signal: four Underlay cells whose background colours carry the mod's state to the WT shader, which has no
// memory and no other input (design section 6). The shader reads them, then paints water over them.
//
// Claude Code draws Raster colours at 4 bits a channel (Task 7 gate: B40CA0 showed as BB1199), so each channel
// carries one nibble n, sent as n x 17, which that rounding keeps exactly. Four cells give 12 nibbles:
//   cell A: CHECK_A, working (0 to 15), helpers (0 to 15 for 0 to 3)
//   cell B: CHECK_B, then one byte: ring phase (5 bits, 0 = no ring) and ring slot (3 bits)
//   cell C: CHECK_C, then the water clock's high byte
//   cell D: CHECK_D, then the water clock's low byte
// The shader turns the slot into one of RING_SLOTS hashed centres in the right 40% of the window. It reads no clock of
// its own (WT would then draw every display frame): the water moves only as the mod's clock moves.

/** WT's Command Prompt profile, which the fragment updates (terminal/fragment.template.json). WT sets
 * WT_PROFILE_ID in each tab it starts; it drops a fragment's `environment`, so this is how the mod knows its tab. */
export const LIQUID_PROFILE = '{0caa0dad-35be-5f56-a8ff-afceeeaa6101}'

/** The Underlay corner the signal sits in (Task 4: the bottom corners survive scrolling, the top ones do not).
 * Cell A is the corner cell, then B, C and D to its left; a Raster row runs left to right, so it is [D, C, B, A]. */
export const SPOT = 'bottom-right'
export const SIGNAL_CELLS = 4
/** Cell A's red nibble. */
export const CHECK_A = 0xa
/** Cell B's red nibble. */
export const CHECK_B = 0x5
/** Cell C's red nibble. */
export const CHECK_C = 0xc
/** Cell D's red nibble. */
export const CHECK_D = 0x3
/** Ring centres the shader knows; the mod sends which one. */
export const RING_SLOTS = 8
/** A ring grows from phase 0 to 1 in this time; the Desktop gap between rings is 700 ms too. */
export const RING_LIFE_MS = 700
/** The time constant of the working and helpers easing: 95% in 1.2 s, settled to the step in 2.5 s. */
export const EASE_MS = 400
/** The water clock counts 1/64 s steps of water time and wraps at 16 bits: 1024 s. Every speed in the shader's WATER
 * block is a whole number of turns in 1024 s, so the wrap shows no jump. */
export const CLOCK_STEPS = 65536
export const CLOCK_STEPS_PER_S = 64
/** Water seconds per second at full work: the currents run 30% faster than the old idle look. */
export const WATER_RATE = 1.3

/** working 0 to 1, helpers 0 to 3, ringPhase 0 to 1 (0 = no ring), ring the centre's slot 0 to RING_SLOTS - 1,
 * clock the water clock in steps (any number: it is sent whole and wrapped). */
export type Signal = { working: number; helpers: number; ringPhase: number; ring: number; clock: number }

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
/** A colour from three nibbles. */
const colour = (r: number, g: number, b: number) => ((r * 17) << 16) | ((g * 17) << 8) | (b * 17)

/** The four colours, as 0xRRGGBB: [cell A, cell B, cell C, cell D]. */
export function encode(s: Signal): [number, number, number, number] {
  const a = colour(CHECK_A, Math.round(clamp01(s.working) * 15), Math.round(clamp01(s.helpers / 3) * 15))
  // A live ring is phase step 1 or more, so a ring just started is never read as no ring.
  const phase = s.ringPhase > 0 ? Math.max(1, Math.round(clamp01(s.ringPhase) * 31)) : 0
  const byte = (phase << 3) | (s.ring & (RING_SLOTS - 1))
  const clock = ((Math.floor(s.clock) % CLOCK_STEPS) + CLOCK_STEPS) % CLOCK_STEPS
  const hi = clock >>> 8
  const lo = clock & 255
  return [a, colour(CHECK_B, byte >>> 4, byte & 15), colour(CHECK_C, hi >>> 4, hi & 15), colour(CHECK_D, lo >>> 4, lo & 15)]
}

/** The three nibbles of a colour, or undefined unless each channel is a multiple of 17. */
function nibbles(c: number): [number, number, number] | undefined {
  if (c >>> 24 !== 0) return undefined
  const out = [(c >>> 16) & 255, (c >>> 8) & 255, c & 255]
  if (out.some(v => v % 17 !== 0)) return undefined
  return [(out[0] ?? 0) / 17, (out[1] ?? 0) / 17, (out[2] ?? 0) / 17]
}

/** The signal in four colours, or undefined unless all are on the 4-bit grid and carry their check nibbles. */
export function decode(a: number, b: number, c: number, d: number): Signal | undefined {
  const na = nibbles(a)
  const nb = nibbles(b)
  const nc = nibbles(c)
  const nd = nibbles(d)
  if (na === undefined || nb === undefined || nc === undefined || nd === undefined) return undefined
  if (na[0] !== CHECK_A || nb[0] !== CHECK_B || nc[0] !== CHECK_C || nd[0] !== CHECK_D) return undefined
  const byte = nb[1] * 16 + nb[2]
  const clock = (nc[1] * 16 + nc[2]) * 256 + nd[1] * 16 + nd[2]
  return { working: na[1] / 15, helpers: (na[2] / 15) * 3, ringPhase: (byte >>> 3) / 31, ring: byte & 7, clock }
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Raster `cells` for a row of colours: each a space with the default foreground and the colour as background. */
export function cellsOf(colours: readonly number[]): string {
  const words = new Uint32Array(colours.length * 3)
  colours.forEach((c, i) => words.set([0x20, 0x01000000, c], i * 3))
  const bytes = new Uint8Array(words.buffer)
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += B64.charAt(n >>> 18) + B64.charAt((n >>> 12) & 63)
    out += i + 1 < bytes.length ? B64.charAt((n >>> 6) & 63) : '='
    out += i + 2 < bytes.length ? B64.charAt(n & 63) : '='
  }
  return out
}

/** One easing step of dtMs toward `to`; within half a byte it snaps, so the colours stop changing. */
export function approach(from: number, to: number, dtMs: number): number {
  const v = to + (from - to) * Math.exp(-dtMs / EASE_MS)
  return Math.abs(v - to) < 0.5 / 255 ? to : v
}
