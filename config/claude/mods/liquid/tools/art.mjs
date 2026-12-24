// The art: the public defaults from hooks/layout.ts, with the personal copy's private/art.json laid over them
// when it is there. Git ignores private/, so a fresh clone builds the plain label with no marks.
import { existsSync, readFileSync } from 'node:fs'

import { GLYPHS, LABEL, MARKS } from '../hooks/layout.ts'

const PRIVATE = new URL('../private/art.json', import.meta.url)

/** The label text, the glyphs it needs, and the crosshair marks; `personal` false gives the public art only. */
export function art(personal = true) {
  const own = personal && existsSync(PRIVATE) ? JSON.parse(readFileSync(PRIVATE, 'utf8')) : {}
  return {
    label: own.label ?? LABEL.text,
    glyphs: { ...GLYPHS, ...(own.glyphs ?? {}) },
    marks: own.marks ?? MARKS,
  }
}
