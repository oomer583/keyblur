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

async function createOcr({ strips = Math.min(6, Math.max(2, require('os').cpus().length - 2)), unsure = 0.15 } = {}) {
  const workers = [];
  for (let i = 0; i < strips; i++) {
    const w = await createWorker('eng', 1, { cachePath: CACHE_DIR, cacheMethod: 'readOnly' });
    await w.setParameters({ tessedit_pageseg_mode: '6' });
    workers.push(w);
  }
  // returns lines: [[{t,x0,y0,x1,y1}]] in ORIGINAL image pixels
  async function pass(input, upscale) {
    const meta = await sharp(input).metadata();
    const H = meta.height, W = meta.width;
    const stats = await sharp(input).removeAlpha().greyscale().stats();
    const dark = stats.channels[0].mean < 127;
    let pipe = sharp(input).removeAlpha().greyscale();
    if (dark) pipe = pipe.negate({ alpha: false });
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
    return lines;
  }
  return { ocr, close: () => Promise.all(workers.map((w) => w.terminate())) };
}
module.exports = { createOcr };
