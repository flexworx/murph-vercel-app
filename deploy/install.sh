#!/usr/bin/env bash
# Installs or updates Murph Reader on the murph-voice VM. Safe to run again (it only changes what changed).
# Usage:  cd ~/murph-vercel-app/deploy && ./install.sh
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mSTOP: %s\033[0m\n' "$*"; exit 1; }

command -v docker >/dev/null || fail "Docker is not installed. Do Guide 1, step C3."
docker info >/dev/null 2>&1 || fail "Docker isn't usable by this user. Log out and back in (Guide 1, step C3), then run this again."
nvidia-smi >/dev/null 2>&1 || fail "The NVIDIA driver isn't working. Do Guide 1, step C2."
docker run --rm --gpus all ubuntu:24.04 nvidia-smi -L >/dev/null 2>&1 || fail "Docker can't see the GPU. Do Guide 1, step C4."

[ -f .env ] || cp .env.example .env
set -a; . ./.env; set +a

say "Downloading the voice, speech and Qwen engines (first time: about 15-25 GB, can take a while)"
docker compose pull kokoro whisper ollama

say "Building the Murph Reader app (runs its tests too)"
docker compose build web

say "Starting everything"
docker compose up -d

say "Waiting for the app to answer"
for i in $(seq 1 60); do curl -fs http://127.0.0.1:${WEB_PORT:-8080}/healthz >/dev/null && break; sleep 2; [ "$i" = 60 ] && fail "The app didn't start. Run: docker compose logs web"; done

# The engines take a little while to start; retry instead of failing on the first try.
retry() { local n=$1; shift; for i in $(seq 1 "$n"); do "$@" && return 0; sleep 5; done; return 1; }

say "Downloading Qwen (${LLM_MODEL})"
retry 24 docker compose exec -T ollama ollama pull "${LLM_MODEL}" \
  || fail "Couldn't download Qwen. Run: docker compose logs ollama"

say "Downloading the Whisper model (${STT_MODEL})"
retry 24 docker compose exec -T web wget -q -O- --post-data='' "http://whisper:8000/v1/models/${STT_MODEL}" >/dev/null \
  || fail "Couldn't download the Whisper model. Run: docker compose logs whisper"

say "Waiting for the Kokoro voices to load"
for i in $(seq 1 90); do curl -fs http://127.0.0.1:${WEB_PORT:-8080}/api/tts/v1/audio/voices | grep -q af_ && break; sleep 2; [ "$i" = 90 ] && fail "Kokoro didn't start. Run: docker compose logs kokoro"; done

say "Checking everything works"
./smoke-test.sh

if command -v tailscale >/dev/null; then
  say "Publishing the app privately to your Tailscale devices (HTTPS)"
  if sudo tailscale serve --bg "${WEB_PORT:-8080}"; then
    echo
    tailscale serve status || true
    echo
    echo "Open the https:// address above on your laptop or phone (with Tailscale on)."
  else
    echo "Tailscale Serve didn't start. Turn on 'HTTPS Certificates' in the Tailscale admin console (DNS page), then run:"
    echo "  sudo tailscale serve --bg ${WEB_PORT:-8080}"
  fi
else
  echo "Tailscale isn't installed. Do Guide 1, step C5, then run: sudo tailscale serve --bg ${WEB_PORT:-8080}"
fi
