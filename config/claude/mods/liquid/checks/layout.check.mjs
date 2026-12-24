// The label bitmap, the marks and the built files (tools/compose.mjs). The art is the public default with
// private/art.json laid over it when it is there (tools/art.mjs).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { labelRows } from '../hooks/layout.ts'
import { art } from '../tools/art.mjs'

const MOD = fileURLToPath(new URL('..', import.meta.url))
const { label, glyphs, marks } = art()

test('the label is 6 rows a character (less one) of 7 bits', () => {
  const r = labelRows(label, glyphs)
  assert.equal(r.length, [...label].length * 6 - 1)
  assert.ok(r.every((v) => Number.isInteger(v) && v >= 0 && v < 128))
})

test('the label rows match the prototype bitmap', () => {
  const plain = labelRows('LIQUID')
  assert.equal(plain[0], 127) // the L's stem: all 7 columns
  assert.equal(plain[5], 0) // the gap after the L
  if (label.startsWith('"')) {
    const r = labelRows(label, glyphs)
    assert.equal(r[0], 0) // the open quote's first column is empty
    assert.equal(r[1], 96) // its first mark: label columns 5 and 6
    assert.equal(r[6], 127) // then the L's stem
  }
})

test('the template, the shader, the still picture and the terminal shader are current', () => {
  const run = spawnSync(process.execPath, ['tools/compose.mjs', '--check'], { cwd: MOD, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stdout + run.stderr)
})

test('the marks are none, or one a quarter in the order the picture pass reads them', () => {
  // hooks/scene.ts picks MARKS.at(2 x right + bottom): left top, left bottom, right top, right bottom.
  if (marks.length === 0) return
  const left = ['panelLeft', 'sidebar']
  assert.deepEqual(
    marks.map((m) => (left.includes(m.x) ? 0 : 2) + (m.y === 'top' ? 0 : 1)),
    [0, 1, 2, 3],
  )
})
