# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = ["kokoro-onnx>=0.4.9,<0.5", "soundfile>=0.12,<1"]
# ///
# Speaks the text on stdin with Kokoro, an open text-to-speech model, into a WAV file. Run by voice.ts through `uv run --script`, which installs the two dependencies above once.
import sys

import soundfile
from kokoro_onnx import Kokoro

model, voices, voice, speed, output = sys.argv[1:6]
lang = sys.argv[6] if len(sys.argv) > 6 else "en-us"
text = sys.stdin.read().strip()
samples, rate = Kokoro(model, voices).create(text, voice=voice, speed=float(speed), lang=lang)
soundfile.write(output, samples, rate)
