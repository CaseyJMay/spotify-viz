#!/usr/bin/env python3
"""Writes a 40 s, 124 BPM test track: 16 s groove, 8 s breakdown (no drums or
bass), then the drop. Stereo 48 kHz WAV."""
import math, random, struct, sys, wave
RATE, BPM, SECONDS = 48000, 124, 40
beat = 60 / BPM
random.seed(1)
out = wave.open(sys.argv[1], "wb"); out.setnchannels(2); out.setsampwidth(2); out.setframerate(RATE)
frames = bytearray()
for i in range(RATE * SECONDS):
    t = i / RATE; tb = t % beat; th = (t + beat / 2) % beat
    drums = not (16 <= t < 24)
    kick = math.sin(2 * math.pi * (50 + 120 * math.exp(-tb * 30)) * tb) * math.exp(-tb * 9) if drums else 0
    bass = 0.35 * math.sin(2 * math.pi * 55 * t) * (0.6 + 0.4 * math.sin(math.pi * tb / beat)) if drums else 0
    hat = (random.random() * 2 - 1) * 0.22 * math.exp(-th * 60) if drums else 0
    pad = 0.1 * (math.sin(2 * math.pi * 440 * t) + math.sin(2 * math.pi * 554 * t) + math.sin(2 * math.pi * 659 * t))
    v = max(-1, min(1, 0.5 * kick + bass + hat + pad))
    s = int(v * 30000); frames += struct.pack("<hh", s, s)
out.writeframes(bytes(frames)); out.close()
