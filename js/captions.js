// Auto captions: the Whisper speech model runs for free in a background thread (see asr-worker.js).
// The first use downloads the model (about 40-80 MB), then the browser caches it.

export const isPhone = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

// Fast model on phones, more accurate one on computers. 'auto' picks for the device.
export function pickModel(choice) {
  if (choice === 'fast') return 'Xenova/whisper-tiny';
  if (choice === 'accurate') return 'Xenova/whisper-base';
  return isPhone ? 'Xenova/whisper-tiny' : 'Xenova/whisper-base';
}

let worker = null;
let pending = null; // { id, resolve, reject, onProgress }
let nextId = 1;

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./asr-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const m = e.data;
    if (!pending || m.id !== pending.id) return;
    if (m.type === 'progress') pending.onProgress?.(m.text);
    else if (m.type === 'done') { const p = pending; pending = null; p.resolve(m.chunks); }
    else if (m.type === 'error') { const p = pending; pending = null; p.reject(new Error(m.message)); }
  };
  worker.onerror = (e) => {
    if (pending) { const p = pending; pending = null; p.reject(new Error(e.message || 'Caption worker crashed')); }
    worker = null;
  };
  return worker;
}

// Stops the caption job that is running now. The clip is then made without captions.
export function cancelCaptions() {
  if (!pending) return false;
  const p = pending;
  pending = null;
  worker?.terminate();
  worker = null;
  p.reject(new Error('Captions skipped'));
  return true;
}

// audio: 16kHz mono Float32Array for the clip. offset: where the clip starts in the video (seconds).
// Returns [{start, end, text}] in video time.
export async function transcribeSamples(audio, offset = 0, { language = 'auto', model = 'auto', onProgress } = {}) {
  if (!audio || !audio.some((v) => Math.abs(v) > 0.001)) return [];
  if (pending) cancelCaptions();
  const total = audio.length / 16000;
  const started = Date.now();
  let last = 'Loading caption model...';
  const tick = setInterval(() => onProgress?.(`${last} ${Math.round((Date.now() - started) / 1000)}s`), 1000);
  try {
    const chunks = await new Promise((resolve, reject) => {
      const id = nextId++;
      pending = { id, resolve, reject, onProgress: (t) => { last = t; onProgress?.(t); } };
      const copy = audio.slice();
      getWorker().postMessage({ id, audio: copy, language, model: pickModel(model) }, [copy.buffer]);
    });
    return chunks
      .filter((c) => c.text && c.text.trim() && !/^\s*[\[(].*[\])]\s*$/.test(c.text))
      .map((c) => ({
        start: offset + Math.max(0, c.timestamp[0] ?? 0),
        end: offset + Math.min(total, c.timestamp[1] ?? (c.timestamp[0] ?? 0) + 2),
        text: c.text.trim(),
      }));
  } finally {
    clearInterval(tick);
  }
}

// Split long segments into short captions (a few words each), sharing time by word length.
export function splitIntoCaptions(segments, maxWords = 3) {
  const out = [];
  for (const seg of segments) {
    const words = seg.text.split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const totalChars = words.reduce((a, w) => a + w.length + 1, 0);
    const dur = Math.max(0.3, seg.end - seg.start);
    let t = seg.start;
    for (let i = 0; i < words.length; i += maxWords) {
      const group = words.slice(i, i + maxWords);
      const chars = group.reduce((a, w) => a + w.length + 1, 0);
      const d = (chars / totalChars) * dur;
      out.push({ start: t, end: t + d, text: group.join(' ') });
      t += d;
    }
  }
  return out;
}
