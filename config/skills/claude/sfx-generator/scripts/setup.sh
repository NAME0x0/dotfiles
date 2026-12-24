#!/usr/bin/env bash
# One-time setup for the sfx-generator skill (Windows, Git Bash): installs Stable Audio 3
# into SA3_HOME (default ~/.stable-audio-3). Needs git, uv and an NVIDIA GPU for CUDA.
#
# Downloads ~3 GB now (Python 3.10, torch 2.7.1 CUDA 12.6, deps).
# Model weights (~3.5 GB) download on the first generation, into the Hugging Face cache
# (HF_HOME, default ~/.cache/huggingface). UV_PYTHON_INSTALL_DIR moves uv's Python.
# Before the first generation, accept the license (gated model) at:
#   https://huggingface.co/stabilityai/stable-audio-3-small-sfx
set -euo pipefail

ROOT="${SA3_HOME:-$HOME/.stable-audio-3}"
PY="$ROOT/.venv/Scripts/python.exe"

if [ ! -d "$ROOT/.git" ]; then
  git clone --depth 1 https://github.com/Stability-AI/stable-audio-3.git "$ROOT"
fi
cd "$ROOT"

if [ ! -x "$PY" ]; then
  uv venv --python 3.10 .venv
fi

# pyproject.toml maps torch to the CUDA index only on Linux, so on Windows `uv sync`
# installs the CPU-only build. Sync first, then replace torch with the CUDA build.
# The README's order (CUDA torch first, then `uv sync --no-install-package torch`)
# uninstalls torch on Windows and leaves it missing.
# Never run `uv sync` or `uv run` in this folder afterwards: both revert to CPU torch.
uv sync
uv pip install --python "$PY" torch==2.7.1+cu126 torchaudio==2.7.1+cu126 \
  --index-url https://download.pytorch.org/whl/cu126

"$PY" -c "import torch, stable_audio_3; print('torch', torch.__version__, '| CUDA available:', torch.cuda.is_available())"
echo "Setup done. Accept the model license before the first generation:"
echo "  https://huggingface.co/stabilityai/stable-audio-3-small-sfx"
