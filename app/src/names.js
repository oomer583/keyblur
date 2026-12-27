'use strict';
// File naming for saved screenshots: "<date time> <project> <topic>.png". Pure functions, no Electron, so they are unit-tested.
const path = require('path');
const fs = require('fs');

const clean = (s, max = 40) => String(s || '')
  .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ') // characters Windows does not allow in file names
  .replace(/\s+/g, ' ').trim().slice(0, max).replace(/[. ]+$/, '');

function stampOf(d = new Date()) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}-${z(d.getMinutes())}-${z(d.getSeconds())}`;
}

function fileName(n, d = new Date()) {
  const { project, topic } = n || {};
  return [stampOf(d), clean(project), clean(topic)].filter(Boolean).join(' ') + '.png';
}

// never overwrite: "name.png", then "name (2).png", "name (3).png" ...
function uniquePath(dir, name) {
  let f = path.join(dir, name);
  const base = name.replace(/\.png$/i, '');
  for (let i = 2; fs.existsSync(f); i++) f = path.join(dir, `${base} (${i}).png`);
  return f;
}

// remember the last projects (most recent first, no duplicates, max 8)
function pushRecent(list, project) {
  const p = clean(project);
  if (!p) return list || [];
  return [p, ...(list || []).filter((x) => x.toLowerCase() !== p.toLowerCase())].slice(0, 8);
}

module.exports = { clean, stampOf, fileName, uniquePath, pushRecent };
