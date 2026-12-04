// Simple localStorage storage. Sab data aapke browser mein hi rehta hai.

const KEYS = {
  campaigns: 'cs_campaigns',
  settings: 'cs_settings',
  submissions: 'cs_submissions',
  summaries: 'cs_summaries',
};

function read(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

export const DEFAULT_SETTINGS = {
  anthropicKey: '',
  model: 'claude-opus-5-5',
  apifyToken: '',
  apifyActor: 'fayoussef~whop-clipping-campaigns-scraper',
  exportHeight: 1920,
  captionLanguage: 'auto',
  whisperModel: 'Xenova/whisper-base',
};

export const store = {
  getSettings() {
    return { ...DEFAULT_SETTINGS, ...read(KEYS.settings, {}) };
  },
  saveSettings(s) {
    write(KEYS.settings, s);
  },

  getCampaigns() {
    return read(KEYS.campaigns, []);
  },
  saveCampaigns(list) {
    write(KEYS.campaigns, list);
  },
  getCampaign(id) {
    return this.getCampaigns().find((c) => c.id === id) || null;
  },
  upsertCampaign(c) {
    const list = this.getCampaigns();
    const i = list.findIndex((x) => x.id === c.id);
    if (i >= 0) list[i] = { ...list[i], ...c };
    else list.unshift(c);
    this.saveCampaigns(list);
  },
  // Naye scraped campaigns merge karo, purane favourite / manual data mat khoo.
  mergeCampaigns(newList) {
    const old = this.getCampaigns();
    const byId = new Map(old.map((c) => [c.id, c]));
    for (const c of newList) {
      const prev = byId.get(c.id);
      byId.set(c.id, prev ? { ...c, favorite: prev.favorite } : c);
    }
    const merged = [...byId.values()];
    this.saveCampaigns(merged);
    return merged;
  },
  deleteCampaign(id) {
    this.saveCampaigns(this.getCampaigns().filter((c) => c.id !== id));
  },

  getSummary(id) {
    return read(KEYS.summaries, {})[id] || null;
  },
  saveSummary(id, summary) {
    const all = read(KEYS.summaries, {});
    all[id] = summary;
    write(KEYS.summaries, all);
  },

  getSubmissions() {
    return read(KEYS.submissions, []);
  },
  saveSubmissions(list) {
    write(KEYS.submissions, list);
  },
};

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
