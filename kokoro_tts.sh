#!/usr/bin/env bash
# kokoro_tts.sh - Generate TTS via Kokoro and optionally send as WhatsApp voice note
#
# Usage:
#   kokoro_tts.sh "Text to speak"                    # prints WAV path
#   kokoro_tts.sh "Text to speak" +44123456789120       # generates + sends to WhatsApp
#
# Environment:
#   KOKORO_URL    - base URL for Kokoro TTS (default: http://<kokoro service IP>:7860)
#   KOKORO_VOICE  - voice to use (default: af_heart)

set -euo pipefail

KOKORO_URL="${KOKORO_URL:-http://127.0.0.1:7860}"
VOICE="${KOKORO_VOICE:-af_heart}"
TEXT="${1:-}"
TARGET="${2:-}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKSPACE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
FFMPEG="${WORKSPACE_DIR}/bin/ffmpeg"
TMP_DIR="/tmp/ava_tts"

if [[ -z "$TEXT" ]]; then
  echo "Usage: $0 \"Text to speak\" [whatsapp_number]" >&2
  exit 1
fi

mkdir -p "$TMP_DIR"

SESSION_HASH="ava_$(cat /proc/sys/kernel/random/uuid 2>/dev/null | tr -d '-' | head -c 12 || head /dev/urandom | tr -dc 'a-z0-9' | head -c 12)"

echo "[TTS] Submitting to Kokoro (voice: $VOICE)..." >&2

# Step 1: Join queue
TEXT_JSON=$(echo "$TEXT" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read().strip()))')
JOIN_RESP=$(curl -sf -X POST "${KOKORO_URL}/gradio_api/queue/join" \
  -H "Content-Type: application/json" \
  -d "{\"data\":[\"${VOICE}\",${TEXT_JSON},\"wav\",1],\"fn_index\":3,\"trigger_id\":27,\"session_hash\":\"${SESSION_HASH}\"}")

EVENT_ID=$(echo "$JOIN_RESP" | python3 -c 'import json,sys; print(json.load(sys.stdin)["event_id"])')
echo "[TTS] Queued: $EVENT_ID" >&2

# Step 2: Poll event stream
MEDIA_URL=""
while IFS= read -r line; do
  [[ "$line" == data:* ]] || continue
  JSON="${line#data: }"
  MSG=$(echo "$JSON" | python3 -c 'import json,sys; d=json.loads(sys.stdin.read()); print(d.get("msg",""))' 2>/dev/null || true)

  if [[ "$MSG" == "process_completed" ]]; then
    MEDIA_URL=$(echo "$JSON" | python3 -c '
import json, sys
d = json.loads(sys.stdin.read())
print(d["output"]["data"][0]["url"])
' 2>/dev/null || true)
    break
  elif [[ "$MSG" == "error" ]]; then
    echo "[TTS] ERROR from Kokoro: $JSON" >&2
    exit 1
  fi
done < <(curl -sf --max-time 60 \
  "${KOKORO_URL}/gradio_api/queue/data?session_hash=${SESSION_HASH}" \
  -H "Accept: text/event-stream")

if [[ -z "$MEDIA_URL" ]]; then
  echo "[TTS] Failed to get audio URL from Kokoro" >&2
  exit 1
fi

echo "[TTS] Audio ready: $MEDIA_URL" >&2

# Step 3: Download WAV locally (for reference / fallback)
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
WAV_FILE="${TMP_DIR}/tts_${TIMESTAMP}.wav"
curl -sf "$MEDIA_URL" -o "$WAV_FILE"
echo "[TTS] Saved: $WAV_FILE" >&2

# Step 4: Convert WAV → OGG/Opus before sending
OPUS_FILE="${TMP_DIR}/tts_${TIMESTAMP}.opus"
echo "[TTS] Converting to Opus..." >&2
if "${FFMPEG}" -i "$WAV_FILE" \
    -c:a libopus -b:a 32k -vbr on -compression_level 10 \
    -ar 24000 -ac 1 -application voip \
    "$OPUS_FILE" -y 2>/dev/null; then
  SEND_FILE="$OPUS_FILE"
  echo "[TTS] Converted: $OPUS_FILE" >&2
else
  echo "[TTS] Opus conversion failed, falling back to WAV" >&2
  SEND_FILE="$WAV_FILE"
fi

# Symlink latest for easy access
ln -sf "$SEND_FILE" "${TMP_DIR}/voice_latest.opus" 2>/dev/null || true
ln -sf "$WAV_FILE" "${TMP_DIR}/voice_latest.wav" 2>/dev/null || true

# Step 5: Send to WhatsApp (if target given)
if [[ -n "$TARGET" ]]; then
  echo "[TTS] Sending voice note to $TARGET..." >&2
  # Use local file path (file:// avoids SSRF guard)
  node "${SCRIPT_DIR}/send_whatsapp_media.mjs" \
    --to "$TARGET" \
    --mediaUrl "$SEND_FILE"
  echo "[TTS] Sent!" >&2
else
  echo "$SEND_FILE"
fi
