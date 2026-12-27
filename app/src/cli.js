#!/usr/bin/env node
'use strict';
// keyblur-redact: node src/cli.js <in.(png|jpg|webp)> [-o out.png] [--user-confirmed]
// Prints one JSON line (no image data). Exit code: 0 redacted, 3 needs user review, 1 error.
const fs = require('fs');
const { redactForAgent } = require('./agent');
(async () => {
  const a = process.argv.slice(2); const inp = a.find((x, i) => !x.startsWith('-') && a[i - 1] !== '-o');
  if (!inp) { console.error('usage: keyblur-redact <image> [-o out.png] [--user-confirmed]'); process.exit(1); }
  const o = a.indexOf('-o'); const outPath = o >= 0 ? a[o + 1] : inp.replace(/(\.\w+)?$/, '.redacted.png');
  const r = await redactForAgent(fs.readFileSync(inp), { userConfirmed: a.includes('--user-confirmed') });
  const { image, ...meta } = r;
  if (image) { fs.writeFileSync(outPath, image); meta.output = outPath; }
  console.log(JSON.stringify(meta));
  process.exit(r.status === 'redacted' ? 0 : 3);
})().catch((e) => { console.error('keyblur error:', e.message); process.exit(1); });
