'use strict';
// Tesseract.js OCR with parallel horizontal strips. Fully local (language data comes from the npm package).
const path = require('path');
const sharp = require('sharp');
const { createWorker } = require('tesseract.js');

// Language data variant: '4.0.0_best_int' (default: smaller, ~40-60% less memory, same detection on the 50 test images) or '4.0.0'. Only these two are accepted.
const DATA_VARIANT = ['4.0.0', '4.0.0_best_int'].includes(process.env.KEYBLUR_OCR_DATA) ? process.env.KEYBLUR_OCR_DATA : '4.0.0_best_int';
const LANG_PATH = path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), DATA_VARIANT);
// Electron makes tesseract.js treat langPath as a URL, so serve the (gzipped) data through its read-only cache instead.
const fs = require('fs');
const CACHE_DIR = path.join(require('os').tmpdir(), 'keyblur-lang');
fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.copyFileSync(path.join(LANG_PATH, 'eng.traineddata.gz'), path.join(CACHE_DIR, 'eng.traineddata'));

async function createOcr({ extra = true, strips = 2, unsure = 0.15 } = {}) {
  const workers = [];
  for (let i = 0; i < strips; i++) {
    const w = await createWorker('eng', 1, { cachePath: CACHE_DIR, cacheMethod: 'readOnly' });
    await w.setParameters({ tessedit_pageseg_mode: '6' });
    workers.push(w);
  }
  // Strip borders: the even split point of each border, moved to the nearest blank pixel row (no text ink) within +-12% of the
  // image height, so a border does not slice through a line of text (OCR read cut lines differently depending on the worker count).
  async function stripCuts(base, sw, sh, n) {
    const cuts = [0];
    if (n > 1) {
      const { data } = await sharp(base).raw().toBuffer({ resolveWithObject: true });
      const blank = (y) => { let mn = 255, mx = 0; for (let x = 0, o = y * sw; x < sw; x++) { const v = data[o + x]; if (v < mn) mn = v; if (v > mx) mx = v; } return mx - mn < 24; };
      const win = Math.round(sh * 0.12);
      for (let i = 1; i < n; i++) {
        const t = Math.round((i * sh) / n); let best = t;
        for (let d = 0; d <= win; d++) { if (t + d < sh && blank(t + d)) { best = t + d; break; } if (t - d > cuts[i - 1] && blank(t - d)) { best = t - d; break; } }
        cuts.push(best);
      }
    }
    cuts.push(sh);
    return cuts;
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
    const n = workers.length, ov = Math.round(40 * upscale);
    const cuts = await stripCuts(base, sw, sh, n);
    const parts = await Promise.all(workers.map(async (w, i) => {
      const top = Math.max(0, cuts[i] - ov), bot = Math.min(sh, cuts[i + 1] + ov);
      const buf = await sharp(base).extract({ left: 0, top, width: sw, height: bot - top }).png().toBuffer();
      const r = await w.recognize(buf, {}, { blocks: true });
      const lines = [];
      for (const b of r.data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
        const ws = [];
        for (const wd of l.words) {
          const t = (wd.text || '').trim();
          if (!t) continue;
          const cy = (wd.bbox.y0 + wd.bbox.y1) / 2 + top;
          if (cy < cuts[i] || cy >= cuts[i + 1]) continue; // keep only this strip's own rows (overlap duplicates dropped)
          ws.push({ c: wd.confidence, t, x0: wd.bbox.x0 / upscale, y0: (wd.bbox.y0 + top) / upscale, x1: wd.bbox.x1 / upscale, y1: (wd.bbox.y1 + top) / upscale });
        }
        if (ws.length) lines.push(ws);
      }
      return lines;
    }));
    return parts.flat();
  }
  // Reads ONE crop with ONE worker (no strip splitting) and returns lines in ORIGINAL image pixels (yOff = crop top in the original).
  // Small crops (a coloured band, a few unsure rows) are cheap this way; splitting them over 6 workers made every strip tiny and slow.
  async function readCrop(w, crop, upscale, mode, dark, yOff) {
    let pipe = sharp(crop).removeAlpha().greyscale();
    if (mode === 'light') pipe = pipe.threshold(170);
    else if (dark) pipe = pipe.negate({ alpha: false });
    if (upscale !== 1) { const m = await sharp(crop).metadata(); pipe = pipe.resize(Math.round(m.width * upscale), Math.round(m.height * upscale), { kernel: 'cubic' }); }
    const r = await w.recognize(await pipe.png().toBuffer(), {}, { blocks: true });
    const lines = [];
    for (const b of r.data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
      const ws = [];
      for (const wd of l.words) {
        const t = (wd.text || '').trim();
        if (!t) continue;
        ws.push({ c: wd.confidence, t, x0: wd.bbox.x0 / upscale, y0: wd.bbox.y0 / upscale + yOff, x1: wd.bbox.x1 / upscale, y1: wd.bbox.y1 / upscale + yOff });
      }
      if (ws.length) lines.push(ws);
    }
    return lines;
  }
  // Runs many crops in parallel, one crop per worker at a time. jobs: [{top, height, upscale, mode}]
  async function readCrops(input, jobs, dark, W) {
    const t0 = Date.now(); const res = jobs.map(() => []);
    const queues = workers.map(() => []);
    jobs.forEach((j, i) => queues[i % workers.length].push(i));
    await Promise.all(queues.map(async (q, wi) => {
      for (const i of q) {
        const j = jobs[i];
        const crop = await sharp(input).extract({ left: 0, top: j.top, width: W, height: j.height }).png().toBuffer();
        res[i] = await readCrop(workers[wi], crop, j.upscale, j.mode, dark, j.top);
      }
    }));
    console.log(`keyblur timing: OCR crops ${jobs.length} x ${jobs[0] ? jobs[0].upscale : 0}x${jobs[0] && jobs[0].mode ? ' ' + jobs[0].mode : ''} ${Date.now() - t0} ms (${workers.length} workers)`);
    return res;
  }
  // Read at native size first. If OCR is unsure of itself (many low-confidence words = small/blurry text),
  // read again at 2x, then 3x (tiny text such as 80% zoom needs 3x). Big screens cap the scale to bound the work.
  const lowShare = (lines) => {
    const ws = lines.flat().filter((w) => w.t.length >= 4);
    return ws.length ? ws.filter((w) => w.c < 60).length / ws.length : 0;
  };
  // Secret-shaped: letters mixed with digits (8+), a URL/credential marker, or a long digit run. Plain words never qualify.
  const secretish = (t) => (t.length >= 8 && /\d/.test(t) && /[A-Za-z]/.test(t)) || /:\/\/|@|[_-][A-Za-z0-9]{12,}/.test(t) || /\d(?:[\s-]?\d){11,}/.test(t) || /(?:pass|secret|token|key|pwd)/i.test(t);
  // Rows that hold unsure words (low confidence), merged into row ranges.
  function unsureRanges(lines, H) {
    const r = [];
    // only rows that could hold a secret are worth a second, slower reading: a secret-shaped token plus a not-sure word (confidence < 75) on the same row
    for (const l of lines) if ((l.some((w) => secretish(w.t)) || secretish(l.map((w) => w.t).join(' '))) && l.some((w) => w.t.length >= 4 && w.c < 75)) r.push([Math.max(0, Math.floor(Math.min(...l.map((w) => w.y0))) - 8), Math.min(H, Math.ceil(Math.max(...l.map((w) => w.y1))) + 8)]);
    r.sort((a, b) => a[0] - b[0]);
    const m = [];
    for (const x of r) { const last = m[m.length - 1]; if (last && x[0] <= last[1] + 12) last[1] = Math.max(last[1], x[1]); else m.push([...x]); }
    return m;
  }
  async function ocr(input) {
    const meta = await sharp(input).metadata();
    const dark = (await sharp(input).removeAlpha().greyscale().stats()).channels[0].mean < 127;
    let lines = await pass(input, 1);
    for (const scale of [2, 3]) {
      if (lowShare(lines) <= unsure) break;
      if (meta.width * meta.height * scale * scale > 12e6) break;
      const ranges = unsureRanges(lines, meta.height);
      const covered = ranges.reduce((a, r) => a + r[1] - r[0], 0);
      if (!ranges.length) break;
      if (covered > 0.6 * meta.height) { lines = await pass(input, scale); continue; } // most of the picture is unsure: read it all
      // re-read ONLY the unsure rows at the higher scale; everything else keeps its first reading
      const got = await readCrops(input, ranges.map(([a, b]) => ({ top: a, height: b - a, upscale: scale })), dark, meta.width);
      const inRange = (l) => { const cy = (Math.min(...l.map((w) => w.y0)) + Math.max(...l.map((w) => w.y1))) / 2; return ranges.some(([a, b]) => cy >= a && cy < b); };
      lines = lines.filter((l) => !inRange(l)).concat(got.flat());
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
    const bands = [];
    for (const [t0, t1] of await colouredBands(input)) { const top = Math.max(0, t0), height = Math.min(meta.height, t1) - top; if (height >= 8) bands.push({ top, height, upscale: 1, mode: 'light' }); }
    if (!bands.length) return out;
    const got = await readCrops(input, bands, false, meta.width);
    got.forEach((ls) => { for (const l of ls) { const ws = l.filter((w) => w.t.length >= 3 && !inside(w)); if (ws.length) out.push(ws); } });
    return out;
  }
  return { ocr, close: () => Promise.all(workers.map((w) => w.terminate())) };
}
module.exports = { createOcr };
