'use strict';
// "Captured by Keyblur" in the bottom-right corner, drawn from a tiny built-in bitmap font so it looks the same on every
// OS (no system fonts needed). Applied AFTER redaction, to the clipboard image and to saved files.
const sharp = require('sharp');
const TEXT = 'Captured by Keyblur';
const G = { // 5 columns x 8 rows (caps and ascenders rows 0-6, x-height rows 2-6, descenders row 7)
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110', '00000'],
  a: ['00000', '00000', '01110', '00001', '01111', '10001', '01111', '00000'],
  p: ['00000', '00000', '11110', '10001', '10001', '11110', '10000', '10000'],
  t: ['00000', '00100', '11111', '00100', '00100', '00100', '00011', '00000'],
  u: ['00000', '00000', '10001', '10001', '10001', '10001', '01111', '00000'],
  r: ['00000', '00000', '10110', '11001', '10000', '10000', '10000', '00000'],
  e: ['00000', '00000', '01110', '10001', '11111', '10000', '01110', '00000'],
  d: ['00001', '00001', '01111', '10001', '10001', '10001', '01111', '00000'],
  b: ['10000', '10000', '11110', '10001', '10001', '10001', '11110', '00000'],
  y: ['00000', '00000', '10001', '10001', '10001', '01111', '00001', '01110'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001', '00000'],
  l: ['01100', '00100', '00100', '00100', '00100', '00100', '01110', '00000'],
};
// the small black pill with the text, sized for an image of W x H (null if the image is too small to carry it)
async function pillFor(W, H) {
  if (process.env.KEYBLUR_NO_WATERMARK) return null;
  const s = Math.max(2, Math.round(W / 800)), pad = 4 * s;
  const cols = [...TEXT].reduce((n, ch) => n + (ch === ' ' ? 3 : 5) + 1, -1);
  const w = cols * s + 2 * pad, h = 8 * s + 2 * pad;
  if (w + 16 > W || h + 16 > H) return null;
  const buf = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) { buf[i * 4 + 3] = 140; } // translucent black pill
  let cx = 0;
  for (const ch of TEXT) {
    if (ch === ' ') { cx += 3 + 1; continue; }
    G[ch].forEach((row, y) => { for (let x = 0; x < 5; x++) if (row[x] === '1') {
      for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) {
        const p = (((pad + y * s + dy) * w) + pad + (cx + x) * s + dx) * 4;
        buf[p] = 255; buf[p + 1] = 255; buf[p + 2] = 255; buf[p + 3] = 235;
      }
    } });
    cx += 5 + 1;
  }
  const png = await sharp(buf, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
  return { png, w, h, left: W - w - 10, top: H - h - 10 };
}
async function watermark(png) {
  const { width: W, height: H } = await sharp(png).metadata();
  const p = await pillFor(W, H);
  return p ? sharp(png).composite([{ input: p.png, left: p.left, top: p.top }]).png().toBuffer() : png;
}
module.exports = { watermark, pillFor };
