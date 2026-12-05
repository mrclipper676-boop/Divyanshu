// Settings saved in this browser (localStorage). Videos and clips are never uploaded anywhere.

const KEY = 'clipstudio_v2';

export const DEFAULTS = {
  rulesText: '',
  minSec: 20,
  maxSec: 60,
  aspect: '9:16',
  captions: true,
  clipsPerVideo: 3,
  tags: '',
  notes: [],
  noWatermark: false,
  noMusic: false,
  watermark: '',
  progressBar: false,
  language: 'auto',
  captionSpeed: 'auto', // auto | fast | accurate
  quality: 1920,
  captionStyle: { size: 64, color: '#ffffff', highlight: '#ffe600', y: 0.72, upper: true, box: false },
};

export const store = {
  get() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
      return { ...DEFAULTS, ...saved, captionStyle: { ...DEFAULTS.captionStyle, ...(saved.captionStyle || {}) } };
    } catch {
      return { ...DEFAULTS };
    }
  },
  set(patch) {
    const next = { ...this.get(), ...patch };
    localStorage.setItem(KEY, JSON.stringify(next));
    return next;
  },
  reset() {
    localStorage.removeItem(KEY);
  },
};

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
