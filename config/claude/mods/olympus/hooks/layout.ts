// Every layout number and scene colour, in layout units of a 1600 x 1000 picture.
// The one place to move things: tools/compose.mjs reads this file and writes the
// SVG and the shader's layout block from it. Plain TS only: Node imports it too.

export const VIEW = { w: 1600, h: 1000 } as const
/** One glyph cell: the advance and the line height. */
export const CELL = { w: 6, h: 10 } as const
/** Top-left of each bust's glyph grid. Zeus faces right, Athena faces left. Each face sits in the bare strip
 * beside Desktop's conversation panel; the back of each head runs under the sidebar or off the right edge. */
export const ZEUS = { x: 44, y: 210, cols: 62, rows: 62 } as const
export const ATHENA = { x: 1419, y: 210, cols: 62, rows: 62 } as const
/** Clawd's resting box and how far Clawd walks to each side while Claude works. */
export const CLAWD = { x: 1462, y: 192, w: 54, h: 30 } as const
export const CLAWD_WALK = 40
/** Under Desktop's frosted conversation panel at a 1463-point window (sidebar open): stars only. */
export const CLEAR = { x0: 417, x1: 1419 } as const
/** The one visible eye of each bust: the centre of the art's eye cell. tools/compose.mjs checks these. */
export const EYE_ZEUS = { x: 353, y: 445 } as const
export const EYE_ATHENA = { x: 1458, y: 515 } as const
/** A fluted column behind each face, its capital just above the head. Clawd sits on Athena's. */
export const COLUMN_ZEUS = { x: 319, y: 222, cols: 9, rows: 76 } as const
export const COLUMN_ATHENA = { x: 1462, y: 222, cols: 9, rows: 76 } as const
/** The Greek-key band: its top and its height in glyph rows. Low enough to clear the title bar at a 2:1 window. */
export const BAND = { y: 148, rows: 3 } as const
export const STARS = { count: 120, seed: 7 } as const

export const GROUND = '#0A0A0B'
/** Bust tone layers, dimmest first. */
export const TONES = ['#181818', '#202020', '#282828', '#303030', '#383838'] as const
export const CLAWD_COLOR = '#D97757'
/** The brightest grey the shader may show outside Clawd and the eyes: #474747. */
export const CAP = 0x47 / 255
