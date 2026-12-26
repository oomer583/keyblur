'use strict';
// Checks: (1) pixels outside blocks are untouched, (2) blocks are one solid colour, (3) re-reading the redacted image finds no secret,
// (4) revealed regions keep their original pixels.  Usage: node test/redact_test.js <image files...>
const sharp = require('sharp');
const { createOcr } = require('../src/ocr');
const { detectFromLines } = require('../src/detect');
const { redact, mergeBoxes } = require('../src/redact');
(async () => {
  const o = await createOcr();
  let bad = 0, withBoxes = 0, residual = 0;
  for (const f of process.argv.slice(2)) {
    const boxes = detectFromLines(await o.ocr(f));
    const regions = mergeBoxes(boxes);
    if (!regions.length) { console.log('no boxes:', f.split('/').pop()); continue; }
    withBoxes++;
    const orig = await sharp(f).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const W = orig.info.width, H = orig.info.height, src = orig.data;
    const out = await redact(f, regions);
    const red = await sharp(out).removeAlpha().raw().toBuffer();
    const inside = new Uint8Array(W * H);
    for (const r of regions) for (let y = Math.max(0, Math.floor(r.y0)); y < Math.min(H, Math.ceil(r.y1)); y++) for (let x = Math.max(0, Math.floor(r.x0)); x < Math.min(W, Math.ceil(r.x1)); x++) inside[y * W + x] = 1;
    let changedOutside = 0, nonSolidInside = 0;
    for (let i = 0; i < W * H; i++) {
      const p = i * 3;
      if (inside[i]) { if (red[p] !== 31 || red[p + 1] !== 31 || red[p + 2] !== 31) nonSolidInside++; }
      else if (red[p] !== src[p] || red[p + 1] !== src[p + 1] || red[p + 2] !== src[p + 2]) changedOutside++;
    }
    const again = detectFromLines(await o.ocr(out)).filter((b) => b.kind !== 'entropy' || true);
    const rev = await redact(f, regions, new Set([regions[0].id]));
    const revRaw = await sharp(rev).removeAlpha().raw().toBuffer();
    let revDiff = 0; const r0 = regions[0];
    for (let y = Math.max(0, Math.floor(r0.y0)); y < Math.min(H, Math.ceil(r0.y1)); y++) for (let x = Math.max(0, Math.floor(r0.x0)); x < Math.min(W, Math.ceil(r0.x1)); x++) { const p = (y * W + x) * 3; if (revRaw[p] !== src[p] || revRaw[p + 1] !== src[p + 1] || revRaw[p + 2] !== src[p + 2]) revDiff++; }
    const ok = changedOutside === 0 && nonSolidInside === 0 && revDiff === 0 && again.length === 0;
    if (!ok) bad++;
    residual += again.length;
    console.log((ok ? 'OK  ' : 'FAIL'), f.split('/').pop().padEnd(34), 'regions', regions.length, 'changedOutside', changedOutside, 'nonSolidInside', nonSolidInside, 'revealedDiff', revDiff, 'detectionsOnRedacted', again.length);
  }
  console.log(`images with boxes ${withBoxes}, failures ${bad}, residual detections ${residual}`);
  await o.close();
})();
