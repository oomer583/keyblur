'use strict';
// Measures the entropy rule on both sides: random keys must be hidden (recall) and glued prose / user names must stay visible (false alarms).
// All "keys" are random strings built at run time, nothing real. Run: node test/entropy_rate_test.js
const crypto = require('crypto');
const { findSpans } = require('../src/detect');
const A = { b62: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', low36: 'abcdefghijklmnopqrstuvwxyz0123456789', up36: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', b64u: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_' };
const rnd = (alpha, n) => { let s = ''; const b = crypto.randomBytes(n * 2); for (let i = 0; i < n; i++) s += alpha[b[i] % alpha.length]; return s; };
const hit = (line) => findSpans(line).some((s) => s[0] === 'entropy');
let bad = 0; const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) bad++; };

// 1) recall: random keys of common shapes
const N = 400, shapes = [['base62 20', A.b62, 20], ['base62 32', A.b62, 32], ['base62 40', A.b62, 40], ['base62 64', A.b62, 64], ['lower+digits 32', A.low36, 32], ['lower+digits 48', A.low36, 48], ['upper+digits 32', A.up36, 32], ['base64url 43', A.b64u, 43]];
for (const [name, alpha, n] of shapes) {
  let miss = 0, tot = 0;
  for (let i = 0; i < N; i++) { const k = rnd(alpha, n); if (!(/[A-Za-z]/.test(k) && /\d/.test(k))) continue; tot++; if (!hit('token ' + k)) miss++; }
  console.log(`   recall ${name}: missed ${miss}/${tot}`);
  check(miss / tot <= 0.03, `random ${name} keys are hidden (miss rate ${(100 * miss / tot).toFixed(1)}% <= 3%)`);
}
// 2) false alarms: things that are not secrets (words OCR glued together, user names)
const glued = ['Testimdetiklamay1sayfadandegildogrudanIPC’dengonderdim.Yanisayfaninkenditiklama', 'kodunaveWindows’takigercekdavranigsadokunmadim.“Testlerinhepsigecti”demembu', 'Loglar1yapistirirkenhicbirsifreyiburayagonderme', 'Sekmebaslig1nibulaniklastiranseybuyukihtimaleentropikurali'];
const names = ['FakeInteraction4417', 'Fakelnteraction4417', 'FakeInteraction4417(u/FakeInteraction4417)', 'MegaGamer2009x', 'omerKerimli2011oomer583'];
for (const g of glued.concat(names)) check(!hit(g), 'stays visible: ' + g.slice(0, 50));
console.log(bad ? 'ENTROPY RATE TEST FAILED' : 'ENTROPY RATE TEST ok'); process.exit(bad ? 1 : 0);
