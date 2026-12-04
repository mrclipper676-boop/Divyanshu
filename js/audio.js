// Audio analysis: decode a video's sound once, then find its best parts by loudness and speech activity.

export const RATE = 16000;

// Decodes the whole soundtrack to 16kHz mono. Returns null if the video has no readable audio.
export async function decodeAudio(file) {
  if (file.size > 3e9) throw new Error('This file is over 3 GB, which is too big for a browser. Cut it into smaller parts first.');
  let buf;
  try {
    buf = await file.arrayBuffer();
  } catch {
    throw new Error('Not enough memory to open this file. Try a smaller video or use a computer.');
  }
  const ctx = new OfflineAudioContext(1, 1, RATE);
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(buf);
  } catch {
    return null;
  }
  const n = decoded.length;
  const ch = decoded.numberOfChannels;
  const out = new Float32Array(n);
  for (let c = 0; c < ch; c++) {
    const d = decoded.getChannelData(c);
    for (let i = 0; i < n; i++) out[i] += d[i] / ch;
  }
  return out;
}

const WIN = 0.5; // seconds per analysis window

function loudness(samples) {
  const size = Math.round(RATE * WIN);
  const count = Math.floor(samples.length / size);
  const L = new Float32Array(count);
  for (let w = 0; w < count; w++) {
    let sum = 0;
    const off = w * size;
    for (let i = 0; i < size; i++) {
      const v = samples[off + i];
      sum += v * v;
    }
    L[w] = 20 * Math.log10(Math.sqrt(sum / size) + 1e-6);
  }
  return L;
}

function percentile(arr, p) {
  const s = Array.from(arr).sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * s.length)))];
}

// Returns [{start, end, score}] best first, non-overlapping.
export function findBestParts(samples, duration, { minSec = 20, maxSec = 60, count = 3 } = {}) {
  minSec = Math.max(3, minSec);
  maxSec = Math.max(minSec, maxSec);
  if (duration <= maxSec) return [{ start: 0, end: duration, score: 1 }];

  const target = Math.min(duration, Math.round((minSec + maxSec) / 2));

  if (!samples) {
    // No audio: spread clips evenly.
    const parts = [];
    const step = duration / count;
    for (let i = 0; i < count && i * step + target <= duration; i++) {
      const start = i * step + Math.max(0, (step - target) / 2);
      parts.push({ start, end: Math.min(duration, start + target), score: 0 });
    }
    return parts.length ? parts : [{ start: 0, end: Math.min(duration, target), score: 0 }];
  }

  const L = loudness(samples);
  const n = L.length;
  const floor = percentile(L, 0.2);
  const med = percentile(L, 0.5);
  const mean = L.reduce((a, b) => a + b, 0) / n;
  const std = Math.sqrt(L.reduce((a, b) => a + (b - mean) ** 2, 0) / n) || 1;
  const z = Array.from(L, (v) => (v - med) / std);
  const active = Array.from(L, (v) => (v > floor + 6 ? 1 : 0));

  // Prefix sums for fast window averages.
  const pz = [0], pa = [0];
  for (let i = 0; i < n; i++) { pz.push(pz[i] + z[i]); pa.push(pa[i] + active[i]); }
  const avg = (p, a, b) => (p[b] - p[a]) / Math.max(1, b - a);

  const len = Math.round(target / WIN);
  const hook = Math.round(3 / WIN);
  const scored = [];
  for (let s = 0; s + len <= n; s++) {
    const e = s + len;
    let peaks = 0;
    // Peaks: share of windows that are clearly louder than usual (laughing, shouting, hype).
    for (let i = s; i < e; i++) if (z[i] > 1.2) peaks++;
    const score = avg(pz, s, e) + 1.2 * avg(pa, s, e) + 2 * (peaks / len) + 0.6 * avg(pz, s, Math.min(e, s + hook));
    scored.push({ s, e, score });
  }
  scored.sort((a, b) => b.score - a.score);

  const gap = Math.round(2 / WIN);
  const picks = [];
  for (const c of scored) {
    if (picks.length >= count) break;
    if (picks.some((p) => c.s < p.e + gap && c.e > p.s - gap)) continue;
    picks.push(c);
  }

  // Snap start/end to quiet moments so clips don't cut words in half.
  const quietest = (from, to) => {
    let best = Math.max(0, Math.min(n - 1, from));
    for (let i = Math.max(0, from); i <= Math.min(n - 1, to); i++) if (L[i] < L[best]) best = i;
    return best;
  };
  const minW = Math.round(minSec / WIN), maxW = Math.round(maxSec / WIN);
  return picks.map((p) => {
    let s = quietest(p.s - Math.round(2 / WIN), p.s + Math.round(1 / WIN));
    let e = quietest(p.e - Math.round(3 / WIN), p.e + Math.round(3 / WIN)) + 1;
    if (e - s < minW) e = Math.min(n, s + minW);
    if (e - s > maxW) e = s + maxW;
    return { start: s * WIN, end: Math.min(duration, e * WIN), score: p.score };
  });
}
