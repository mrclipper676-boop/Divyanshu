// Runs the Whisper speech model in a background thread so the page never freezes.
// Uses the phone/computer GPU (WebGPU) when available, which is much faster.

let tf = null;
let cache = { key: null, pipe: null };

async function getPipe(model, device, post) {
  const key = model + '|' + device;
  if (cache.key === key) return cache.pipe;
  if (!tf) {
    tf = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1');
    tf.env.allowLocalModels = false;
  }
  const opts = {
    device,
    progress_callback: (p) => {
      if (p.status === 'progress' && p.total) post({ type: 'progress', text: `Downloading caption model ${Math.round((p.loaded / p.total) * 100)}% (first time only)` });
    },
  };
  opts.dtype = device === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8';
  const pipe = await tf.pipeline('automatic-speech-recognition', model, opts);
  cache = { key, pipe };
  return pipe;
}

async function hasWebGPU() {
  try {
    return !!(self.navigator.gpu && (await self.navigator.gpu.requestAdapter()));
  } catch {
    return false;
  }
}

self.onmessage = async (e) => {
  const { id, audio, language, model } = e.data;
  const post = (m) => self.postMessage({ id, ...m });
  try {
    let device = (await hasWebGPU()) ? 'webgpu' : 'wasm';
    let pipe;
    post({ type: 'progress', text: 'Loading caption model...' });
    try {
      pipe = await getPipe(model, device, post);
    } catch (err) {
      if (device !== 'webgpu') throw err;
      device = 'wasm';
      pipe = await getPipe(model, device, post);
    }
    post({ type: 'progress', text: `Writing captions (${device === 'webgpu' ? 'GPU' : 'CPU'})...` });
    const opts = { return_timestamps: true, chunk_length_s: 30, stride_length_s: 5, task: 'transcribe' };
    if (language && language !== 'auto') opts.language = language;
    const out = await pipe(audio, opts);
    post({ type: 'done', chunks: out.chunks || [{ timestamp: [0, audio.length / 16000], text: out.text }] });
  } catch (err) {
    post({ type: 'error', message: err?.message || String(err) });
  }
};
