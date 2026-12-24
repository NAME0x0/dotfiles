"""Generate sound effects with Stable Audio 3 Small SFX, then trim, fade and normalize them.

Run with the stable-audio-3 venv interpreter (created by setup.sh):

    "$HOME/.stable-audio-3/.venv/Scripts/python.exe" gen_sfx.py -p "glass bottle shattering on concrete" -d 2

(SA3_HOME moves the install; HF_HOME and TORCH_HOME move the weights and caches.)
"""

import argparse
import json
import os
import random
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

# Set HF_HOME / TORCH_HOME to keep the ~3.5 GB of weights off the system drive.
# With HF_HOME moved, the HF login token still lives in the default location. Point
# the hub client at it instead of copying the secret into the moved cache.
_DEFAULT_TOKEN = Path.home() / ".cache" / "huggingface" / "token"
if (
    "HF_HOME" in os.environ
    and "HF_TOKEN" not in os.environ
    and "HF_TOKEN_PATH" not in os.environ
    and not (Path(os.environ["HF_HOME"]) / "token").exists()
    and _DEFAULT_TOKEN.exists()
):
    os.environ["HF_TOKEN_PATH"] = str(_DEFAULT_TOKEN)

try:
    import numpy as np  # noqa: E402
    import soundfile as sf  # noqa: E402
    import torch  # noqa: E402
    from stable_audio_3 import StableAudioModel  # noqa: E402
except ImportError as exc:
    sys.exit(
        f"Missing dependency ({exc}).\n"
        "Run with the venv python in SA3_HOME (default ~/.stable-audio-3), or run setup.sh first."
    )

MODEL = "small-sfx"
MODEL_URL = "https://huggingface.co/stabilityai/stable-audio-3-small-sfx"
SFX_TAG = "TrackType: SFX"
MAX_SECONDS = 120.0


def to_db(value):
    return 20.0 * np.log10(max(float(value), 1e-12))


def slugify(text, limit=40):
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug[:limit].rstrip("-") or "sfx"


def clean(audio, sr, gate_db, peak_db, fade_ms):
    """Trim near-silence at both ends, fade the edges, normalize the peak.

    audio is (channels, samples) float32. The gate is relative to the clip peak,
    so quiet generations are trimmed the same way as loud ones.
    """
    env = np.abs(audio).max(axis=0)
    peak = float(env.max()) if env.size else 0.0
    stats = {"raw_peak_dbfs": round(to_db(peak), 2)}
    if peak == 0.0:
        stats["silent"] = True
        return audio, stats

    loud = np.flatnonzero(env > peak * 10 ** (-gate_db / 20))
    start = max(int(loud[0]) - int(0.005 * sr), 0)  # 5 ms pre-roll keeps the attack
    end = min(int(loud[-1]) + int(0.05 * sr), audio.shape[1])  # 50 ms pad past the tail
    out = audio[:, start:end].copy()

    n = out.shape[1]
    fade_in = min(int(0.002 * sr), n)
    fade_out = min(int(fade_ms / 1000 * sr), n)
    if fade_in:
        out[:, :fade_in] *= np.linspace(0.0, 1.0, fade_in, dtype=np.float32)
    if fade_out:
        out[:, n - fade_out :] *= np.linspace(1.0, 0.0, fade_out, dtype=np.float32)

    out_peak = float(np.abs(out).max())
    if out_peak > 0.0:
        out *= 10 ** (peak_db / 20) / out_peak

    stats["trim_lead_ms"] = round(start / sr * 1000)
    stats["trim_tail_ms"] = round((audio.shape[1] - end) / sr * 1000)
    return out, stats


def describe(audio, sr, frames=10):
    rms = np.sqrt(np.mean(np.square(audio, dtype=np.float64)))
    peak = np.abs(audio).max()
    # Loudness envelope: RMS of equal time slices, in dB below the peak. Shows the
    # shape of the sound (one burst, several events, or a flat noise bed).
    mono = audio.mean(axis=0)
    env = [
        round(to_db(np.sqrt(np.mean(np.square(part, dtype=np.float64)))) - to_db(peak))
        for part in np.array_split(mono, frames)
        if part.size
    ]
    return {
        "length_s": round(audio.shape[1] / sr, 3),
        "peak_dbfs": round(to_db(peak), 2),
        "rms_dbfs": round(to_db(rms), 2),
        "env_db": env,
    }


def parse_args():
    ap = argparse.ArgumentParser(
        description="Generate SFX variants with Stable Audio 3 Small SFX."
    )
    ap.add_argument(
        "-p", "--prompt", required=True, help="source + action/envelope + production"
    )
    ap.add_argument(
        "-d",
        "--duration",
        type=float,
        required=True,
        help=f"seconds (max {MAX_SECONDS:g}); match the event length plus a short tail",
    )
    ap.add_argument(
        "-n",
        "--variants",
        type=int,
        default=4,
        help="number of seeds to try (default 4)",
    )
    ap.add_argument(
        "--seed",
        type=int,
        default=-1,
        help="base seed; variant i uses seed+i (-1 = random)",
    )
    ap.add_argument(
        "-o", "--out-dir", default="sfx", help="output folder (default ./sfx)"
    )
    ap.add_argument("--name", help="file stem (default: slug of the prompt)")
    ap.add_argument(
        "--no-tag", action="store_true", help=f"do not prefix '{SFX_TAG}' to the prompt"
    )
    ap.add_argument(
        "--steps",
        type=int,
        default=8,
        help="sampling steps (default 8; more rarely helps)",
    )
    ap.add_argument("--device", help="cuda or cpu (auto-detected if omitted)")
    ap.add_argument("--no-half", action="store_true", help="disable fp16 on CUDA")
    ap.add_argument(
        "--raw", action="store_true", help="skip trim, fades and normalization"
    )
    ap.add_argument(
        "--peak-db",
        type=float,
        default=-1.0,
        help="normalize peak to this dBFS (default -1)",
    )
    ap.add_argument(
        "--gate-db",
        type=float,
        default=60.0,
        help="trim ends quieter than this many dB below the peak (default 60)",
    )
    ap.add_argument(
        "--fade-ms", type=float, default=30.0, help="fade-out length in ms (default 30)"
    )
    args = ap.parse_args()
    if not 0 < args.duration <= MAX_SECONDS:
        ap.error(f"--duration must be in (0, {MAX_SECONDS:g}]")
    if args.variants < 1:
        ap.error("--variants must be >= 1")
    return args


def main():
    args = parse_args()
    user_prompt = args.prompt.strip()
    prompt = user_prompt
    if not args.no_tag and not prompt.lower().startswith("tracktype:"):
        prompt = f"{SFX_TAG}, {prompt}"

    base_seed = args.seed if args.seed >= 0 else random.randrange(2**31 - args.variants)
    seeds = [base_seed + i for i in range(args.variants)]
    stem = args.name or slugify(user_prompt)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    print(f"Loading {MODEL}...", flush=True)
    t0 = time.perf_counter()
    try:
        model = StableAudioModel.from_pretrained(
            MODEL, device=args.device, model_half=not args.no_half
        )
    except Exception as exc:
        text = str(exc)
        if any(
            key in text for key in ("gated", "restricted", "401", "403", "Unauthorized")
        ):
            sys.exit(
                f"Model access denied. Accept the license at {MODEL_URL} "
                f"while logged in to Hugging Face, then retry.\n{text}"
            )
        raise
    print(f"Loaded in {time.perf_counter() - t0:.1f}s", flush=True)

    # Same call shape as the repo CLI (stable_audio_3/cli.py).
    sample_size = model.model_config["sample_size"]
    sr = model.model.sample_rate
    pretransform = model.model.pretransform
    keep = int(args.duration * sr)

    with open(out_dir / "sfx_log.jsonl", "a", encoding="utf-8") as log:
        for seed in seeds:
            t1 = time.perf_counter()
            try:
                # generate() hard-clamps decoded audio to [-1, 1], which clips loud
                # outputs. Take the latents and decode them here instead; clean()
                # then normalizes the unclipped waveform.
                latents = model.generate(
                    prompt=prompt,
                    duration=args.duration,
                    steps=args.steps,
                    seed=seed,
                    batch_size=1,
                    sample_size=sample_size,
                    return_latents=True,
                )
                with torch.inference_mode():
                    dtype = next(pretransform.parameters()).dtype
                    audio = pretransform.decode(latents.to(dtype))
            except torch.cuda.OutOfMemoryError:
                sys.exit("CUDA out of memory. Retry with --device cpu.")
            gen_s = time.perf_counter() - t1

            # (channels, samples), cut to the requested length like generate() does
            wav = audio[0, :, :keep].detach().float().cpu().numpy()
            stats = {}
            if not args.raw:
                wav, stats = clean(wav, sr, args.gate_db, args.peak_db, args.fade_ms)
            stats.update(describe(wav, sr))

            path = out_dir / f"{stem}_s{seed}.wav"
            # Raw output can exceed full scale; float WAV keeps it unclipped.
            sf.write(path, wav.T, sr, subtype="FLOAT" if args.raw else "PCM_24")

            row = {"file": str(path), "seed": seed, "gen_s": round(gen_s, 2), **stats}
            log.write(
                json.dumps(
                    {
                        "time": datetime.now(timezone.utc).isoformat(
                            timespec="seconds"
                        ),
                        "model": MODEL,
                        "prompt": prompt,
                        "duration_req": args.duration,
                        "steps": args.steps,
                        **row,
                    }
                )
                + "\n"
            )
            warn = "  WARNING: silent output" if stats.get("silent") else ""
            print(
                f"Saved {path}  ({row['length_s']}s, peak {row['peak_dbfs']} dBFS, "
                f"rms {row['rms_dbfs']} dBFS, gen {gen_s:.1f}s){warn}\n"
                f"  env dB: {' '.join(str(v) for v in row['env_db'])}",
                flush=True,
            )

    print("Done. Audition the variants by ear; metrics cannot judge quality.")


if __name__ == "__main__":
    main()
