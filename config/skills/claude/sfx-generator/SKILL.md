---
name: sfx-generator
description: Use when a task needs sound effects as audio files - SFX, foley, whooshes, impacts, hits, UI clicks or notifications, transitions, risers, ambience, room tone - for videos, reels, motion pieces, games or apps. Also when synthesized SFX (numpy/ffmpeg sine+noise, Web Audio oscillators, jsfxr) sound cheap, beepy or fake.
---

# SFX generator

Local text-to-audio with **Stable Audio 3 Small SFX** (Stability AI, 433M params, 44.1 kHz stereo, max 120 s, SFX only - no music). Trained model beats hand-rolled oscillators. Hand synthesis only when user wants retro/8-bit/chiptune beeps.

Verified 2026-10-12 on RTX A2000 4 GB: model load ~15-80 s (cold disk slower), ~1-3 s per variant. Script decodes latents itself because `generate()` hard-clamps to ±1 - raw peaks reach +26 dBFS, so repo path clips badly.

## Status check (do first)

Install folder: `SA3_HOME` (default `~/.stable-audio-3`). `$SA3_HOME/.venv/Scripts/python.exe` missing → not installed. Ask user before setup (~3 GB install, ~3.5 GB weights on first generation; `SA3_HOME` and `HF_HOME` move them to another drive). Then:

1. User accepts license (gated) at https://huggingface.co/stabilityai/stable-audio-3-small-sfx while logged in to HF.
2. `bash ~/.claude/skills/sfx-generator/scripts/setup.sh`

Never `uv sync` / `uv run` in `SA3_HOME` - reverts torch to CPU-only build. Broken torch → rerun setup.sh.

## Generate

```bash
"${SA3_HOME:-$HOME/.stable-audio-3}/.venv/Scripts/python.exe" ~/.claude/skills/sfx-generator/scripts/gen_sfx.py \
  -p "heavy oak door slammed shut in a large stone hall, long natural reverb tail" \
  -d 3 -n 4 -o <project>/sfx
```

Writes `<slug>_s<seed>.wav` (24-bit) per variant, appends `sfx_log.jsonl` (prompt, seed, metrics). Default cleanup: trim near-silence both ends, 2 ms fade-in, 30 ms fade-out, peak -1 dBFS. `--raw` skips cleanup (32-bit float). `--help` for rest.

## Prompt recipe

Plain English, Freesound-style wording, three parts:

1. **Source** - exact object, material or synth ("14-inch hi-hat", "wet cardboard box", "analog synth").
2. **Action + envelope** - how triggered, how long, how it decays ("slammed shut, fast decay", "slow rising whoosh, sharp stop").
3. **Production** - mic, room, processing ("close-mic'd", "dead room", "large hall reverb", "touch of analog distortion").

Script prefixes `TrackType: SFX` (Stability's tag for cleaner SFX); `--no-tag` disables.
Duration = event length + ~0.5 s tail. Stability: duration that fits the event gives better results.
One sound per prompt. Layered sound (impact + debris + tail) = separate generations, mix in edit.

## Rules

- You cannot hear output. Never claim a variant sounds good. Report script metrics, list files, user picks by ear.
- Read `env dB` line (10 slices, dB below peak) for shape only: one clear bump = single event; several bumps = repeated events; flat = noise bed, likely miss. Seeds vary a lot - generate 4+.
- Same prompt + same seed (logged) = same sound.
- `--steps` default 8; higher rarely helps. `cfg_scale` and `negative_prompt` have no effect on this checkpoint - steer with prompt wording only.
- CUDA out of memory (4 GB laptop GPU) → `--device cpu` (slower, works).
- Variation of existing sound: repo CLI `$SA3_HOME/.venv/Scripts/stable-audio.exe --model small-sfx --init-audio in.wav --init-noise-level 0.5 -p "..." --duration 3 -o out.wav` (lower noise level = closer to original). Extend or patch a clip: `--inpaint-audio`, `--inpaint-start`, `--inpaint-end`. Repo CLI output is clamped - loud results clip; check by ear.

## License

Stability AI Community License: free for individuals and orgs under USD 1M annual revenue; user owns outputs. Text encoder (T5Gemma) also under Gemma Terms of Use. Above threshold → Stability Enterprise license.
