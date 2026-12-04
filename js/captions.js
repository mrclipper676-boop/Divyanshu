// Apne aap captions: Whisper model browser mein hi chalta hai (pehli baar ~80-150MB download hota hai, fir cache ho jata hai).

let asrCache = { model: null, pipe: null };

async function getPipeline(modelName, onProgress) {
  if (asrCache.model === modelName && asrCache.pipe) return asrCache.pipe;
  const { pipeline, env } = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1');
  env.allowLocalModels = false;
  const pipe = await pipeline('automatic-speech-recognition', modelName, {
    progress_callback: (p) => {
      if (p.status === 'progress' && p.total) {
        onProgress?.(`Model download: ${p.file} ${Math.round((p.loaded / p.total) * 100)}%`);
      }
    },
  });
  asrCache = { model: modelName, pipe };
  return pipe;
}

// Video file se 16kHz mono audio nikaalna.
export async function extractAudio(file, start = 0, end = null) {
  const buf = await file.arrayBuffer();
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(buf);
  } finally {
    ctx.close();
  }
  const s = Math.max(0, start);
  const e = Math.min(decoded.duration, end ?? decoded.duration);
  const len = Math.max(1, Math.ceil((e - s) * 16000));
  const off = new OfflineAudioContext(1, len, 16000);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start(0, s, e - s);
  const rendered = await off.startRendering();
  return rendered.getChannelData(0);
}

// Transcript: [{start, end, text}] video ke time ke hisaab se.
export async function transcribe(file, { start = 0, end = null, language = 'auto', model = 'Xenova/whisper-base', onProgress } = {}) {
  onProgress?.('Audio nikaal rahe hain...');
  const audio = await extractAudio(file, start, end);
  if (!audio.some((v) => Math.abs(v) > 0.001)) return [];
  onProgress?.('AI model load ho raha hai...');
  const pipe = await getPipeline(model, onProgress);
  onProgress?.('Awaaz se text bana rahe hain (thoda time lagega)...');
  const opts = { return_timestamps: true, chunk_length_s: 30, stride_length_s: 5, task: 'transcribe' };
  if (language !== 'auto') opts.language = language;
  const out = await pipe(audio, opts);
  const chunks = out.chunks || [{ timestamp: [0, audio.length / 16000], text: out.text }];
  return chunks
    .filter((c) => c.text && c.text.trim())
    .map((c) => ({
      start: start + (c.timestamp[0] ?? 0),
      end: start + (c.timestamp[1] ?? c.timestamp[0] + 2),
      text: c.text.trim(),
    }));
}

// Lambe segments ko chhote captions (2-4 words) mein todna, time ko words ke hisaab se baantna.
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
