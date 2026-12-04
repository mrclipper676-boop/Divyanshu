import { store, uid } from './store.js';
import { normalizeCampaign, parseRules, runApifyScraper, loadLastApifyRun, importFile, safeUrl, DEMO_CAMPAIGN } from './campaigns.js';
import { summarizeCampaign, pickMoments } from './ai.js';
import { transcribe, splitIntoCaptions } from './captions.js';
import { Editor, ASPECTS } from './editor.js';

// ---------- Helpers ----------

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $('#app');

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function money(n) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  return '$' + Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
}
function fmtTime(t) {
  if (!isFinite(t)) return '0:00';
  const m = Math.floor(t / 60);
  const s = (t - m * 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}
function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), type === 'error' ? 7000 : 3500);
}
function remaining(c) {
  if (c.budgetRemaining != null) return c.budgetRemaining;
  if (c.budget != null && c.paidOut != null) return c.budget - c.paidOut;
  return null;
}
function budgetPct(c) {
  if (c.budget == null || !c.budget) return null;
  const r = remaining(c);
  if (r == null) return null;
  return Math.max(0, Math.min(100, (r / c.budget) * 100));
}
function linkOrEmpty(url, label) {
  const u = safeUrl(url);
  return u ? `<a class="btn ghost" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${label}</a>` : '';
}
function copy(text) {
  navigator.clipboard?.writeText(text).then(() => toast('Copy ho gaya ✓'), () => toast('Copy nahi hua', 'error'));
}
function rulesFor(c) {
  const ai = store.getSummary(c.id);
  const h = parseRules(c.rules);
  if (!ai) return { ...h, source: 'auto' };
  return {
    minSec: ai.min_seconds ?? h.minSec,
    maxSec: ai.max_seconds ?? h.maxSec,
    aspect: ai.aspect || h.aspect,
    captions: ai.captions_required || h.captions,
    noWatermark: ai.no_watermark,
    hashtags: ai.hashtags?.length ? ai.hashtags : h.hashtags,
    mentions: ai.mentions?.length ? ai.mentions : h.mentions,
    overlayText: ai.overlay_text,
    musicAllowed: ai.music_allowed,
    keepAudio: ai.keep_original_audio,
    notes: h.notes,
    postCaption: ai.post_caption,
    source: 'ai',
  };
}

// ---------- Router ----------

const routes = {
  campaigns: renderCampaigns,
  campaign: renderCampaignDetail,
  editor: renderEditor,
  tracker: renderTracker,
  settings: renderSettings,
};

function route() {
  const [, name = 'campaigns', param] = location.hash.split('/');
  if (editor.playing && name !== 'editor') editor.pause();
  $$('nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === (name === 'campaign' ? 'campaigns' : name)));
  (routes[name] || renderCampaigns)(param ? decodeURIComponent(param) : undefined);
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

// ================= SECTION 1: CAMPAIGNS =================

const listState = { q: '', platform: '', sort: 'new', favOnly: false };

function renderCampaigns() {
  const all = store.getCampaigns();
  const platforms = [...new Set(all.flatMap((c) => c.platforms || []))].sort();
  app.innerHTML = `
    <section class="page">
      <div class="page-head">
        <div>
          <h1>Campaigns</h1>
          <p class="muted">Whop Content Rewards ke clipping campaigns. Kisi bhi campaign par click karo, uske saare rules aur Edit option khulega.</p>
        </div>
        <div class="row wrap">
          <button class="btn primary" id="fetchNew">🔄 Whop se naye laao</button>
          <button class="btn" id="fetchLast">📥 Last scrape laao</button>
          <button class="btn" id="addManual">➕ Khud add karo</button>
          <label class="btn">📂 File import<input type="file" id="importFile" accept=".json,.csv" hidden></label>
        </div>
      </div>

      <div class="filters">
        <input type="search" id="q" placeholder="Search: naam, brand, rules..." value="${esc(listState.q)}">
        <select id="platform"><option value="">Saare platforms</option>${platforms.map((p) => `<option ${p === listState.platform ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
        <select id="sort">
          <option value="new" ${listState.sort === 'new' ? 'selected' : ''}>Naye pehle</option>
          <option value="cpm" ${listState.sort === 'cpm' ? 'selected' : ''}>Sabse zyada rate</option>
          <option value="left" ${listState.sort === 'left' ? 'selected' : ''}>Sabse zyada budget bacha</option>
          <option value="pct" ${listState.sort === 'pct' ? 'selected' : ''}>Budget % bacha</option>
        </select>
        <label class="check"><input type="checkbox" id="favOnly" ${listState.favOnly ? 'checked' : ''}> ⭐ Sirf favourite</label>
      </div>

      <div id="grid" class="grid"></div>
    </section>`;

  const draw = () => {
    let list = store.getCampaigns();
    const q = listState.q.toLowerCase();
    if (q) list = list.filter((c) => [c.title, c.brand, c.rules, c.type, (c.platforms || []).join(' ')].join(' ').toLowerCase().includes(q));
    if (listState.platform) list = list.filter((c) => (c.platforms || []).includes(listState.platform));
    if (listState.favOnly) list = list.filter((c) => c.favorite);
    const by = {
      new: (a, b) => (b.addedAt || 0) - (a.addedAt || 0),
      cpm: (a, b) => (b.cpm ?? -1) - (a.cpm ?? -1),
      left: (a, b) => (remaining(b) ?? -1) - (remaining(a) ?? -1),
      pct: (a, b) => (budgetPct(b) ?? -1) - (budgetPct(a) ?? -1),
    }[listState.sort];
    list.sort(by);
    const grid = $('#grid');
    if (!store.getCampaigns().length) {
      grid.innerHTML = `
        <div class="empty">
          <h2>Abhi koi campaign nahi hai</h2>
          <p>Campaigns laane ke 3 tarike:</p>
          <ol>
            <li><b>🔄 Whop se naye laao</b>: Settings mein Apify token daalo. Website Whop ke saare live clipping campaigns le aayegi.</li>
            <li><b>➕ Khud add karo</b>: Whop se campaign ka naam, rate aur rules copy karke yahan paste karo.</li>
            <li><b>📂 File import</b>: Apify se download ki hui JSON/CSV file daalo.</li>
          </ol>
          <button class="btn" id="demo">🧪 Demo campaign se try karo</button>
        </div>`;
      $('#demo').onclick = () => { store.upsertCampaign({ ...DEMO_CAMPAIGN, addedAt: Date.now() }); renderCampaigns(); };
      return;
    }
    if (!list.length) { grid.innerHTML = '<p class="muted">Is filter mein koi campaign nahi mila.</p>'; return; }
    grid.innerHTML = list.map(cardHTML).join('');
    $$('.card[data-id]', grid).forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest('.fav')) return;
        location.hash = `#/campaign/${encodeURIComponent(el.dataset.id)}`;
      };
    });
    $$('.fav', grid).forEach((b) => {
      b.onclick = () => {
        const c = store.getCampaign(b.dataset.id);
        store.upsertCampaign({ ...c, favorite: !c.favorite });
        draw();
      };
    });
  };

  $('#q').oninput = (e) => { listState.q = e.target.value; draw(); };
  $('#platform').onchange = (e) => { listState.platform = e.target.value; draw(); };
  $('#sort').onchange = (e) => { listState.sort = e.target.value; draw(); };
  $('#favOnly').onchange = (e) => { listState.favOnly = e.target.checked; draw(); };
  $('#addManual').onclick = () => openCampaignForm();
  $('#importFile').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const items = await importFile(f);
      store.mergeCampaigns(items);
      toast(`${items.length} campaigns import ho gaye ✓`, 'ok');
      renderCampaigns();
    } catch (err) {
      toast('File samajh nahi aayi: ' + err.message, 'error');
    }
  };
  const apify = async (fn, btn, label) => {
    const s = store.getSettings();
    if (!s.apifyToken) { toast('Pehle Settings mein Apify token daalo.', 'error'); location.hash = '#/settings'; return; }
    btn.disabled = true;
    btn.textContent = label;
    try {
      const items = await fn(s.apifyToken, s.apifyActor);
      if (!Array.isArray(items) || !items.length) throw new Error('Koi campaign nahi mila.');
      const list = items.map((x) => normalizeCampaign(x, 'apify'));
      store.mergeCampaigns(list);
      toast(`${list.length} campaigns aa gaye ✓`, 'ok');
      renderCampaigns();
    } catch (err) {
      toast(err.message, 'error');
      renderCampaigns();
    }
  };
  $('#fetchNew').onclick = (e) => apify((t, a) => runApifyScraper(t, a), e.target, '⏳ Scraper chal raha hai (1-5 min)...');
  $('#fetchLast').onclick = (e) => apify(loadLastApifyRun, e.target, '⏳ Laa rahe hain...');
  draw();
}

function cardHTML(c) {
  const pct = budgetPct(c);
  return `
    <article class="card" data-id="${esc(c.id)}" tabindex="0">
      <div class="card-top">
        ${c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy">` : `<div class="ph">${esc((c.brand || c.title || '?')[0])}</div>`}
        <div class="card-title">
          <h3>${esc(c.title)}</h3>
          <span class="muted">${esc(c.brand || '')}</span>
        </div>
        <button class="fav" data-id="${esc(c.id)}" title="Favourite">${c.favorite ? '⭐' : '☆'}</button>
      </div>
      <div class="stats">
        <div><b>${c.cpm != null ? money(c.cpm) : '—'}</b><span>per 1K views</span></div>
        <div><b>${money(remaining(c))}</b><span>budget bacha</span></div>
        <div><b>${money(c.budget)}</b><span>total budget</span></div>
      </div>
      ${pct != null ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}
      <div class="chips">
        ${c.type ? `<span class="chip">${esc(c.type)}</span>` : ''}
        ${(c.platforms || []).slice(0, 4).map((p) => `<span class="chip">${esc(p)}</span>`).join('')}
        ${store.getSummary(c.id) ? '<span class="chip ai">AI ready</span>' : ''}
      </div>
    </article>`;
}

function renderCampaignDetail(id) {
  const c = store.getCampaign(id);
  if (!c) { app.innerHTML = '<section class="page"><p>Campaign nahi mila. <a href="#/campaigns">Wapas jao</a></p></section>'; return; }
  const r = rulesFor(c);
  const ai = store.getSummary(c.id);
  const pct = budgetPct(c);
  app.innerHTML = `
    <section class="page detail">
      <a href="#/campaigns" class="back">← Saare campaigns</a>
      <div class="detail-head">
        ${c.image ? `<img src="${esc(c.image)}" alt="">` : `<div class="ph big">${esc((c.brand || c.title || '?')[0])}</div>`}
        <div class="grow">
          <h1>${esc(c.title)}</h1>
          <p class="muted">${esc(c.brand)} ${c.type ? '· ' + esc(c.type) : ''} ${c.status ? '· ' + esc(c.status) : ''}</p>
          <div class="chips">${(c.platforms || []).map((p) => `<span class="chip">${esc(p)}</span>`).join('')}</div>
        </div>
        <div class="col actions">
          <a class="btn primary big" href="#/editor/${encodeURIComponent(c.id)}">✂️ Is campaign ke liye Edit karo</a>
          <div class="row wrap">
            ${linkOrEmpty(c.url, 'Whop par kholo ↗')}
            ${linkOrEmpty(c.assetsUrl, 'Content / videos ↗')}
          </div>
        </div>
      </div>

      <div class="stats wide">
        <div><b>${money(c.cpm)}</b><span>per 1000 views</span></div>
        <div><b>${money(c.budget)}</b><span>total budget</span></div>
        <div><b>${money(remaining(c))}</b><span>budget bacha${pct != null ? ` (${pct.toFixed(0)}%)` : ''}</span></div>
        <div><b>${money(c.maxPayout)}</b><span>max payout / clip</span></div>
        ${c.cpm ? `<div><b>${money((100000 / 1000) * c.cpm)}</b><span>100K views par kamai</span></div>` : ''}
        ${c.deadline ? `<div><b>${esc(c.deadline.slice(0, 10))}</b><span>deadline</span></div>` : ''}
      </div>

      <div class="two-col">
        <div class="panel">
          <div class="row between"><h2>📋 Saare rules</h2><button class="btn ghost small" id="copyRules">Copy</button></div>
          <pre class="rules">${esc(c.rules || 'Is campaign ke rules nahi mile. Whop par kholke dekho, ya "Edit details" se paste karo.')}</pre>
        </div>

        <div class="panel">
          <div class="row between">
            <h2>🤖 AI samjhaye</h2>
            <button class="btn small ${ai ? 'ghost' : 'primary'}" id="aiSum">${ai ? 'Dobara banao' : 'AI se samjho'}</button>
          </div>
          <div id="aiBox">${ai ? aiSummaryHTML(ai) : '<p class="muted">Button dabao. AI rules padh ke short mein batayega ki kya banana hai, kya nahi karna, aur post ka caption bhi likh dega. (Settings mein Claude API key chahiye.)</p>'}</div>

          <h3>✅ Editor ke liye settings ${r.source === 'ai' ? '(AI se)' : '(rules se apne aap)'}</h3>
          <ul class="facts">
            <li>Length: <b>${r.minSec ?? '?'}–${r.maxSec ?? '?'} sec</b></li>
            <li>Size: <b>${esc(r.aspect)}</b></li>
            <li>Captions: <b>${r.captions ? 'Zaroori' : 'Optional'}</b></li>
            ${r.noWatermark ? '<li>Watermark: <b>Mat lagao</b></li>' : ''}
            ${r.hashtags.length ? `<li>Hashtags: <b>${r.hashtags.map(esc).join(' ')}</b></li>` : ''}
            ${r.mentions.length ? `<li>Tag: <b>${r.mentions.map(esc).join(' ')}</b></li>` : ''}
            ${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}
          </ul>
        </div>
      </div>

      <details class="panel">
        <summary>Saari details (scraper ka raw data)</summary>
        <pre class="raw">${esc(c.raw ? JSON.stringify(c.raw, null, 2) : 'Raw data nahi hai (manual campaign).')}</pre>
      </details>

      <div class="row wrap">
        <button class="btn" id="editC">✏️ Edit details</button>
        <button class="btn danger" id="delC">🗑 Delete</button>
      </div>
    </section>`;

  $('#copyRules').onclick = () => copy(c.rules || '');
  $('#editC').onclick = () => openCampaignForm(c);
  $('#delC').onclick = () => {
    if (confirm('Ye campaign delete karein?')) { store.deleteCampaign(c.id); location.hash = '#/campaigns'; }
  };
  $('#aiSum').onclick = async (e) => {
    const btn = e.target;
    btn.disabled = true;
    btn.textContent = '⏳ AI padh raha hai...';
    try {
      const s = await summarizeCampaign(store.getSettings(), c);
      store.saveSummary(c.id, s);
      renderCampaignDetail(id);
      toast('AI summary ready ✓', 'ok');
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
      btn.textContent = 'AI se samjho';
    }
  };
  $$('[data-copy]').forEach((b) => (b.onclick = () => copy(b.dataset.copy)));
}

function aiSummaryHTML(s) {
  const list = (arr) => (arr?.length ? `<ul>${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">—</p>');
  return `
    <p class="lead">${esc(s.summary)}</p>
    <p><span class="chip">${esc(s.difficulty)}</span></p>
    <h4>🎬 Kya banana hai</h4>${list(s.what_to_make)}
    <div class="two-mini">
      <div><h4>👍 Karo</h4>${list(s.do)}</div>
      <div><h4>🚫 Mat karo</h4>${list(s.dont)}</div>
    </div>
    ${s.tips?.length ? `<h4>💡 Tips</h4>${list(s.tips)}` : ''}
    ${s.post_caption ? `<h4>📝 Post caption</h4><div class="caption-box"><p>${esc(s.post_caption)}</p><button class="btn small" data-copy="${esc(s.post_caption)}">Copy</button></div>` : ''}`;
}

function openCampaignForm(c = null) {
  const d = c || { title: '', brand: '', cpm: '', budget: '', budgetRemaining: '', maxPayout: '', platforms: [], type: 'Clipping', url: '', assetsUrl: '', rules: '' };
  const dlg = document.createElement('dialog');
  dlg.className = 'modal';
  dlg.innerHTML = `
    <form method="dialog" class="form">
      <h2>${c ? 'Campaign edit karo' : 'Naya campaign'}</h2>
      <p class="muted">Whop par campaign kholo aur details yahan copy-paste karo.</p>
      <label>Naam*<input name="title" required value="${esc(d.title)}"></label>
      <div class="row">
        <label>Brand<input name="brand" value="${esc(d.brand)}"></label>
        <label>Type<input name="type" value="${esc(d.type)}" placeholder="Clipping / UGC"></label>
      </div>
      <div class="row">
        <label>Rate per 1000 views ($)<input name="cpm" type="number" step="0.01" value="${esc(d.cpm ?? '')}"></label>
        <label>Total budget ($)<input name="budget" type="number" step="0.01" value="${esc(d.budget ?? '')}"></label>
      </div>
      <div class="row">
        <label>Budget bacha ($)<input name="budgetRemaining" type="number" step="0.01" value="${esc(d.budgetRemaining ?? '')}"></label>
        <label>Max payout / clip ($)<input name="maxPayout" type="number" step="0.01" value="${esc(d.maxPayout ?? '')}"></label>
      </div>
      <label>Platforms (comma se alag)<input name="platforms" value="${esc((d.platforms || []).join(', '))}" placeholder="TikTok, Instagram, YouTube"></label>
      <label>Whop campaign link<input name="url" type="url" value="${esc(d.url)}"></label>
      <label>Content / source videos link<input name="assetsUrl" type="url" value="${esc(d.assetsUrl)}"></label>
      <label>Saare rules*<textarea name="rules" rows="10" required>${esc(d.rules)}</textarea></label>
      <div class="row end">
        <button class="btn" value="cancel" formnovalidate>Cancel</button>
        <button class="btn primary" value="save">Save</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  dlg.showModal();
  dlg.addEventListener('close', () => {
    if (dlg.returnValue === 'save') {
      const f = Object.fromEntries(new FormData(dlg.querySelector('form')));
      const num = (v) => (v === '' ? null : parseFloat(v));
      const item = {
        ...(c || {}),
        id: c?.id || 'm_' + uid(),
        title: f.title.trim(),
        brand: f.brand.trim(),
        type: f.type.trim(),
        cpm: num(f.cpm),
        budget: num(f.budget),
        budgetRemaining: num(f.budgetRemaining),
        maxPayout: num(f.maxPayout),
        platforms: f.platforms.split(',').map((s) => s.trim()).filter(Boolean),
        url: safeUrl(f.url),
        assetsUrl: safeUrl(f.assetsUrl),
        rules: f.rules,
        source: c?.source || 'manual',
        addedAt: c?.addedAt || Date.now(),
        raw: c?.raw ?? null,
      };
      store.upsertCampaign(item);
      toast('Save ho gaya ✓', 'ok');
      location.hash = `#/campaign/${encodeURIComponent(item.id)}`;
      route();
    }
    dlg.remove();
  });
}

// ================= SECTION 2: EDITOR =================

const canvas = document.createElement('canvas');
canvas.className = 'preview-canvas';
const editor = new Editor(canvas);
const ed = { campaignId: null, clips: [], activeClip: -1, transcript: null, tab: 'auto', busy: false, lastBlob: null };

function renderEditor(campaignId) {
  if (campaignId) ed.campaignId = campaignId;
  const campaigns = store.getCampaigns();
  const c = ed.campaignId ? store.getCampaign(ed.campaignId) : null;
  app.innerHTML = `
    <section class="page editor-page">
      <div class="page-head">
        <div>
          <h1>Video Editor</h1>
          <p class="muted">Video upload karo. ⚡ Auto Edit rules ke hisaab se edit kar dega, ya baaki tabs se khud edit karo.</p>
        </div>
        <label class="campaign-pick">Campaign:
          <select id="campSel">
            <option value="">— koi nahi —</option>
            ${campaigns.map((x) => `<option value="${esc(x.id)}" ${x.id === ed.campaignId ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}
          </select>
        </label>
      </div>

      ${c ? campaignStrip(c) : ''}

      <div class="editor">
        <div class="stage">
          <div class="canvas-wrap" id="canvasWrap">
            <label class="drop ${editor.loaded ? 'hidden' : ''}" id="drop">
              <input type="file" accept="video/*" id="videoFile" hidden>
              <span class="big-ico">🎬</span>
              <b>Video yahan daalo ya click karke chuno</b>
              <span class="muted">MP4 sabse accha chalta hai. Video aapke phone/computer se bahar nahi jaata.</span>
            </label>
          </div>
          <div class="controls ${editor.loaded ? '' : 'disabled'}">
            <button class="btn round" id="playBtn">▶</button>
            <input type="range" id="scrub" min="0" max="1000" value="0">
            <span id="timeLbl" class="mono">0:00</span>
          </div>
          <div class="row wrap small-gap ${editor.loaded ? '' : 'hidden'}">
            <label class="btn ghost small">🔁 Doosri video<input type="file" accept="video/*" id="videoFile2" hidden></label>
            <span class="muted small" id="fileInfo"></span>
          </div>
        </div>

        <div class="side">
          <div class="tabs">
            ${[['auto', '⚡ Auto'], ['trim', '✂️ Cut'], ['frame', '🖼 Frame'], ['captions', '💬 Captions'], ['text', '🔤 Text'], ['audio', '🎵 Audio'], ['export', '⬇️ Export']]
              .map(([k, l]) => `<button class="tab ${ed.tab === k ? 'active' : ''}" data-tab="${k}">${l}</button>`).join('')}
          </div>
          <div class="tab-body" id="tabBody"></div>
        </div>
      </div>
    </section>`;

  $('#canvasWrap').prepend(canvas);
  editor.draw();

  $('#campSel').onchange = (e) => { ed.campaignId = e.target.value || null; renderEditor(); };
  const onFile = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      await editor.load(f);
      ed.clips = []; ed.activeClip = -1; ed.transcript = null; ed.lastBlob = null;
      const r = c ? rulesFor(c) : null;
      if (r) editor.set({ aspect: r.aspect || '9:16' });
      toast('Video load ho gaya ✓', 'ok');
      renderEditor();
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  $('#videoFile').onchange = onFile;
  if ($('#videoFile2')) $('#videoFile2').onchange = onFile;
  const drop = $('#drop');
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) onFile({ target: { files: e.dataTransfer.files } }); };

  if (editor.loaded) {
    $('#fileInfo').textContent = `${editor.file.name} · ${fmtTime(editor.duration)} · ${editor.video.videoWidth}×${editor.video.videoHeight}`;
  }
  $('#playBtn').onclick = () => (editor.playing ? editor.pause() : editor.play());
  const scrub = $('#scrub');
  scrub.oninput = () => {
    const { start, end } = editor.state;
    editor.seek(start + (scrub.value / 1000) * (end - start));
  };
  editor.onTime = (t) => {
    const { start, end } = editor.state;
    if (!$('#scrub')) return;
    $('#scrub').value = ((t - start) / Math.max(0.01, end - start)) * 1000;
    $('#timeLbl').textContent = `${fmtTime(t - start)} / ${fmtTime(end - start)}`;
    $('#playBtn').textContent = editor.playing ? '❚❚' : '▶';
  };
  editor.onTime(editor.video.currentTime || 0);
  $$('.tab').forEach((b) => (b.onclick = () => { ed.tab = b.dataset.tab; renderEditor(); }));
  renderTab();
}

function campaignStrip(c) {
  const r = rulesFor(c);
  return `
    <div class="strip">
      <b>${esc(c.title)}</b>
      <span class="chip">${r.minSec ?? '?'}–${r.maxSec ?? '?'} sec</span>
      <span class="chip">${esc(r.aspect)}</span>
      <span class="chip">${r.captions ? 'Captions zaroori' : 'Captions optional'}</span>
      ${r.noWatermark ? '<span class="chip warn">No watermark</span>' : ''}
      ${r.musicAllowed === false ? '<span class="chip warn">No music</span>' : ''}
      <a href="#/campaign/${encodeURIComponent(c.id)}" class="small">Rules dekho</a>
    </div>`;
}

function needVideo() {
  return '<p class="muted">Pehle left side video upload karo.</p>';
}

function renderTab() {
  const body = $('#tabBody');
  const s = editor.state;
  const c = ed.campaignId ? store.getCampaign(ed.campaignId) : null;
  const settings = store.getSettings();

  if (ed.tab === 'auto') {
    const r = c ? rulesFor(c) : null;
    const minS = r?.minSec ?? 20, maxS = r?.maxSec ?? 60;
    body.innerHTML = `
      ${!c ? '<p class="note">Upar se campaign chuno, taaki rules ke hisaab se edit ho. Bina campaign ke default (20-60 sec, 9:16, captions) lagega.</p>' : ''}
      <div class="form">
        <div class="row">
          <label>Min sec<input type="number" id="aMin" value="${minS}" min="1"></label>
          <label>Max sec<input type="number" id="aMax" value="${maxS}" min="1"></label>
        </div>
        <label>Kaise clip banaye?
          <select id="aMode">
            <option value="ai" ${settings.anthropicKey ? 'selected' : ''}>🤖 AI best moments chune (API key chahiye)</option>
            <option value="from" ${settings.anthropicKey ? '' : 'selected'}>⏱ Jahan abhi video ruka hai wahan se</option>
          </select>
        </label>
        <label id="aCountL">Kitne clips?<input type="number" id="aCount" value="3" min="1" max="10"></label>
        <label class="check"><input type="checkbox" id="aCaps" ${r?.captions !== false ? 'checked' : ''}> Apne aap captions lagao</label>
        <label class="check"><input type="checkbox" id="aHook" checked> Shuru mein hook text lagao (AI mode)</label>
        <label class="check"><input type="checkbox" id="aBar"> Neeche progress bar</label>
        <button class="btn primary big" id="autoGo" ${editor.loaded && !ed.busy ? '' : 'disabled'}>⚡ Auto Edit karo</button>
        <div id="autoStatus" class="status"></div>
      </div>
      ${ed.clips.length ? clipsHTML() : ''}
      ${r?.postCaption || r?.hashtags?.length ? postCaptionHTML(r) : ''}
      ${!editor.loaded ? needVideo() : ''}`;
    const syncMode = () => ($('#aCountL').style.display = $('#aMode').value === 'ai' ? '' : 'none');
    $('#aMode').onchange = syncMode;
    syncMode();
    $('#autoGo').onclick = () => autoEdit({
      minSec: +$('#aMin').value, maxSec: +$('#aMax').value, mode: $('#aMode').value, count: +$('#aCount').value,
      captions: $('#aCaps').checked, hook: $('#aHook').checked, bar: $('#aBar').checked, campaign: c, rules: r,
    });
    bindClips();
    $$('[data-copy]', body).forEach((b) => (b.onclick = () => copy(b.dataset.copy)));
    return;
  }

  if (!editor.loaded) { body.innerHTML = needVideo(); return; }

  if (ed.tab === 'trim') {
    body.innerHTML = `
      <div class="form">
        <p class="muted">Clip kahan se kahan tak ho. Abhi ki position use karne ke liye button dabao.</p>
        <div class="row">
          <label>Start (sec)<input type="number" step="0.1" id="tStart" value="${s.start.toFixed(1)}"></label>
          <button class="btn small" id="setStart">⤓ Yahan se</button>
        </div>
        <div class="row">
          <label>End (sec)<input type="number" step="0.1" id="tEnd" value="${s.end.toFixed(1)}"></label>
          <button class="btn small" id="setEnd">⤒ Yahan tak</button>
        </div>
        <p>Clip length: <b id="tLen">${fmtTime((s.end - s.start) / s.speed)}</b> (speed ke baad)</p>
        <label>Speed: <b id="spV">${s.speed}x</b><input type="range" id="speed" min="0.5" max="2" step="0.05" value="${s.speed}"></label>
        <div class="row wrap">
          <button class="btn small" id="full">Poori video</button>
          <button class="btn small" id="cut30">Yahan se 30s</button>
          <button class="btn small" id="cut60">Yahan se 60s</button>
        </div>
      </div>`;
    const apply = () => {
      let a = Math.max(0, +$('#tStart').value), b = Math.min(editor.duration, +$('#tEnd').value);
      if (b <= a) b = Math.min(editor.duration, a + 1);
      editor.set({ start: a, end: b });
      $('#tLen').textContent = fmtTime((b - a) / editor.state.speed);
      editor.seek(a);
    };
    $('#tStart').onchange = apply;
    $('#tEnd').onchange = apply;
    $('#setStart').onclick = () => { $('#tStart').value = editor.video.currentTime.toFixed(1); apply(); };
    $('#setEnd').onclick = () => { $('#tEnd').value = editor.video.currentTime.toFixed(1); apply(); };
    $('#full').onclick = () => { $('#tStart').value = 0; $('#tEnd').value = editor.duration.toFixed(1); apply(); };
    const from = (n) => { const t = editor.video.currentTime; $('#tStart').value = t.toFixed(1); $('#tEnd').value = Math.min(editor.duration, t + n * editor.state.speed).toFixed(1); apply(); };
    $('#cut30').onclick = () => from(30);
    $('#cut60').onclick = () => from(60);
    $('#speed').oninput = (e) => {
      editor.set({ speed: +e.target.value });
      $('#spV').textContent = editor.state.speed + 'x';
      $('#tLen').textContent = fmtTime((editor.state.end - editor.state.start) / editor.state.speed);
      if (editor.playing) editor.video.playbackRate = editor.state.speed;
    };
    return;
  }

  if (ed.tab === 'frame') {
    body.innerHTML = `
      <div class="form">
        <label>Size
          <div class="seg">${Object.keys(ASPECTS).map((a) => `<button class="${s.aspect === a ? 'on' : ''}" data-aspect="${a}">${a}</button>`).join('')}</div>
        </label>
        <label>Video kaise fit ho
          <div class="seg">
            <button class="${s.fit === 'fill' ? 'on' : ''}" data-fit="fill">Crop (poora bharo)</button>
            <button class="${s.fit === 'fit' ? 'on' : ''}" data-fit="fit">Poori video + blur</button>
          </div>
        </label>
        <label>Zoom: <b id="zV">${s.zoom.toFixed(2)}x</b><input type="range" id="zoom" min="1" max="3" step="0.01" value="${s.zoom}"></label>
        <label>Left ↔ Right<input type="range" id="panX" min="-1" max="1" step="0.01" value="${s.panX}"></label>
        <label>Upar ↕ Neeche<input type="range" id="panY" min="-1" max="1" step="0.01" value="${s.panY}"></label>
        <button class="btn small" id="resetFrame">Reset</button>
        <label>Watermark / apna naam (corner mein)<input id="wm" value="${esc(s.watermark)}" placeholder="@aapka_handle"></label>
        <label class="check"><input type="checkbox" id="pbar" ${s.progressBar ? 'checked' : ''}> Neeche progress bar</label>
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

  if (ed.tab === 'captions') {
    const cs = s.captionStyle;
    const inClip = s.captions.map((cap, i) => ({ ...cap, i })).filter((cap) => cap.end > s.start && cap.start < s.end);
    body.innerHTML = `
      <div class="form">
        <div class="row">
          <label>Bhasha
            <select id="lang">
              ${[['auto', 'Apne aap pehchano'], ['hindi', 'Hindi'], ['english', 'English'], ['spanish', 'Spanish'], ['urdu', 'Urdu']]
                .map(([v, l]) => `<option value="${v}" ${settings.captionLanguage === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </label>
          <label>Words / caption<input type="number" id="wpc" value="3" min="1" max="8"></label>
        </div>
        <button class="btn primary" id="genCaps" ${ed.busy ? 'disabled' : ''}>🎙 Captions apne aap banao</button>
        <div id="capStatus" class="status"></div>
        <label class="check"><input type="checkbox" id="capsOn" ${s.captionsOn ? 'checked' : ''}> Captions dikhao</label>
        <div class="row">
          <label>Size<input type="range" id="cSize" min="30" max="120" value="${cs.size}"></label>
          <label>Position<input type="range" id="cY" min="0.1" max="0.92" step="0.01" value="${cs.y}"></label>
        </div>
        <div class="row">
          <label>Colour<input type="color" id="cColor" value="${cs.color}"></label>
          <label>Highlight<input type="color" id="cHi" value="${cs.highlight}"></label>
        </div>
        <label class="check"><input type="checkbox" id="cUp" ${cs.upper ? 'checked' : ''}> CAPITAL letters</label>
        <label class="check"><input type="checkbox" id="cBox" ${cs.box ? 'checked' : ''}> Kaala box peeche</label>
      </div>
      <h3>Captions (${inClip.length}) <button class="btn ghost small" id="addCap">+ Add</button></h3>
      <div class="cap-list">
        ${inClip.map((cap) => `
          <div class="cap-item" data-i="${cap.i}">
            <button class="mono small linkish" data-seek="${cap.start}">${fmtTime(cap.start)}</button>
            <input value="${esc(cap.text)}" data-text>
            <button class="btn ghost small" data-del>✕</button>
          </div>`).join('') || '<p class="muted">Abhi koi caption nahi. Upar button se banao ya + Add se khud likho.</p>'}
      </div>`;
    $('#genCaps').onclick = async () => {
      settings.captionLanguage = $('#lang').value;
      store.saveSettings(settings);
      await makeCaptions(+$('#wpc').value, (m) => ($('#capStatus') ? ($('#capStatus').textContent = m) : null));
      renderTab();
    };
    $('#capsOn').onchange = (e) => editor.set({ captionsOn: e.target.checked });
    const style = (k, v) => editor.set({ captionStyle: { ...editor.state.captionStyle, [k]: v } });
    $('#cSize').oninput = (e) => style('size', +e.target.value);
    $('#cY').oninput = (e) => style('y', +e.target.value);
    $('#cColor').oninput = (e) => style('color', e.target.value);
    $('#cHi').oninput = (e) => style('highlight', e.target.value);
    $('#cUp').onchange = (e) => style('upper', e.target.checked);
    $('#cBox').onchange = (e) => style('box', e.target.checked);
    $('#addCap').onclick = () => {
      const t = editor.video.currentTime;
      editor.state.captions.push({ start: t, end: t + 1.5, text: 'Naya caption' });
      editor.state.captions.sort((a, b) => a.start - b.start);
      renderTab();
    };
    $$('.cap-item', body).forEach((row) => {
      const i = +row.dataset.i;
      $('[data-text]', row).oninput = (e) => { editor.state.captions[i].text = e.target.value; editor.draw(); };
      $('[data-del]', row).onclick = () => { editor.state.captions.splice(i, 1); renderTab(); editor.draw(); };
      $('[data-seek]', row).onclick = () => editor.seek(editor.state.captions[i].start + 0.01);
    });
    return;
  }

  if (ed.tab === 'text') {
    body.innerHTML = `
      <div class="form">
        <div class="row"><input id="newText" placeholder="Text likho, jaise: Wait for it 😱"><button class="btn primary" id="addText">Add</button></div>
      </div>
      <div class="text-list">
        ${s.texts.map((t) => `
          <div class="text-item" data-id="${t.id}">
            <input value="${esc(t.text)}" data-k="text">
            <div class="row">
              <label>Size<input type="range" min="30" max="160" value="${t.size}" data-k="size"></label>
              <label>Upar-neeche<input type="range" min="0.05" max="0.95" step="0.01" value="${t.y}" data-k="y"></label>
            </div>
            <div class="row">
              <label>Colour<input type="color" value="${t.color}" data-k="color"></label>
              <label class="check"><input type="checkbox" ${t.bg ? 'checked' : ''} data-k="bg"> Box</label>
            </div>
            <div class="row">
              <label>Kab se (sec)<input type="number" step="0.1" value="${t.start ?? ''}" placeholder="shuru" data-k="start"></label>
              <label>Kab tak (sec)<input type="number" step="0.1" value="${t.end ?? ''}" placeholder="end" data-k="end"></label>
              <button class="btn ghost small" data-del>✕</button>
            </div>
          </div>`).join('') || '<p class="muted">Koi text nahi hai.</p>'}
      </div>`;
    $('#addText').onclick = () => {
      const v = $('#newText').value.trim();
      if (!v) return;
      editor.addText(v);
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

  if (ed.tab === 'audio') {
    const r = c ? rulesFor(c) : null;
    body.innerHTML = `
      <div class="form">
        <label>Video ki awaaz: <b id="vV">${Math.round(s.volume * 100)}%</b><input type="range" id="vol" min="0" max="2" step="0.05" value="${s.volume}"></label>
        ${r?.musicAllowed === false ? '<p class="note warn">⚠️ Is campaign ke rules mein music allowed nahi hai.</p>' : ''}
        <label class="btn">🎵 Background music chuno<input type="file" accept="audio/*" id="musicFile" hidden></label>
        <p class="muted small">${editor.musicFile ? 'Music: ' + esc(editor.musicFile.name) : 'Koi music nahi.'}</p>
        ${editor.musicFile ? `
          <label>Music ki awaaz: <b id="mV">${Math.round(s.musicVolume * 100)}%</b><input type="range" id="mvol" min="0" max="1" step="0.01" value="${s.musicVolume}"></label>
          <button class="btn ghost small" id="noMusic">Music hatao</button>` : ''}
      </div>`;
    $('#vol').oninput = (e) => { editor.set({ volume: +e.target.value }); editor.applyAudioLevels(); $('#vV').textContent = Math.round(e.target.value * 100) + '%'; };
    $('#musicFile').onchange = (e) => { editor.loadMusic(e.target.files[0]); renderTab(); };
    if ($('#mvol')) $('#mvol').oninput = (e) => { editor.set({ musicVolume: +e.target.value }); editor.applyAudioLevels(); $('#mV').textContent = Math.round(e.target.value * 100) + '%'; };
    if ($('#noMusic')) $('#noMusic').onclick = () => { editor.loadMusic(null); editor.applyAudioLevels(); renderTab(); };
    return;
  }

  if (ed.tab === 'export') {
    const len = (s.end - s.start) / s.speed;
    const r = c ? rulesFor(c) : null;
    const warn = [];
    if (r?.maxSec && len > r.maxSec + 0.5) warn.push(`Clip ${len.toFixed(0)}s ki hai, rule max ${r.maxSec}s hai.`);
    if (r?.minSec && len < r.minSec - 0.5) warn.push(`Clip ${len.toFixed(0)}s ki hai, rule min ${r.minSec}s hai.`);
    if (r?.captions && !s.captions.length) warn.push('Rules mein captions zaroori hain, par abhi captions nahi hain.');
    if (r?.noWatermark && s.watermark) warn.push('Rules mein watermark mana hai, par aapne watermark lagaya hai.');
    if (r?.aspect && r.aspect !== s.aspect) warn.push(`Rules ${r.aspect} maangte hain, abhi ${s.aspect} hai.`);
    body.innerHTML = `
      <div class="form">
        ${warn.length ? `<div class="note warn">${warn.map((w) => `⚠️ ${esc(w)}`).join('<br>')}</div>` : (c ? '<div class="note ok">✅ Clip rules ke hisaab se theek lag rahi hai.</div>' : '')}
        <p>Clip length: <b>${fmtTime(len)}</b></p>
        <label>Quality
          <select id="q">
            <option value="1920" ${settings.exportHeight === 1920 ? 'selected' : ''}>1080p (best)</option>
            <option value="1280" ${settings.exportHeight === 1280 ? 'selected' : ''}>720p (fast)</option>
          </select>
        </label>
        <p class="muted small">Export utna hi time lega jitni clip lambi hai. Is tab ko khula rakho, doosre tab par mat jao. Format: ${esc((Editor.pickMime() || 'webm').split(';')[0])}</p>
        <button class="btn primary big" id="doExport" ${ed.busy ? 'disabled' : ''}>⬇️ Video banao</button>
        <div class="progress hidden" id="exProg"><i></i></div>
        <div id="exResult"></div>
      </div>
      ${r ? postCaptionHTML(r) : ''}`;
    $('#q').onchange = (e) => { settings.exportHeight = +e.target.value; store.saveSettings(settings); };
    $('#doExport').onclick = () => doExport(+$('#q').value);
    $$('[data-copy]', body).forEach((b) => (b.onclick = () => copy(b.dataset.copy)));
    if (ed.lastBlob) showExportResult(ed.lastBlob);
  }
}

function postCaptionHTML(r) {
  const text = r.postCaption || [...(r.hashtags || []), ...(r.mentions || [])].join(' ');
  if (!text) return '';
  return `<div class="panel tight"><h4>📝 Post caption (copy karke post mein daalo)</h4><div class="caption-box"><p>${esc(text)}</p><button class="btn small" data-copy="${esc(text)}">Copy</button></div></div>`;
}

function clipsHTML() {
  return `
    <h3>Clips (${ed.clips.length})</h3>
    <div class="clips">
      ${ed.clips.map((cl, i) => `
        <div class="clip ${i === ed.activeClip ? 'active' : ''}">
          <div><b>${i + 1}. ${esc(cl.title)}</b><span class="muted small"> ${fmtTime(cl.start)}–${fmtTime(cl.end)} (${(cl.end - cl.start).toFixed(0)}s)</span></div>
          ${cl.reason ? `<p class="small muted">${esc(cl.reason)}</p>` : ''}
          <div class="row"><button class="btn small" data-load="${i}">${i === ed.activeClip ? '✓ Khula hai' : 'Kholo'}</button><button class="btn small primary" data-exp="${i}">⬇️ Export</button></div>
        </div>`).join('')}
    </div>`;
}

function bindClips() {
  $$('[data-load]').forEach((b) => (b.onclick = () => { loadClip(+b.dataset.load); renderTab(); }));
  $$('[data-exp]').forEach((b) => (b.onclick = () => { loadClip(+b.dataset.exp); ed.tab = 'export'; renderEditor(); }));
}

function loadClip(i) {
  const cl = ed.clips[i];
  ed.activeClip = i;
  ed.lastBlob = null;
  const texts = editor.state.texts.filter((t) => !t.hook);
  if (cl.hook && ed.useHook) texts.push({ id: uid(), hook: true, text: cl.hook, x: 0.5, y: 0.16, size: 74, color: '#ffffff', bg: true, start: 0, end: 3 });
  editor.set({ start: cl.start, end: cl.end, texts });
  editor.seek(cl.start);
}

async function makeCaptions(wordsPer = 3, status, range = null) {
  const settings = store.getSettings();
  const s = editor.state;
  const want = range || { start: s.start, end: s.end };
  ed.busy = true;
  try {
    let segs;
    const tr = ed.transcript;
    if (tr && tr.file === editor.file && tr.start <= want.start + 0.1 && tr.end >= want.end - 0.1 && tr.language === settings.captionLanguage) {
      segs = tr.segments;
    } else {
      segs = await transcribe(editor.file, { start: want.start, end: want.end, language: settings.captionLanguage, model: settings.whisperModel, onProgress: status });
      ed.transcript = { file: editor.file, start: want.start, end: want.end, segments: segs, language: settings.captionLanguage };
    }
    const caps = splitIntoCaptions(segs, wordsPer);
    // Is range ke purane captions hatao, naye lagao
    editor.state.captions = [...editor.state.captions.filter((cp) => cp.end <= want.start || cp.start >= want.end), ...caps].sort((a, b) => a.start - b.start);
    editor.draw();
    status?.(caps.length ? `✓ ${caps.length} captions ban gaye` : 'Video mein bolne ki awaaz nahi mili.');
    return segs;
  } catch (err) {
    status?.('❌ ' + err.message);
    toast('Captions nahi bane: ' + err.message, 'error');
    throw err;
  } finally {
    ed.busy = false;
  }
}

async function autoEdit(o) {
  const status = (m) => $('#autoStatus') && ($('#autoStatus').textContent = m);
  const btn = $('#autoGo');
  btn.disabled = true;
  ed.useHook = o.hook;
  try {
    const minSec = Math.max(1, o.minSec || 20);
    const maxSec = Math.max(minSec, o.maxSec || 60);
    editor.set({
      aspect: o.rules?.aspect || '9:16',
      fit: 'fill', zoom: 1, panX: 0, panY: 0, speed: 1,
      progressBar: o.bar,
      captionsOn: o.captions,
      watermark: o.rules?.noWatermark ? '' : editor.state.watermark,
    });
    editor.state.texts = editor.state.texts.filter((t) => !t.hook);
    if (o.rules?.overlayText) editor.addText(o.rules.overlayText, { y: 0.1, size: 56 });

    if (o.mode === 'ai') {
      const settings = store.getSettings();
      if (!settings.anthropicKey) throw new Error('AI mode ke liye Settings mein Claude API key daalo, ya "Jahan abhi video ruka hai" mode chuno.');
      status('1/3 · Video sun rahe hain (transcript)...');
      const segs = await makeCaptions(3, (m) => status('1/3 · ' + m), { start: 0, end: editor.duration });
      if (!segs.length) throw new Error('Video mein bolne ki awaaz nahi mili, AI moments nahi chun sakta. "Jahan abhi video ruka hai" mode use karo.');
      status('2/3 · AI best moments chun raha hai...');
      const clips = await pickMoments(settings, { segments: segs, duration: editor.duration, minSec, maxSec, count: o.count, campaign: o.campaign });
      if (!clips.length) throw new Error('AI ko koi accha moment nahi mila.');
      ed.clips = clips;
      status('3/3 · Pehla clip khol rahe hain...');
      loadClip(0);
      status(`✅ ${clips.length} clips ready. Har clip ko khol ke check karo, fir Export karo.`);
    } else {
      const start = Math.min(editor.video.currentTime, Math.max(0, editor.duration - minSec));
      const end = Math.min(editor.duration, start + maxSec);
      editor.set({ start, end });
      ed.clips = [{ start, end, title: 'Clip', hook: '', reason: '' }];
      ed.activeClip = 0;
      if (o.captions) {
        status('Captions bana rahe hain...');
        await makeCaptions(3, status);
      }
      await editor.seek(start);
      const len = end - start;
      status(len < minSec ? `⚠️ Video sirf ${len.toFixed(0)}s ki hai, rule ${minSec}s maangta hai.` : `✅ Clip ready (${len.toFixed(0)}s). Preview dekho, fir Export karo.`);
    }
  } catch (err) {
    status('❌ ' + err.message);
    toast(err.message, 'error');
  } finally {
    const keep = $('#autoStatus')?.textContent;
    renderTab();
    if (keep) status(keep);
  }
}

async function doExport(longSide) {
  ed.busy = true;
  const btn = $('#doExport');
  btn.disabled = true;
  btn.textContent = '⏳ Video ban raha hai...';
  const prog = $('#exProg');
  prog.classList.remove('hidden');
  try {
    const blob = await editor.export({ longSide, onProgress: (p) => { const el = $('#exProg i'); if (el) el.style.width = (p * 100).toFixed(1) + '%'; } });
    ed.lastBlob = blob;
    showExportResult(blob);
    toast('Video ready ✓', 'ok');
  } catch (err) {
    toast('Export nahi hua: ' + err.message, 'error');
  } finally {
    ed.busy = false;
    if ($('#doExport')) { $('#doExport').disabled = false; $('#doExport').textContent = '⬇️ Dobara banao'; }
  }
}

function showExportResult(blob) {
  const box = $('#exResult');
  if (!box) return;
  const url = URL.createObjectURL(blob);
  const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
  const c = ed.campaignId ? store.getCampaign(ed.campaignId) : null;
  const name = `${(c?.title || 'clip').replace(/[^a-z0-9]+/gi, '_').slice(0, 40)}_${ed.activeClip + 1 || 1}.${ext}`;
  box.innerHTML = `
    <video src="${url}" controls playsinline class="result-video"></video>
    <div class="row wrap">
      <a class="btn primary" href="${url}" download="${esc(name)}">💾 Download (${(blob.size / 1e6).toFixed(1)} MB)</a>
      <button class="btn" id="toTracker">📊 Tracker mein add karo</button>
    </div>
    ${ext === 'webm' ? '<p class="muted small">Ye WebM file hai. Zyada tar apps lete hain; agar koi app na le to Chrome ka naya version use karo (wo MP4 banata hai).</p>' : ''}`;
  $('#toTracker').onclick = () => {
    const list = store.getSubmissions();
    list.unshift({ id: uid(), date: new Date().toISOString().slice(0, 10), campaignId: c?.id || '', campaignTitle: c?.title || '', cpm: c?.cpm ?? null, platform: c?.platforms?.[0] || '', link: '', views: 0, status: 'pending', note: name });
    store.saveSubmissions(list);
    toast('Tracker mein add ho gaya. Post karne ke baad link aur views wahan daalo.', 'ok');
  };
}

// ================= TRACKER =================

function renderTracker() {
  const list = store.getSubmissions();
  const campaigns = store.getCampaigns();
  const earn = (x) => (x.cpm != null ? (x.views / 1000) * x.cpm : 0);
  const total = list.reduce((a, x) => a + earn(x), 0);
  const views = list.reduce((a, x) => a + (+x.views || 0), 0);
  const paid = list.filter((x) => x.status === 'paid').reduce((a, x) => a + earn(x), 0);
  app.innerHTML = `
    <section class="page">
      <div class="page-head">
        <div><h1>Tracker</h1><p class="muted">Kaunsi clip kahan post ki, kitne views aaye, kitni kamai hui. Views aap khud update karo.</p></div>
        <button class="btn primary" id="addSub">➕ Nayi entry</button>
      </div>
      <div class="stats wide">
        <div><b>${list.length}</b><span>clips</span></div>
        <div><b>${views.toLocaleString()}</b><span>total views</span></div>
        <div><b>${money(total)}</b><span>andaazan kamai</span></div>
        <div><b>${money(paid)}</b><span>paid mil gaya</span></div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Campaign</th><th>Platform</th><th>Post link</th><th>Views</th><th>$/1K</th><th>Kamai</th><th>Status</th><th></th></tr></thead>
          <tbody>
            ${list.map((x) => `
              <tr data-id="${x.id}">
                <td><input type="date" value="${esc(x.date)}" data-k="date"></td>
                <td><select data-k="campaignId"><option value="">—</option>${campaigns.map((c) => `<option value="${esc(c.id)}" ${c.id === x.campaignId ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}${x.campaignId && !campaigns.find((c) => c.id === x.campaignId) ? `<option selected value="${esc(x.campaignId)}">${esc(x.campaignTitle)}</option>` : ''}</select></td>
                <td><input value="${esc(x.platform)}" data-k="platform" placeholder="TikTok"></td>
                <td class="linkcell"><input value="${esc(x.link)}" data-k="link" placeholder="https://...">${safeUrl(x.link) ? `<a href="${esc(safeUrl(x.link))}" target="_blank" rel="noopener noreferrer">↗</a>` : ''}</td>
                <td><input type="number" min="0" value="${x.views}" data-k="views"></td>
                <td><input type="number" step="0.01" value="${x.cpm ?? ''}" data-k="cpm"></td>
                <td class="earn">${money(earn(x))}</td>
                <td><select data-k="status">${['pending', 'approved', 'rejected', 'paid'].map((s) => `<option ${s === x.status ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
                <td><button class="btn ghost small" data-del>✕</button></td>
              </tr>`).join('') || '<tr><td colspan="9" class="muted center">Abhi koi entry nahi. Editor se export karke "Tracker mein add karo" dabao, ya ➕ Nayi entry.</td></tr>'}
          </tbody>
        </table>
      </div>
    </section>`;
  $('#addSub').onclick = () => {
    const l = store.getSubmissions();
    l.unshift({ id: uid(), date: new Date().toISOString().slice(0, 10), campaignId: '', campaignTitle: '', cpm: null, platform: '', link: '', views: 0, status: 'pending', note: '' });
    store.saveSubmissions(l);
    renderTracker();
  };
  $$('tbody tr[data-id]').forEach((tr) => {
    const id = tr.dataset.id;
    $$('[data-k]', tr).forEach((inp) => {
      inp.onchange = () => {
        const l = store.getSubmissions();
        const x = l.find((y) => y.id === id);
        const k = inp.dataset.k;
        if (k === 'views') x.views = Math.max(0, +inp.value || 0);
        else if (k === 'cpm') x.cpm = inp.value === '' ? null : +inp.value;
        else if (k === 'campaignId') {
          x.campaignId = inp.value;
          const c = store.getCampaign(inp.value);
          x.campaignTitle = c?.title || '';
          if (c?.cpm != null) x.cpm = c.cpm;
          if (c?.platforms?.[0] && !x.platform) x.platform = c.platforms[0];
        } else x[k] = inp.value;
        store.saveSubmissions(l);
        renderTracker();
      };
    });
    $('[data-del]', tr).onclick = () => {
      if (!confirm('Ye entry delete karein?')) return;
      store.saveSubmissions(store.getSubmissions().filter((y) => y.id !== id));
      renderTracker();
    };
  });
}

// ================= SETTINGS =================

function renderSettings() {
  const s = store.getSettings();
  app.innerHTML = `
    <section class="page narrow">
      <h1>Settings</h1>
      <p class="muted">Ye sab sirf aapke browser mein save hota hai. Kisi aur ko nahi dikhta. Public ya shared computer par keys save mat karo.</p>
      <form class="form panel" id="sForm">
        <h2>🔄 Whop campaigns (Apify)</h2>
        <p class="small muted">Whop ka official API campaigns nahi deta, isliye Apify ka unofficial scraper use hota hai. apify.com par account banao → Settings → API & Integrations se token copy karo. Har run par Apify credits lagte hain.</p>
        <label>Apify API token<input name="apifyToken" type="password" value="${esc(s.apifyToken)}" autocomplete="off"></label>
        <label>Scraper (actor) ka naam<input name="apifyActor" value="${esc(s.apifyActor)}"></label>

        <h2>🤖 Claude AI</h2>
        <p class="small muted">Rules samjhane aur best moments chunne ke liye. platform.claude.com par account banao → API Keys. Ye paid hai, har request ka thoda paisa lagta hai.</p>
        <label>Claude API key<input name="anthropicKey" type="password" value="${esc(s.anthropicKey)}" autocomplete="off" placeholder="sk-ant-..."></label>
        <label>Model
          <select name="model">
            ${[['claude-opus-5-5', 'Claude Opus 5.5 (best, default)'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (sasta)'], ['claude-haiku-5-5', 'Claude Haiku 5.5 (sabse sasta, fast)']]
              .map(([v, l]) => `<option value="${v}" ${s.model === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </label>

        <h2>🎙 Captions</h2>
        <label>Caption AI model (browser mein chalta hai, free)
          <select name="whisperModel">
            ${[['Xenova/whisper-tiny', 'Tiny (~40MB, fast, kam accurate)'], ['Xenova/whisper-base', 'Base (~80MB, balanced)'], ['Xenova/whisper-small', 'Small (~250MB, slow, zyada accurate)']]
              .map(([v, l]) => `<option value="${v}" ${s.whisperModel === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </label>
        <div class="row end"><button class="btn primary">Save</button></div>
      </form>

      <div class="panel">
        <h2>💾 Backup</h2>
        <div class="row wrap">
          <button class="btn" id="backup">Backup download karo</button>
          <label class="btn">Backup wapas daalo<input type="file" id="restore" accept=".json" hidden></label>
          <button class="btn danger" id="wipe">Saara data delete karo</button>
        </div>
      </div>
    </section>`;
  $('#sForm').onsubmit = (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    store.saveSettings({ ...s, ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim()])) });
    toast('Settings save ho gayi ✓', 'ok');
  };
  $('#backup').onclick = () => {
    const data = { campaigns: store.getCampaigns(), submissions: store.getSubmissions(), summaries: JSON.parse(localStorage.getItem('cs_summaries') || '{}') };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = `clipstudio-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  $('#restore').onchange = async (e) => {
    try {
      const d = JSON.parse(await e.target.files[0].text());
      if (d.campaigns) store.saveCampaigns(d.campaigns);
      if (d.submissions) store.saveSubmissions(d.submissions);
      if (d.summaries) localStorage.setItem('cs_summaries', JSON.stringify(d.summaries));
      toast('Backup wapas aa gaya ✓', 'ok');
    } catch {
      toast('Backup file galat hai', 'error');
    }
  };
  $('#wipe').onclick = () => {
    if (!confirm('Saare campaigns, tracker aur settings delete ho jayenge. Pakka?')) return;
    ['cs_campaigns', 'cs_settings', 'cs_submissions', 'cs_summaries'].forEach((k) => localStorage.removeItem(k));
    toast('Sab delete ho gaya');
    renderSettings();
  };
}

route();
