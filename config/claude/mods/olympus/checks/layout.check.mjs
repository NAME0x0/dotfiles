// The generated files match what tools/compose.mjs would write now (the SVG and the shader's layout block).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

test('compose --check: the generated SVG and layout block are current', () => {
  const tool = fileURLToPath(new URL('../tools/compose.mjs', import.meta.url))
  const run = spawnSync(process.execPath, [tool, '--check'], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stdout + run.stderr)
})
