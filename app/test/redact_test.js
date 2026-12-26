'use strict';
// Checks: (1) pixels outside blocks are untouched, (2) blocks are one solid colour, (3) re-reading the redacted image finds no secret,
// (4) revealed regions keep their original pixels.  Usage: node test/redact_test.js <image files...>
const sharp = require('sharp');
const { createOcr } = require('../src/ocr');
const { detectFromLines } = require('../src/detect');
const { redact, mergeBoxes } = require('../src/redact');
const fs = require('fs');
const path = require('path');
// Fake secrets used in the screenshots are NOT stored here (they look like real keys and confuse people / scanners).
// known_fakes.json holds only hashes of every 6-character piece of them: if any piece is still readable after redaction, that is a leak.
// Extra fakes of your own: FAKES=<file with one fake secret per line> (kept outside the repo).
const crypto = require('crypto');
const H = (g) => crypto.createHash('sha256').update(g).digest('hex').slice(0, 16);
const KNOWN = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, 'known_fakes.json'), 'utf8')));
if (process.env.FAKES) for (const l of fs.readFileSync(process.env.FAKES, 'utf8').split(/\r?\n/)) { const s = l.trim(); if (s.length >= 8) for (let i = 0; i + 6 <= s.length; i++) KNOWN.add(H(s.slice(i, i + 6))); }
function leaks(text) {
  const t = text.replace(/\s+/g, '');
  const hits = [];
  for (let i = 0; i + 6 <= t.length; i++) if (KNOWN.has(H(t.slice(i, i + 6)))) { hits.push('piece@' + i); if (hits.length >= 3) break; }
  return hits;
}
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
    const out = await redact(f, regions, new Set(), { seed: 7 });
    const red = await sharp(out).removeAlpha().raw().toBuffer();
    const inside = new Uint8Array(W * H);
    for (const r of regions) for (let y = Math.max(0, Math.floor(r.y0)); y < Math.min(H, Math.ceil(r.y1)); y++) for (let x = Math.max(0, Math.floor(r.x0)); x < Math.min(W, Math.ceil(r.x1)); x++) inside[y * W + x] = 1;
    // (a) pixels outside the blocks are untouched
    let changedOutside = 0;
    for (let i = 0; i < W * H; i++) { if (inside[i]) continue; const p = i * 3; if (red[p] !== src[p] || red[p + 1] !== src[p + 1] || red[p + 2] !== src[p + 2]) changedOutside++; }
    // (b) blocks must NOT depend on the secret: scramble every pixel inside the blocks, redact again with the same seed -> identical output
    const scr = Buffer.from(src);
    for (let i = 0; i < W * H; i++) if (inside[i]) { scr[i * 3] = (i * 37) & 255; scr[i * 3 + 1] = (i * 91) & 255; scr[i * 3 + 2] = (i * 53) & 255; }
    const scrPng = await sharp(scr, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
    const red2 = await sharp(await redact(scrPng, regions, new Set(), { seed: 7 })).removeAlpha().raw().toBuffer();
    let dependsOnSecret = 0; for (let i = 0; i < red.length; i++) if (red[i] !== red2[i]) dependsOnSecret++; // = "dependsOnSecret"
    const again = detectFromLines(await o.ocr(out)).filter((b) => { const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; return !regions.some((r) => cx >= r.x0 && cx <= r.x1 && cy >= r.y0 && cy <= r.y1); }); // hits inside a block are just the fake texture
    const rev = await redact(f, regions, new Set([regions[0].id]), { seed: 7 });
    const revRaw = await sharp(rev).removeAlpha().raw().toBuffer();
    let revDiff = 0; const r0 = regions[0];
    for (let y = Math.max(0, Math.floor(r0.y0)); y < Math.min(H, Math.ceil(r0.y1)); y++) for (let x = Math.max(0, Math.floor(r0.x0)); x < Math.min(W, Math.ceil(r0.x1)); x++) { const p = (y * W + x) * 3; if (regions.some((q) => q.id !== r0.id && x >= Math.floor(q.x0) && x < Math.ceil(q.x1) && y >= Math.floor(q.y0) && y < Math.ceil(q.y1))) continue; if (revRaw[p] !== src[p] || revRaw[p + 1] !== src[p + 1] || revRaw[p + 2] !== src[p + 2]) revDiff++; }
    const leaked = leaks((await o.ocr(out)).map((l) => l.map((w) => w.t).join('')).join(' '));
    const ok = leaked.length === 0 && changedOutside === 0 && dependsOnSecret === 0 && revDiff === 0 && again.length === 0;
    if (!ok) bad++;
    residual += again.length;
    console.log((ok ? 'OK  ' : 'FAIL'), f.split('/').pop().padEnd(34), 'regions', regions.length, 'changedOutside', changedOutside, 'dependsOnSecret', dependsOnSecret, 'revealedDiff', revDiff, 'detectionsOnRedacted', again.length, 'LEAKED-PIECES', leaked.join('|') || 'none');
  }
  console.log(`images with boxes ${withBoxes}, failures ${bad}, residual detections ${residual}`);
  await o.close();
})();
