'use strict';
// Redaction: paints SOLID opaque blocks over detected boxes and returns a flattened PNG.
// The original pixels under a block are replaced, never overlaid, so nothing can be recovered from the output.
// (No soft blur / light pixelation on purpose: those can be partly reversed.)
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
  return out.map((b, id) => ({ id, ...b })).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0).map((b, id) => ({ ...b, id }));
}

// regions: [{id,x0,y0,x1,y1}]. revealed: Set of ids that stay readable (user clicked the eye icon).
async function redact(input, regions, revealed = new Set()) {
  const meta = await sharp(input).metadata();
  const W = meta.width, H = meta.height;
  const base = await sharp(input).removeAlpha().raw().toBuffer(); // rgb, 3 channels
  for (const r of regions) {
    if (revealed.has(r.id)) continue;
    const x0 = Math.max(0, Math.floor(r.x0)), y0 = Math.max(0, Math.floor(r.y0));
    const x1 = Math.min(W, Math.ceil(r.x1)), y1 = Math.min(H, Math.ceil(r.y1));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const p = (y * W + x) * 3;
        base[p] = FILL.r; base[p + 1] = FILL.g; base[p + 2] = FILL.b;
      }
    }
  }
  return sharp(base, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
}

module.exports = { redact, mergeBoxes };
