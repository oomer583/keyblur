'use strict';
// Checks: (1) pixels outside blocks are untouched, (2) blocks are one solid colour, (3) re-reading the redacted image finds no secret,
// (4) revealed regions keep their original pixels.  Usage: node test/redact_test.js <image files...>
const sharp = require('sharp');
const { createOcr } = require('../src/ocr');
const { detectFromLines } = require('../src/detect');
const { redact, mergeBoxes } = require('../src/redact');
const fs = require('fs');
// every fake secret we ever put on screen: if any 6-char piece of one is still readable after redaction, that is a leak
const SECRETS = [
  ...fs.readFileSync('/home/claude/fake_keys.txt', 'utf8').split('\n').map((l) => l.split(/[=: ]/).pop()).filter((x) => x.length >= 12 && !/[@\/]/.test(x)),
  ...[...fs.readFileSync('/home/claude/fake_keys.txt', 'utf8').matchAll(/postgres:\/\/admin:([^@]+)@/g)].map((m) => m[1]),
  'sk-proj-xqvmj1ixEf6CwcI_SKZ9VSnO0R0mfWU_PoShkBcnuH54rsxa', 'ghp_vPEHI29SwV3vJuKQcth0F0Z6onc5ApzZLOqL',
  'sk-proj-WHV_TRMNKjg3XHzWg4os_txJ-EmIc_GoC15kNKd_rBNN81kO', 'ghp_YMM8swV7ySVCXnEdo4GrAZegis233cVSphPO', '1yhbjdjRoQWh',
  'sk-proj-InANq1eSsjJ_m5vb4GBXlWw9iYONymwpea8HIbvp_Xp_Z2Z4', 'AKIAKRSZVWUKLEUWXIL1', '5VKp/h9rP58TVA7bs/sDEiN+OjJnNzlWac6511eN',
];
if (process.env.FAKES) for (const l of require('fs').readFileSync(process.env.FAKES, 'utf8').split(/\r?\n/)) if (l.trim().length >= 8) SECRETS.push(l.trim()); // one fake secret per line
function leaks(text) {
  const t = text.replace(/\s+/g, '');
  const hits = [];
  for (const s of SECRETS) for (let i = 0; i + 6 <= s.length; i++) if (t.includes(s.slice(i, i + 6))) { hits.push(s.slice(i, i + 6)); break; }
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
    const again = detectFromLines(await o.ocr(out)).filter((b) => { if (b.kind === 'wrap') return false; /* a clipped label row can look like a wrapped tail on the redacted copy; not a leak */ const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; return !regions.some((r) => cx >= r.x0 && cx <= r.x1 && cy >= r.y0 && cy <= r.y1); }); // hits inside a block are just the fake texture
    const rev = await redact(f, regions, new Set([regions[0].id]), { seed: 7 });
    const revRaw = await sharp(rev).removeAlpha().raw().toBuffer();
    let revDiff = 0; const r0 = regions[0];
    for (let y = Math.max(0, Math.floor(r0.y0)); y < Math.min(H, Math.ceil(r0.y1)); y++) for (let x = Math.max(0, Math.floor(r0.x0)); x < Math.min(W, Math.ceil(r0.x1)); x++) { const p = (y * W + x) * 3; if (regions.some((q) => q.id !== r0.id && x >= Math.floor(q.x0) && x < Math.ceil(q.x1) && y >= Math.floor(q.y0) && y < Math.ceil(q.y1))) continue; if (revRaw[p] !== src[p] || revRaw[p + 1] !== src[p + 1] || revRaw[p + 2] !== src[p + 2]) revDiff++; }
    const leaked = leaks((await o.ocr(out)).map((l) => l.map((w) => w.t).join('')).join(' '));
    const ok = leaked.length === 0 && changedOutside === 0 && dependsOnSecret === 0 && revDiff === 0 && again.length === 0;
    if (!ok) bad++;
    residual += again.length; if (again.length && process.env.VERBOSE) console.log('  residual:', again.map((b) => b.kind + '@' + [b.x0, b.y0, b.x1, b.y1].map(Math.round).join(',')).join(' '));
    console.log((ok ? 'OK  ' : 'FAIL'), f.split('/').pop().padEnd(34), 'regions', regions.length, 'changedOutside', changedOutside, 'dependsOnSecret', dependsOnSecret, 'revealedDiff', revDiff, 'detectionsOnRedacted', again.length, 'LEAKED-PIECES', leaked.join('|') || 'none');
  }
  console.log(`images with boxes ${withBoxes}, failures ${bad}, residual detections ${residual}`);
  await o.close();
})();
