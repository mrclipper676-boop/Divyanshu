// Read rules from screenshots (free OCR in the browser) and detect editing settings from the text.

let workerPromise = null;

async function getWorker(onProgress) {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { default: Tesseract } = await import('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.esm.min.js');
      return Tesseract.createWorker('eng', 1, {
        logger: (m) => {
          if (m.status && typeof m.progress === 'number') onProgress?.(`${m.status} ${Math.round(m.progress * 100)}%`);
        },
      });
    })();
    workerPromise.catch(() => (workerPromise = null));
  }
  return workerPromise;
}

// Returns the text read from each image, in order.
export async function readScreenshots(files, onProgress) {
  const worker = await getWorker(onProgress);
  const texts = [];
  for (let i = 0; i < files.length; i++) {
    onProgress?.(`Reading screenshot ${i + 1} of ${files.length}...`);
    const { data } = await worker.recognize(files[i]);
    texts.push(cleanOcr(data.text));
  }
  return texts;
}

function cleanOcr(text) {
  return text
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .trim();
}

// Detect settings from rules text. Anything not found stays null so defaults apply.
export function detectSettings(text = '') {
  const t = text.toLowerCase().replace(/[’']/g, "'");
  const out = {
    minSec: null,
    maxSec: null,
    aspect: null,
    captions: null,
    noWatermark: /no (other )?watermarks?|without (a )?watermark|watermark[- ]free|remove (all )?watermarks?/.test(t),
    noMusic: /no (background )?music|without music|don't add music|do not add music/.test(t),
    tags: [],
    notes: [],
  };

  const unit = (u) => (/^m/.test(u) ? 60 : 1);
  const range = t.match(/(\d{1,3})\s*(s|sec|secs|seconds|m|min|mins|minutes)?\s*(?:-|–|—|to|and)\s*(\d{1,3})\s*(s|sec|secs|seconds|min|mins|minutes)\b/);
  if (range) {
    const u2 = unit(range[4]);
    const u1 = range[2] ? unit(range[2]) : u2;
    out.minSec = parseInt(range[1], 10) * u1;
    out.maxSec = parseInt(range[3], 10) * u2;
  }
  const maxM = t.match(/(?:max(?:imum)?|under|less than|shorter than|no longer than|up to|at most|not exceed(?:ing)?)\s*(?:of\s*)?(\d{1,3})\s*(s|sec|secs|seconds|min|mins|minutes)\b/);
  if (maxM && out.maxSec === null) out.maxSec = parseInt(maxM[1], 10) * unit(maxM[2]);
  const minM = t.match(/(?:min(?:imum)?|at least|longer than|over|more than)\s*(?:of\s*)?(\d{1,3})\s*(s|sec|secs|seconds|min|mins|minutes)\b/);
  if (minM && out.minSec === null) out.minSec = parseInt(minM[1], 10) * unit(minM[2]);
  if (out.minSec && out.maxSec && out.minSec > out.maxSec) [out.minSec, out.maxSec] = [out.maxSec, out.minSec];

  if (/9\s*[:x]\s*16|vertical|portrait|reels?|shorts|tiktok/.test(t)) out.aspect = '9:16';
  else if (/1\s*[:x]\s*1|square/.test(t)) out.aspect = '1:1';
  else if (/16\s*[:x]\s*9|horizontal|landscape/.test(t)) out.aspect = '16:9';

  if (/no (captions|subtitles)|without (captions|subtitles)/.test(t)) out.captions = false;
  else if (/captions?|subtitles?|subs\b/.test(t)) out.captions = true;

  const hashtags = text.match(/#[\p{L}\p{N}_]+/gu) || [];
  const mentions = text.match(/(?<![\w.])@[A-Za-z0-9_](?:[A-Za-z0-9_.]{0,28}[A-Za-z0-9_])?/g) || [];
  out.tags = [...new Set([...hashtags, ...mentions])];

  if (/original audio|keep (the )?audio/.test(t)) out.notes.push('Keep the original audio');
  if (out.noMusic) out.notes.push('Do not add music');
  if (out.noWatermark) out.notes.push('No watermarks');
  if (/no (ai|a\.i\.) (voice|generated)|no ai content/.test(t)) out.notes.push('No AI voice or AI-generated content');
  if (/no (re-?uploads?|reposts?)|must be edited|transformative/.test(t)) out.notes.push('Clips must be edited, not plain re-uploads');
  if (/link in bio/.test(t)) out.notes.push('Put the link in your bio');
  if (/face ?cam|show (the )?face/.test(t)) out.notes.push('Keep the face cam visible');
  if (/no (swearing|cursing|profanity)|family[- ]friendly/.test(t)) out.notes.push('No swearing / keep it family friendly');
  return out;
}
