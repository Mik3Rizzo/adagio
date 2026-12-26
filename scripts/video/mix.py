"""Puts the pieces of the music together: out/mix.wav, from out/song.wav and out/piece*.f32."""
import json
import sys
import wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
OUT = HERE / "out"
SR = 48000
BEFORE = float(sys.argv[1])  # seconds of the song before a stretched piece
timeline = json.loads((HERE / "timeline.json").read_text())
music = timeline["music"]
rng = np.random.default_rng(1)

with wave.open(str(OUT / "song.wav")) as f:
    song = np.frombuffer(f.readframes(f.getnframes()), "<i2").reshape(-1, 2) / 32768

total = int(timeline["end"] * SR)
mix = np.zeros((total + SR, 2))
CROSS = int(0.012 * SR)  # each piece fades into the next

for i, piece in enumerate(music):
    length = int(round((piece["to"] - piece["at"]) * SR))
    if piece["rate"] == 1 and not piece["semitones"]:
        source, start = song, int(round(piece["song"] * SR))
    else:
        source = np.fromfile(OUT / f"piece{i}.f32", "<f4").reshape(-1, 2)
        start = int(round(BEFORE / piece["rate"] * SR))
    x = source[start - CROSS : start + length].copy()
    x = np.pad(x, ((0, length + CROSS - len(x)), (0, 0)))
    fade_in = CROSS if i else 2 * CROSS
    fade_out = CROSS if i else int(0.05 * SR)
    x[:fade_in] *= np.sin(np.linspace(0, np.pi / 2, fade_in))[:, None]
    x[-fade_out:] *= np.cos(np.linspace(0, np.pi / 2, fade_out))[:, None]
    at = int(round(piece["at"] * SR)) - CROSS
    skip = max(0, -at)
    mix[at + skip : at + len(x)] += x[skip:]

# The first piece stops short, and rings on in a small room.
size = int(1.6 * SR)
room = rng.standard_normal((size, 2)) * np.exp(-np.arange(size) / SR * 5.5)[:, None]
pitch = np.fft.rfftfreq(size, 1 / SR)
room = np.fft.irfft(np.fft.rfft(room, axis=0) * (1 / (1 + (pitch / 2600) ** 2))[:, None], size, axis=0)
room /= np.sqrt((room**2).sum(0))
stop = int(music[0]["to"] * SR)
start = stop - int(0.4 * SR)
sent = mix[start:stop] * np.linspace(0, 1, stop - start)[:, None]
n = len(sent) + size
mix[start : start + n] += 0.55 * np.fft.irfft(np.fft.rfft(sent, n, axis=0) * np.fft.rfft(room, n, axis=0), n, axis=0)

# A soft press on the button.
n = int(0.09 * SR)
t = np.arange(n) / SR
tap = np.sin(2 * np.pi * (150 + 260 * np.exp(-t * 90)) * t) * np.exp(-t * 60) + 0.25 * rng.standard_normal(n) * np.exp(-t * 420)
at = int(timeline["press"] * SR)
mix[at : at + n] += 0.2 * tap[:, None]

mix = mix[:total]
end = int(1.3 * SR)
mix[-end:] *= (np.cos(np.linspace(0, np.pi / 2, end)) ** 1.5)[:, None]
begin = int(0.02 * SR)
mix[:begin] *= np.linspace(0, 1, begin)[:, None]
with wave.open(str(OUT / "mix.wav"), "wb") as f:
    f.setnchannels(2)
    f.setsampwidth(2)
    f.setframerate(SR)
    f.writeframes((np.clip(mix * 0.8, -1, 1) * 32767).astype("<i2").tobytes())
