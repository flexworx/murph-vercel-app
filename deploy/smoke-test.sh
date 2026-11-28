#!/usr/bin/env bash
# Checks the whole stack through the same address the app uses. Prints PASS/FAIL per check.
# Round trip: Kokoro speaks a command, Whisper hears it back, Qwen turns a loose phrase into a command.
set -uo pipefail
BASE="${1:-http://127.0.0.1:${WEB_PORT:-8080}}"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
pass=0; fails=0
ok()  { printf '  \033[32mPASS\033[0m %s\n' "$*"; pass=$((pass+1)); }
bad() { printf '  \033[31mFAIL\033[0m %s\n' "$*"; fails=$((fails+1)); }

echo "Murph Reader smoke test against $BASE"

curl -fs "$BASE/healthz" | grep -q ok && ok "web server answers" || bad "web server (/healthz)"
curl -fs "$BASE/" | grep -q '<div id="root">' && ok "app page loads" || bad "app page"
curl -fsI "$BASE/" | grep -qi 'content-security-policy' && ok "security headers present" || bad "security headers"
CFG="$(curl -fs "$BASE/api/config.json")" && echo "$CFG" | grep -q llmModel && ok "config: $CFG" || bad "config.json"
# Pair: model management must NOT be reachable from outside (negative) / chat IS reachable (positive, below).
code="$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/llm/api/tags")"; [ "$code" = 404 ] && ok "Ollama admin endpoints are hidden (404)" || bad "Ollama admin endpoint returned $code (should be 404)"

VOICES="$(curl -fs "$BASE/api/tts/v1/audio/voices")" && echo "$VOICES" | grep -q af_heart && ok "Kokoro voices: $(echo "$VOICES" | grep -o '"[a-z][a-z]_[a-z_]*"' | wc -l) available" || bad "Kokoro voices list"

t0=$(date +%s%N)
curl -fs -X POST "$BASE/api/tts/v1/audio/speech" -H 'Content-Type: application/json' \
  -d '{"model":"kokoro","input":"Reader, pause the reading please.","voice":"af_heart","response_format":"mp3","speed":1}' -o "$TMP/say.mp3"
ms=$(( ($(date +%s%N) - t0) / 1000000 ))
size=$(stat -c %s "$TMP/say.mp3" 2>/dev/null || echo 0)
[ "$size" -gt 2000 ] && ok "Kokoro spoke a sentence: ${size} bytes of MP3 in ${ms} ms" || bad "Kokoro speech (${size} bytes)"

MODEL="$(echo "$CFG" | sed -n 's/.*"sttModel":"\([^"]*\)".*/\1/p')"
HEARD="$(curl -fs -X POST "$BASE/api/stt/v1/audio/transcriptions" -F "file=@$TMP/say.mp3" -F "model=$MODEL" -F language=en -F response_format=json)"
echo "$HEARD" | grep -qi 'pause' && ok "Whisper heard it back: $HEARD" || bad "Whisper transcription: $HEARD"

LLM="$(echo "$CFG" | sed -n 's/.*"llmModel":"\([^"]*\)".*/\1/p')"
t0=$(date +%s%N)
REPLY="$(curl -fs -X POST "$BASE/api/llm/api/chat" -H 'Content-Type: application/json' -d "{\"model\":\"$LLM\",\"stream\":false,\"think\":false,\"format\":\"json\",\"options\":{\"temperature\":0},\"messages\":[{\"role\":\"system\",\"content\":\"Reply with JSON only: {\\\"type\\\":\\\"pause\\\"} or {\\\"type\\\":\\\"resume\\\"} or {\\\"type\\\":\\\"none\\\"}.\"},{\"role\":\"user\",\"content\":\"hush for a second\"}]}")"
ms=$(( ($(date +%s%N) - t0) / 1000000 ))
echo "$REPLY" | grep -q 'pause' && ok "Qwen understood 'hush for a second' → pause (${ms} ms)" || bad "Qwen reply: $(echo "$REPLY" | head -c 300)"

if command -v nvidia-smi >/dev/null; then
  echo "  GPU memory in use: $(nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader)"
fi
echo
echo "$pass passed, $fails failed"
[ "$fails" -eq 0 ]
