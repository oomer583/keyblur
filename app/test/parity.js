'use strict';
// Scores the JS detector (Tesseract.js + patterns) on the synthetic + web-page test sets.
// Usage: node test/parity.js <dir with all test images>   (env: STRIPS=2 UPSCALE=1 THRESH=0.5)
const fs = require('fs'), path = require('path');
const { createOcr } = require('../src/ocr');
const { detectFromLines } = require('../src/detect');
const dir = process.argv[2];
const THRESH = parseFloat(process.env.THRESH || '0.5');
function readCsv(p) {
  const [h, ...rows] = fs.readFileSync(p, 'utf8').trim().split(/\r?\n/);
  const cols = h.split(',');
  return rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [cols[i], v])));
}
const gt = [...readCsv(path.join(__dirname, '../../testdata/ground_truth.csv')), ...readCsv(path.join(__dirname, '../../testdata/web_ground_truth.csv'))];
const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const inter = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const coverage = (g, ps) => Math.min(1, ps.reduce((s, p) => s + inter(g, p), 0) / (area(g) || 1));
(async () => {
  const o = await createOcr({ strips: +(process.env.STRIPS || 2), unsure: +(process.env.UNSURE || 0.15) });
  const imgs = fs.readdirSync(dir).filter((f) => /\.(png|jpg)$/.test(f)).sort();
  let hit = 0, tot = 0, dh = 0, dt = 0, ms = 0; const miss = [];
  for (const n of imgs) {
    const t = Date.now();
    const boxes = detectFromLines(await o.ocr(path.join(dir, n)));
    ms += Date.now() - t;
    const pb = boxes.map((b) => [b.x0, b.y0, b.x1, b.y1]);
    for (const r of gt.filter((r) => r.image === n)) {
      const g = [+r.x0, +r.y0, +r.x1, +r.y1], cv = coverage(g, pb);
      if (r.role === 'secret') { tot++; if (cv >= THRESH) hit++; else miss.push([n, r.type, cv.toFixed(2)].join(' ')); }
      else { dt++; if (cv >= 0.3) dh++; }
    }
  }
  console.log(`images ${imgs.length}  avg ${(ms / imgs.length).toFixed(0)} ms/img  strips=${process.env.STRIPS || 2} unsure=${process.env.UNSURE || 0.15}`);
  console.log(`secrets ${hit}/${tot} = ${(100 * hit / tot).toFixed(0)}%  decoys boxed ${dh}/${dt}`);
  miss.forEach((m) => console.log('  MISS', m));
  await o.close();
})();
