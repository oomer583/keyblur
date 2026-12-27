'use strict';
// electron-screenshots 0.6.2 (the npm release) has a preload script that calls Buffer.from(...), but Electron's sandboxed preload
// has no Buffer any more: pressing OK/Save in the overlay then fails with "Buffer is not defined" and nothing happens.
// Upstream fixed this after 0.6.2 (their GitHub source no longer uses Buffer). Until a fixed release is on npm we apply the same
// one-line change to the installed copy: send a plain Uint8Array (the main process only needs .length and the bytes).
const fs = require('fs');
module.exports = function patchSelector() {
  try {
    const f = require.resolve('electron-screenshots/lib/preload.js');
    const src = fs.readFileSync(f, 'utf8');
    if (!src.includes('Buffer.from(arrayBuffer)')) return false;
    fs.writeFileSync(f, src.split('Buffer.from(arrayBuffer)').join('new Uint8Array(arrayBuffer)'));
    return true;
  } catch (e) { console.error('keyblur: could not patch selector preload:', e.message); return false; }
};
