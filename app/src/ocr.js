'use strict';
// Tesseract.js OCR with parallel horizontal strips. Fully local (language data comes from the npm package).
const path = require('path');
const sharp = require('sharp');
const { createWorker } = require('tesseract.js');

const LANG_PATH = path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0');
// Electron makes tesseract.js treat langPath as a URL, so serve the (gzipped) data through its read-only cache instead.
const fs = require('fs');
const CACHE_DIR = path.join(require('os').tmpdir(), 'keyblur-lang');
fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.copyFileSync(path.join(LANG_PATH, 'eng.traineddata.gz'), path.join(CACHE_DIR, 'eng.traineddata'));

async function createOcr({ extra = true, strips = Math.min(6, Math.max(2, require('os').cpus().length - 2)), unsure = 0.15 } = {}) {
  const workers = [];
  for (let i = 0; i < strips; i++) {
    const w = await createWorker('eng', 1, { cachePath: CACHE_DIR, cacheMethod: 'readOnly' });
    await w.setParameters({ tessedit_pageseg_mode: '6' });
    workers.push(w);
  }
  // returns lines: [[{t,x0,y0,x1,y1}]] in ORIGINAL image pixels
  async function pass(input, upscale, mode) { const t0 = Date.now(); try { return await pass_(input, upscale, mode); } finally { console.log(`keyblur timing: OCR pass ${upscale}x${mode ? ' ' + mode : ''} ${Date.now() - t0} ms (${workers.length} workers)`); } }
  async function pass_(input, upscale, mode) {
    const meta = await sharp(input).metadata();
    const H = meta.height, W = meta.width;
    const stats = await sharp(input).removeAlpha().greyscale().stats();
    const dark = stats.channels[0].mean < 127;
    let pipe = sharp(input).removeAlpha().greyscale();
    if (mode === 'light') pipe = pipe.threshold(170); // light text on ANY background (e.g. white on a teal highlight): keep only the bright pixels
    else if (dark) pipe = pipe.negate({ alpha: false });
    if (upscale !== 1) pipe = pipe.resize(Math.round(W * upscale), Math.round(H * upscale), { kernel: 'cubic' });
    const base = await pipe.png().toBuffer();
    const sh = Math.round(H * upscale), sw = Math.round(W * upscale);
    const n = workers.length, h = Math.ceil(sh / n), ov = Math.round(40 * upscale);
    const parts = await Promise.all(workers.map(async (w, i) => {
      const top = Math.max(0, i * h - ov), bot = Math.min(sh, (i + 1) * h + ov);
      const buf = await sharp(base).extract({ left: 0, top, width: sw, height: bot - top }).png().toBuffer();
      const r = await w.recognize(buf, {}, { blocks: true });
      const lines = [];
      for (const b of r.data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
        const ws = [];
        for (const wd of l.words) {
          const t = (wd.text || '').trim();
          if (!t) continue;
          const cy = (wd.bbox.y0 + wd.bbox.y1) / 2 + top;
          if (cy < i * h || cy >= (i + 1) * h) continue; // keep only this strip's own rows (overlap duplicates dropped)
          ws.push({ c: wd.confidence, t, x0: wd.bbox.x0 / upscale, y0: (wd.bbox.y0 + top) / upscale, x1: wd.bbox.x1 / upscale, y1: (wd.bbox.y1 + top) / upscale });
        }
        if (ws.length) lines.push(ws);
      }
      return lines;
    }));
    return parts.flat();
  }
  // Read at native size first. If OCR is unsure of itself (many low-confidence words = small/blurry text),
  // read again at 2x, then 3x (tiny text such as 80% zoom needs 3x). Big screens cap the scale to bound the work.
  const lowShare = (lines) => {
    const ws = lines.flat().filter((w) => w.t.length >= 4);
    return ws.length ? ws.filter((w) => w.c < 60).length / ws.length : 0;
  };
  async function ocr(input) {
    const meta = await sharp(input).metadata();
    let lines = await pass(input, 1);
    for (const scale of [2, 3]) {
      if (lowShare(lines) <= unsure) break;
      if (meta.width * meta.height * scale * scale > 12e6) break;
      lines = await pass(input, scale);
    }
    if (extra) lines = lines.concat(await extraLines(input, lines));
    return lines;
  }
  // Second look for light text on mid-tone backgrounds (selected rows, coloured buttons, banners) that the main pass cannot read:
  // keep only the words that do not overlap anything the main pass already found.
  // Rows that hold a wide coloured mid-tone area (a selected chat row, a banner, a coloured button bar): the only places
  // where this second look is worth its time. Found on a 1/4-size copy.
  async function colouredBands(input) {
    const { data, info } = await sharp(input).removeAlpha().resize({ width: 480, fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
    const w = info.width, h = info.height, rowsHit = [];
    for (let y = 0; y < h; y++) {
      let n = 0;
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 3, r = data[p], g = data[p + 1], b = data[p + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), lum = 0.3 * r + 0.59 * g + 0.11 * b;
        if (mx > 0 && (mx - mn) / mx > 0.35 && lum > 50 && lum < 200) n++;
      }
      rowsHit.push(n > 0.12 * w);
    }
    const k = info.height ? (await sharp(input).metadata()).height / h : 1, bands = [];
    for (let y = 0; y < h; y++) if (rowsHit[y]) { let y2 = y; while (y2 + 1 < h && rowsHit[y2 + 1]) y2++; if (y2 - y >= 3) bands.push([Math.max(0, Math.floor((y - 2) * k)), Math.ceil((y2 + 3) * k)]); y = y2; }
    return bands;
  }
  async function extraLines(input, lines) {
    const known = lines.flat();
    const meta = await sharp(input).metadata();
    const inside = (w) => known.some((k) => { const cx = (w.x0 + w.x1) / 2, cy = (w.y0 + w.y1) / 2; return cx >= k.x0 - 2 && cx <= k.x1 + 2 && cy >= k.y0 - 2 && cy <= k.y1 + 2; });
    const out = [];
    for (const [t0, t1] of await colouredBands(input)) {
      const top = Math.max(0, t0), height = Math.min(meta.height, t1) - top;
      if (height < 8) continue;
      const crop = await sharp(input).extract({ left: 0, top, width: meta.width, height }).png().toBuffer();
      for (const l of await pass(crop, 1, 'light')) {
        const ws = l.map((w) => ({ ...w, y0: w.y0 + top, y1: w.y1 + top })).filter((w) => w.t.length >= 3 && !inside(w));
        if (ws.length) out.push(ws);
      }
    }
    return out;
  }
  return { ocr, close: () => Promise.all(workers.map((w) => w.terminate())) };
}
module.exports = { createOcr };
