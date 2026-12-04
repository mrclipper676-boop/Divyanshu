// Auto captions: the Whisper speech model runs in the browser for free.
// The first use downloads the model (about 40-250 MB), then the browser caches it.

let asrCache = { model: null, pipe: null };

async function getPipeline(modelName, onProgress) {
  if (asrCache.model === modelName && asrCache.pipe) return asrCache.pipe;
  const { pipeline, env } = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1');
  env.allowLocalModels = false;
  const pipe = await pipeline('automatic-speech-recognition', modelName, {
    progress_callback: (p) => {
      if (p.status === 'progress' && p.total) {
        onProgress?.(`Downloading caption model ${Math.round((p.loaded / p.total) * 100)}% (first time only)`);
      }
    },
  });
  asrCache = { model: modelName, pipe };
  return pipe;
}

// audio: 16kHz mono Float32Array for the clip. offset: where the clip starts in the video (seconds).
// Returns [{start, end, text}] in video time.
export async function transcribeSamples(audio, offset = 0, { language = 'auto', model = 'Xenova/whisper-base', onProgress } = {}) {
  if (!audio || !audio.some((v) => Math.abs(v) > 0.001)) return [];
  onProgress?.('Loading caption model...');
  const pipe = await getPipeline(model, onProgress);
  onProgress?.('Writing captions...');
  const opts = { return_timestamps: true, chunk_length_s: 30, stride_length_s: 5, task: 'transcribe' };
  if (language !== 'auto') opts.language = language;
  const out = await pipe(audio, opts);
  const total = audio.length / 16000;
  const chunks = out.chunks || [{ timestamp: [0, total], text: out.text }];
  return chunks
    .filter((c) => c.text && c.text.trim() && !/^\s*[\[(].*[\])]\s*$/.test(c.text))
    .map((c) => ({
      start: offset + Math.max(0, c.timestamp[0] ?? 0),
      end: offset + Math.min(total, c.timestamp[1] ?? (c.timestamp[0] ?? 0) + 2),
      text: c.text.trim(),
    }));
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
