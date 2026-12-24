// LIQUID layout: every number the shader and the still picture share. tools/compose.mjs copies them into the
// LAYOUT block of hooks/scene.ts; change them here, then run `node tools/compose.mjs`.
// Page units: points, origin at the window's top-left corner, y down (the prototype's CSS pixels at 1 px = 1 pt).

/** The dot pitch. */
export const PITCH = 12
/** Desktop's sidebar, title bar and conversation panel (measured for olympus; spec 5.1). */
export const SIDEBAR = 215
export const TITLE = 45
export const PANEL = 916
export const PANEL_MIN = 240
export const STRIP_MIN = 140
/**
 * The gap from the prompt box to the panel edge. Task 1 probe: about 88 pt left and 98 pt right at a 1578 pt
 * window. One value for both sides; tune it by eye.
 */
export const INSET = 92
/** Where the walls come from. Task 1 ruling: `composer` follows the sidebar collapse; the constants do not. */
export const WALLS: 'composer' | 'constants' = 'composer'

/**
 * The label: its right gap and top, in points; its width in cells. The text here is the public default; the
 * personal copy's quoted label is in private/art.json (tools/art.mjs reads it).
 */
export const LABEL = { text: 'LIQUID', right: 26, top: 87, w: 7 } as const

/** 5 x 7 glyphs, rows top to bottom (copied from the prototype's common.js). private/art.json may add more. */
export const GLYPHS: Record<string, readonly string[]> = {
  L: ['X....', 'X....', 'X....', 'X....', 'X....', 'X....', 'XXXXX'],
  I: ['XXXXX', '..X..', '..X..', '..X..', '..X..', '..X..', 'XXXXX'],
  Q: ['.XXX.', 'X...X', 'X...X', 'X...X', 'X.X.X', 'X..X.', '.XX.X'],
  U: ['X...X', 'X...X', 'X...X', 'X...X', 'X...X', 'X...X', '.XXX.'],
  D: ['XXXX.', 'X...X', 'X...X', 'X...X', 'X...X', 'X...X', 'XXXX.'],
}

/** The crosshair marks: an 11 pt cross of 1 pt lines. */
export const MARK = { size: 11, color: '#5A5A5A' } as const
/**
 * One crosshair mark: the top-left of its 11 pt box, x from a reference edge plus dx, y from the top (`top`) or the
 * bottom (`bottom`) plus dy. The personal copy has four, one at each corner of the two strips, in private/art.json;
 * the public default has none.
 */
export type Mark = {
  x: 'panelLeft' | 'sidebar' | 'panelRight' | 'window'
  dx: number
  y: 'top' | 'bottom'
  dy: number
}
export const MARKS: readonly Mark[] = []

export const GROUND = '#0A0A0B'
export const RED = '#D71921'

/**
 * The label as one int per label row, top row first; bit `c` is label column `c`. Each glyph is turned a quarter
 * clockwise and read top to bottom: glyph column `c` becomes label row `6k + c`, and glyph row `r` becomes label
 * column `6 - r`. One empty row separates the glyphs.
 */
export function labelRows(text: string, glyphs: Record<string, readonly string[]> = GLYPHS): number[] {
  const chars = [...text]
  const rows = new Array<number>(chars.length * 6 - 1).fill(0)
  chars.forEach((ch, k) => {
    const g = glyphs[ch]
    if (g === undefined) throw new Error(`layout: no glyph for ${JSON.stringify(ch)}`)
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) if (g[r]?.[c] === 'X') rows[k * 6 + c] = (rows[k * 6 + c] ?? 0) | (1 << (6 - r))
    }
  })
  return rows
}
