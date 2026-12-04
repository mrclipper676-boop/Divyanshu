"""Synthesises the soundtrack (chiptune music + sound effects) for the 30 s video.
Usage: python3 video/audio.py out.wav"""
import sys, wave
import numpy as np

SR, DUR = 44100, 30.0
N = int(SR * DUR)
rng = np.random.default_rng(3)
music = np.zeros(N); sfx = np.zeros(N)

def note_hz(n):  # MIDI note -> Hz
    return 440.0 * 2 ** ((n - 69) / 12)

def env(n, a=0.005, r=0.08):
    e = np.ones(n); ia = max(1, int(a * SR)); ir = max(1, int(r * SR))
    e[:ia] = np.linspace(0, 1, ia); e[-ir:] *= np.linspace(1, 0, ir); return e

def add(buf, t, sig, gain=1.0):
    i = int(t * SR); j = min(N, i + len(sig))
    if i < N: buf[i:j] += sig[: j - i] * gain

def tone(freq, dur, kind='square', duty=0.5):
    tt = np.arange(int(dur * SR)) / SR; ph = (tt * freq) % 1
    if kind == 'square': return np.where(ph < duty, 1.0, -1.0)
    if kind == 'tri': return 4 * np.abs(ph - 0.5) - 1
    return np.sin(2 * np.pi * freq * tt)

def noise(dur): return rng.uniform(-1, 1, int(dur * SR))

def lowpass(x, k):  # simple one-pole
    y = np.empty_like(x); acc = 0.0
    for i, v in enumerate(x): acc += k * (v - acc); y[i] = acc
    return y

# ---------- music ----------
BEAT = 0.5  # 120 bpm
CHORDS = [(48, [60, 64, 67]), (43, [59, 62, 67]), (45, [57, 60, 64]), (41, [57, 60, 65])]  # C G Am F
melody = [72, 76, 79, 76, 74, 79, 74, 71, 72, 76, 81, 76, 77, 81, 77, 72]
t = 0.0; bar = 0
while t < 24.0:  # bouncy day theme
    root, chord = CHORDS[bar % 4]
    for b in range(4):
        tb = t + b * BEAT
        if tb >= 24: break
        add(music, tb, tone(note_hz(root), 0.42, 'tri') * env(int(0.42 * SR), r=0.15), 0.22)
        for e in range(2):  # eighth-note arpeggio
            n = chord[(b * 2 + e) % 3] + 12
            add(music, tb + e * 0.25, tone(note_hz(n), 0.2, 'square', 0.25) * env(int(0.2 * SR), r=0.12), 0.045)
        if bar >= 1:  # melody enters after the intro bar
            m = melody[(bar * 4 + b) % 16]
            add(music, tb, tone(note_hz(m), 0.45, 'square', 0.5) * env(int(0.45 * SR), r=0.2), 0.05)
        # soft hat + kick
        add(music, tb, lowpass(noise(0.03), 0.9) * env(int(0.03 * SR), r=0.02), 0.03)
        if b % 2 == 0:
            kt = np.arange(int(0.15 * SR)) / SR
            add(music, tb, np.sin(2 * np.pi * (110 - 300 * kt) * kt) * np.exp(-kt * 25), 0.18)
    t += 4 * BEAT; bar += 1

for i, (root, chord) in enumerate([(41, [65, 69, 72]), (43, [67, 71, 74]), (48, [64, 67, 72])]):  # dusk / night pads
    t0 = 24.0 + i * 2.0; d = 2.4 if i < 2 else 6.0
    pad = sum(tone(note_hz(n), d, 'tri') for n in chord) / 3 + 0.5 * tone(note_hz(root), d, 'sine')
    add(music, t0, pad * env(int(d * SR), a=0.4, r=1.2), 0.13)
for i, n in enumerate([72, 76, 79, 84, 88]):  # "day complete" bells
    d = 1.6; tt = np.arange(int(d * SR)) / SR
    add(music, 27.7 + i * 0.12, (np.sin(2 * np.pi * note_hz(n) * tt) + 0.3 * np.sin(4 * np.pi * note_hz(n) * tt)) * np.exp(-tt * 3), 0.09)

# ---------- sound effects ----------
def step():
    d = 0.06; return lowpass(noise(d), 0.25) * env(int(d * SR), 0.002, 0.05)
for t0, t1 in [(6.0, 9.5), (17.5, 18.1)]:
    t = t0 + 0.2
    while t < t1: add(sfx, t, step(), 0.5); t += 0.39

def chop():
    d = 0.25; tt = np.arange(int(d * SR)) / SR
    body = np.sin(2 * np.pi * 140 * tt) * np.exp(-tt * 22)
    return body + lowpass(noise(d), 0.35) * np.exp(-tt * 40) * 0.8
for h in [12.8, 13.6, 14.4, 15.2, 16.0]: add(sfx, h, chop(), 0.6)
for h in [12.0, 12.8, 13.6, 14.4, 15.2]:  # whoosh of the swing
    d = 0.5; tt = np.arange(int(d * SR)) / SR
    add(sfx, h + 0.55, lowpass(noise(0.25), 0.15) * np.sin(np.pi * np.arange(int(0.25 * SR)) / int(0.25 * SR)), 0.25)

d = 0.5; tt = np.arange(int(d * SR)) / SR  # leaves burst
add(sfx, 16.4, lowpass(noise(d), 0.5) * np.exp(-tt * 6), 0.45)

def pop(f0=520, f1=260, d=0.1):
    tt = np.arange(int(d * SR)) / SR
    return np.sin(2 * np.pi * (f0 + (f1 - f0) * tt / d / 2) * tt) * np.exp(-tt * 30)
for t in [16.55, 16.75, 16.95, 17.15, 17.35]: add(sfx, t, pop(300, 160, 0.12) + lowpass(noise(0.12), 0.4) * 0.5, 0.45)
for i in range(6):
    add(sfx, 18.6 + i * 0.8, pop(260, 420, 0.09), 0.18)          # jump
    add(sfx, 18.6 + i * 0.8 + 0.48, pop(700, 350, 0.08) + lowpass(noise(0.08), 0.5) * 0.4, 0.35)  # place
d = 1.0; tt = np.arange(int(d * SR)) / SR  # torch ignites
add(sfx, 25.9, lowpass(noise(d), 0.2) * np.exp(-tt * 3) * np.minimum(1, tt * 20), 0.5)
for k in range(30):  # crackle
    add(sfx, 26.2 + rng.uniform(0, 3.4), lowpass(noise(0.01), 0.7), 0.15)
d = 1.2; tt = np.arange(int(d * SR)) / SR  # title whoosh
add(sfx, 0.6, lowpass(noise(d), 0.08) * np.sin(np.pi * tt / d), 0.5)

mix = music + sfx
fade = np.ones(N); nf = int(0.7 * SR); fade[-nf:] = np.linspace(1, 0, nf); fade[: int(0.3 * SR)] = np.linspace(0, 1, int(0.3 * SR))
mix *= fade
mix = np.tanh(mix * 1.3) / np.tanh(1.3) * 0.85
pcm = (mix * 32767).astype(np.int16)
with wave.open(sys.argv[1], 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print('wrote', sys.argv[1])
