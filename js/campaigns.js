// Campaigns laana (Apify scraper / file import / manual) aur unke rules samajhna.

import { uid } from './store.js';

// ---------- Field dhoondhna ----------
// Scraper ke output ke field names pakke nahi pata, isliye kai naam try karte hain.

function flatten(obj, prefix = '', out = {}, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 3) return out;
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flatten(v, key, out, depth + 1);
    } else {
      out[key.toLowerCase()] = v;
    }
  }
  return out;
}

function pick(flat, names) {
  for (const n of names) {
    const want = n.toLowerCase();
    // exact path
    if (flat[want] !== undefined && flat[want] !== null && flat[want] !== '') return flat[want];
  }
  for (const n of names) {
    const want = n.toLowerCase();
    // last segment match (e.g. "campaign.title")
    for (const [k, v] of Object.entries(flat)) {
      if (v === undefined || v === null || v === '') continue;
      if (k === want || k.endsWith('.' + want)) return v;
    }
  }
  return undefined;
}

function toNumber(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number') return v;
  const m = String(v).replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}

function toList(v) {
  if (v === undefined || v === null) return [];
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? x.name || x.title || JSON.stringify(x) : String(x)));
  return String(v)
    .split(/[,|/]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function toText(v) {
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : `• ${x}`)).join('\n');
  if (typeof v === 'object') return JSON.stringify(v, null, 2);
  return String(v);
}

export function safeUrl(u) {
  if (!u || typeof u !== 'string') return '';
  try {
    const url = new URL(u.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

export function normalizeCampaign(raw, source = 'import') {
  const flat = flatten(raw);
  const title = pick(flat, ['title', 'name', 'campaignName', 'campaign_name', 'campaignTitle', 'headline']);
  const url = pick(flat, ['url', 'campaignUrl', 'campaign_url', 'link', 'whopUrl', 'pageUrl', 'href']);

  // Rules: kai fields mila ke ek text banao
  const ruleParts = [];
  for (const n of ['rules', 'requirements', 'contentRequirements', 'content_requirements', 'guidelines', 'instructions', 'description', 'brief', 'details', 'about']) {
    const v = pick(flat, [n]);
    const t = toText(v).trim();
    if (t && !ruleParts.includes(t)) ruleParts.push(t);
  }
  // Agar rules array ke andar objects mein the
  for (const n of ['rules', 'requirements']) {
    if (Array.isArray(raw?.[n])) {
      const t = raw[n].map((r) => `• ${typeof r === 'object' ? r.text || r.title || r.description || JSON.stringify(r) : r}`).join('\n');
      if (t && !ruleParts.includes(t)) ruleParts.unshift(t);
    }
  }

  const idSource = pick(flat, ['id', 'campaignId', 'campaign_id', 'slug']) || url || title;
  return {
    id: idSource ? 'c_' + String(idSource).replace(/[^a-zA-Z0-9_-]/g, '').slice(-60) : uid(),
    title: title ? String(title) : 'Untitled campaign',
    brand: String(pick(flat, ['brand', 'brandName', 'brand_name', 'company', 'companyName', 'company.title', 'company.name', 'owner', 'creator', 'business']) || ''),
    cpm: toNumber(pick(flat, ['cpm', 'rate', 'ratePer1000', 'rate_per_1000', 'ratePerThousand', 'rewardRate', 'reward_rate', 'payPer1000Views', 'payPer1kViews', 'pay_per_1k', 'perThousandViews', 'rewardPerThousandViews', 'payoutRate'])),
    budget: toNumber(pick(flat, ['budget', 'totalBudget', 'total_budget', 'maxBudget'])),
    paidOut: toNumber(pick(flat, ['paidOut', 'paid_out', 'totalPaid', 'spent', 'amountPaid', 'budgetUsed'])),
    budgetRemaining: toNumber(pick(flat, ['budgetRemaining', 'remainingBudget', 'remaining_budget', 'remaining', 'budgetLeft'])),
    maxPayout: toNumber(pick(flat, ['maxPayout', 'max_payout', 'maxPayoutPerSubmission', 'maxEarnings'])),
    minPayout: toNumber(pick(flat, ['minPayout', 'min_payout', 'minimumPayout'])),
    platforms: toList(pick(flat, ['platforms', 'platform', 'allowedPlatforms', 'socialPlatforms'])),
    type: String(pick(flat, ['type', 'campaignType', 'campaign_type', 'category', 'kind']) || ''),
    status: String(pick(flat, ['status', 'state']) || ''),
    deadline: String(pick(flat, ['endDate', 'end_date', 'endsAt', 'ends_at', 'deadline', 'expiresAt']) || ''),
    image: safeUrl(pick(flat, ['image', 'imageUrl', 'thumbnail', 'thumbnailUrl', 'logo', 'banner', 'cover', 'icon'])),
    url: safeUrl(url),
    assetsUrl: safeUrl(pick(flat, ['contentLink', 'content_link', 'assets', 'assetsUrl', 'sourceLink', 'source_url', 'driveLink', 'resources', 'contentUrl', 'materials'])),
    rules: ruleParts.join('\n\n'),
    source,
    raw,
    addedAt: Date.now(),
  };
}

// ---------- Rules se settings nikaalna (bina AI ke) ----------

export function parseRules(text = '') {
  const t = text.toLowerCase();
  const out = {
    minSec: null,
    maxSec: null,
    aspect: '9:16',
    captions: /caption|subtitle/.test(t) && !/no (captions|subtitles)/.test(t),
    noWatermark: /no (other )?watermark|without watermark|watermark[- ]free/.test(t),
    hashtags: [],
    mentions: [],
    notes: [],
  };

  // "30-60 seconds", "15 to 60 sec", "between 20 and 90s"
  const range = t.match(/(\d{1,3})\s*(?:s|sec|secs|seconds)?\s*(?:-|–|to|and)\s*(\d{1,3})\s*(s|sec|secs|seconds|min|mins|minutes)\b/);
  if (range) {
    const mult = /min/.test(range[3]) ? 60 : 1;
    out.minSec = parseInt(range[1], 10) * mult;
    out.maxSec = parseInt(range[2], 10) * mult;
  }
  const maxM = t.match(/(?:max(?:imum)?|under|less than|no longer than|up to|at most)\s*(\d{1,3})\s*(s|sec|secs|seconds|min|mins|minutes)\b/);
  if (maxM && out.maxSec === null) out.maxSec = parseInt(maxM[1], 10) * (/min/.test(maxM[2]) ? 60 : 1);
  const minM = t.match(/(?:min(?:imum)?|at least|longer than|over)\s*(\d{1,3})\s*(s|sec|secs|seconds|min|mins|minutes)\b/);
  if (minM && out.minSec === null) out.minSec = parseInt(minM[1], 10) * (/min/.test(minM[2]) ? 60 : 1);

  if (/16:9|horizontal|landscape/.test(t) && !/9:16|vertical/.test(t)) out.aspect = '16:9';
  if (/1:1|square/.test(t) && !/9:16|vertical/.test(t)) out.aspect = '1:1';

  out.hashtags = [...new Set((text.match(/#[\p{L}\p{N}_]+/gu) || []))];
  out.mentions = [...new Set((text.match(/(?<![\w.])@[A-Za-z0-9_.]{2,30}/g) || []))];

  if (/no (ai|a\.i\.) voice|no ai generated/.test(t)) out.notes.push('AI voice / AI content allowed nahi hai');
  if (/no (re-?upload|reposts?)/.test(t)) out.notes.push('Seedha re-upload allowed nahi, edit karna zaroori hai');
  if (/link in bio/.test(t)) out.notes.push('Bio mein link lagana hai');
  if (/original audio|keep (the )?audio/.test(t)) out.notes.push('Original audio rakhna hai');
  if (/no music|without music/.test(t)) out.notes.push('Music mat lagao');
  return out;
}

// ---------- Apify se campaigns laana ----------

const APIFY = 'https://api.apify.com/v2';

function actorPath(actor) {
  return encodeURIComponent(actor.trim().replace('/', '~'));
}

// Naya run chalata hai aur result ka wait karta hai (Apify credits lagte hain, ~5 min tak).
export async function runApifyScraper(token, actor, input = {}) {
  const res = await fetch(`${APIFY}/acts/${actorPath(actor)}/run-sync-get-dataset-items?timeout=290`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(`Apify error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

// Aakhri successful run ka data laata hai (naya run nahi chalata, isliye sasta).
export async function loadLastApifyRun(token, actor) {
  const res = await fetch(`${APIFY}/acts/${actorPath(actor)}/runs/last/dataset/items?status=SUCCEEDED&clean=true`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Apify error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

// ---------- File import (JSON / CSV) ----------

function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((c) => c.trim()));
  if (!head) return [];
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ''])));
}

export async function importFile(file) {
  const text = await file.text();
  let items;
  if (file.name.toLowerCase().endsWith('.csv')) items = parseCSV(text);
  else {
    const data = JSON.parse(text);
    items = Array.isArray(data) ? data : data.items || data.data || data.campaigns || [data];
  }
  return items.map((x) => normalizeCampaign(x, 'import'));
}

export const DEMO_CAMPAIGN = {
  id: 'demo_campaign',
  title: 'Demo Campaign (sirf test ke liye)',
  brand: 'Demo Brand',
  cpm: 1.5,
  budget: 1000,
  paidOut: 250,
  budgetRemaining: 750,
  maxPayout: 300,
  minPayout: null,
  platforms: ['TikTok', 'Instagram', 'YouTube Shorts'],
  type: 'Clipping',
  status: 'demo',
  deadline: '',
  image: '',
  url: '',
  assetsUrl: '',
  rules:
    'Ye ek nakli (demo) campaign hai, sirf website test karne ke liye.\n\n' +
    '• Clips 30-60 seconds ke hone chahiye\n' +
    '• Vertical 9:16 format\n' +
    '• Captions / subtitles zaroori hain\n' +
    '• Caption mein #demobrand aur #clips lagao, @demobrand ko tag karo\n' +
    '• No other watermarks\n' +
    '• Original audio rakhna hai',
  source: 'demo',
  raw: null,
  addedAt: Date.now(),
};
