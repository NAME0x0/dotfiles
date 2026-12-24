// File checks on the still picture (hooks/scene.svg.ts, written by tools/compose.mjs): the engine's SVG rules
// (plan, Global Constraints) and what spec 9 asks of it.
import assert from 'node:assert/strict'
import test from 'node:test'

import { GROUND, RED, labelRows } from '../hooks/layout.ts'
import { LIQUID_ALT, LIQUID_SVG } from '../hooks/scene.svg.ts'
import { art } from '../tools/art.mjs'

const svg = LIQUID_SVG

test('size: at most 131,072 characters', () => {
  assert.ok(svg.length <= 131072, `${svg.length} characters`)
})

test('forbidden: nothing the engine refuses, and nothing moves', () => {
  const patterns = [/<image/i, /feImage/, /foreignObject/, /data:/, /base64/, /@font-face/, /@import/, /<!DOCTYPE/i,
    /<!\[CDATA\[/, /@keyframes/, /animation/, /<animate/, /<set[\s/>]/, /<script/i, /\\/,
    /&(?!(amp|lt|gt|quot|apos);)/, /url\((?!#)/, /href="(?!#)/]
  for (const p of patterns) assert.doesNotMatch(svg, p)
  for (const [, words] of svg.matchAll(/<!--([\s\S]*?)-->/g)) assert.match(words, /^[\w\s.,'()-]*$/)
})

test('ids: every id holds a hyphen', () => {
  const ids = [...svg.matchAll(/\bid="([^"]*)"/g)].map((m) => m[1])
  assert.ok(ids.length > 0)
  for (const id of ids) assert.match(id, /-/)
})

test('colours: the ground and greys only, no red', () => {
  assert.doesNotMatch(svg, new RegExp(RED, 'i'))
  for (const [, hex] of svg.matchAll(/(?:fill|stroke)="(#[0-9a-fA-F]{6})"/g)) {
    if (hex.toUpperCase() === GROUND.toUpperCase()) continue
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    assert.ok(r === g && g === b, `${hex} is not a grey`)
  }
})

test('the dots: the grid, the calm grid under the panel, and the label, at the shader sizes', () => {
  assert.match(svg, /<pattern id="dot-grid"[^>]*width="12" height="12"[^>]*><circle cx="6" cy="6" r="1.8" fill="#333333"\/>/)
  assert.match(svg, /<pattern id="calm-grid"[^>]*width="12" height="12"[^>]*><circle cx="6" cy="6" r="1.32" fill="#0E0E0E"\/>/)
  assert.match(svg, /<g id="label-dots" fill="#D9D9D9">/)
})

test('the label is whole: one circle a lit cell', () => {
  const group = /<g id="label-dots"[^>]*>([\s\S]*?)<\/g>/.exec(svg)
  assert.ok(group, 'no label-dots group')
  const circles = [...group[1].matchAll(/<circle /g)].length
  const { label, glyphs } = art()
  const lit = labelRows(label, glyphs).reduce((n, row) => n + row.toString(2).replaceAll('0', '').length, 0)
  assert.equal(circles, lit)
})

test('the order: ground, dot grid, calm water, label, marks', () => {
  const at = (s) => {
    const i = svg.indexOf(s)
    assert.ok(i >= 0, `missing ${s}`)
    return i
  }
  const order = [at(`fill="${GROUND}"`), at('fill="url(#dot-grid)"'), at('clip-path="url(#calm-water)"'),
    at('id="label-dots"'), at('id="corner-marks"')]
  assert.deepEqual([...order].sort((a, b) => a - b), order)
})

test('the window: the picture fills it in points, with no viewBox to crop or scale it', () => {
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="100%" height="100%">/)
  assert.doesNotMatch(svg, /viewBox/)
})

test('the alt text', () => {
  assert.equal(LIQUID_ALT, 'A dark grid of dots, like still water, with the word LIQUID in quotes at the right.')
})
