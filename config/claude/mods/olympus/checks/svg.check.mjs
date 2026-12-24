// File checks on the composed still picture. Run from the mod folder:
// node --test checks/svg.check.mjs checks/layout.check.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { ATHENA, BAND, CELL, CLAWD, CLAWD_COLOR, CLAWD_WALK, CLEAR, GROUND, VIEW, ZEUS } from '../hooks/layout.ts'
import { buildScene, loadArt } from '../tools/compose.mjs'

const { svg, items } = buildScene(loadArt())

const grey = (hex) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return undefined
  const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16))
  return r === g && g === b ? r : undefined
}
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const inside = (outer, r) => r.x >= outer.x && r.y >= outer.y && r.x + r.w <= outer.x + outer.w && r.y + r.h <= outer.y + outer.h

test('size: the SVG stays at or under 100,000 characters', () => {
  assert.ok(svg.length <= 100000, `${svg.length} characters`)
})

test('forbidden: nothing the engine refuses', () => {
  const patterns = [/<image/i, /feImage/, /foreignObject/, /data:/, /base64/, /@font-face/, /@import/, /<!DOCTYPE/i,
    /<!\[CDATA\[/, /@keyframes/, /animation/, /<animate/, /<set /, /\\/, /&#/, /url\((?!#)/, /href="(?!#)/]
  for (const p of patterns) assert.doesNotMatch(svg, p)
})

test('ids: every id holds a hyphen', () => {
  for (const [, id] of svg.matchAll(/id="([^"]*)"/g)) assert.match(id, /-/)
})

test('colours: ground, greys at or below #383838, and terracotta for Clawd only', () => {
  for (const it of items) {
    if (it.fill === GROUND) continue
    if (it.kind === 'clawd') {
      assert.equal(it.fill, CLAWD_COLOR)
      continue
    }
    const v = grey(it.fill)
    assert.ok(v !== undefined && v <= 0x38, `${it.kind} ${it.fill}`)
  }
})

test('clear zone: only faint stars (and the thin key band) in the middle band', () => {
  const band = { x: CLEAR.x0, y: 0, w: CLEAR.x1 - CLEAR.x0, h: VIEW.h }
  for (const it of items.filter((i) => overlaps(i, band))) {
    // Ruling (Task 3): the spec draws the key band along the whole top, so it may cross, at 14% grey or darker.
    if (it.kind === 'band') {
      assert.ok(grey(it.fill) <= 0x24, `band ${it.fill}`)
      continue
    }
    assert.equal(it.kind, 'star', `${it.kind} at x ${it.x}`)
    assert.ok(grey(it.fill) <= 0x1a, `star ${it.fill}`)
  }
})

test('clawd ground: nothing else under Clawd or along the walk', () => {
  const walk = { x: CLAWD.x - CLAWD_WALK, y: CLAWD.y, w: CLAWD.w + 2 * CLAWD_WALK, h: CLAWD.h }
  for (const it of items) {
    if (it.kind !== 'clawd') assert.ok(!overlaps(it, walk), `${it.kind} at ${it.x},${it.y}`)
  }
})

// Desktop's Code tab, measured from the user's screenshot on 2026-11-23 (window 1463 x 857): an opaque sidebar
// 215 points wide, a 45-point title bar, and a frosted conversation panel 916 points wide, centred in the pane
// right of the sidebar. The picture shows sharp only in the strips beside that panel.
const SIDEBAR = 215
const TITLE = 45
const PANEL = 916

/** The bare strips left and right of the panel, and the visible rows, in layout units. */
function desktop(W, H) {
  const s = Math.max(W / VIEW.w, H / VIEW.h)
  const ox = (W - VIEW.w * s) / 2
  const oy = (H - VIEW.h * s) / 2
  const toX = (px) => (px - ox) / s
  const panel0 = SIDEBAR + (W - SIDEBAR - PANEL) / 2
  const top = (TITLE - oy) / s
  const bottom = (H - oy) / s
  return {
    left: { x: toX(SIDEBAR), y: top, w: toX(panel0) - toX(SIDEBAR), h: bottom - top },
    right: { x: toX(panel0 + PANEL), y: top, w: toX(W) - toX(panel0 + PANEL), h: bottom - top },
    rows: { x: -1e6, y: top, w: 2e6, h: bottom - top },
  }
}

test('window shapes: faces and Clawd sit in the bare strips beside the conversation panel', () => {
  const bust = (b) => ({ x: b.x, y: b.y, w: b.cols * CELL.w, h: b.rows * CELL.h })
  const zeus = bust(ZEUS)
  const athena = bust(ATHENA)
  // The inner quarter of each box holds the profile's face.
  const zeusFace = { ...zeus, x: zeus.x + zeus.w * 0.75, w: zeus.w / 4 }
  const athenaFace = { ...athena, w: athena.w / 4 }
  const walk = { x: CLAWD.x - CLAWD_WALK, y: CLAWD.y, w: CLAWD.w + 2 * CLAWD_WALK, h: CLAWD.h }
  const band = { x: 0, y: BAND.y, w: VIEW.w, h: BAND.rows * CELL.h }
  // 1463 x 857 and 1724 x 856 are the user's windows; 21:9 may crop the band, nothing else.
  for (const [W, H] of [[1463, 857], [1724, 856], [1920, 1040], [2560, 1440], [2560, 1080]]) {
    const d = desktop(W, H)
    assert.ok(inside(d.left, zeusFace), `zeus face not in the left strip at ${W}x${H}`)
    assert.ok(inside(d.right, athenaFace), `athena face not in the right strip at ${W}x${H}`)
    assert.ok(inside(d.right, walk), `clawd walk not in the right strip at ${W}x${H}`)
    assert.ok(inside(d.rows, zeus) && inside(d.rows, athena), `busts cut top or bottom at ${W}x${H}`)
    if (W / H < 2.2) assert.ok(inside(d.rows, band), `key band under the title bar or cropped at ${W}x${H}`)
  }
})

test('generated file: hooks/scene.svg.ts holds this SVG', () => {
  const file = readFileSync(new URL('../hooks/scene.svg.ts', import.meta.url), 'utf8')
  assert.ok(file.startsWith('// GENERATED by tools/compose.mjs; do not edit'))
  assert.ok(file.includes(JSON.stringify(svg)))
})
