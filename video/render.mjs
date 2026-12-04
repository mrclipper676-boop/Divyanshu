// Renders video frames with headless Chromium.
// Usage: node video/render.mjs <outDir> [fps] [t1,t2,...]   (explicit times = preview stills)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outDir = process.argv[2] || path.join(root, 'video', 'frames');
const fps = Number(process.argv[3] || 30);
const only = process.argv[4] ? process.argv[4].split(',').map(Number) : null;
fs.mkdirSync(outDir, { recursive: true });

const types = { '.html': 'text/html', '.js': 'text/javascript' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(root) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
}).listen(0);
const port = server.address().port;

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('console', (m) => console.log('[page]', m.text()));
page.on('pageerror', (e) => console.error('[pageerror]', e));
await page.goto(`http://localhost:${port}/video/index.html`);
await page.waitForFunction(() => window.sceneReady === true, null, { timeout: 60000 });

const times = only || Array.from({ length: Math.round(30 * fps) }, (_, i) => i / fps);
const start = Date.now();
for (let i = 0; i < times.length; i++) {
  const url = await page.evaluate((t) => window.renderAt(t), times[i]);
  const name = only ? `still_${times[i].toFixed(2)}.jpg` : `f_${String(i).padStart(5, '0')}.jpg`;
  fs.writeFileSync(path.join(outDir, name), Buffer.from(url.split(',')[1], 'base64'));
  if (i % 60 === 0) console.log(`frame ${i}/${times.length}  ${((Date.now() - start) / 1000).toFixed(0)}s`);
}
await browser.close();
server.close();
