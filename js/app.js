import { store, uid } from './store.js';
import { readScreenshots, detectSettings } from './rules.js';
import { decodeAudio, findBestParts, RATE } from './audio.js';
import { transcribeSamples, splitIntoCaptions, cancelCaptions, isPhone } from './captions.js';
import { Editor, ASPECTS } from './editor.js';

// ---------- Helpers ----------

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $('#app');

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmt(t) {
  if (!isFinite(t)) return '0:00';
  const m = Math.floor(t / 60);
  const s = Math.floor(t - m * 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), type === 'error' ? 7000 : 3500);
}
function copy(text) {
  navigator.clipboard?.writeText(text).then(() => toast('Copied ✓', 'ok'), () => toast('Could not copy', 'error'));
}
function baseName(name) {
  return name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]+/gi, '_').slice(0, 40) || 'video';
}
function dropzone(el, onFiles) {
  el.ondragover = (e) => { e.preventDefault(); el.classList.add('over'); };
  el.ondragleave = () => el.classList.remove('over');
  el.ondrop = (e) => { e.preventDefault(); el.classList.remove('over'); onFiles(e.dataTransfer.files); };
}

// Warnings when a clip breaks the rules.
function ruleWarnings(len, st, s) {
  const w = [];
  if (s.maxSec && len > s.maxSec + 0.5) w.push(`Clip is ${Math.round(len)}s, max is ${s.maxSec}s`);
  if (s.minSec && len < s.minSec - 0.5) w.push(`Clip is ${Math.round(len)}s, min is ${s.minSec}s`);
  if (s.captions && (!st.captionsOn || !st.captions.some((c) => c.end > st.start && c.start < st.end))) w.push('Captions are required');
  if (s.noWatermark && st.watermark) w.push('Watermarks are not allowed');
  if (s.aspect && s.aspect !== st.aspect) w.push(`Format should be ${s.aspect}`);
  return w;
}

// ---------- App state (videos and clips live in memory until the page is closed) ----------

const canvas = document.createElement('canvas');
canvas.className = 'preview-canvas';
const editor = new Editor(canvas);

const state = {
  videos: [], // {id, file, name, size, status, error, done}
  clips: [], // {id, videoId, name, blob, url, start, end, len, index, editState, warnings}
  running: false,
  stopRequested: false,
  editing: null, // {videoId, clipId, index}
  tab: 'cut',
};

window.addEventListener('beforeunload', (e) => {
  if (state.clips.length || state.running) { e.preventDefault(); e.returnValue = ''; }
});

// ---------- Router ----------

const pages = { rules: renderRules, videos: renderVideos, clips: renderClips, editor: renderEditor };

function route() {
  const name = location.hash.replace('#/', '') || 'rules';
  if (editor.playing && name !== 'editor' && !state.running) editor.pause();
  $$('nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === name));
  updateBadges();
  (pages[name] || renderRules)();
}
window.addEventListener('hashchange', route);

function updateBadges() {
  const v = $('#badge-videos'), c = $('#badge-clips');
  if (v) v.textContent = state.videos.length || '';
  if (c) c.textContent = state.clips.length || '';
}

function rulesSummary(s) {
  return `
    <div class="chips">
      <span class="chip">⏱ ${s.minSec}–${s.maxSec}s</span>
      <span class="chip">📐 ${esc(s.aspect)}</span>
      <span class="chip">💬 Captions ${s.captions ? 'on' : 'off'}</span>
      <span class="chip">✂️ ${s.clipsPerVideo} clip${s.clipsPerVideo > 1 ? 's' : ''} / video</span>
      ${s.noWatermark ? '<span class="chip warn">No watermark</span>' : ''}
      ${s.noMusic ? '<span class="chip warn">No music</span>' : ''}
    </div>`;
}

// ================= 1. RULES =================

function renderRules() {
  const s = store.get();
  app.innerHTML = `
    <section class="page">
      <div class="hero">
        <span class="step">Step 1</span>
        <h1>Campaign rules</h1>
        <p class="muted">Upload screenshots of the campaign rules. The text is read automatically and your clip settings are set from it.</p>
      </div>

      <div class="two-col">
        <div class="panel">
          <h2>📸 Rule screenshots</h2>
          <label class="drop small-drop" id="shotDrop">
            <input type="file" accept="image/*" multiple id="shots" hidden>
            <span class="big-ico">🖼️</span>
            <b>Drop screenshots here or tap to choose</b>
            <span class="muted small">You can pick several at once. Text is read on your device, for free.</span>
          </label>
          <div id="shotStatus" class="status"></div>
          <h2 class="mt">📝 Rules text</h2>
          <textarea id="rulesText" rows="12" placeholder="The text from your screenshots appears here. You can also type or paste rules.">${esc(s.rulesText)}</textarea>
          <div class="row wrap mt-s">
            <button class="btn" id="detect">✨ Detect settings from rules</button>
            <button class="btn ghost" id="clearRules">Clear</button>
          </div>
        </div>

        <div class="panel">
          <h2>⚙️ Clip settings</h2>
          <form class="form" id="setForm" onsubmit="return false">
            <div class="row">
              <label>Min length (sec)<input type="number" name="minSec" min="3" max="600" value="${s.minSec}"></label>
              <label>Max length (sec)<input type="number" name="maxSec" min="3" max="600" value="${s.maxSec}"></label>
            </div>
            <label>Format
              <div class="seg" id="aspectSeg">${Object.keys(ASPECTS).map((a) => `<button type="button" class="${s.aspect === a ? 'on' : ''}" data-aspect="${a}">${a}</button>`).join('')}</div>
            </label>
            <div class="row">
              <label>Clips per video<input type="number" name="clipsPerVideo" min="1" max="20" value="${s.clipsPerVideo}"></label>
              <label>Caption language
                <select name="language">
                  ${[['auto', 'Auto-detect'], ['english', 'English'], ['hindi', 'Hindi'], ['urdu', 'Urdu'], ['spanish', 'Spanish']].map(([v, l]) => `<option value="${v}" ${s.language === v ? 'selected' : ''}>${l}</option>`).join('')}
                </select>
              </label>
            </div>
            <label class="check"><input type="checkbox" name="captions" ${s.captions ? 'checked' : ''}> Add captions automatically</label>
            <label>Caption speed
              <select name="captionSpeed">
                ${[['auto', `Auto (${isPhone ? 'fast on this phone' : 'accurate on this computer'})`], ['fast', 'Fast (good for phones)'], ['accurate', 'Accurate (slower)']].map(([v, l]) => `<option value="${v}" ${s.captionSpeed === v ? 'selected' : ''}>${l}</option>`).join('')}
              </select>
            </label>
            <label class="check"><input type="checkbox" name="progressBar" ${s.progressBar ? 'checked' : ''}> Progress bar at the bottom</label>
            <label>Watermark / your handle ${s.noWatermark ? '<span class="warn-text">(rules say no watermarks)</span>' : ''}<input name="watermark" value="${esc(s.watermark)}" placeholder="@your_handle (leave empty for none)"></label>
            <label>Hashtags & tags for your post<input name="tags" value="${esc(s.tags)}" placeholder="#brand #clips @brand"></label>
          </form>
          ${s.notes.length ? `<h3>📌 Also from the rules</h3><ul class="notes">${s.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
          ${s.tags ? `<div class="caption-box mt-s"><p>${esc(s.tags)}</p><button class="btn small" id="copyTags">Copy</button></div>` : ''}
          <a class="btn primary big mt" href="#/videos">Next: add videos →</a>
        </div>
      </div>
    </section>`;

  const form = $('#setForm');
  form.oninput = form.onchange = () => {
    const f = new FormData(form);
    const minSec = Math.max(3, +f.get('minSec') || 20);
    const maxSec = Math.max(minSec, +f.get('maxSec') || 60);
    store.set({
      minSec, maxSec,
      clipsPerVideo: Math.min(20, Math.max(1, +f.get('clipsPerVideo') || 1)),
      language: f.get('language'),
      captionSpeed: f.get('captionSpeed'),
      captions: f.get('captions') === 'on',
      progressBar: f.get('progressBar') === 'on',
      watermark: f.get('watermark').trim(),
      tags: f.get('tags').trim(),
    });
  };
  $$('#aspectSeg button').forEach((b) => (b.onclick = () => { store.set({ aspect: b.dataset.aspect }); renderRules(); }));
  $('#rulesText').oninput = (e) => store.set({ rulesText: e.target.value });
  $('#clearRules').onclick = () => { store.set({ rulesText: '', notes: [], noWatermark: false, noMusic: false }); renderRules(); };
  if ($('#copyTags')) $('#copyTags').onclick = () => copy(store.get().tags);

  const applyDetect = (silent) => {
    const text = $('#rulesText').value;
    const d = detectSettings(text);
    const cur = store.get();
    const patch = { rulesText: text, notes: d.notes, noWatermark: d.noWatermark, noMusic: d.noMusic };
    if (d.minSec) patch.minSec = d.minSec;
    if (d.maxSec) patch.maxSec = d.maxSec;
    if (d.minSec && !d.maxSec) patch.maxSec = Math.max(d.minSec, cur.maxSec);
    if (d.maxSec && !d.minSec) patch.minSec = Math.min(d.maxSec, cur.minSec);
    if (d.aspect) patch.aspect = d.aspect;
    if (d.captions !== null) patch.captions = d.captions;
    if (d.tags.length) patch.tags = d.tags.join(' ');
    if (d.noWatermark) patch.watermark = '';
    store.set(patch);
    renderRules();
    const found = [d.minSec || d.maxSec ? 'length' : '', d.aspect ? 'format' : '', d.captions !== null ? 'captions' : '', d.tags.length ? 'tags' : ''].filter(Boolean);
    if (!silent) toast(found.length ? `Detected: ${found.join(', ')} ✓` : 'No settings found in the text. Set them by hand.', found.length ? 'ok' : 'info');
    return found;
  };
  $('#detect').onclick = () => applyDetect(false);

  const handleShots = async (files) => {
    files = [...files].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    const status = (m) => $('#shotStatus') && ($('#shotStatus').textContent = m);
    try {
      status('Starting the text reader (first time downloads ~10 MB)...');
      const texts = await readScreenshots(files, status);
      const box = $('#rulesText');
      box.value = [box.value.trim(), ...texts].filter(Boolean).join('\n\n');
      const found = applyDetect(true);
      $('#shotStatus').textContent = `✓ Read ${files.length} screenshot${files.length > 1 ? 's' : ''}${found.length ? ` · detected ${found.join(', ')}` : ''}. Check the text and settings.`;
      toast('Rules read from screenshots ✓', 'ok');
    } catch (err) {
      status('❌ Could not read the screenshots: ' + err.message);
    }
  };
  $('#shots').onchange = (e) => handleShots(e.target.files);
  dropzone($('#shotDrop'), handleShots);
}

// ================= 2. VIDEOS =================

const BLOCKED_HOSTS = /(youtube\.com|youtu\.be|twitch\.tv|kick\.com|instagram\.com|tiktok\.com|facebook\.com|fb\.watch|x\.com|twitter\.com|rumble\.com)$/i;

function addVideos(files) {
  const vids = [...files].filter((f) => f.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|m4v)$/i.test(f.name));
  for (const f of vids) state.videos.push({ id: uid(), file: f, name: f.name, size: f.size, status: 'Waiting', done: false, error: '' });
  if (vids.length) toast(`${vids.length} video${vids.length > 1 ? 's' : ''} added ✓`, 'ok');
  else toast('No video files found there.', 'error');
  updateBadges();
}

async function fetchLink(url) {
  let u;
  try { u = new URL(url.trim()); } catch { throw new Error('That is not a valid link.'); }
  if (BLOCKED_HOSTS.test(u.hostname)) {
    throw new Error('Links from YouTube, Twitch, Kick, Instagram, TikTok and similar sites cannot be downloaded inside a browser. Download the video first, then upload the file.');
  }
  let res;
  try { res = await fetch(u.href); } catch { throw new Error('This site does not allow downloads from other websites. Download the video and upload the file instead.'); }
  if (!res.ok) throw new Error(`The link returned an error (${res.status}).`);
  const blob = await res.blob();
  if (!blob.type.startsWith('video/')) throw new Error('That link is not a video file. Use a direct link to an .mp4 file.');
  const name = decodeURIComponent(u.pathname.split('/').pop() || 'video.mp4');
  return new File([blob], name, { type: blob.type });
}

function renderVideos() {
  const s = store.get();
  const waiting = state.videos.filter((v) => !v.done && !v.error).length;
  app.innerHTML = `
    <section class="page">
      <div class="hero">
        <span class="step">Step 2</span>
        <h1>Add videos</h1>
        <p class="muted">Add your campaign videos. Each one is cut into its best parts, sized and captioned using your rules.</p>
      </div>

      <div class="two-col wide-left">
        <div>
          <div class="panel">
            <div class="row wrap">
              <label class="btn primary">🎬 Choose videos<input type="file" accept="video/*" multiple id="vidFiles" hidden></label>
              <label class="btn">📁 Choose a folder<input type="file" id="vidFolder" webkitdirectory multiple hidden></label>
            </div>
            <label class="drop small-drop mt-s" id="vidDrop">
              <span class="big-ico">⬇️</span>
              <b>Or drop videos here</b>
              <span class="muted small">MP4 works best. Videos stay on your device.</span>
            </label>
            <div class="row mt-s">
              <input id="link" placeholder="Or paste a direct video link (.mp4)">
              <button class="btn" id="addLink">Add</button>
            </div>
            <p class="muted small">YouTube, Twitch, Kick, Instagram and TikTok links do not work in a browser. Download those videos first.</p>
          </div>

          <div class="panel">
            <div class="row between"><h2>🎞 Videos (${state.videos.length})</h2>${state.videos.length && !state.running ? '<button class="btn ghost small" id="clearVids">Clear all</button>' : ''}</div>
            <div class="queue">
              ${state.videos.map((v) => `
                <div class="q-item ${v.done ? 'done' : ''} ${v.error ? 'err' : ''}">
                  <div class="q-ico">${v.done ? '✅' : v.error ? '⚠️' : '🎬'}</div>
                  <div class="grow">
                    <b class="ellipsis">${esc(v.name)}</b>
                    <span class="muted small">${(v.size / 1e6).toFixed(0)} MB · <span data-status="${v.id}">${esc(v.error || v.status)}</span></span>
                  </div>
                  ${!state.running ? `<button class="btn ghost small" data-rm="${v.id}">✕</button>` : ''}
                </div>`).join('') || '<p class="muted">No videos yet.</p>'}
            </div>
          </div>
        </div>

        <div class="panel sticky">
          <h2>✂️ Make clips</h2>
          ${rulesSummary(s)}
          <a href="#/rules" class="small">Change settings</a>
          <div class="preview-mini ${state.running ? '' : 'hidden'}" id="runPreview"></div>
          <div class="progress ${state.running ? '' : 'hidden'}" id="runProg"><i></i></div>
          <div id="runStatus" class="status"></div>
          ${state.running
            ? `<div class="row wrap"><button class="btn" id="skipCaps" ${state.skipCaptions ? 'disabled' : ''}>${state.skipCaptions ? 'Captions skipped' : '⏭ Skip captions'}</button><button class="btn danger" id="stop">■ Stop after this clip</button></div>`
            : `<button class="btn primary big" id="start" ${waiting ? '' : 'disabled'}>⚡ Make clips${waiting ? ` from ${waiting} video${waiting > 1 ? 's' : ''}` : ''}</button>`}
          <p class="muted small">Clips render several times faster than real time in recent Chrome, Edge and Safari. Keep this tab open. The first time, the caption model downloads (40-80 MB). Captions are the slowest step, especially on phones.</p>
        </div>
      </div>
    </section>`;

  $('#vidFiles').onchange = (e) => { addVideos(e.target.files); renderVideos(); };
  $('#vidFolder').onchange = (e) => { addVideos(e.target.files); renderVideos(); };
  dropzone($('#vidDrop'), (files) => { addVideos(files); renderVideos(); });
  $('#addLink').onclick = async () => {
    const btn = $('#addLink');
    btn.disabled = true;
    btn.textContent = '⏳';
    try {
      const f = await fetchLink($('#link').value);
      addVideos([f]);
      renderVideos();
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
      btn.textContent = 'Add';
    }
  };
  $$('[data-rm]').forEach((b) => (b.onclick = () => { state.videos = state.videos.filter((v) => v.id !== b.dataset.rm); updateBadges(); renderVideos(); }));
  if ($('#clearVids')) $('#clearVids').onclick = () => { state.videos = []; updateBadges(); renderVideos(); };
  if ($('#start')) $('#start').onclick = runQueue;
  if ($('#skipCaps')) $('#skipCaps').onclick = () => {
    state.skipCaptions = true;
    cancelCaptions();
    $('#skipCaps').disabled = true;
    $('#skipCaps').textContent = 'Captions skipped';
    toast('Captions skipped. Clips will be made without them.');
  };
  if ($('#stop')) $('#stop').onclick = () => { state.stopRequested = true; $('#stop').disabled = true; $('#stop').textContent = 'Stopping...'; };
  if (state.running) $('#runPreview').appendChild(canvas);
}

function setStatus(v, text) {
  v.status = text;
  const el = $(`[data-status="${v.id}"]`);
  if (el) el.textContent = text;
  const run = $('#runStatus');
  if (run) run.textContent = `${v.name}: ${text}`;
}

async function runQueue() {
  state.running = true;
  state.stopRequested = false;
  state.skipCaptions = false;
  renderVideos();
  const s = store.get();
  let made = 0;
  try {
    for (const v of state.videos) {
      if (v.done || v.error) continue;
      if (state.stopRequested) break;
      try {
        made += await processVideo(v, s);
        v.done = true;
        setStatus(v, `Done · ${v.clipCount} clip${v.clipCount === 1 ? '' : 's'}`);
      } catch (err) {
        v.error = err.message;
        setStatus(v, err.message);
      }
    }
  } finally {
    state.running = false;
    updateBadges();
    if (location.hash === '#/videos') renderVideos();
  }
  if (made) {
    toast(`${made} clip${made > 1 ? 's' : ''} ready ✓`, 'ok');
    location.hash = '#/clips';
  }
}

async function processVideo(v, s) {
  setStatus(v, 'Opening video...');
  await editor.load(v.file);
  const duration = editor.duration;
  setStatus(v, 'Listening for the best parts...');
  const audio = await decodeAudio(v.file);
  const parts = findBestParts(audio, duration, { minSec: s.minSec, maxSec: s.maxSec, count: s.clipsPerVideo });
  v.clipCount = 0;
  for (let k = 0; k < parts.length; k++) {
    if (state.stopRequested) break;
    const p = parts[k];
    const tag = `Clip ${k + 1}/${parts.length}`;
    let captions = [];
    if (s.captions && audio && !state.skipCaptions) {
      setStatus(v, `${tag}: writing captions...`);
      try {
        const segs = await transcribeSamples(audio.subarray(Math.floor(p.start * RATE), Math.ceil(p.end * RATE)), p.start, {
          language: s.language, model: s.captionSpeed, onProgress: (m) => setStatus(v, `${tag}: ${m}`),
        });
        captions = splitIntoCaptions(segs, 3);
      } catch (err) {
        if (!state.skipCaptions) toast('Captions failed, making the clip without them: ' + err.message, 'error');
      }
    }
    editor.set({
      start: p.start, end: p.end,
      aspect: s.aspect, fit: 'fill', zoom: 1, panX: 0, panY: 0, speed: 1, volume: 1,
      texts: [], captions, captionsOn: s.captions, captionStyle: { ...s.captionStyle },
      watermark: s.noWatermark ? '' : s.watermark, progressBar: s.progressBar,
    });
    setStatus(v, `${tag}: rendering...`);
    const blob = await editor.export({
      longSide: s.quality,
      onProgress: (x) => { const el = $('#runProg i'); if (el) el.style.width = (x * 100).toFixed(1) + '%'; },
    });
    addClip({ video: v, blob, editState: JSON.parse(JSON.stringify(editor.state)), index: k + 1 });
    v.clipCount++;
  }
  return v.clipCount;
}

function addClip({ video, blob, editState, index, replaceId }) {
  const len = (editState.end - editState.start) / editState.speed;
  const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
  const clip = {
    id: replaceId || uid(),
    videoId: video.id,
    name: `${baseName(video.name)}_clip${index}.${ext}`,
    blob,
    url: URL.createObjectURL(blob),
    start: editState.start,
    end: editState.end,
    len,
    index,
    editState,
    warnings: ruleWarnings(len, editState, store.get()),
  };
  const i = state.clips.findIndex((c) => c.id === replaceId);
  if (i >= 0) {
    URL.revokeObjectURL(state.clips[i].url);
    state.clips[i] = clip;
  } else state.clips.push(clip);
  updateBadges();
  return clip;
}

// ================= 3. CLIPS =================

function renderClips() {
  const s = store.get();
  app.innerHTML = `
    <section class="page">
      <div class="hero row between wrap">
        <div>
          <span class="step">Step 3</span>
          <h1>Your clips</h1>
          <p class="muted">Download your clips, or open one in the editor to change it.</p>
        </div>
        ${state.clips.length ? '<button class="btn primary" id="zip">📦 Download all (ZIP)</button>' : ''}
      </div>
      ${s.tags ? `<div class="caption-box mb"><p><b>Post caption:</b> ${esc(s.tags)}</p><button class="btn small" id="copyTags">Copy</button></div>` : ''}
      ${state.clips.length ? '<p class="note warn mb">Clips are kept only while this page is open. Download them before closing or refreshing.</p>' : ''}
      <div class="clip-grid">
        ${state.clips.map((c) => `
          <article class="clip-card">
            <video src="${c.url}#t=0.1" controls playsinline preload="metadata"></video>
            <div class="clip-info">
              <b class="ellipsis" title="${esc(c.name)}">${esc(c.name)}</b>
              <span class="muted small">${fmt(c.len)} long · from ${fmt(c.start)} · ${(c.blob.size / 1e6).toFixed(1)} MB</span>
              ${c.warnings.length ? `<div class="warn-text small">⚠️ ${c.warnings.map(esc).join(' · ')}</div>` : '<div class="ok-text small">✅ Follows your rules</div>'}
              <div class="row wrap">
                <a class="btn small primary" href="${c.url}" download="${esc(c.name)}">💾 Download</a>
                <button class="btn small" data-edit="${c.id}">✏️ Edit</button>
                <button class="btn small ghost" data-del="${c.id}">✕</button>
              </div>
            </div>
          </article>`).join('') || `
          <div class="empty">
            <h2>No clips yet</h2>
            <p class="muted">Add videos and press "Make clips", or open the editor to make one by hand.</p>
            <div class="row wrap"><a class="btn primary" href="#/videos">Add videos</a><a class="btn" href="#/editor">Open editor</a></div>
          </div>`}
      </div>
    </section>`;

  if ($('#copyTags')) $('#copyTags').onclick = () => copy(s.tags);
  if ($('#zip')) $('#zip').onclick = downloadZip;
  $$('[data-edit]').forEach((b) => (b.onclick = () => openClipInEditor(b.dataset.edit)));
  $$('[data-del]').forEach((b) => (b.onclick = () => {
    if (!confirm('Delete this clip?')) return;
    const c = state.clips.find((x) => x.id === b.dataset.del);
    URL.revokeObjectURL(c.url);
    state.clips = state.clips.filter((x) => x !== c);
    updateBadges();
    renderClips();
  }));
}

async function downloadZip() {
  const btn = $('#zip');
  btn.disabled = true;
  btn.textContent = '⏳ Making ZIP...';
  try {
    if (!window.JSZip) {
      await new Promise((res, rej) => {
        const sc = document.createElement('script');
        sc.src = 'js/vendor/jszip.min.js';
        sc.onload = res;
        sc.onerror = () => rej(new Error('ZIP tool did not load'));
        document.head.appendChild(sc);
      });
    }
    const JSZip = window.JSZip;
    const zip = new JSZip();
    const used = new Set();
    for (const c of state.clips) {
      let name = c.name, n = 2;
      while (used.has(name)) name = c.name.replace(/(\.\w+)$/, `_${n++}$1`);
      used.add(name);
      zip.file(name, c.blob);
    }
    const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `clips_${new Date().toISOString().slice(0, 10)}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch (err) {
    toast('Could not make the ZIP: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '📦 Download all (ZIP)';
  }
}

async function openClipInEditor(clipId) {
  if (state.running) { toast('Wait until clip making finishes.', 'error'); return; }
  const c = state.clips.find((x) => x.id === clipId);
  const v = state.videos.find((x) => x.id === c.videoId);
  if (!v) { toast('The original video is no longer loaded.', 'error'); return; }
  await editor.load(v.file);
  editor.set(JSON.parse(JSON.stringify(c.editState)));
  await editor.seek(c.start);
  state.editing = { videoId: v.id, clipId: c.id, index: c.index };
  state.tab = 'cut';
  location.hash = '#/editor';
}

// ================= 4. EDITOR =================

function renderEditor() {
  if (state.running) {
    app.innerHTML = '<section class="page"><div class="empty"><h2>Clips are being made</h2><p class="muted">The editor opens when clip making finishes.</p><a class="btn" href="#/videos">See progress</a></div></section>';
    return;
  }
  const s = store.get();
  const editingClip = state.editing?.clipId ? state.clips.find((c) => c.id === state.editing.clipId) : null;
  app.innerHTML = `
    <section class="page">
      <div class="hero row between wrap">
        <div>
          <span class="step">Step 4</span>
          <h1>Editor</h1>
          <p class="muted">${editingClip ? `Editing <b>${esc(editingClip.name)}</b>. Exporting replaces this clip.` : 'Open a video and edit it your way.'}</p>
        </div>
        <label class="btn">🎬 Open video<input type="file" accept="video/*" id="edFile" hidden></label>
      </div>

      <div class="editor">
        <div class="stage">
          <div class="canvas-wrap" id="canvasWrap">
            <label class="drop ${editor.loaded ? 'hidden' : ''}" id="edDrop">
              <input type="file" accept="video/*" id="edFile2" hidden>
              <span class="big-ico">🎬</span>
              <b>Drop a video here or tap to choose</b>
              <span class="muted small">Or press ✏️ Edit on any clip.</span>
            </label>
          </div>
          <div class="controls ${editor.loaded ? '' : 'disabled'}">
            <button class="btn round" id="playBtn">▶</button>
            <input type="range" id="scrub" min="0" max="1000" value="0">
            <span id="timeLbl" class="mono">0:00</span>
          </div>
        </div>

        <div class="side">
          <div class="tabs">
            ${[['cut', '✂️ Cut'], ['frame', '🖼 Frame'], ['captions', '💬 Captions'], ['text', '🔤 Text'], ['audio', '🎵 Audio'], ['export', '⬇️ Export']]
              .map(([k, l]) => `<button class="tab ${state.tab === k ? 'active' : ''}" data-tab="${k}">${l}</button>`).join('')}
          </div>
          <div class="tab-body" id="tabBody"></div>
        </div>
      </div>
    </section>`;

  $('#canvasWrap').prepend(canvas);
  editor.draw();

  const openFile = async (f) => {
    if (!f) return;
    try {
      await editor.load(f);
      const v = { id: uid(), file: f, name: f.name, size: f.size, status: 'Opened in editor', done: true, error: '' };
      state.videos.push(v);
      state.editing = { videoId: v.id, clipId: null, index: 1 };
      editor.set({ aspect: s.aspect, captionStyle: { ...s.captionStyle }, captionsOn: s.captions, progressBar: s.progressBar, watermark: s.noWatermark ? '' : s.watermark, end: Math.min(editor.duration, s.maxSec) });
      updateBadges();
      renderEditor();
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  $('#edFile').onchange = (e) => openFile(e.target.files[0]);
  $('#edFile2').onchange = (e) => openFile(e.target.files[0]);
  dropzone($('#edDrop'), (files) => openFile(files[0]));

  $('#playBtn').onclick = () => (editor.playing ? editor.pause() : editor.play());
  $('#scrub').oninput = (e) => {
    const { start, end } = editor.state;
    editor.seek(start + (e.target.value / 1000) * (end - start));
  };
  editor.onTime = (t) => {
    if (!$('#scrub')) return;
    const { start, end } = editor.state;
    $('#scrub').value = ((t - start) / Math.max(0.01, end - start)) * 1000;
    $('#timeLbl').textContent = `${fmt(t - start)} / ${fmt(end - start)}`;
    $('#playBtn').textContent = editor.playing ? '❚❚' : '▶';
  };
  editor.onTime(editor.video.currentTime || 0);
  $$('.tab').forEach((b) => (b.onclick = () => { state.tab = b.dataset.tab; renderEditor(); }));
  renderTab();
}

function renderTab() {
  const body = $('#tabBody');
  const st = editor.state;
  const s = store.get();
  if (!editor.loaded) { body.innerHTML = '<p class="muted">Open a video first.</p>'; return; }

  if (state.tab === 'cut') {
    body.innerHTML = `
      <div class="form">
        <p class="muted small">Set where the clip starts and ends. "Set to now" uses the current position.</p>
        <div class="row">
          <label>Start (sec)<input type="number" step="0.1" id="tStart" value="${st.start.toFixed(1)}"></label>
          <button type="button" class="btn small" id="setStart">⤓ Set to now</button>
        </div>
        <div class="row">
          <label>End (sec)<input type="number" step="0.1" id="tEnd" value="${st.end.toFixed(1)}"></label>
          <button type="button" class="btn small" id="setEnd">⤒ Set to now</button>
        </div>
        <p>Clip length: <b id="tLen">${fmt((st.end - st.start) / st.speed)}</b> <span class="muted small">(rules: ${s.minSec}–${s.maxSec}s)</span></p>
        <label>Speed: <b id="spV">${st.speed}x</b><input type="range" id="speed" min="0.5" max="2" step="0.05" value="${st.speed}"></label>
        <div class="row wrap">
          <button class="btn small" id="full">Full video</button>
          <button class="btn small" id="cutMax">${s.maxSec}s from here</button>
        </div>
        <p class="muted small">Full video length: ${fmt(editor.duration)}</p>
      </div>`;
    const apply = () => {
      const a = Math.max(0, +$('#tStart').value || 0);
      let b = Math.min(editor.duration, +$('#tEnd').value || 0);
      if (b <= a) b = Math.min(editor.duration, a + 1);
      editor.set({ start: a, end: b });
      $('#tLen').textContent = fmt((b - a) / editor.state.speed);
      editor.seek(a);
    };
    $('#tStart').onchange = apply;
    $('#tEnd').onchange = apply;
    $('#setStart').onclick = () => { $('#tStart').value = editor.video.currentTime.toFixed(1); apply(); };
    $('#setEnd').onclick = () => { $('#tEnd').value = editor.video.currentTime.toFixed(1); apply(); };
    $('#full').onclick = () => { $('#tStart').value = 0; $('#tEnd').value = editor.duration.toFixed(1); apply(); };
    $('#cutMax').onclick = () => {
      const t = editor.video.currentTime;
      $('#tStart').value = t.toFixed(1);
      $('#tEnd').value = Math.min(editor.duration, t + s.maxSec * editor.state.speed).toFixed(1);
      apply();
    };
    $('#speed').oninput = (e) => {
      editor.set({ speed: +e.target.value });
      $('#spV').textContent = editor.state.speed + 'x';
      $('#tLen').textContent = fmt((editor.state.end - editor.state.start) / editor.state.speed);
      if (editor.playing) editor.video.playbackRate = editor.state.speed;
    };
    return;
  }

  if (state.tab === 'frame') {
    body.innerHTML = `
      <div class="form">
        <label>Format
          <div class="seg">${Object.keys(ASPECTS).map((a) => `<button type="button" class="${st.aspect === a ? 'on' : ''}" data-aspect="${a}">${a}</button>`).join('')}</div>
        </label>
        <label>Fit
          <div class="seg">
            <button type="button" class="${st.fit === 'fill' ? 'on' : ''}" data-fit="fill">Crop to fill</button>
            <button type="button" class="${st.fit === 'fit' ? 'on' : ''}" data-fit="fit">Full video + blur</button>
          </div>
        </label>
        <label>Zoom: <b id="zV">${st.zoom.toFixed(2)}x</b><input type="range" id="zoom" min="1" max="3" step="0.01" value="${st.zoom}"></label>
        <label>Left ↔ Right<input type="range" id="panX" min="-1" max="1" step="0.01" value="${st.panX}"></label>
        <label>Up ↕ Down<input type="range" id="panY" min="-1" max="1" step="0.01" value="${st.panY}"></label>
        <button type="button" class="btn small" id="resetFrame">Reset</button>
        <label>Watermark / your handle ${s.noWatermark ? '<span class="warn-text">(rules say no watermarks)</span>' : ''}<input id="wm" value="${esc(st.watermark)}" placeholder="@your_handle"></label>
        <label class="check"><input type="checkbox" id="pbar" ${st.progressBar ? 'checked' : ''}> Progress bar at the bottom</label>
      </div>`;
    $$('[data-aspect]', body).forEach((b) => (b.onclick = () => { editor.set({ aspect: b.dataset.aspect }); renderTab(); }));
    $$('[data-fit]', body).forEach((b) => (b.onclick = () => { editor.set({ fit: b.dataset.fit }); renderTab(); }));
    $('#zoom').oninput = (e) => { editor.set({ zoom: +e.target.value }); $('#zV').textContent = (+e.target.value).toFixed(2) + 'x'; };
    $('#panX').oninput = (e) => editor.set({ panX: +e.target.value });
    $('#panY').oninput = (e) => editor.set({ panY: +e.target.value });
    $('#resetFrame').onclick = () => { editor.set({ zoom: 1, panX: 0, panY: 0 }); renderTab(); };
    $('#wm').oninput = (e) => editor.set({ watermark: e.target.value });
    $('#pbar').onchange = (e) => editor.set({ progressBar: e.target.checked });
    return;
  }

  if (state.tab === 'captions') {
    const cs = st.captionStyle;
    const inClip = st.captions.map((c, i) => ({ ...c, i })).filter((c) => c.end > st.start && c.start < st.end);
    body.innerHTML = `
      <div class="form">
        <button class="btn primary" id="genCaps">🎙 Generate captions for this clip</button>
        <div id="capStatus" class="status"></div>
        <label class="check"><input type="checkbox" id="capsOn" ${st.captionsOn ? 'checked' : ''}> Show captions</label>
        <div class="row">
          <label>Size<input type="range" id="cSize" min="30" max="120" value="${cs.size}"></label>
          <label>Position<input type="range" id="cY" min="0.1" max="0.92" step="0.01" value="${cs.y}"></label>
        </div>
        <div class="row">
          <label>Color<input type="color" id="cColor" value="${cs.color}"></label>
          <label>Highlight<input type="color" id="cHi" value="${cs.highlight}"></label>
        </div>
        <label class="check"><input type="checkbox" id="cUp" ${cs.upper ? 'checked' : ''}> ALL CAPS</label>
        <label class="check"><input type="checkbox" id="cBox" ${cs.box ? 'checked' : ''}> Black box behind</label>
        <button class="btn small" id="saveStyle">⭐ Use this style for all new clips</button>
      </div>
      <h3>Captions (${inClip.length}) <button class="btn ghost small" id="addCap">+ Add</button></h3>
      <div class="cap-list">
        ${inClip.map((c) => `
          <div class="cap-item" data-i="${c.i}">
            <button class="mono small linkish" data-seek>${fmt(c.start - st.start)}</button>
            <input value="${esc(c.text)}" data-text>
            <button class="btn ghost small" data-del>✕</button>
          </div>`).join('') || '<p class="muted small">No captions yet. Generate them above, or add your own.</p>'}
      </div>`;
    $('#genCaps').onclick = async () => {
      const btn = $('#genCaps');
      btn.disabled = true;
      const status = (m) => $('#capStatus') && ($('#capStatus').textContent = m);
      try {
        status('Reading audio...');
        const audio = await decodeAudio(editor.file);
        if (!audio) throw new Error('This video has no sound.');
        const segs = await transcribeSamples(audio.subarray(Math.floor(st.start * RATE), Math.ceil(st.end * RATE)), st.start, { language: s.language, model: s.captionSpeed, onProgress: status });
        const caps = splitIntoCaptions(segs, 3);
        editor.state.captions = [...editor.state.captions.filter((c) => c.end <= st.start || c.start >= st.end), ...caps].sort((a, b) => a.start - b.start);
        editor.set({ captionsOn: true });
        renderTab();
        toast(caps.length ? `${caps.length} captions added ✓` : 'No speech found.', caps.length ? 'ok' : 'info');
      } catch (err) {
        status('❌ ' + err.message);
        btn.disabled = false;
      }
    };
    $('#capsOn').onchange = (e) => editor.set({ captionsOn: e.target.checked });
    const style = (k, v) => editor.set({ captionStyle: { ...editor.state.captionStyle, [k]: v } });
    $('#cSize').oninput = (e) => style('size', +e.target.value);
    $('#cY').oninput = (e) => style('y', +e.target.value);
    $('#cColor').oninput = (e) => style('color', e.target.value);
    $('#cHi').oninput = (e) => style('highlight', e.target.value);
    $('#cUp').onchange = (e) => style('upper', e.target.checked);
    $('#cBox').onchange = (e) => style('box', e.target.checked);
    $('#saveStyle').onclick = () => { store.set({ captionStyle: { ...editor.state.captionStyle } }); toast('Caption style saved for new clips ✓', 'ok'); };
    $('#addCap').onclick = () => {
      const t = Math.max(st.start, editor.video.currentTime);
      editor.state.captions.push({ start: t, end: t + 1.5, text: 'New caption' });
      editor.state.captions.sort((a, b) => a.start - b.start);
      renderTab();
      editor.draw();
    };
    $$('.cap-item', body).forEach((row) => {
      const i = +row.dataset.i;
      $('[data-text]', row).oninput = (e) => { editor.state.captions[i].text = e.target.value; editor.draw(); };
      $('[data-del]', row).onclick = () => { editor.state.captions.splice(i, 1); renderTab(); editor.draw(); };
      $('[data-seek]', row).onclick = () => editor.seek(editor.state.captions[i].start + 0.01);
    });
    return;
  }

  if (state.tab === 'text') {
    body.innerHTML = `
      <div class="form">
        <div class="row"><input id="newText" placeholder="Type text, e.g. Wait for it 😱"><button class="btn primary" id="addText">Add</button></div>
        <p class="muted small">Tip: a short hook at the top for the first 3 seconds helps people keep watching.</p>
      </div>
      <div class="text-list">
        ${st.texts.map((t) => `
          <div class="text-item" data-id="${t.id}">
            <input value="${esc(t.text)}" data-k="text">
            <div class="row">
              <label>Size<input type="range" min="30" max="160" value="${t.size}" data-k="size"></label>
              <label>Position<input type="range" min="0.05" max="0.95" step="0.01" value="${t.y}" data-k="y"></label>
            </div>
            <div class="row">
              <label>Color<input type="color" value="${t.color}" data-k="color"></label>
              <label class="check"><input type="checkbox" ${t.bg ? 'checked' : ''} data-k="bg"> Box</label>
            </div>
            <div class="row">
              <label>From (sec)<input type="number" step="0.1" value="${t.start ?? ''}" placeholder="start" data-k="start"></label>
              <label>To (sec)<input type="number" step="0.1" value="${t.end ?? ''}" placeholder="end" data-k="end"></label>
              <button class="btn ghost small" data-del>✕</button>
            </div>
          </div>`).join('') || '<p class="muted small">No text yet.</p>'}
      </div>`;
    $('#addText').onclick = () => {
      const v = $('#newText').value.trim();
      if (!v) return;
      editor.addText(v, { start: 0, end: 3 });
      renderTab();
    };
    $$('.text-item', body).forEach((row) => {
      const t = editor.state.texts.find((x) => x.id === row.dataset.id);
      $$('[data-k]', row).forEach((inp) => {
        inp.oninput = () => {
          const k = inp.dataset.k;
          if (k === 'bg') t.bg = inp.checked;
          else if (k === 'start' || k === 'end') t[k] = inp.value === '' ? null : +inp.value;
          else if (k === 'size' || k === 'y') t[k] = +inp.value;
          else t[k] = inp.value;
          editor.draw();
        };
      });
      $('[data-del]', row).onclick = () => { editor.state.texts = editor.state.texts.filter((x) => x !== t); renderTab(); editor.draw(); };
    });
    return;
  }

  if (state.tab === 'audio') {
    body.innerHTML = `
      <div class="form">
        <label>Video volume: <b id="vV">${Math.round(st.volume * 100)}%</b><input type="range" id="vol" min="0" max="2" step="0.05" value="${st.volume}"></label>
        ${s.noMusic ? '<p class="note warn">⚠️ Your rules say no music.</p>' : ''}
        <label class="btn">🎵 Choose background music<input type="file" accept="audio/*" id="musicFile" hidden></label>
        <p class="muted small">${editor.musicFile ? 'Music: ' + esc(editor.musicFile.name) : 'No music.'}</p>
        ${editor.musicFile ? `
          <label>Music volume: <b id="mV">${Math.round(st.musicVolume * 100)}%</b><input type="range" id="mvol" min="0" max="1" step="0.01" value="${st.musicVolume}"></label>
          <button class="btn ghost small" id="noMusic">Remove music</button>` : ''}
      </div>`;
    $('#vol').oninput = (e) => { editor.set({ volume: +e.target.value }); editor.applyAudioLevels(); $('#vV').textContent = Math.round(e.target.value * 100) + '%'; };
    $('#musicFile').onchange = (e) => { editor.loadMusic(e.target.files[0]); renderTab(); };
    if ($('#mvol')) $('#mvol').oninput = (e) => { editor.set({ musicVolume: +e.target.value }); editor.applyAudioLevels(); $('#mV').textContent = Math.round(e.target.value * 100) + '%'; };
    if ($('#noMusic')) $('#noMusic').onclick = () => { editor.loadMusic(null); editor.applyAudioLevels(); renderTab(); };
    return;
  }

  if (state.tab === 'export') {
    const len = (st.end - st.start) / st.speed;
    const warn = ruleWarnings(len, st, s);
    const replacing = state.editing?.clipId && state.clips.some((c) => c.id === state.editing.clipId);
    body.innerHTML = `
      <div class="form">
        ${warn.length ? `<div class="note warn">${warn.map((w) => `⚠️ ${esc(w)}`).join('<br>')}</div>` : '<div class="note ok">✅ This clip follows your rules.</div>'}
        <p>Clip length: <b>${fmt(len)}</b></p>
        <label>Quality
          <select id="q">
            <option value="1920" ${s.quality === 1920 ? 'selected' : ''}>1080p (best)</option>
            <option value="1280" ${s.quality === 1280 ? 'selected' : ''}>720p (faster, smaller)</option>
          </select>
        </label>
        <button class="btn primary big" id="doExport">⬇️ ${replacing ? 'Save changes to clip' : 'Export clip'}</button>
        <div class="progress hidden" id="exProg"><i></i></div>
        <p class="muted small">Export is fast in recent browsers, but slower if you add music or change speed. Keep this tab open.</p>
      </div>`;
    $('#q').onchange = (e) => store.set({ quality: +e.target.value });
    $('#doExport').onclick = async () => {
      const btn = $('#doExport');
      btn.disabled = true;
      btn.textContent = '⏳ Exporting...';
      $('#exProg').classList.remove('hidden');
      try {
        const blob = await editor.export({ longSide: +$('#q').value, onProgress: (x) => { const el = $('#exProg i'); if (el) el.style.width = (x * 100).toFixed(1) + '%'; } });
        const video = state.videos.find((v) => v.id === state.editing?.videoId) || { id: uid(), name: editor.file.name };
        const index = replacing ? state.editing.index : state.clips.filter((c) => c.videoId === video.id).length + 1;
        const clip = addClip({ video, blob, editState: JSON.parse(JSON.stringify(editor.state)), index, replaceId: replacing ? state.editing.clipId : null });
        state.editing = { videoId: video.id, clipId: clip.id, index };
        toast(replacing ? 'Clip updated ✓' : 'Clip saved ✓', 'ok');
        location.hash = '#/clips';
      } catch (err) {
        toast('Export failed: ' + err.message, 'error');
        btn.disabled = false;
        btn.textContent = '⬇️ Export clip';
      }
    };
  }
}

route();
