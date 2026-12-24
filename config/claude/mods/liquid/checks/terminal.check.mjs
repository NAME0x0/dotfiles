// The Windows Terminal fragment (tools/terminal.mjs): the "Claude LIQUID" profile and the "LIQUID" scheme.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'

import { SHADER, fragmentFor } from '../tools/terminal.mjs'

test('the fragment updates the Command Prompt profile with the design values', () => {
  const f = fragmentFor('C:\\some where\\liquid.hlsl')
  assert.equal(f.profiles.length, 1)
  const p = f.profiles[0]
  // WT's own Command Prompt profile (the user's default): updated in place, never a new profile.
  assert.equal(p.updates, '{0caa0dad-35be-5f56-a8ff-afceeeaa6101}')
  assert.equal(p.guid, undefined)
  assert.equal(p['experimental.pixelShaderPath'], 'C:\\some where\\liquid.hlsl')
  assert.equal(p.padding, '0')
  assert.equal(p.colorScheme, 'LIQUID')
  // WT drops a fragment's environment (Task 4 spike: LIQUID_WT unset in the tab); the mod reads WT_PROFILE_ID instead.
  assert.equal(p.environment, undefined)
  // The user's own keys stay theirs: font, command line, acrylic, and opacity (the shader leaves the ground clear, so
  // the profile's opacity, 90 from the user's defaults, sets how transparent the terminal is).
  for (const k of ['font', 'commandline', 'useAcrylic', 'name', 'opacity']) assert.equal(p[k], undefined, k)
})

test('the scheme is LIQUID on the ground colour', () => {
  const s = fragmentFor(SHADER).schemes
  assert.equal(s.length, 1)
  assert.equal(s[0].name, 'LIQUID')
  assert.equal(s[0].background, '#0A0A0B')
  assert.equal(s[0].foreground, '#D9D9D9')
  assert.equal(s[0].red, '#D71921')
  for (const k of ['black', 'red', 'green', 'yellow', 'blue', 'purple', 'cyan', 'white']) {
    const bright = `bright${k[0].toUpperCase()}${k.slice(1)}`
    assert.match(s[0][k], /^#[0-9A-F]{6}$/, k)
    assert.match(s[0][bright], /^#[0-9A-F]{6}$/, bright)
  }
})

test('the profile points at the shader in this repo', () => {
  assert.ok(SHADER.endsWith('terminal\\liquid.hlsl') || SHADER.endsWith('terminal/liquid.hlsl'), SHADER)
  assert.ok(existsSync(SHADER))
  assert.equal(fragmentFor(SHADER).profiles[0]['experimental.pixelShaderPath'], SHADER)
})
