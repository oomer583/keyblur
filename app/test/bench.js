'use strict';
// Measures the real engine (src/ocr.js + src/detect.js) on the fake test images and writes CSV files.
//   node test/bench.js                       -> all configs, 50 images, files in ./bench-out/
//   node test/bench.js --data 4.0.0,4.0.0_best_int --workers 2,4,6 --repeat 1
//   node test/bench.js --images <folder>     -> your own images (no ground truth: only time, memory, boxes found)
// Output: summary.csv (one row per config) and detail.csv (one row per image + item: secrets are bulundu/bulunmadi, decoys are temiz/yanlis_kutu).
// Each config runs in its own process so memory numbers are not mixed. Uses only fake images; nothing leaves the PC.
const fs = require('fs'), path = require('path'), os = require('os');
const { spawnSync } = require('child_process');

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const THRESH = 0.5;

function readCsv(p) {
  if (!fs.existsSync(p)) return [];
  const [h, ...rows] = fs.readFileSync(p, 'utf8').trim().split(/\r?\n/);
  const cols = h.split(',');
  return rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [cols[i], v])));
}
const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const inter = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const coverage = (g, ps) => Math.min(1, ps.reduce((s, p) => s + inter(g, p), 0) / (area(g) || 1));

// ---- child mode: run ONE config, print one JSON line ----
if (argv[0] === '--one') {
  const dir = argv[1], strips = +argv[2], gtDir = argv[3];
  const gt = process.env.KB_GT ? process.env.KB_GT.split(',').flatMap((f) => readCsv(f)) : gtDir ? [...readCsv(path.join(gtDir, 'ground_truth.csv')), ...readCsv(path.join(gtDir, 'web_ground_truth.csv'))] : [];
  const { createOcr } = require('../src/ocr');
  const { detectFromLines } = require('../src/detect');
  const log = console.log; console.log = () => {}; // silence engine timing lines
  (async () => {
    const t0 = Date.now();
    const o = await createOcr({ strips, ...(process.env.KB_OPTS ? JSON.parse(process.env.KB_OPTS) : {}) });
    const startMs = Date.now() - t0;
    const imgs = fs.readdirSync(dir).filter((f) => /\.(png|jpg|jpeg)$/i.test(f)).sort();
    const rows = []; let peak = process.memoryUsage().rss;
    for (const n of imgs) {
      const t = Date.now();
      const boxes = detectFromLines(await o.ocr(path.join(dir, n)));
      const ms = Date.now() - t;
      peak = Math.max(peak, process.memoryUsage().rss);
      const pb = boxes.map((b) => [b.x0, b.y0, b.x1, b.y1]);
      const items = gt.filter((r) => r.image === n).map((r) => {
        const cv = coverage([+r.x0, +r.y0, +r.x1, +r.y1], pb);
        return { type: r.type, role: r.role, cover: +cv.toFixed(2), found: r.role === 'secret' ? cv >= THRESH : cv >= 0.3 };
      });
      rows.push({ image: n, ms, boxes: boxes.length, items });
    }
    await o.close();
    log(JSON.stringify({ startMs, peakMb: Math.round(peak / 1048576), rows }));
  })().catch((e) => { log(JSON.stringify({ error: String(e && e.stack || e) })); process.exit(1); });
  return;
}

// ---- parent mode ----
const root = path.join(__dirname, '..', '..', 'testdata');
const dir = path.resolve(opt('images', path.join(root, 'images')));
const useGt = !opt('images') || !!opt('gt'); // ground truth only matches the bundled fake images (or the file given with --gt)
if (opt('gt')) process.env.KB_GT = path.resolve(opt('gt'));
const dataList = opt('data', '4.0.0,4.0.0_best_int').split(',');
const workerList = opt('workers', '2,3,4,6').split(',').map(Number);
const repeat = Math.max(1, +opt('repeat', '1'));
const outDir = path.resolve(opt('out', 'bench-out'));
fs.mkdirSync(outDir, { recursive: true });
if (!fs.existsSync(dir)) { console.error('Image folder not found: ' + dir); process.exit(1); }

const sum = ['run,data,workers,images,avg_ms,median_ms,max_ms,startup_ms,peak_mem_mb,secrets_found,secrets_total,decoys_boxed,decoys_total,total_boxes'];
const det = ['run,data,workers,image,ms,boxes,type,role,coverage,found'];
console.log(`${os.cpus().length} logical CPUs, ${Math.round(os.totalmem() / 1073741824)} GB RAM, images: ${dir}`);
for (let run = 1; run <= repeat; run++) for (const data of dataList) for (const w of workerList) {
  const r = spawnSync(process.execPath, [__filename, '--one', dir, String(w), useGt ? root : ''], { env: { ...process.env, KEYBLUR_OCR_DATA: data }, encoding: 'utf8', maxBuffer: 1 << 28 });
  const line = (r.stdout || '').trim().split('\n').pop();
  let j; try { j = JSON.parse(line); } catch { j = { error: (r.stderr || line || 'no output').slice(0, 300) }; }
  if (j.error) { console.log(`run ${run} data=${data} workers=${w}: ERROR ${j.error}`); continue; }
  const ms = j.rows.map((x) => x.ms).sort((a, b) => a - b);
  const its = j.rows.flatMap((x) => x.items);
  const sec = its.filter((i) => i.role === 'secret'), dec = its.filter((i) => i.role !== 'secret');
  const avg = Math.round(ms.reduce((a, b) => a + b, 0) / ms.length);
  const boxes = j.rows.reduce((a, x) => a + x.boxes, 0);
  sum.push([run, data, w, j.rows.length, avg, ms[Math.floor(ms.length / 2)], ms[ms.length - 1], j.startMs, j.peakMb,
    useGt ? sec.filter((i) => i.found).length : '', useGt ? sec.length : '', useGt ? dec.filter((i) => i.found).length : '', useGt ? dec.length : '', boxes].join(','));
  for (const x of j.rows) {
    if (!x.items.length) det.push([run, data, w, x.image, x.ms, x.boxes, '', '', '', ''].join(','));
    for (const i of x.items) det.push([run, data, w, x.image, x.ms, x.boxes, i.type, i.role, i.cover, i.role === 'secret' ? (i.found ? 'bulundu' : 'bulunmadi') : (i.found ? 'yanlis_kutu' : 'temiz')].join(','));
  }
  console.log(`run ${run} data=${data} workers=${w}: avg ${avg} ms, mem ${j.peakMb} MB` + (useGt ? `, secrets ${sec.filter((i) => i.found).length}/${sec.length}, decoys ${dec.filter((i) => i.found).length}/${dec.length}` : `, boxes ${boxes}`));
  fs.writeFileSync(path.join(outDir, 'summary.csv'), sum.join('\n') + '\n');
  fs.writeFileSync(path.join(outDir, 'detail.csv'), det.join('\n') + '\n');
}
console.log('Done. Files: ' + path.join(outDir, 'summary.csv') + ' and detail.csv');
