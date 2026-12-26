"""Checks out/adagio.mp4 after make.mjs: single-frame flashes, the sound against the notes,
the keyboard's keys against both. Writes out/check.png, the frames around each scene's start."""
import json
import subprocess
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
OUT = HERE / "out"
VIDEO = str(OUT / "adagio.mp4")
SR = 48000
FPS = 60
timeline = json.loads((HERE / "timeline.json").read_text())
facts = json.loads((OUT / "notes.json").read_text())
scenes = timeline["scenes"]


def ffmpeg(*args):
    return subprocess.run(["ffmpeg", "-v", "error", *args], capture_output=True, check=True).stdout


def attack(sound, t, pitch):
    """Seconds from `t` to where the note is struck in the sound, None when it isn't clear."""
    f0 = 440 * 2 ** ((pitch - 69) / 12)
    size = 2048 if f0 > 200 else 4096
    times = np.arange(t - 0.13, t + 0.13, 0.005)
    window = np.hanning(size)
    k = np.arange(size) / SR
    waves = [window * np.exp(-2j * np.pi * f0 * m * k) for m in (1, 2, 3)]
    power = []
    for u in times:
        i = int(u * SR) - size // 2
        piece = sound[i : i + size] if i >= 0 and i + size <= len(sound) else np.zeros(size)
        power.append(sum(abs(np.dot(piece, w)) ** 2 for w in waves))
    level = np.log(np.array(power) + 1e-3)
    rise = level[8:] - level[:-8]
    best = int(np.argmax(rise))
    return times[best + 4] - t if rise[best] > 1.2 else None


def spread(name, seconds):
    ms = np.array(seconds) * 1000
    low, mid, high = np.percentile(ms, [25, 50, 75])
    print(f"{name:32s} {len(ms):3d} notes, median {mid:+.0f} ms, middle half {low:+.0f} to {high:+.0f}")


frames = np.frombuffer(ffmpeg("-i", VIDEO, "-vf", "scale=192:108", "-f", "rawvideo", "-pix_fmt", "gray", "-"), np.uint8).reshape(-1, 108, 192).astype(float)
change = np.abs(np.diff(frames, axis=0)).mean((1, 2))
flashes = [i / FPS for i in range(1, len(frames) - 1) if (least := min(change[i - 1], change[i])) > 1.2 and np.abs(frames[i + 1] - frames[i - 1]).mean() < 0.4 * least]
print(f"{len(frames)} frames, expected {round(timeline['end'] * FPS)}; flashes at {flashes or 'none'}")

sound = np.frombuffer(ffmpeg("-i", VIDEO, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"), "<f4")
for piece in timeline["music"]:
    found = []
    for note in facts["notes"]:
        t = piece["at"] + (note["start"] - piece["song"]) / piece["rate"]
        if piece["at"] + 0.1 < t < min(piece["to"], timeline["end"] - 1) - 0.2:
            found.append(attack(sound, t, note["pitch"] + piece["semitones"]))
    spread(f"sound after note, {piece['at']} to {piece['to']} s", [a for a in found if a is not None])

# When each key lights in the picture, in the play and hands scenes.
start, middle, end = scenes["play"], scenes["hands"], scenes["key"]
rows = {}
for y in (900, 990):
    raw = ffmpeg("-ss", str(start), "-i", VIDEO, "-t", str(end - start), "-vf", f"crop=1920:2:0:{y}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-")
    rows[y] = np.frombuffer(raw, np.uint8).reshape(-1, 2, 1920, 3)[:, 0].astype(int)
piece = next(p for p in timeline["music"] if p["at"] <= start < p["to"])
switch = middle + 1.784  # HAND in video.html
late, heard, dark = [], [], []
for note in facts["notes"]:
    t = piece["at"] + (note["start"] - piece["song"]) / piece["rate"]
    hand = "both" if t < middle else "L" if t < switch else "R"
    if not start + 0.1 < t < end - 0.1 or hand not in ("both", note["hand"]) or str(note["pitch"]) not in facts["keys"]:
        continue
    x, y = facts["keys"][str(note["pitch"])]
    pixel = rows[y][:, x]
    lit = pixel.max(1) - pixel.min(1) > 70
    ups = [start + i / FPS for i in range(1, len(lit)) if lit[i] and not lit[i - 1]]
    near = min(ups, key=lambda u: abs(u - t), default=None)
    if near is None or abs(near - t) > 0.12:
        dark.append((note["pitch"], round(t, 2)))
        continue
    late.append(near - t)
    struck = attack(sound, t, note["pitch"])
    if struck is not None:
        heard.append(t + struck - near)
spread("key lit after note", late)
spread("sound after key lit", heard)
print("notes with no key lit:", dark or "none")

around = [t for at in scenes.values() for t in (at - 2 / FPS, at + 1 / FPS, at + 1.2) if t >= 0]
pick = "+".join(f"eq(n,{round(t * FPS)})" for t in around)
ffmpeg("-y", "-i", VIDEO, "-vf", f"select='{pick}',scale=480:-2,tile=5x6:padding=6", "-frames:v", "1", "-fps_mode", "vfr", str(OUT / "check.png"))
