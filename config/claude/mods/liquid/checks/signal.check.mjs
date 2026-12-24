// The signal codec: the four Underlay cells that carry the mod's state to the WT shader (design section 6).
// Claude Code draws Raster colours at 4 bits a channel (Task 7 gate: B40CA0 showed as BB1199), so each channel
// carries one nibble, sent as nibble x 17, which that rounding keeps exactly.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  CHECK_A,
  CHECK_B,
  CHECK_C,
  CHECK_D,
  CLOCK_STEPS,
  LIQUID_PROFILE,
  RING_SLOTS,
  SIGNAL_CELLS,
  approach,
  cellsOf,
  decode,
  encode,
} from '../hooks/signal.ts'

const near = (got, want, tol, what) => assert.ok(Math.abs(got - want) <= tol, `${what}: ${got} vs ${want}`)
/** What Claude Code draws: each channel rounded to the nearest multiple of 17. */
const drawn = c => [16, 8, 0].reduce((out, s) => out | (Math.round(((c >>> s) & 255) / 17) * 17) << s, 0)
const CLOCKS = [0, 1, 255, 256, 4097, 0x7fff, CLOCK_STEPS - 1]

test('every channel survives 4-bit drawing', () => {
  for (let wi = 0; wi <= 15; wi++) {
    for (const ringPhase of [0, 0.3, 1]) {
      for (let ring = 0; ring < RING_SLOTS; ring++) {
        for (const clock of CLOCKS) {
          const s = { working: wi / 15, helpers: (wi % 4) * 0.75, ringPhase, ring, clock }
          for (const c of encode(s)) assert.equal(drawn(c), c)
        }
      }
    }
  }
})

test('decode inverts encode', () => {
  for (let wi = 0; wi <= 10; wi++) {
    for (let helpers = 0; helpers <= 3; helpers++) {
      for (const ringPhase of [0, 0.5, 1]) {
        for (let ring = 0; ring < RING_SLOTS; ring++) {
          for (const clock of CLOCKS) {
            const s = { working: wi / 10, helpers, ringPhase, ring, clock }
            const d = decode(...encode(s))
            assert.ok(d !== undefined, JSON.stringify(s))
            near(d.working, s.working, 0.5 / 15, 'working')
            near(d.helpers, s.helpers, 1.5 / 15, 'helpers')
            near(d.ringPhase, s.ringPhase, 0.5 / 31, 'ringPhase')
            assert.equal(d.ring, ring)
            assert.equal(d.clock, clock)
          }
        }
      }
    }
  }
})

test('the clock wraps and sends whole steps', () => {
  const at = clock => decode(...encode({ working: 1, helpers: 0, ringPhase: 0, ring: 0, clock }))?.clock
  assert.equal(at(CLOCK_STEPS), 0)
  assert.equal(at(CLOCK_STEPS + 5.7), 5)
  assert.equal(at(12.9), 12)
})

test('a live ring never encodes as no ring', () => {
  const d = decode(...encode({ working: 0, helpers: 0, ringPhase: 0.001, ring: 3, clock: 0 }))
  assert.ok((d?.ringPhase ?? 0) > 0)
})

test('a wrong check field or a channel off the 4-bit grid is refused', () => {
  const cells = encode({ working: 0.4, helpers: 2, ringPhase: 0.5, ring: 5, clock: 0x1234 })
  assert.ok(decode(...cells) !== undefined)
  for (let i = 0; i < SIGNAL_CELLS; i++) {
    for (let bit = 0; bit < 24; bit++) {
      const bad = cells.slice()
      bad[i] = (bad[i] ?? 0) ^ (1 << bit)
      assert.equal(decode(...bad), undefined, `cell ${i} bit ${bit}`)
    }
  }
  // A Raster default colour is not a signal colour.
  assert.equal(decode((cells[0] ?? 0) | 0x01000000, cells[1] ?? 0, cells[2] ?? 0, cells[3] ?? 0), undefined)
})

test('random colours are rarely accepted', () => {
  let seed = 0x9e3779b9
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) & 0xffffff
  }
  let accepted = 0
  for (let i = 0; i < 200_000; i++) if (decode(next(), next(), next(), next()) !== undefined) accepted++
  // After 4-bit drawing, a cell carries its check nibble 1 time in 16: both of A and B, 1 pair in 256.
  let drawnAccepted = 0
  for (let i = 0; i < 200_000; i++) if (decode(drawn(next()), drawn(next()), drawn(next()), drawn(next())) !== undefined) drawnAccepted++
  assert.equal(accepted, 0)
  assert.ok(drawnAccepted <= 20, `${drawnAccepted} accepted after drawing`)
})

test('the four check nibbles differ', () => {
  assert.equal(new Set([CHECK_A, CHECK_B, CHECK_C, CHECK_D]).size, 4)
})

test('cellsOf packs four cells', () => {
  assert.equal(SIGNAL_CELLS, 4)
  const [a, b, c, d] = encode({ working: 1, helpers: 3, ringPhase: 0.5, ring: 7, clock: 0xbeef })
  // A Raster row runs left to right and cell A is the corner: [D, C, B, A].
  const bytes = Buffer.from(cellsOf([d, c, b, a]), 'base64')
  assert.equal(bytes.length, 48)
  const words = Array.from({ length: 12 }, (_, i) => bytes.readUInt32LE(i * 4))
  assert.deepEqual(words, [0x20, 0x01000000, d, 0x20, 0x01000000, c, 0x20, 0x01000000, b, 0x20, 0x01000000, a])
  assert.deepEqual([a, b, c, d].map(x => x >>> 16), [CHECK_A, CHECK_B, CHECK_C, CHECK_D].map(n => n * 17))
})

test('approach settles in about 2 s', () => {
  let v = 0
  let passed = Infinity
  let settled = Infinity
  for (let t = 16; t <= 4000; t += 16) {
    v = approach(v, 1, 16)
    if (v >= 0.95 && passed === Infinity) passed = t
    if (v === 1 && settled === Infinity) settled = t
  }
  assert.ok(passed <= 1800, `0.95 at ${passed} ms`)
  assert.ok(settled <= 2600, `1 at ${settled} ms`)
  assert.equal(approach(0.3, 0.3, 16), 0.3)
})

test('the mod keys on the profile the fragment updates', () => {
  const template = JSON.parse(readFileSync(new URL('../terminal/fragment.template.json', import.meta.url), 'utf8'))
  assert.equal(LIQUID_PROFILE, template.profiles[0].updates)
})
