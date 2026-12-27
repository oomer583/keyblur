'use strict';
// File naming for saved screenshots: "<date time> <project> <topic>.png". Pure functions, no Electron, so they are unit-tested.
const path = require('path');
const fs = require('fs');

const clean = (s, max = 40) => String(s || '')
  .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ') // characters Windows does not allow in file names
  .replace(/\s+/g, ' ').trim().slice(0, max).replace(/[. ]+$/, '');

// precision 0 = minute ("2026-12-27 14-58"), 1 = seconds, 2 = milliseconds. Only used when the shorter name is already taken.
function stampOf(d = new Date(), precision = 0) {
  const z = (n, w = 2) => String(n).padStart(w, '0');
  let t = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}-${z(d.getMinutes())}`;
  if (precision >= 1) t += `-${z(d.getSeconds())}`;
  if (precision >= 2) t += `-${z(d.getMilliseconds(), 3)}`;
  return t;
}

function fileName(n, d = new Date(), precision = 0) {
  const { project, topic } = n || {};
  return [stampOf(d, precision), clean(project), clean(topic)].filter(Boolean).join(' ') + '.png';
}

// Never overwrite and never add "(2)": if the name is taken, the time gets more precise (minute, then second, then millisecond).
function uniquePath(dir, n, d = new Date()) {
  for (let p = 0; p <= 2; p++) { const f = path.join(dir, fileName(n, d, p)); if (!fs.existsSync(f)) return f; }
  for (let i = 1; ; i++) { const f = path.join(dir, fileName(n, d, 2).replace(/\.png$/, `-${i}.png`)); if (!fs.existsSync(f)) return f; } // same millisecond: practically never
}

// remember the last projects (most recent first, no duplicates, max 8)
function pushRecent(list, project) {
  const p = clean(project);
  if (!p) return list || [];
  return [p, ...(list || []).filter((x) => x.toLowerCase() !== p.toLowerCase())].slice(0, 8);
}

module.exports = { clean, stampOf, fileName, uniquePath, pushRecent };
