// What the shader is told about the session: four slow states, the names hooks/scene.ts declares.
// Pure functions, so the wiring in register.tsx stays thin and the rules are tested on their own.

export type SceneValues = { working: number; hour: number; helpers: number; trouble: number }

export const NEUTRAL: SceneValues = { working: 0, hour: 12, helpers: 0, trouble: 0 }

/** The local time of day as hours, 0 to 24: 18:30 is 18.5. */
export function hourOf(ms: number): number {
  const d = new Date(ms)
  return d.getHours() + d.getMinutes() / 60
}

/** A main-loop turn started (running) or ended; the hour refreshes with it. */
export function withTurn(v: SceneValues, running: boolean, ms: number): SceneValues {
  return { ...v, working: running ? 1 : 0, hour: hourOf(ms) }
}

/** An Agent call started (+1) or ended (-1), held to 0..4. */
export function withHelper(v: SceneValues, delta: 1 | -1): SceneValues {
  return { ...v, helpers: Math.min(4, Math.max(0, v.helpers + delta)) }
}

/** A tool call answered: an error sets trouble until the next good result. */
export function withToolResult(v: SceneValues, isError: boolean): SceneValues {
  return { ...v, trouble: isError ? 1 : 0 }
}

export function sameValues(a: SceneValues, b: SceneValues): boolean {
  return a.working === b.working && a.hour === b.hour && a.helpers === b.helpers && a.trouble === b.trouble
}
