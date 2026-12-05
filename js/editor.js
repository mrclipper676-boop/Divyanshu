// Video editor: canvas preview and MediaRecorder export.
// Everything runs in your browser; the video is never uploaded.

import { uid } from './store.js';

export const ASPECTS = {
  '9:16': [9, 16],
  '1:1': [1, 1],
  '4:5': [4, 5],
  '16:9': [16, 9],
};

export function defaultState() {
  return {
    start: 0,
    end: 0,
    aspect: '9:16',
    fit: 'fill', // fill = crop to fill the frame, fit = full video on a blurred background
    zoom: 1,
    panX: 0, // -1 .. 1
    panY: 0,
    speed: 1,
    volume: 1,
    texts: [], // {id, text, x, y, size, color, bg, start, end} (start/end in seconds within the clip, null = whole clip)
    captions: [], // {start, end, text} in video time
    captionsOn: true,
    captionStyle: { size: 64, color: '#ffffff', highlight: '#ffe600', y: 0.72, upper: true, box: false },
    watermark: '',
    progressBar: false,
    musicVolume: 0.25,
  };
}

export class Editor {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.preload = 'auto';
    this.music = document.createElement('audio');
    this.music.loop = true;
    this.state = defaultState();
    this.file = null;
    this.musicFile = null;
    this.duration = 0;
    this.playing = false;
    this.exporting = false;
    this.onTime = null;
    this.audio = null;
    this._raf = null;
    this.setOutputSize(720);
  }

  // ---------- Loading ----------

  async load(file) {
    this.pause();
    if (this.video.src) URL.revokeObjectURL(this.video.src);
    this.file = file;
    this.video.src = URL.createObjectURL(file);
    await new Promise((res, rej) => {
      this.video.onloadedmetadata = res;
      this.video.onerror = () => rej(new Error('This video file cannot be played. Try an MP4 (H.264) file.'));
    });
    this.duration = this.video.duration;
    const keep = this.state;
    this.state = { ...defaultState(), aspect: keep.aspect, captionStyle: keep.captionStyle, watermark: keep.watermark };
    this.state.end = this.duration;
    await this.seek(0);
  }

  loadMusic(file) {
    if (this.music.src) URL.revokeObjectURL(this.music.src);
    this.musicFile = file;
    this.music.src = file ? URL.createObjectURL(file) : '';
  }

  get loaded() {
    return !!this.file;
  }

  // ---------- Size ----------

  setOutputSize(longSide) {
    const [aw, ah] = ASPECTS[this.state.aspect] || ASPECTS['9:16'];
    let w, h;
    if (ah >= aw) { h = longSide; w = Math.round((longSide * aw) / ah); }
    else { w = longSide; h = Math.round((longSide * ah) / aw); }
    w -= w % 2; h -= h % 2;
    this.canvas.width = w;
    this.canvas.height = h;
  }

  set(patch) {
    const aspectChanged = patch.aspect && patch.aspect !== this.state.aspect;
    Object.assign(this.state, patch);
    if (aspectChanged) this.setOutputSize(Math.max(this.canvas.width, this.canvas.height));
    this.draw();
  }

  // ---------- Audio graph (preview + export) ----------

  ensureAudio() {
    if (this.audio) return this.audio;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const vSrc = ctx.createMediaElementSource(this.video);
    const mSrc = ctx.createMediaElementSource(this.music);
    const vGain = ctx.createGain();
    const mGain = ctx.createGain();
    const mix = ctx.createGain();
    const speakers = ctx.createGain();
    const recordDest = ctx.createMediaStreamDestination();
    vSrc.connect(vGain).connect(mix);
    mSrc.connect(mGain).connect(mix);
    mix.connect(speakers).connect(ctx.destination);
    mix.connect(recordDest);
    this.audio = { ctx, vGain, mGain, speakers, recordDest };
    return this.audio;
  }

  applyAudioLevels() {
    if (!this.audio) return;
    this.audio.vGain.gain.value = this.state.volume;
    this.audio.mGain.gain.value = this.musicFile ? this.state.musicVolume : 0;
  }

  // ---------- Playback ----------

  async seek(t) {
    const target = Math.min(Math.max(t, 0), this.duration || 0);
    if (Math.abs(this.video.currentTime - target) < 0.01 && this.video.readyState >= 2) {
      this.draw();
      return;
    }
    await new Promise((res) => {
      const done = () => { this.video.removeEventListener('seeked', done); res(); };
      this.video.addEventListener('seeked', done);
      this.video.currentTime = target;
      setTimeout(done, 1500);
    });
    this.draw();
    this.onTime?.(this.video.currentTime);
  }

  async play() {
    if (!this.loaded || this.playing) return;
    const a = this.ensureAudio();
    await a.ctx.resume();
    this.applyAudioLevels();
    const { start, end } = this.state;
    if (this.video.currentTime < start || this.video.currentTime >= end - 0.05) await this.seek(start);
    this.video.playbackRate = this.state.speed;
    this.video.preservesPitch = true;
    if (this.musicFile) {
      this.music.currentTime = Math.max(0, (this.video.currentTime - start) / this.state.speed);
      this.music.play().catch(() => {});
    }
    await this.video.play();
    this.playing = true;
    // Browsers pause animation frames in background tabs; timeupdate still fires, so keep going from it.
    this.video.ontimeupdate = () => {
      if (!this.playing || !document.hidden) return;
      this.draw();
      this.onTime?.(this.video.currentTime);
      if (this.video.currentTime >= this.state.end || this.video.ended) {
        this.pause();
        this._onEnd?.();
      }
    };
    this._loop();
  }

  pause() {
    this.video.pause();
    this.music.pause();
    this.playing = false;
    cancelAnimationFrame(this._raf);
    this.draw();
    this.onTime?.(this.video.currentTime);
  }

  _loop() {
    const tick = () => {
      if (!this.playing) return;
      this.draw();
      this.onTime?.(this.video.currentTime);
      if (this.video.currentTime >= this.state.end || this.video.ended) {
        this.pause();
        this._onEnd?.();
        return;
      }
      this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  }

  // ---------- Drawing ----------

  draw() {
    const { ctx, canvas, video } = this;
    if (!this.loaded || video.readyState < 2) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return;
    }
    this._paint((...a) => ctx.drawImage(video, ...a), video.videoWidth, video.videoHeight, video.currentTime);
  }

  // Paints one frame. drawSrc(...drawImage args) draws the source image; tVideo is the frame's time in the video.
  _paint(drawSrc, vw, vh, tVideo) {
    const { ctx, canvas, state } = this;
    const W = canvas.width, H = canvas.height;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    if (state.fit === 'fit') {
      // Blur background
      const sBg = Math.max(W / vw, H / vh);
      ctx.save();
      ctx.filter = 'blur(24px) brightness(0.6)';
      drawSrc((W - vw * sBg) / 2 - 20, (H - vh * sBg) / 2 - 20, vw * sBg + 40, vh * sBg + 40);
      ctx.restore();
      const s = Math.min(W / vw, H / vh) * state.zoom;
      const dw = vw * s, dh = vh * s;
      const dx = (W - dw) / 2 + state.panX * (W / 2);
      const dy = (H - dh) / 2 + state.panY * (H / 2);
      drawSrc(dx, dy, dw, dh);
    } else {
      // Crop to fill
      const s = Math.max(W / vw, H / vh) * state.zoom;
      const sw = W / s, sh = H / s;
      const maxX = (vw - sw) / 2, maxY = (vh - sh) / 2;
      const sx = (vw - sw) / 2 + state.panX * maxX;
      const sy = (vh - sh) / 2 + state.panY * maxY;
      drawSrc(sx, sy, sw, sh, 0, 0, W, H);
    }

    const tClip = (tVideo - state.start) / state.speed;
    const unit = H / 1920; // all sizes are relative to 1080x1920

    // Text overlays
    for (const t of state.texts) {
      if (t.start != null && tClip < t.start) continue;
      if (t.end != null && tClip > t.end) continue;
      this._text(t.text, t.x * W, t.y * H, t.size * unit, t.color, t.bg ? 'rgba(0,0,0,0.6)' : null, W * 0.9);
    }

    // Captions
    if (state.captionsOn && state.captions.length) {
      const cap = state.captions.find((c) => tVideo >= c.start && tVideo < c.end);
      if (cap) {
        const cs = state.captionStyle;
        const text = cs.upper ? cap.text.toUpperCase() : cap.text;
        this._text(text, W / 2, cs.y * H, cs.size * unit, cs.color, cs.box ? 'rgba(0,0,0,0.65)' : null, W * 0.88, cs.highlight);
      }
    }

    // Watermark
    if (state.watermark) {
      ctx.save();
      ctx.globalAlpha = 0.7;
      ctx.font = `600 ${Math.round(34 * unit)}px Inter, system-ui, sans-serif`;
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.shadowColor = 'rgba(0,0,0,0.8)';
      ctx.shadowBlur = 6 * unit;
      ctx.fillText(state.watermark, W - 30 * unit, 40 * unit);
      ctx.restore();
    }

    // Progress bar
    if (state.progressBar) {
      const p = Math.min(1, Math.max(0, (tVideo - state.start) / Math.max(0.01, state.end - state.start)));
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.fillRect(0, H - 10 * unit, W, 10 * unit);
      ctx.fillStyle = state.captionStyle.highlight || '#ffe600';
      ctx.fillRect(0, H - 10 * unit, W * p, 10 * unit);
    }
  }

  // Bold outlined text with word wrap. With a highlight color, the last word uses it.
  _text(text, cx, cy, size, color, bg, maxWidth, highlight) {
    if (!text) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.font = `900 ${Math.round(size)}px Inter, "Arial Black", system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const words = String(text).split(/\s+/);
    const lines = [];
    let line = [];
    for (const w of words) {
      const test = [...line, w].join(' ');
      if (ctx.measureText(test).width > maxWidth && line.length) { lines.push(line); line = [w]; }
      else line.push(w);
    }
    if (line.length) lines.push(line);
    const lh = size * 1.18;
    const top = cy - ((lines.length - 1) * lh) / 2;
    const space = ctx.measureText(' ').width;
    lines.forEach((ws, li) => {
      const lineText = ws.join(' ');
      const width = ctx.measureText(lineText).width;
      let x = cx - width / 2;
      const y = top + li * lh;
      if (bg) {
        ctx.fillStyle = bg;
        const pad = size * 0.25;
        ctx.beginPath();
        ctx.roundRect?.(x - pad, y - lh / 2, width + pad * 2, lh, size * 0.2);
        if (!ctx.roundRect) ctx.rect(x - pad, y - lh / 2, width + pad * 2, lh);
        ctx.fill();
      }
      ws.forEach((w, wi) => {
        const isLast = li === lines.length - 1 && wi === ws.length - 1;
        ctx.lineWidth = Math.max(2, size * 0.14);
        ctx.strokeStyle = '#000';
        ctx.lineJoin = 'round';
        ctx.strokeText(w, x, y);
        ctx.fillStyle = highlight && isLast && words.length > 1 ? highlight : color;
        ctx.fillText(w, x, y);
        x += ctx.measureText(w).width + space;
      });
    });
    ctx.restore();
  }

  // ---------- Text helpers ----------

  addText(text, opts = {}) {
    const t = { id: uid(), text, x: 0.5, y: 0.15, size: 72, color: '#ffffff', bg: true, start: null, end: null, ...opts };
    this.state.texts.push(t);
    this.draw();
    return t;
  }

  // ---------- Export ----------

  static pickMime() {
    const types = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    return types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  }

  // Picks the fast path (direct encoding, several times faster than real time) when it can,
  // otherwise records the clip while it plays.
  async export(opts = {}) {
    if (this.canExportFast()) {
      try {
        const blob = await this.exportFast(opts);
        this.lastExportMode = 'fast';
        return blob;
      } catch (err) {
        console.warn('Fast export failed, using normal export:', err);
      }
    }
    this.lastExportMode = 'normal';
    return this.exportRealtime(opts);
  }

  canExportFast() {
    const s = this.state;
    return !!(window.VideoEncoder && window.VideoDecoder && window.AudioEncoder && window.OffscreenCanvas)
      && s.speed === 1 && Math.abs(s.volume - 1) < 0.001 && !this.musicFile;
  }

  async exportFast({ longSide = 1920, onProgress } = {}) {
    const mb = await import('./vendor/mediabunny.min.js');
    this.pause();
    const prevSize = Math.max(this.canvas.width, this.canvas.height);
    this.setOutputSize(longSide);
    const W = this.canvas.width, H = this.canvas.height;
    // Draw on a separate canvas so the on-screen preview is not disturbed.
    const work = document.createElement('canvas');
    work.width = W;
    work.height = H;
    const screenCanvas = this.canvas, screenCtx = this.ctx;
    this.setOutputSize(prevSize);
    const { start, end } = this.state;

    const videoCodec = (await mb.getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], { width: W, height: H })) || null;
    if (!videoCodec) throw new Error('No video encoder available');
    const audioCodec = await mb.getFirstEncodableAudioCodec(['aac', 'opus']);
    if (!audioCodec) throw new Error('No audio encoder available');

    const input = new mb.Input({ source: new mb.BlobSource(this.file), formats: mb.ALL_FORMATS });
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new mb.BufferTarget() });
    let tsOffset = null;
    const conversion = await mb.Conversion.init({
      input,
      output,
      trim: { start, end },
      showWarnings: false,
      video: {
        codec: videoCodec,
        frameRate: 30,
        forceTranscode: true,
        quality: mb.QUALITY_HIGH,
        processedWidth: W,
        processedHeight: H,
        process: (sample) => {
          // Sample timestamps may be relative to the trim start; normalise to video time.
          if (tsOffset === null) tsOffset = sample.timestamp < start - 0.5 ? start : 0;
          const t = sample.timestamp + tsOffset;
          this.canvas = work;
          this.ctx = work.getContext('2d');
          try {
            this._paint((...a) => sample.draw(this.ctx, ...a), sample.displayWidth, sample.displayHeight, t);
          } finally {
            this.canvas = screenCanvas;
            this.ctx = screenCtx;
          }
          return work;
        },
      },
      audio: { codec: audioCodec, numberOfChannels: 2, sampleRate: 48000 },
    });
    if (!conversion.isValid) throw new Error('This video cannot be converted quickly');
    conversion.onProgress = (p) => onProgress?.(p);
    this.exporting = true;
    try {
      await conversion.execute();
    } finally {
      this.exporting = false;
      this.draw();
    }
    return new Blob([output.target.buffer], { type: 'video/mp4' });
  }

  async exportRealtime({ longSide = 1920, onProgress } = {}) {
    if (!this.loaded) throw new Error('Upload a video first.');
    if (!window.MediaRecorder) throw new Error('This browser cannot export video. Use Chrome or Edge.');
    this.pause();
    const prevSize = Math.max(this.canvas.width, this.canvas.height);
    this.setOutputSize(longSide);
    const a = this.ensureAudio();
    await a.ctx.resume();
    this.applyAudioLevels();
    a.speakers.gain.value = 0; // mute speakers while exporting

    const mime = Editor.pickMime();
    const stream = this.canvas.captureStream(30);
    a.recordDest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    const rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: longSide >= 1920 ? 10_000_000 : 5_000_000 });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const stopped = new Promise((res) => (rec.onstop = res));

    this.exporting = true;
    try {
      await this.seek(this.state.start);
      this.draw();
      rec.start(250);
      const total = this.state.end - this.state.start;
      const prevOnTime = this.onTime;
      this.onTime = (t) => {
        prevOnTime?.(t);
        onProgress?.(Math.min(1, (t - this.state.start) / total));
      };
      const ended = new Promise((res) => (this._onEnd = res));
      await this.play();
      await ended;
      this._onEnd = null;
      this.onTime = prevOnTime;
      rec.stop();
      await stopped;
    } finally {
      this.exporting = false;
      a.speakers.gain.value = 1;
      this.setOutputSize(prevSize);
      this.draw();
    }
    const type = (rec.mimeType || mime || 'video/webm').split(';')[0];
    return new Blob(chunks, { type });
  }
}
