// The Windows Terminal shader (terminal/liquid.hlsl): it compiles as WT compiles it, and it holds no personal art.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const MOD = fileURLToPath(new URL('..', import.meta.url))
const HLSL = fileURLToPath(new URL('../terminal/liquid.hlsl', import.meta.url))
const FXC = 'C:/Program Files (x86)/Windows Kits/10/bin/10.0.26100.0/x64/fxc.exe'

test('the terminal shader compiles', (t) => {
  if (!existsSync(FXC)) return t.skip(`no fxc at ${FXC}`)
  const run = spawnSync(FXC, ['/nologo', '/T', 'ps_4_0', '/E', 'main', '/Fo', 'NUL', HLSL], { cwd: MOD, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stdout + run.stderr)
  assert.doesNotMatch(run.stdout + run.stderr, /warning X\d+/, 'fxc warns')
})

test('the shader as WT builds it (ps_5_0, O3) keeps no loop', (t) => {
  // WT redraws a shader that reads Time every frame (59 Hz here), so every pixel's work counts 59 times a second. fxc
  // keeps a loop it cannot unroll, with its sines and reads per pixel (the 2026-12-11 bench: 3x the cost).
  if (!existsSync(FXC)) return t.skip(`no fxc at ${FXC}`)
  const run = spawnSync(FXC, ['/nologo', '/T', 'ps_5_0', '/O3', '/E', 'main', HLSL], { cwd: MOD, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stdout + run.stderr)
  assert.doesNotMatch(run.stdout, /^\s*loop\b/m, 'a loop is left in the compiled shader')
})

test('the shader reads no Time, so WT draws a frame only when the terminal changes', (t) => {
  // WT 1.25 redraws on every display frame while the shader reads Time (its reflection flag D3D_SVF_USED); without
  // it, only on a change, such as a blit of the mod's water clock during a turn. fxc lists an unread variable [unused].
  if (!existsSync(FXC)) return t.skip(`no fxc at ${FXC}`)
  const run = spawnSync(FXC, ['/nologo', '/T', 'ps_5_0', '/O3', '/E', 'main', HLSL], { cwd: MOD, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stdout + run.stderr)
  assert.match(run.stdout, /^\/\/\s+float Time;.*\[unused\]$/m, 'the shader reads Time')
  assert.match(run.stdout, /^\/\/\s+float Scale;\s+\/\/ Offset:\s+4\b/m, 'the cbuffer layout moved')
})

test('the shader leaves the ground clear, so the profile opacity shows', () => {
  const src = readFileSync(HLSL, 'utf8')
  const main = src.slice(src.indexOf('float4 main('))
  assert.ok(!/,\s*1\.0\)\s*;\s*\}\s*$/.test(main), 'main ends on an opaque colour')
  assert.ok(/float4 dotAt\(/.test(src), 'the dot comes with its cover as alpha')
})

test('the shader maps pixels to the texture by its own size, not by Resolution', () => {
  // WT's texture is the whole render target; Resolution is only the cell grid, up to a cell smaller. A read at
  // px / Resolution lands in the strip past the grid, so cell A is never found (2026-12-11: the cells showed in WT).
  const src = readFileSync(HLSL, 'utf8')
  assert.doesNotMatch(src, /\/\s*Resolution\b/, 'a texture coordinate divides by Resolution')
  assert.match(src, /shaderTexture\.Load\(/, 'texel reads by integer pixel')
})

const BENCH = fileURLToPath(new URL('../terminal/bench/bench.exe', import.meta.url))

test('the shader reads the signal cells on a texture larger than the grid, and hides a scrolled-up copy (bench check, WARP)', (t) => {
  // bench.exe is built locally (terminal/bench/build.cmd) and gitignored. WARP renders on the CPU: no GPU load.
  if (!existsSync(BENCH)) return t.skip('no bench.exe: run terminal/bench/build.cmd')
  const run = spawnSync(BENCH, [HLSL, 'check', 'Basic Render'], { encoding: 'utf8', timeout: 60000 })
  assert.equal(run.status, 0, run.stdout + run.stderr)
})

test('the shader holds no personal art', () => {
  const src = readFileSync(HLSL, 'utf8')
  assert.ok(!src.includes('"LIQUID"'), 'the quoted label is personal art (private/art.json)')
  assert.ok(!/\bMARKS\b/.test(src), 'the crosshair marks are personal art (private/art.json)')
})

test('the preview carries the shader water code', () => {
  const src = readFileSync(HLSL, 'utf8')
  const copy = src.slice(src.indexOf('// LAYOUT:BEGIN'), src.indexOf('// WATER:END') + '// WATER:END'.length)
  const preview = readFileSync(fileURLToPath(new URL('../terminal/preview.html', import.meta.url)), 'utf8')
  assert.ok(copy.includes('waterAt'), 'the slice holds the water')
  assert.ok(preview.includes(copy), 'run node tools/compose.mjs')
})
