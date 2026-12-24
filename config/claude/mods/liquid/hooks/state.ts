// What the shader is told about the session: three slow states, the names hooks/scene.ts declares, and the queue
// that turns tool results into rings.
// Pure functions, so the wiring in register.tsx stays thin and the rules are tested on their own.

export type SceneValues = { working: number; helpers: number; ring: number }

export const NEUTRAL: SceneValues = { working: 0, helpers: 0, ring: 0 }

export function sameValues(a: SceneValues, b: SceneValues): boolean {
  return a.working === b.working && a.helpers === b.helpers && a.ring === b.ring
}

/** One tool ring released: the shader fires a ring each time `ring` crosses 0.5. */
export function flipRing(v: SceneValues): SceneValues {
  return { ...v, ring: v.ring > 0.5 ? 0 : 1 }
}

/** The main loop's turn: working is 1 while it runs. */
export function withTurn(v: SceneValues, running: boolean): SceneValues {
  return { ...v, working: running ? 1 : 0 }
}

/** A subagent started (+1) or ended (-1). Held to 0..3: the shader has 3 helper sources. */
export function withHelper(v: SceneValues, delta: 1 | -1): SceneValues {
  return { ...v, helpers: Math.min(3, Math.max(0, v.helpers + delta)) }
}

// The tool-ring queue (spec 7.3): each answered tool call owes one ring, and rings leave at least 700 ms apart,
// so a storm of results becomes a calm train and never a flash.

export type RingQueue = { owed: number; lastMs: number | undefined }

export const EMPTY_QUEUE: RingQueue = { owed: 0, lastMs: undefined }
export const RING_GAP_MS = 700
export const OWED_MAX = 4

/** One answered tool call: one more ring owed, held to OWED_MAX. */
export function addResult(q: RingQueue): RingQueue {
  return { ...q, owed: Math.min(OWED_MAX, q.owed + 1) }
}

/**
 * Releases one owed ring if the last one left at least RING_GAP_MS ago (or the clock went back). `waitMs` is the
 * time to the next possible release while a ring is still owed, else undefined.
 */
export function nextRelease(
  q: RingQueue,
  nowMs: number,
): { queue: RingQueue; fire: boolean; waitMs: number | undefined } {
  const ready = q.lastMs === undefined || nowMs - q.lastMs >= RING_GAP_MS || nowMs < q.lastMs
  const fire = q.owed > 0 && ready
  const queue = fire ? { owed: q.owed - 1, lastMs: nowMs } : q
  const since = queue.lastMs === undefined ? RING_GAP_MS : nowMs - queue.lastMs
  const waitMs = queue.owed > 0 ? Math.min(RING_GAP_MS, Math.max(0, RING_GAP_MS - since)) : undefined
  return { queue, fire, waitMs }
}
