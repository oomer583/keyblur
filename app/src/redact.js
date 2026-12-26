'use strict';
// Redaction: replaces detected boxes and returns a flattened PNG. Original pixels are replaced, never overlaid.
const sharp = require('sharp');

const FILL = { r: 31, g: 31, b: 31 };

// Merge boxes that overlap or touch so each secret gets one block; give every region a stable id.
function mergeBoxes(boxes, gap = 2) {
  const out = [];
  for (const b of boxes) {
    let cur = { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, kinds: [b.kind] };
    for (let i = out.length - 1; i >= 0; i--) {
      const o = out[i];
      // merge only boxes on the same text row (>=50% vertical overlap); stacked lines stay separate so labels above stay readable
      const vOverlap = Math.min(cur.y1, o.y1) - Math.max(cur.y0, o.y0);
      const sameRow = vOverlap >= 0.5 * Math.min(cur.y1 - cur.y0, o.y1 - o.y0);
      if (sameRow && cur.x0 <= o.x1 + gap && o.x0 <= cur.x1 + gap) {
        cur = { x0: Math.min(cur.x0, o.x0), y0: Math.min(cur.y0, o.y0), x1: Math.max(cur.x1, o.x1), y1: Math.max(cur.y1, o.y1), kinds: [...o.kinds, ...cur.kinds] };
        out.splice(i, 1);
      }
    }
    out.push(cur);
  }
  // stacked blocks (different rows, but padding makes them overlap vertically): split the overlap at its middle,
  // so two lines never paint over each other and a block never spills far onto the neighbouring line.
  out.sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1);
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
    const a = out[i], b = out[j];
    if (a.x0 >= b.x1 || b.x0 >= a.x1) continue; // no horizontal overlap
    if (a.y1 <= b.y0) continue;                   // no vertical overlap
    const mid = (a.y1 + b.y0) / 2;
    if (mid - a.y0 > 4 && b.y1 - mid > 4) { a.y1 = mid; b.y0 = mid; }
  }
  return out.map((b, id) => ({ id, ...b })).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0).map((b, id) => ({ ...b, id }));
}

// Secure blur: the secret's pixels are THROWN AWAY and replaced with synthetic fake "text" that is independent of the
// secret (random bars in a colour taken from the background OUTSIDE the block), then softly blurred for a natural look.
// Because the result is not computed from the secret pixels, no deblurring/unpixelation tool can recover anything
// (blur/pixelation of the real pixels is reversible: Depix, Unredacter). Only the block's size (= secret length) remains.
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// regions: [{id,x0,y0,x1,y1}]. revealed: Set of ids that stay readable (user clicked the eye icon).
// opts.mode: 'blur' (default, secure blur) or 'solid' (opaque dark block). opts.seed makes the fake texture deterministic (tests).
async function redact(input, regions, revealed = new Set(), opts = {}) {
  const meta = await sharp(input).metadata();
  const W = meta.width, H = meta.height;
  const base = await sharp(input).removeAlpha().raw().toBuffer(); // rgb, 3 channels
  const live = regions.filter((r) => !revealed.has(r.id));
  const rect = (r) => [Math.max(0, Math.floor(r.x0)), Math.max(0, Math.floor(r.y0)), Math.min(W, Math.ceil(r.x1)), Math.min(H, Math.ceil(r.y1))];
  const inAny = new Uint8Array(W * H); // every region (revealed too): their original pixels never feed another block's colour
  for (const r of regions) { const [x0, y0, x1, y1] = rect(r); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) inAny[y * W + x] = 1; }
  const rand = rng(opts.seed !== undefined ? opts.seed : require('crypto').randomBytes(4).readUInt32LE(0));
  const jobs = [];
  for (const r of live) {
    const [x0, y0, x1, y1] = rect(r), w = x1 - x0, h = y1 - y0;
    if (w < 1 || h < 1) continue;
    let sr = 0, sg = 0, sb = 0, n = 0; // background colour from a ring just OUTSIDE the block
    for (let y = Math.max(0, y0 - 3); y < Math.min(H, y1 + 3); y++) for (let x = Math.max(0, x0 - 3); x < Math.min(W, x1 + 3); x++) {
      if (inAny[y * W + x]) continue; const p = (y * W + x) * 3; sr += base[p]; sg += base[p + 1]; sb += base[p + 2]; n++;
    }
    const bg = n ? [sr / n, sg / n, sb / n] : [31, 31, 31];
    jobs.push({ x0, y0, w, h, bg });
  }
  for (const j of jobs) {
    const { x0, y0, w, h, bg } = j;
    const lum = 0.3 * bg[0] + 0.59 * bg[1] + 0.11 * bg[2];
    const fg = bg.map((c) => Math.max(0, Math.min(255, c + (lum < 128 ? 85 : -85))));
    if (opts.mode === 'solid') { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const p = (y * W + x) * 3; base[p] = 31; base[p + 1] = 31; base[p + 2] = 31; } continue; }
    const tex = Buffer.alloc(w * h * 3);
    for (let i = 0; i < w * h; i++) { tex[i * 3] = bg[0]; tex[i * 3 + 1] = bg[1]; tex[i * 3 + 2] = bg[2]; }
    const cw = Math.max(3, h * 0.42); // fake "letters"
    for (let x = 2; x < w - 2; x += cw) {
      if (rand() < 0.15) continue;
      const bh = h * (0.3 + 0.35 * rand()), top = Math.floor(h * 0.5 - bh * (0.4 + 0.2 * rand())), bw = Math.max(2, cw * (0.45 + 0.35 * rand()));
      const col = fg.map((c) => c + (rand() - 0.5) * 20);
      for (let y = Math.max(0, top); y < Math.min(h, top + bh); y++) for (let xx = Math.floor(x); xx < Math.min(w, x + bw); xx++) { const p = (y * w + xx) * 3; tex[p] = col[0]; tex[p + 1] = col[1]; tex[p + 2] = col[2]; }
    }
    const blurred = await sharp(tex, { raw: { width: w, height: h, channels: 3 } }).blur(Math.max(1.5, h * 0.16)).raw().toBuffer();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = (y * w + x) * 3, p = ((y0 + y) * W + x0 + x) * 3; base[p] = blurred[q]; base[p + 1] = blurred[q + 1]; base[p + 2] = blurred[q + 2]; }
  }
  return sharp(base, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
}

module.exports = { redact, mergeBoxes };
