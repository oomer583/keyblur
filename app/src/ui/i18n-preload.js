// Runs in every keyblur window (registered for the session in main.js). Gives the page T('English text', {holes}) and
// translates the static text of the page (text nodes, title / placeholder / aria-label) when the language is Turkish.
const { contextBridge, ipcRenderer } = require('electron');
let info = { lang: 'en', tr: {} };
try { info = ipcRenderer.sendSync('i18n-get') || info; } catch (_e) { /* stay English */ }
const tr = (s, vars) => {
  let o = info.lang === 'tr' && info.tr[s] ? info.tr[s] : s;
  if (vars) for (const k of Object.keys(vars)) o = o.split('{' + k + '}').join(String(vars[k]));
  return o;
};
contextBridge.exposeInMainWorld('T', tr);
contextBridge.exposeInMainWorld('keyblurLang', info.lang);
if (info.lang === 'tr') {
  const fix = () => {
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) { const raw = n.nodeValue, s = raw.trim(); if (s && info.tr[s]) n.nodeValue = raw.replace(s, info.tr[s]); }
    for (const el of document.querySelectorAll('[title],[placeholder],[aria-label]')) for (const a of ['title', 'placeholder', 'aria-label']) { const v = el.getAttribute(a); if (v && info.tr[v]) el.setAttribute(a, info.tr[v]); }
    if (info.tr[document.title]) document.title = info.tr[document.title];
  };
  window.addEventListener('DOMContentLoaded', fix);
}
