"""Generate per-scene Arabic (Iraqi) narration with Edge TTS and build the timeline.

Outputs:
  promo/build/audio/<id>.mp3   one narration clip per scene
  promo/build/timeline.json    scene start/duration (seconds), derived from narration length
"""
import asyncio
import json
import os
import subprocess

import ssl

import edge_tts
import edge_tts.communicate as _ec

# Sandbox only: edge-tts pins certifi's CA file, which lacks the egress proxy CA.
# Trust the proxy bundle instead (verification stays enabled) and use the HTTPS proxy.
_CCR_BUNDLE = "/root/.ccr/ca-bundle.crt"
if os.path.exists(_CCR_BUNDLE):
    _ec.SSL_CTX = ssl.create_default_context(cafile=_CCR_BUNDLE)
PROXY = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")

HERE = os.path.dirname(os.path.abspath(__file__))
BUILD = os.path.join(HERE, "build")
AUDIO = os.path.join(BUILD, "audio")
VOICE = "ar-IQ-BasselNeural"   # Iraqi male (Edge). Rate tuned for a clear promo read.
RATE = "+0%"
PAD = 0.9      # silence after each narration before the next scene
MIN_DUR = 4.0  # minimum scene length in seconds


def probe_duration(path: str) -> float:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", path],
        capture_output=True, text=True, check=True).stdout.strip()
    return float(out)


async def synth(text: str, path: str) -> None:
    await edge_tts.Communicate(text, VOICE, rate=RATE, proxy=PROXY).save(path)


async def main() -> None:
    with open(os.path.join(HERE, "narration.json"), encoding="utf-8") as f:
        data = json.load(f)
    os.makedirs(AUDIO, exist_ok=True)

    scenes = []
    t = 0.0
    for scene in data["scenes"]:
        mp3 = os.path.join(AUDIO, f"{scene['id']}.mp3")
        await synth(scene["text"], mp3)
        speech = probe_duration(mp3)
        dur = max(MIN_DUR, speech + PAD)
        scenes.append({
            "id": scene["id"],
            "start": round(t, 3),
            "duration": round(dur, 3),
            "speech": round(speech, 3),
            "audio": f"audio/{scene['id']}.mp3",
        })
        t += dur
        print(f"{scene['id']:10s} speech={speech:6.2f}s  scene={dur:6.2f}s")

    with open(os.path.join(BUILD, "timeline.json"), "w", encoding="utf-8") as f:
        json.dump({"total": round(t, 3), "scenes": scenes}, f, ensure_ascii=False, indent=2)
    print(f"TOTAL {t:.2f}s")


if __name__ == "__main__":
    os.makedirs(BUILD, exist_ok=True)
    asyncio.run(main())
