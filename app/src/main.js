'use strict';
// keyblur main process: global hotkey -> capture the screen -> scan locally -> auto-copy the REDACTED image.
// The raw screenshot is never written to disk or to the clipboard. All work is local, nothing uses the network.
const { app, session, BrowserWindow, globalShortcut, desktopCapturer, screen, clipboard, ClipboardItem, nativeImage, ipcMain, Tray, Menu, Notification, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { createOcr } = require('./ocr');
const { detectFromLines } = require('./detect');
const { redact: redactRaw, mergeBoxes } = require('./redact');
const { watermark, pillFor } = require('./watermark');
const names = require('./names');
const redact = async (...a) => watermark(await redactRaw(...a));

const { t: tt, TR } = require('./i18n');
const PLACEHOLDER = 'keyblur: scanning… (the image is not ready yet)';
let ocr = null, tray = null, preview = null;
let job = null; // { raw: Buffer, regions, revealed:Set, out:Buffer }

const defaultDir = () => path.join(app.getPath('pictures'), 'keyblur');
const saveDirPath = () => { const s = readSettings().saveDir; return typeof s === 'string' && path.isAbsolute(s) ? s : defaultDir(); }; // the person's own keyblur folder (Settings > Save folder); the project folders live INSIDE it
const outDir = () => { let d = saveDirPath(); try { fs.mkdirSync(d, { recursive: true }); } catch (_e) { d = defaultDir(); fs.mkdirSync(d, { recursive: true }); } return d; };
const stamp = () => { const n = new Date(), p = (x) => String(x).padStart(2, '0'); return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())} ${p(n.getHours())}-${p(n.getMinutes())}-${p(n.getSeconds())}`; };

function regionsHit(regs, x, y, upto) { return regs.slice(0, upto).some((g) => x >= g.x0 - 4 && x < g.x1 + 4 && y >= g.y0 - 4 && y < g.y1 + 4); }
// Screen grab. Electron's desktopCapturer can take seconds on a slow PC, so the native grab (node-screenshots, Apache-2.0, already used for the window list) goes first.
// Anything unexpected (no matching monitor, other size) falls back to desktopCapturer, the old way.
async function nativeGrab(d, size) {
  const { Monitor } = require('node-screenshots'); const sf = d.scaleFactor || 1, b = d.bounds, near = (a, c) => Math.abs(a - c) <= 2;
  const hit = Monitor.all().filter((m) => (near(m.x(), Math.round(b.x * sf)) && near(m.y(), Math.round(b.y * sf)) && near(m.width(), Math.round(b.width * sf)) && near(m.height(), Math.round(b.height * sf))) || (near(m.x(), b.x) && near(m.y(), b.y) && near(m.width(), b.width) && near(m.height(), b.height)));
  if (hit.length !== 1) throw new Error('no single matching monitor (' + hit.length + ')');
  const img = await hit[0].captureImage();
  if (!near(img.width, size.width) || !near(img.height, size.height)) throw new Error('unexpected size ' + img.width + 'x' + img.height);
  return { img, png: await img.toPng() };
}
async function captureScreen() {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const size = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
  const t0 = Date.now();
  try { const g = await nativeGrab(d, size); console.log(`keyblur timing: native screen grab + PNG ${Date.now() - t0} ms (${size.width}x${size.height})`); return Buffer.from(g.png); }
  catch (e) { console.log('keyblur: native grab not used (' + e.message + '), using desktopCapturer'); }
  const t1 = Date.now();
  const srcs = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
  const src = srcs.find((s) => String(s.display_id) === String(d.id)) || srcs[0];
  const t2 = Date.now(); const png = src.thumbnail.toPNG();
  console.log(`keyblur timing: desktopCapturer grab ${t2 - t1} ms, PNG encode ${Date.now() - t2} ms (${size.width}x${size.height})`);
  return png;
}

// Scan a raw PNG buffer; resolves with {regions, out}. Used by the hotkey and by the self-test.
async function scan(raw) {
  const tA = Date.now();
  const lines = await ocr.ocr(raw); const tB = Date.now();
  const regions = mergeBoxes(detectFromLines(lines)); const tC = Date.now();
  if (process.env.KEYBLUR_DUMP) { // debug only: what OCR read and which regions were chosen (contains the screen TEXT - use fake secrets)
    try { fs.writeFileSync(path.join(os.homedir(), 'keyblur-dump.json'), JSON.stringify({ lines, regions }, null, 1)); } catch (e) { console.error(e); }
  }
  const revealed = new Set();
  const out = await redact(raw, regions, revealed);
  console.log(`keyblur timing: OCR ${tB - tA} ms, detect ${tC - tB} ms, redact ${Date.now() - tC} ms, ${regions.length} region(s)`);
  return { regions, revealed, out };
}

function showPreview() {
  if (preview && !preview.isDestroyed()) return; // already open: the caller shows it without taking focus
  preview = new BrowserWindow({ width: 1100, height: 720, show: false, title: 'keyblur', icon: path.join(__dirname, '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon-256.png'), webPreferences: { preload: path.join(__dirname, 'ui', 'preload.js'), contextIsolation: true, sandbox: false, spellcheck: false } });
  preview.setMenuBarVisibility(false);
  preview.loadFile(path.join(__dirname, 'ui', 'preview.html'));
  preview.on('focus', () => preview.flashFrame(false));
  preview.on('closed', () => { preview = null; });
}

// Keep a reference: a notification that is garbage collected never fires its click event.
let lastNote = null;
function notify(body) {
  lastNote = new Notification({ title: 'keyblur', body, actions: [{ type: 'button', text: L('Edit and share') }] }); // like the Windows Snipping Tool toast: text + one button
  lastNote.on('action', () => { if (preview && !preview.isDestroyed()) { preview.show(); preview.focus(); } });
  lastNote.on('failed', (_e, err) => console.error('keyblur: notification failed:', err));
  lastNote.on('click', () => { if (preview && !preview.isDestroyed()) { preview.show(); preview.focus(); } });
  lastNote.on('show', () => console.log('keyblur: notification shown'));
  console.log('keyblur: notification supported:', Notification.isSupported(), '- showing now');
  lastNote.show();
}

// Region selector (MIT library electron-screenshots, see THIRD_PARTY.md). SECURITY: the library would write the RAW image to the
// clipboard on OK and to a file on Save. We cancel both defaults and send the image through keyblur's scan first.
let selector = null, cleanShot = null; // cleanShot = the screen BEFORE the overlay opens (no drawings on it): secrets are searched there
async function cropClean(raw, data) { // cut the clean full-screen shot to the rectangle the person selected
  try {
    const sharp = require('sharp'); const m = await sharp(raw).metadata(); const d = data && data.display, b = data && data.bounds;
    if (!d || !b || !d.width || !d.height) return null;
    const sx = m.width / d.width, sy = m.height / d.height;
    const left = Math.max(0, Math.round(b.x * sx)), top = Math.max(0, Math.round(b.y * sy));
    const width = Math.min(m.width - left, Math.round(b.width * sx)), height = Math.min(m.height - top, Math.round(b.height * sy));
    if (width < 4 || height < 4) return null;
    return await sharp(raw).extract({ left, top, width, height }).png().toBuffer();
  } catch (e) { console.error('keyblur: crop failed', e); return null; }
}
function getSelector() {
  if (selector) return selector;
  require('./patch-selector')(); // must run before the library creates its overlay view (it reads preload.js then)
  const Screenshots = require('electron-screenshots');
  selector = new (Screenshots.default || Screenshots)({ singleWindow: true }); // library logs only when DEBUG=electron-screenshots is set
  setOverlayLang();
  // SECURITY: the library would write the RAW image to the clipboard on OK and to a file on Save. We cancel both and
  // send the image through keyblur's scan. The scan runs on the CLEAN crop, so drawings (arrows, text) can never hide a secret from it.
  const viaScan = async (e, buf, data) => {
    e.preventDefault(); hideBar(); flowShots = null;
    console.log('keyblur: selection received,', buf && buf.length, 'bytes, bounds', JSON.stringify(data && data.bounds), 'display', JSON.stringify(data && data.display));
    const clean = cleanShot; cleanShot = null;
    try {
      await selector.endCapture();
      console.log('keyblur: overlay closed, clean shot', clean ? 'yes' : 'NO');
      const crop = clean ? await cropClean(clean, data) : null;
      console.log('keyblur: crop', crop ? 'ok' : 'failed (scanning the drawn image instead)');
      await onHotkey(crop || buf, crop ? buf : null);
      console.log('keyblur: scan done');
    } catch (err) { console.error('keyblur HATA:', err); try { clipboard.writeText(''); } catch (_e) { /* ignore */ } }
  };
  { // the overlay is a web page: show its console errors in the terminal (a stuck OK has no other trace)
    const wc = selector.$view.webContents;
    wc.on('console-message', (...a) => { const d = a[0] && a[0].message !== undefined ? a[0] : { level: a[1], message: a[2] }; console.log('keyblur overlay:', d.level, String(d.message).slice(0, 300)); });
    wc.on('render-process-gone', (_e, d) => console.error('keyblur overlay: render process gone', d && d.reason));
    wc.on('preload-error', (_e, f, err) => console.error('keyblur overlay: preload error', f, err));
  }
  { // the overlay only SELECTS an area now: no drawing tools, no pixel magnifier, plain crosshair. Editing happens in the preview, after the blur.
    const css = `.screenshots-operations-buttons .screenshots-button:not(:has(.icon-ok)):not(:has(.icon-cancel)){display:none!important}
      .screenshots-operations-divider,.screenshots-option,.screenshots-sizecolor,.screenshots-magnifier{display:none!important}
      body,.screenshots-background,.screenshots-background *{cursor:crosshair!important}`;
    const wc = selector.$view.webContents;
    const inject = () => wc.insertCSS(css).catch((e) => console.error('keyblur: overlay style failed', e.message));
    wc.on('did-finish-load', inject); if (!wc.isLoading()) inject();
  }
  selector.on('ok', viaScan);
  selector.on('save', viaScan); // Save button = same safe path (no raw file on disk)
  selector.on('cancel', () => { cleanShot = null; flowShots = null; hideBar(); });
  return selector;
}
let flowStartedAt = 0;
const startSelect = async () => {
  // A second press while a selection is already starting or open would take another screenshot (with our own overlay in it) and open a second overlay.
  // flowShots is set for the whole selection and cleared when it is cancelled, finished or fails; the time limit stops a lost cancel from blocking the hotkey for good.
  if (flowShots && Date.now() - flowStartedAt < 30000) { console.log('keyblur: a selection is already open, ignoring this press'); return; }
  flowStartedAt = Date.now();
  console.log('keyblur: opening selector');
  // An older flow (forgotten for 30 s) can still have its overlay and bar on screen. Close them first, or the new screenshot would contain them.
  if (flowShots || winPickWin || (bar && !bar.isDestroyed())) {
    closeWinPick(); hideBar(); try { if (selector) await selector.endCapture(); } catch (_e) { /* already closed */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  flowShots = { full: null };
  try { cleanShot = await captureScreen(); flowShots.full = cleanShot; console.log('keyblur timing: clean shot ready', Date.now() - flowStartedAt, 'ms after the key press'); } catch (_e) { cleanShot = null; } // taken before the overlay is shown
  const m0 = cfgGet().mode; // the mode chosen last time stays until you change it
  if (m0 === 'window' || m0 === 'full') { showBar(m0); return startWinPick(m0 === 'full'); }
  return getSelector().startCapture().then(() => { console.log('keyblur: selector ready after', Date.now() - flowStartedAt, 'ms'); showBar('rect'); }).catch((e) => { console.error('keyblur: selector failed, using full screen:', e); cleanShot = null; flowShots = null; hideBar(); safe(); });
};

const safe = () => onHotkey().catch((e) => { console.error("keyblur HATA:", e); try { clipboard.writeText(""); } catch {} });
async function onHotkey(testRaw, annotated) {
  if (!testRaw && preview && !preview.isDestroyed()) preview.hide(); // never capture our own window
  if (!testRaw) await new Promise((r) => setTimeout(r, 150));
  let raw;
  try { raw = testRaw || await captureScreen(); } catch (e) { new Notification({ title: 'keyblur', body: L('Could not capture the screen: ') + e.message }).show(); return; }
  if (process.env.KEYBLUR_RAW_DIR) { // TEST MODE ONLY: keep the raw capture so the detector can be evaluated offline (use FAKE secrets only)
    try { fs.mkdirSync(process.env.KEYBLUR_RAW_DIR, { recursive: true }); fs.writeFileSync(path.join(process.env.KEYBLUR_RAW_DIR, 'raw-' + stamp() + '.png'), raw); } catch (e) { console.error(e); }
  }
  clipboard.writeText(L(PLACEHOLDER)); // a paste before the scan ends gives this text, never the raw screenshot
  job = { raw, regions: [], revealed: new Set(), out: null, ready: false };
  showPreview();
  preview.showInactive(); // like the Windows Snipping Tool: you stay in the app you were using, the window waits for you
  const send = (ch, ...a) => { if (preview && !preview.isDestroyed()) preview.webContents.send(ch, ...a); };
  preview.webContents.once('did-finish-load', () => send('scanning'));
  send('scanning');
  const t0 = Date.now();
  const r = await scan(raw);
  if (annotated) { // drawings: same area, same regions. Resize to the clean crop's size so the region coordinates fit, then blur there.
    const sharp = require('sharp'); const m = await sharp(raw).metadata();
    raw = await sharp(annotated).resize(m.width, m.height, { fit: 'fill' }).png().toBuffer();
    r.out = await redact(raw, r.regions, r.revealed);
  }
  job = { raw, regions: r.regions, revealed: r.revealed, out: r.out, ready: true, edit: { ann: null, crop: null } };
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([r.out], { type: 'image/png' }) })]); // clipboard: ALWAYS all regions closed, whatever is toggled later (Electron 45: write() takes ClipboardItem[])
  let savedTo = null;
  if (cfgGet().autoSave) { try { const dir = outDir(); savedTo = names.uniquePath(dir, {}); fs.writeFileSync(savedTo, await composed(new Set())); console.log('keyblur: auto-saved the redacted picture'); } catch (e) { savedTo = null; console.error('keyblur: auto-save failed:', e.message); } } // never the raw picture: composed(new Set()) closes every region
  console.log(`keyblur: Screenshot captured (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  notify(L('Screenshot captured ({s} s). The clipboard has the fully redacted image.', { s: ((Date.now() - t0) / 1000).toFixed(1) }) + (savedTo ? L(' Saved to {folder}.', { folder: path.basename(path.dirname(savedTo)) }) : '') + L(' Click to edit.'));
  if (preview && !preview.isDestroyed()) { preview.flashFrame(true); } // the taskbar button blinks until you open the window (the focus handler stops it)
  const plain = await redactRaw(raw, r.regions, r.revealed);
  send('ready', { image: 'data:image/png;base64,' + plain.toString('base64'), regions: r.regions.map(({ id, x0, y0, x1, y1 }) => ({ id, x0, y0, x1, y1 })) });
}

ipcMain.handle('toggle', async (_e, id) => {
  if (!job || !job.ready) return null;
  job.revealed.has(id) ? job.revealed.delete(id) : job.revealed.add(id);
  job.out = await redact(job.raw, job.regions, job.revealed);
  // the clipboard is NOT touched here: it always holds the fully redacted image (copy = for pasting into chats/AI)
  return 'data:image/png;base64,' + (await redactRaw(job.raw, job.regions, job.revealed)).toString('base64'); // the preview shows the watermark as an overlay above the drawings
});
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const curLang = () => (readSettingsRaw().lang === 'tr' ? 'tr' : 'en');
const L = (s, v) => tt(curLang(), s, v);
const readSettingsRaw = () => { try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch (_e) { return {}; } };
const readSettings = () => { try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch (_e) { return {}; } };
ipcMain.handle('recent', () => readSettings().recent || []);
// The edited picture = (redacted base) + (drawing layer) + (crop). Drawings sit ABOVE the blur and the eraser only removes drawings,
// so nothing the editor does can ever uncover a hidden region. The clipboard version always uses the base with ALL regions closed.
async function composed(revealedSet) {
  const sharp = require('sharp');
  let img = await redactRaw(job.raw, job.regions, revealedSet); // no watermark yet: it goes on LAST, above drawings and after the crop
  const m = await sharp(img).metadata(); const e = job.edit || {};
  if (e.ann) { const ann = await sharp(e.ann).resize(m.width, m.height, { fit: 'fill' }).png().toBuffer(); img = await sharp(img).composite([{ input: ann }]).png().toBuffer(); }
  if (e.crop) {
    const c = e.crop; const left = Math.max(0, Math.min(m.width - 2, Math.round(c.x))), top = Math.max(0, Math.min(m.height - 2, Math.round(c.y)));
    const width = Math.max(2, Math.min(m.width - left, Math.round(c.w))), height = Math.max(2, Math.min(m.height - top, Math.round(c.h)));
    img = await sharp(img).extract({ left, top, width, height }).png().toBuffer();
  }
  return watermark(img);
}
const toClipboard = async (rev = new Set()) => { const b = await composed(rev); await clipboard.write([new ClipboardItem({ 'image/png': new Blob([b], { type: 'image/png' }) })]); };
ipcMain.handle('edit', async (_e, d) => { // d = { ann: dataURL|null (drawing layer, natural size), crop: {x,y,w,h}|null }
  if (!job || !job.ready) return false;
  const ann = d && typeof d.ann === 'string' && d.ann.startsWith('data:image/png;base64,') ? Buffer.from(d.ann.slice(22), 'base64') : null;
  const c = d && d.crop; const crop = c && [c.x, c.y, c.w, c.h].every(Number.isFinite) ? { x: c.x, y: c.y, w: c.w, h: c.h } : null;
  job.edit = { ann, crop };
  await toClipboard(); // like the Snipping Tool: every change is copied again
  return true;
});
ipcMain.handle('addbox', async (_e, b) => { // the person drew a box over something the scan did not find (a name, an avatar): it gets the same irreversible redaction as the automatic regions
  if (!job || !job.ready || !b || ![b.x0, b.y0, b.x1, b.y1].every(Number.isFinite)) return null;
  const m = await require('sharp')(job.raw).metadata();
  const x0 = Math.max(0, Math.round(Math.min(b.x0, b.x1))), y0 = Math.max(0, Math.round(Math.min(b.y0, b.y1)));
  const x1 = Math.min(m.width, Math.round(Math.max(b.x0, b.x1))), y1 = Math.min(m.height, Math.round(Math.max(b.y0, b.y1)));
  if (x1 - x0 < 4 || y1 - y0 < 4) return null;
  const id = job.regions.reduce((a, r) => Math.max(a, r.id), -1) + 1;
  job.regions.push({ id, x0, y0, x1, y1, kinds: ['manual'] });
  job.out = await redact(job.raw, job.regions, job.revealed);
  await toClipboard(); // the clipboard always has every box closed
  return { id, x0, y0, x1, y1, image: 'data:image/png;base64,' + (await redactRaw(job.raw, job.regions, job.revealed)).toString('base64') };
});
ipcMain.handle('wm', async (_e, d) => { const w = Math.round(d && d.w), h = Math.round(d && d.h); if (!(w > 0 && h > 0)) return null; const p = await pillFor(w, h); return p ? { url: 'data:image/png;base64,' + p.png.toString('base64'), w: p.w, h: p.h } : null; });
// The automatic copies (after the capture, after each edit) always have every region closed. Only the Copy button / Ctrl+C keeps the regions the person OPENED on purpose.
ipcMain.handle('copy', async () => { if (!job || !job.ready) return { ok: false, open: 0 }; await toClipboard(job.revealed); return { ok: true, open: job.revealed.size }; });
// capture mode (rectangle / full screen) and delay are remembered like in the Snipping Tool; the hotkeys follow them
const saveMode = (m) => { const st = readSettings(); st.mode = ['window', 'full'].includes(m) ? m : 'rect'; try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(st)); } catch (_e) { /* not critical */ } };
const buildTray = () => { if (tray) tray.setContextMenu(Menu.buildFromTemplate([{ label: L('Capture now (Ctrl+Shift+K)'), click: startFlow }, { label: L('Settings…'), click: openSettings }, { label: L('Quit'), click: () => app.quit() }])); };
const setOverlayLang = () => { try { if (selector && selector.setLang) selector.setLang({ operation_cancel_title: L('Cancel (Esc)'), operation_save_title: L('Save'), operation_undo_title: L('Undo (Ctrl+Z)'), operation_redo_title: L('Redo (Ctrl+Y)') }); } catch (_e) { /* the overlay keeps its own text */ } };
const cfgGet = () => { const st = readSettings(); return { mode: ['window', 'full'].includes(st.mode) ? st.mode : 'rect', delay: [0, 3, 5, 10].includes(st.delay) ? st.delay : 0, projectFolders: st.projectFolders !== false, autoSave: st.autoSave === true, saveDir: saveDirPath(), lang: st.lang === 'tr' ? 'tr' : 'en' }; };
ipcMain.handle('cfg-get', () => cfgGet());
ipcMain.on('open-folder', () => { shell.openPath(outDir()); });
const writeSettings = (st) => { try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(st)); } catch (_e2) { /* not critical */ } };
ipcMain.handle('cfg-set', (_e, c) => { const st = readSettings(); c = c || {};
  if ('delay' in c) st.delay = [0, 3, 5, 10].includes(c.delay) ? c.delay : 0;
  if ('projectFolders' in c) st.projectFolders = c.projectFolders !== false;
  if ('autoSave' in c) st.autoSave = c.autoSave === true; // default OFF; what it saves is always the fully redacted picture
  if ('lang' in c && ['en', 'tr'].includes(c.lang)) st.lang = c.lang;
  writeSettings(st); tellPreviewCfg();
  if ('lang' in c) { buildTray(); setOverlayLang(); if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.setTitle(L('keyblur settings')); settingsWin.webContents.reload(); } } // the editor window picks the new language when it is opened next
  return cfgGet(); });
ipcMain.on('i18n-get', (e) => { const lang = curLang(); e.returnValue = { lang, tr: lang === 'tr' ? TR : {} }; });
ipcMain.handle('pick-folder', async (e) => { // the person chooses keyblur's own folder (not a project subfolder)
  const parent = BrowserWindow.fromWebContents(e.sender) || (preview && !preview.isDestroyed() ? preview : undefined); const r = await dialog.showOpenDialog(parent, { title: L('Choose the keyblur save folder'), defaultPath: saveDirPath(), properties: ['openDirectory', 'createDirectory'] });
  if (!r.canceled && r.filePaths[0] && path.isAbsolute(r.filePaths[0])) { const st = readSettings(); st.saveDir = r.filePaths[0]; writeSettings(st); tellPreviewCfg(); }
  return cfgGet(); });
const tellPreviewCfg = () => { if (preview && !preview.isDestroyed()) preview.webContents.send('cfg', cfgGet()); };
let settingsWin = null;
function openSettings() { // one separate, tall window; every switch is on/off and applies at once
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return settingsWin; }
  settingsWin = new BrowserWindow({ width: 460, height: 560, minWidth: 400, minHeight: 420, title: L('keyblur settings'), icon: path.join(__dirname, '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon-256.png'), autoHideMenuBar: true, backgroundColor: '#232323', show: false, webPreferences: { preload: path.join(__dirname, 'ui', 'settings-preload.js'), contextIsolation: true, sandbox: true } });
  settingsWin.setMenuBarVisibility(false);
  settingsWin.webContents.on('will-navigate', (e) => e.preventDefault()); settingsWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  settingsWin.loadFile(path.join(__dirname, 'ui', 'settings.html'));
  settingsWin.once('ready-to-show', () => { if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); } });
  settingsWin.on('closed', () => { settingsWin = null; });
  return settingsWin;
}
ipcMain.on('open-settings', () => openSettings());

// Capture bar (like the Snipping Tool's): after New / the hotkey a small bar sits at the top with Rectangle / Window / Full screen / Cancel.
// Everything is captured BEFORE the bar and the overlay appear (clean full screen + the window that was in front), so they never show up in the picture.
let bar = null, flowShots = null;
const sharp = require('sharp');
let testWins = null; // tests only: fake window list
// open windows, front to back, in physical screen pixels (title-less shell windows, minimized windows and our own windows left out)
function listWindows() {
  if (testWins) return testWins;
  try {
    const NS = require('node-screenshots');
    const own = new Set([process.pid, ...app.getAppMetrics().map((m) => m.pid)]);
    let wins = NS.Window.all();
    const fi = wins.findIndex((w) => { try { return w.isFocused(); } catch (_e) { return false; } });
    if (fi > wins.length / 2) wins = wins.reverse(); // the focused window is near the front: make sure the list really is front to back
    const ok = (w) => { try { return !w.isMinimized() && w.width() > 40 && w.height() > 30 && !own.has(w.pid()) && String(w.title()).trim() !== ''; } catch (_e) { return false; } };
    return wins.filter(ok).map((w) => ({ x: w.x(), y: w.y(), w: w.width(), h: w.height(), title: String(w.title()) }));
  } catch (e) { console.error('keyblur: window list failed:', e.message); return []; }
}
let winPickWin = null, winRects = [], barMode = 'rect';
const closeWinPick = () => { if (winPickWin && !winPickWin.isDestroyed()) winPickWin.close(); winPickWin = null; };
function startWinPick(full) {
  closeWinPick();
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()), sf = d.scaleFactor;
  const o = process.platform === 'win32' ? screen.dipToScreenPoint({ x: d.bounds.x, y: d.bounds.y }) : { x: d.bounds.x * sf, y: d.bounds.y * sf };
  const W = Math.round(d.size.width * sf), H = Math.round(d.size.height * sf);
  winRects = full ? [{ x: 0, y: 0, w: W, h: H, title: L('Full screen'), full: true }] : listWindows().map((w) => { const x0 = Math.max(0, w.x - o.x), y0 = Math.max(0, w.y - o.y), x1 = Math.min(W, w.x + w.w - o.x), y1 = Math.min(H, w.y + w.h - o.y); return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, title: w.title }; }).filter((w) => w.w > 20 && w.h > 20);
  // what a click captures: the window plus every window in front of it that overlaps it, each one whole (like the screen looks there)
  const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  winRects.forEach((w, i) => {
    if (w.full) { w.cap = { x: 0, y: 0, w: W, h: H }; return; }
    let x0 = w.x, y0 = w.y, x1 = w.x + w.w, y1 = w.y + w.h;
    for (let j = 0; j < i; j++) { const f = winRects[j]; if (hits(w, f)) { x0 = Math.min(x0, f.x); y0 = Math.min(y0, f.y); x1 = Math.max(x1, f.x + f.w); y1 = Math.max(y1, f.y + f.h); } }
    w.cap = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  });
  console.log('keyblur: window pick,', winRects.length, 'windows');
  winPickWin = new BrowserWindow({ x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height, frame: false, transparent: true, resizable: false, movable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false, webPreferences: { preload: path.join(__dirname, 'ui', 'winpick-preload.js'), contextIsolation: true, sandbox: true } });
  winPickWin.setAlwaysOnTop(true, 'screen-saver');
  winPickWin.loadFile(path.join(__dirname, 'ui', 'winpick.html'));
  winPickWin.webContents.once('did-finish-load', () => {
    if (!winPickWin || winPickWin.isDestroyed()) return;
    winPickWin.webContents.send('wins', winRects.map((w) => ({ x: w.x / sf, y: w.y / sf, w: w.w / sf, h: w.h / sf, c: { x: w.cap.x / sf, y: w.cap.y / sf, w: w.cap.w / sf, h: w.cap.h / sf }, t: w.title, f: !!w.full })));
    winPickWin.show(); winPickWin.focus();
    if (bar && !bar.isDestroyed()) bar.setAlwaysOnTop(true, 'screen-saver', 1);
  });
  winPickWin.on('closed', () => { winPickWin = null; });
}
ipcMain.on('winpick', async (_e, i) => {
  const shots = flowShots, w = winRects[i];
  if (!shots || !shots.full || !w) return;
  closeWinPick(); hideBar(); flowShots = null; cleanShot = null;
  let png;
  try { if (w.full) png = shots.full; else png = await sharp(shots.full).extract({ left: Math.round(w.cap.x), top: Math.round(w.cap.y), width: Math.round(w.cap.w), height: Math.round(w.cap.h) }).png().toBuffer(); }
  catch (e) { console.error('keyblur: window crop failed, using the full screen:', e.message); png = shots.full; }
  setTimeout(() => onHotkey(png).catch((e2) => console.error('keyblur HATA:', e2)), 120);
});
ipcMain.on('winpick-cancel', () => { closeWinPick(); hideBar(); flowShots = null; cleanShot = null; });
function showBar(mode) {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const W = 190, H = 62;
  if (bar && !bar.isDestroyed()) bar.close();
  barMode = ['window', 'full'].includes(mode) ? mode : 'rect';
  bar = new BrowserWindow({ width: W, height: H, x: Math.round(d.bounds.x + (d.bounds.width - W) / 2), y: d.bounds.y + 20, frame: false, transparent: true, resizable: false, movable: false, skipTaskbar: true, focusable: false, alwaysOnTop: true, hasShadow: false, show: false, webPreferences: { preload: path.join(__dirname, 'ui', 'bar-preload.js'), contextIsolation: true, sandbox: true } });
  bar.setAlwaysOnTop(true, 'screen-saver', 1);
  bar.loadFile(path.join(__dirname, 'ui', 'bar.html'));
  bar.webContents.once('did-finish-load', () => { if (bar && !bar.isDestroyed()) bar.webContents.send('mode', barMode); });
  bar.once('ready-to-show', () => { if (bar && !bar.isDestroyed()) { bar.showInactive(); bar.setAlwaysOnTop(true, 'screen-saver', 1); } });
  bar.on('closed', () => { bar = null; });
}
ipcMain.on('bar-resize', (_e, extra) => { if (bar && !bar.isDestroyed()) { const b = bar.getBounds(); bar.setBounds({ x: b.x, y: b.y, width: Math.max(b.width, 230), height: 62 + (Number(extra) || 0) }); } });
const hideBar = () => { if (bar && !bar.isDestroyed()) bar.close(); };
const setBarMode = (m) => { barMode = m; saveMode(m); if (bar && !bar.isDestroyed()) bar.webContents.send('mode', m); };
ipcMain.on('bar-act', async (_e, act) => {
  if (act === 'rect') { // back to the rectangle overlay (e.g. after Window or Full screen)
    if (barMode === 'rect' || !flowShots) return;
    closeWinPick(); setBarMode('rect'); cleanShot = flowShots.full;
    return getSelector().startCapture().catch((e) => console.error('keyblur: selector failed:', e));
  }
  if (act === 'window' || act === 'full') { // the rectangle overlay is replaced by a click catcher: Window = hover and click a window, Full screen = one click anywhere
    if (barMode === act || !flowShots) return;
    setBarMode(act); try { if (selector) await selector.endCapture(); } catch (_e2) { /* already closed */ }
    return startWinPick(act === 'full');
  }
  flowShots = null; cleanShot = null; // cancel
  closeWinPick(); hideBar();
  try { if (selector) await selector.endCapture(); } catch (_e2) { /* already closed */ }
});
async function startFlow() { const c = cfgGet(); if (preview && !preview.isDestroyed() && preview.isVisible()) { preview.hide(); await new Promise((r) => setTimeout(r, 250)); } if (c.delay) await new Promise((r) => setTimeout(r, c.delay * 1000)); return startSelect(); }
ipcMain.on('newshot', () => { if (preview && !preview.isDestroyed()) preview.hide(); setTimeout(() => startFlow(), 250); });
ipcMain.handle('save', async (_e, n) => {
  if (!job || !job.ready) return null;
  // n = { project, topic } from the naming popup; null/empty = skipped (timestamp only)
  // One folder per project (can be switched off): the name typed in the popup is the folder; the popup remembers it, so everything goes
  // to the same folder until a different project name is typed. A skipped popup keeps using the last project (timestamp-only file name).
  let dir = outDir();
  const st0 = readSettings(); const active = (n && n.project) || (st0.recent && st0.recent[0]) || '';
  if (cfgGet().projectFolders && names.clean(active)) { dir = path.join(dir, names.clean(active)); fs.mkdirSync(dir, { recursive: true }); }
  const f = names.uniquePath(dir, n || {});
  fs.writeFileSync(f, await composed(new Set())); // a saved FILE always has every region closed, whatever was opened in the editor (only the Copy button can carry an opened region)
  if (n && n.project) { // only the project NAME is remembered, never the image
    const st = readSettings(); st.recent = names.pushRecent(st.recent, n.project);
    try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(st)); } catch (_e) { /* not critical */ }
  }
  return f;
});
ipcMain.on('close', () => { if (preview && !preview.isDestroyed()) preview.close(); job = null; });

// The first-run language window: same dark look as the other keyblur windows, one drop-down. Closing it without choosing keeps English.
function askLanguage() {
  return new Promise((resolve) => {
    const w = new BrowserWindow({ width: 480, height: 320, resizable: false, minimizable: false, maximizable: false, title: 'keyblur', icon: path.join(__dirname, '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon-256.png'), webPreferences: { preload: path.join(__dirname, 'ui', 'lang-preload.js'), contextIsolation: true, sandbox: true, spellcheck: false } });
    w.setMenuBarVisibility(false);
    let done = false; const finish = (l) => { if (done) return; done = true; ipcMain.removeListener('lang-pick', onPick); resolve(l === 'tr' ? 'tr' : 'en'); if (!w.isDestroyed()) w.destroy(); };
    const onPick = (e, l) => { if (e.sender === w.webContents && (l === 'tr' || l === 'en')) finish(l); };
    ipcMain.on('lang-pick', onPick);
    w.on('closed', () => finish('en'));
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.loadFile(path.join(__dirname, 'ui', 'lang.html'));
    askLanguage.win = w;
  });
}
app.whenReady().then(async () => {
  // Every keyblur window gets T() and the Turkish text from this one preload.
  try { session.defaultSession.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'ui', 'i18n-preload.js') }); } catch (e) { console.error('keyblur: translation preload not registered:', e.message); }
  // First start: ask the language once (not in self-tests). It can be changed later in Settings.
  if (!process.argv.some((a) => /^--[a-z]*test$|^--selftest$/.test(a)) && !['en', 'tr'].includes(readSettingsRaw().lang)) {
    const lang = await askLanguage(); const st = readSettingsRaw(); st.lang = lang; writeSettings(st);
  }
  // Windows shows notifications only for apps with an id. Running from source (npx electron .) has no installed shortcut,
  // so Electron's docs say to use the exe path as the id there; a packaged app uses the real id.
  if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'com.oomer583.keyblur' : process.execPath);
  // Windows also wants a Start Menu shortcut that carries the same id, or the toast is dropped without any error.
  // When run from source we create that one small shortcut ourselves (once). A packaged app gets it from its installer.
  if (process.platform === 'win32' && !app.isPackaged) {
    try {
      const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'keyblur (dev).lnk');
      if (!fs.existsSync(lnk)) shell.writeShortcutLink(lnk, 'create', { target: process.execPath, args: '"' + app.getAppPath() + '"', cwd: app.getAppPath(), description: 'keyblur (run from source)', appUserModelId: process.execPath });
    } catch (e) { console.error('keyblur: could not create the dev Start Menu shortcut:', e.message); }
  }
  // Privacy: keyblur never needs the network. Block every web request, and turn the spell checker off (it downloads a dictionary from Google).
  session.defaultSession.setSpellCheckerEnabled(false);
  session.defaultSession.setSpellCheckerLanguages([]);
  session.defaultSession.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/'); // even if something asks for a dictionary, it goes nowhere
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'ftp://*/*'] }, (_d, cb) => cb({ cancel: true }));
  // Self-test without a screen: node_modules/.bin/electron . --selftest <image.png> <out.png>
  const i = process.argv.indexOf('--selftest');
  console.log('app ready'); ocr = await createOcr(); console.log('ocr created');
  const sx = process.argv.indexOf('--settingstest'); // settings: auto-save is off by default, saves only the REDACTED picture, honours the chosen folder
  if (sx > 0) {
    const sharp = require('sharp'); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-set-')); app.setPath('pictures', tmp); app.setPath('userData', path.join(tmp, 'ud'));
    const raw = fs.readFileSync(process.argv[sx + 1]); const ev = (js) => preview.webContents.executeJavaScript(js); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    let bad = 0; const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) bad++; };
    const pngs = (d) => { try { return fs.readdirSync(d, { recursive: true }).filter((x) => x.endsWith('.png')); } catch (_e) { return []; } };
    const cap = async () => { await onHotkey(raw); while (!job || !job.ready) await wait(200); await wait(500); };
    check(cfgGet().autoSave === false, 'auto-save is OFF by default');
    await cap(); check(pngs(path.join(tmp, 'keyblur')).length === 0, 'nothing is saved while auto-save is off');
    await ev("kb.setSettings({autoSave:true})"); check(cfgGet().autoSave === true, 'auto-save can be switched on');
    await cap(); const f1 = pngs(path.join(tmp, 'keyblur')); check(f1.length === 1, 'one file saved in the default folder');
    const rg = job.regions[0]; check(!!rg, 'the test picture has a secret region');
    const saved = await sharp(path.join(tmp, 'keyblur', f1[0])).removeAlpha().raw().toBuffer({ resolveWithObject: true }), orig = await sharp(raw).removeAlpha().raw().toBuffer();
    let d = 0, n = 0; for (let y = Math.floor(rg.y0); y < Math.ceil(rg.y1); y++) for (let x = Math.floor(rg.x0); x < Math.ceil(rg.x1); x++) { const p = (y * saved.info.width + x) * 3; d += Math.abs(saved.data[p] - orig[p]); n++; }
    check(d / n > 8, 'the saved file has the secret region redacted, never the raw picture (mean diff ' + (d / n).toFixed(1) + ')');
    const custom = path.join(tmp, 'my-keyblur'); const st = readSettings(); st.saveDir = custom; writeSettings(st);
    check(cfgGet().saveDir === custom, 'the chosen save folder is reported');
    await cap(); check(pngs(custom).length === 1 && pngs(path.join(tmp, 'keyblur')).length === 1, 'the next auto-save goes into the chosen folder');
    const st2 = readSettings(); st2.saveDir = 'relative/path'; writeSettings(st2);
    check(cfgGet().saveDir === path.join(tmp, 'keyblur'), 'a relative path is ignored (falls back to the default folder)');
    await ev("kb.setSettings({autoSave:false})"); await cap(); check(pngs(path.join(tmp, 'keyblur')).length === 1, 'switched off again: nothing new is saved');
    { // the separate settings window: switches (on/off), applied at once
      const win = openSettings(); await new Promise((r) => win.webContents.once('did-finish-load', r)); await wait(400);
      const sw = (js) => win.webContents.executeJavaScript(js);
      check(win.getSize()[1] >= win.getSize()[0], 'the settings window is a tall window');
      check(await sw("document.getElementById('s-auto').classList.contains('on')") === false, 'the auto-save switch shows OFF');
      check(await sw("document.getElementById('s-folders').classList.contains('on')") === true, 'the project-folders switch shows ON');
      check(await sw("document.getElementById('dir').textContent") === cfgGet().saveDir, 'the save folder path is shown');
      await sw("document.getElementById('s-auto').click()"); await wait(400);
      check(cfgGet().autoSave === true && await sw("document.getElementById('s-auto').classList.contains('on')") === true, 'clicking the auto-save switch turns it ON');
      await sw("document.getElementById('s-folders').click()"); await wait(400);
      check(cfgGet().projectFolders === false, 'clicking the project-folders switch turns it OFF');
      check(await ev("typeof kb.openSettings") === 'function' && (await ev("document.querySelectorAll('#m-more button').length")) === 2, 'the preview menu now only has Settings and Open folder');
      { // language: English by default, Turkish at the click of a button, the window reloads in that language
        check(cfgGet().lang === 'en' && L('Quit') === 'Quit', 'the language is English by default');
        const loaded = () => new Promise((r) => win.webContents.once('did-finish-load', r));
        let lp = loaded(); await sw("document.querySelector('#s-lang button[data-l=tr]').click()"); await lp; await wait(300);
        check(cfgGet().lang === 'tr' && L('Quit') === 'Çık', 'clicking Türkçe switches the language');
        check(await sw("document.querySelector('h1').textContent") === 'Ayarlar', 'the settings window shows its title in Turkish');
        check(await sw("document.querySelector('#foot').textContent") === 'Değişiklikler hemen uygulanır.', 'a settings text is translated');
        check(await sw("document.querySelector('#s-lang button.on').dataset.l") === 'tr', 'the Türkçe button shows as selected');
        if (preview && !preview.isDestroyed()) preview.destroy(); showPreview(); await new Promise((r) => preview.webContents.once('did-finish-load', r)); await wait(300);
        check(await ev("document.getElementById('b-new').title") === 'Yeni ekran görüntüsü (Ctrl+N)', 'the editor tool tips are Turkish');
        check(await ev("T('Copied · every region is hidden in the copy')") === 'Kopyalandı · kopyada her bölge gizli', 'a message made in the editor is Turkish');
        check(await ev("T('{n}s',{n:3})") === '3 sn', 'text with a number is filled in');
        check(L('Screenshot captured ({s} s). The clipboard has the fully redacted image.', { s: '1.2' }).includes('1.2 sn'), 'the notification text is Turkish');
        lp = loaded(); await sw("document.querySelector('#s-lang button[data-l=en]').click()"); await lp; await wait(300);
        check(cfgGet().lang === 'en' && await sw("document.querySelector('h1').textContent") === 'Settings', 'English again');
        const trKeys = Object.keys(TR); check(trKeys.every((k) => TR[k] && TR[k].trim()), 'no empty Turkish entry (' + trKeys.length + ' texts)');
      }
      { // the first-run language window
        const p = askLanguage(); const lw = askLanguage.win; await new Promise((r) => lw.webContents.once('did-finish-load', r)); await wait(200);
        const lj = (js) => lw.webContents.executeJavaScript(js);
        check(await lj("document.querySelector('h1').textContent") === 'Choose your language', 'the language window has its title');
        check(await lj("document.querySelectorAll('#l option').length") === 3 && await lj("document.querySelector('#l').selectedOptions[0].textContent") === 'Choose your language', 'the drop-down starts on "Choose your language"');
        check(await lj("[...document.querySelectorAll('#l option')].map((o) => o.value).join()") === ',en,tr', 'English is listed before Türkçe');
        check(await lj("document.getElementById('ok').textContent") === 'OK' && !/[çğıöşü]/i.test(await lj("document.querySelector('p').textContent")), 'there is an OK button and the note under it is English only');
        check((await lj("document.querySelector('p').textContent")).includes('starts in English'), 'the note says that English is used when nothing is chosen');
        let early = false; p.then(() => { early = true; });
        await lj("(()=>{const s=document.getElementById('l');s.value='tr';s.dispatchEvent(new Event('change'))})()"); await wait(300);
        check(early === false, 'choosing in the list alone does not close the window');
        lj("document.getElementById('ok').click()").catch(() => {}); // the window closes itself, so this call is never answered
        check(await p === 'tr', 'OK after choosing Türkçe returns tr');
        const p2 = askLanguage(); const lw2 = askLanguage.win; await new Promise((r) => lw2.webContents.once('did-finish-load', r)); await wait(200);
        lw2.webContents.executeJavaScript("document.getElementById('ok').click()").catch(() => {});
        check(await p2 === 'en', 'OK with nothing chosen returns English');
        const p3 = askLanguage(); const lw3 = askLanguage.win; await new Promise((r) => lw3.webContents.once('did-finish-load', r)); lw3.close();
        check(await p3 === 'en', 'closing the window without choosing keeps English');
      }
      win.close();
    }
    console.log(bad ? 'SETTINGSTEST FAILED' : 'SETTINGSTEST ok'); await ocr.close(); app.exit(bad ? 1 : 0); return;
  }
  const bx = process.argv.indexOf('--blurtest'); // manual box test: draw a box in the real editor with real pointer events, check the pixels
  if (bx > 0) {
    const sharp = require('sharp'); const tmpb = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-blur-')); app.setPath('pictures', tmpb); app.setPath('userData', path.join(tmpb, 'ud')); const raw = fs.readFileSync(process.argv[bx + 1]); const ev = (js) => preview.webContents.executeJavaScript(js); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    let bad = 0; const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) bad++; };
    await onHotkey(raw); while (!job || !job.ready) await wait(200); await wait(600);
    const before = job.regions.length, m = await sharp(raw).metadata();
    // a noisy picture area stands for an avatar: the box must replace it, and nothing outside the box may change
    const box = { x0: 100, y0: 60, x1: 260, y1: 200 };
    const r = await ev(`kb.addBox(${JSON.stringify(box)})`);
    check(r && r.id >= 0 && job.regions.length === before + 1, 'addBox adds one region');
    const orig = await sharp(raw).removeAlpha().raw().toBuffer(), out = await sharp(job.out).removeAlpha().raw().toBuffer(); // job.out carries the watermark: compare far from the corner
    let inside = 0, n = 0, outside = 0;
    for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) { const p = (y * m.width + x) * 3; inside += Math.abs(orig[p] - out[p]) + Math.abs(orig[p + 1] - out[p + 1]) + Math.abs(orig[p + 2] - out[p + 2]); n += 3; }
    check(inside / n > 3, 'pixels inside the box changed (mean diff ' + (inside / n).toFixed(1) + ')');
    let ob = 0, on = 0; for (let y = 0; y < m.height - 80; y += 3) for (let x = 0; x < m.width; x += 3) { if (x >= box.x0 - 8 && x < box.x1 + 8 && y >= box.y0 - 8 && y < box.y1 + 8) continue; const p = (y * m.width + x) * 3; if (!regionsHit(job.regions, x, y, before)) { outside += Math.abs(orig[p] - out[p]); ob++; } on++; }
    check(outside === 0, 'pixels outside every region are untouched');
    const bad2 = await ev("kb.addBox({x0:5,y0:5,x1:6,y1:6})"); check(bad2 === null, 'a tiny box (accidental click) is refused');
    const bad3 = await ev("kb.addBox({x0:'a',y0:1,x1:50,y1:50})"); check(bad3 === null, 'garbage input is refused');
    // the real editor path: pointer events on the drawing layer with the Hide tool
    await ev("document.querySelector('.tl[data-tool=\"blur\"]').click()"); await wait(150);
    const cnt = job.regions.length; const eyes0 = await ev("document.querySelectorAll('.eye').length");
    await ev(`(()=>{ const a=document.getElementById('ann'), r=a.getBoundingClientRect(); const k=r.width/a.width; const fire=(t,x,y)=>a.dispatchEvent(new PointerEvent(t,{clientX:r.left+x*k,clientY:r.top+y*k,button:0,pointerId:1,bubbles:true})); fire('pointerdown',300,60); fire('pointermove',380,120); fire('pointermove',420,160); fire('pointerup',420,160); })()`);
    await wait(800);
    check(job.regions.length === cnt + 1, 'dragging with the Hide tool adds a region');
    check((await ev("document.querySelectorAll('.eye').length")) === eyes0 + 1, 'the box drawn in the editor gets an eye icon (it can be shown again)');
    // the automatic clipboard has every box closed; an explicit Copy keeps what the person opened; Save never does
    const id = r.id; job.revealed.add(id); const cb = await composed(new Set()); const cbRaw = await sharp(cb).removeAlpha().raw().toBuffer(); let d2 = 0; for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) { const p = (y * m.width + x) * 3; d2 += Math.abs(orig[p] - cbRaw[p]); }
    check(d2 / ((box.x1 - box.x0) * (box.y1 - box.y0)) > 1, 'the closed version keeps the manual box closed even if it is revealed in the editor');
    const readClip = async () => { const it = await clipboard.read(); const bl = await it[0].getType('image/png'); return sharp(Buffer.from(await bl.arrayBuffer())).removeAlpha().raw().toBuffer(); };
    const diffIn = (buf) => { let d = 0; for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) { const p = (y * m.width + x) * 3; d += Math.abs(orig[p] - buf[p]) + Math.abs(orig[p + 1] - buf[p + 1]) + Math.abs(orig[p + 2] - buf[p + 2]); } return d / ((box.x1 - box.x0) * (box.y1 - box.y0) * 3); };
    const rv = await ev("kb.copy()"); const cOpen = await readClip();
    check(rv.ok && rv.open >= 1 && diffIn(cOpen) < 1, 'an explicit Copy keeps the region the person opened (' + rv.open + ' open)');
    job.revealed.delete(id); await ev("kb.edit({ann:null,crop:null})"); await wait(400);
    check(diffIn(await readClip()) > 3, 'the automatic copy after an edit is closed again');
    job.revealed.add(id); await ev("kb.edit({ann:null,crop:null})"); await wait(400);
    check(diffIn(await readClip()) > 3, 'an edit never re-copies an opened region on its own');
    const sv = await ev("kb.save({project:'t',topic:''})"); const savedBuf = await sharp(sv).removeAlpha().raw().toBuffer(); check(diffIn(savedBuf) > 3, 'a saved file has the opened region closed anyway');
    console.log(bad ? 'BLURTEST FAILED' : 'BLURTEST ok'); await ocr.close(); app.exit(bad ? 1 : 0); return;
  }
  const u = process.argv.indexOf('--uitest'); // UI test: scan an image, drive the naming popup with real key events, check the saved files
  if (u > 0) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-ui-')); app.setPath('pictures', tmp); app.setPath('userData', path.join(tmp, 'ud'));
    const raw = fs.readFileSync(process.argv[u + 1]); const ev = (js) => preview.webContents.executeJavaScript(js); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const key = (k) => ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true}))`);
    let bad = 0; const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) bad++; };
    const files = () => fs.readdirSync(path.join(tmp, 'keyblur'), { recursive: true }).filter((x) => x.endsWith('.png')); // project folders: files live in keyblur/<project>/
    for (const round of ['named', 'skipped', 'named again']) {
      await onHotkey(raw); while (!job || !job.ready) await wait(200); await wait(400);
      await key('Enter'); await wait(300);
      check(await ev("getComputedStyle(document.getElementById('ask')).display") === 'flex', round + ': popup opens on Enter');
      if (round === 'skipped') { await key('Escape'); } else {
        if (round === 'named again') check(await ev("document.getElementById('proj').value") === 'My Project', 'last project is prefilled');
        await ev("document.getElementById('proj').value='My Project';document.getElementById('topic').value='login: bug?'"); await key('Enter'); }
      await wait(600);
    }
    const f = files().sort(); console.log(f);
    check(f.length === 3, '3 files saved'); check(f.every((x) => x.startsWith('My Project')), 'all three are inside the folder "My Project" (a skipped popup keeps the last project)'); check(!f.some((x) => x.includes('(')), 'no (2) style names'); const base = f.map((x) => path.basename(x)); check(base.filter((x) => /^\d{4}-\d\d-\d\d \d\d-\d\d(-\d\d(-\d{3})?)?\.png$/.test(x)).length === 1, 'skipped one has timestamp only');
    check(f.filter((x) => / My Project login bug\.png$/.test(x)).length === 2, 'named files: "<stamp> My Project login bug.png" (illegal chars removed)');
    check(JSON.parse(fs.readFileSync(path.join(tmp, 'ud', 'settings.json'), 'utf8')).recent[0] === 'My Project', 'project remembered');
    check(fs.statSync(path.join(tmp, 'keyblur', f[0])).size > 1000, 'file is a real image');
    console.log(bad ? 'UITEST FAILED' : 'UITEST ok'); await ocr.close(); app.exit(bad ? 1 : 0); return;
  }
  const et = process.argv.indexOf('--edittest'); // editor test: draw / erase / undo / crop through real pointer events, check the clipboard + that blur is never uncovered
  if (et > 0) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-edit-')); app.setPath('pictures', tmp); app.setPath('userData', path.join(tmp, 'ud'));
    const raw = fs.readFileSync(process.argv[et + 1]); const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const sharp = require('sharp');
    const ev = (js) => preview.webContents.executeJavaScript(js); let bad = 0; const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) bad++; };
    await onHotkey(raw); while (!job || !job.ready) await wait(200); await wait(600);
    const same = async (a, b) => { const A = await sharp(a).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), B = await sharp(b).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return A.info.width === B.info.width && A.info.height === B.info.height && A.data.equals(B.data); };
    const regionHidden = async (buf) => { const rg = job.regions[0]; const mt = await sharp(raw).metadata(); const left = Math.max(0, Math.round(rg.x0)), top = Math.max(0, Math.round(rg.y0)); const box = { left, top, width: Math.max(2, Math.min(mt.width - left, Math.round(rg.x1 - rg.x0))), height: Math.max(2, Math.min(mt.height - top, Math.round(rg.y1 - rg.y0))) }; console.log('  region box', JSON.stringify(box), 'clip', JSON.stringify((({ width, height }) => ({ width, height }))(await sharp(buf).metadata())), 'raw', mt.width, mt.height); const A = await sharp(buf).extract(box).removeAlpha().raw().toBuffer(), B = await sharp(raw).extract(box).removeAlpha().raw().toBuffer(); let d = 0; for (let i = 0; i < A.length; i++) d += Math.abs(A[i] - B[i]); return d / A.length > 8; };
    const clipBuf = async () => { const it = await clipboard.read(); const bl = await it[0].getType('image/png'); return Buffer.from(await bl.arrayBuffer()); };
    const ptr = (type, x, y) => ev(`document.getElementById('ann').dispatchEvent(new PointerEvent('${type}',{clientX:${x},clientY:${y},button:0,pointerId:7,bubbles:true}))`);
    const rect = await ev("JSON.stringify(document.getElementById('ann').getBoundingClientRect())").then(JSON.parse);
    const g = job.regions[0]; const k = rect.width / (await sharp(raw).metadata()).width;
    const gx = rect.left + ((g.x0 + g.x1) / 2) * k, gy = rect.top + ((g.y0 + g.y1) / 2) * k;
    check(job.regions.length > 0, 'has regions: ' + job.regions.length);
    await ev("document.querySelector('[data-tool=pen]').click()");
    await ptr('pointerdown', gx - 30, gy); await ptr('pointermove', gx, gy + 2); await ptr('pointermove', gx + 30, gy); await ptr('pointerup', gx + 30, gy); await wait(600);
    check(!!job.edit.ann, 'pen stroke reached the main process');
    const c1 = await clipBuf(); check(!c1.equals(job.out), 'clipboard now has the drawing');
    check((await sharp(c1).metadata()).width === (await sharp(job.out).metadata()).width, 'drawing layer has the same size as the picture');
    await ev("document.querySelector('[data-tool=eraser]').click()");
    await ptr('pointerdown', gx, gy + 1); await ptr('pointerup', gx, gy + 1); await wait(600);
    check(job.edit.ann === null, 'eraser removed the stroke');
    const c2 = await clipBuf(); check(await regionHidden(c2) && (await sharp(c2).metadata()).width === (await sharp(job.out).metadata()).width, 'after erasing, the secret region is still blurred in the clipboard (eraser never uncovers it)');
    await ev("document.getElementById('b-undo').click()"); await wait(600);
    check(!!job.edit.ann, 'undo brings the stroke back');
    await ev("document.getElementById('b-redo').click()"); await wait(600);
    check(job.edit.ann === null, 'redo erases it again');
    await ev("document.querySelector('[data-tool=crop]').click()");
    await ptr('pointerdown', rect.left + 10, rect.top + 10); await ptr('pointermove', rect.left + 210, rect.top + 110); await ptr('pointerup', rect.left + 210, rect.top + 110); await wait(200);
    await ev("document.getElementById('cropok').click()"); await wait(600);
    const mm = await sharp(await clipBuf()).metadata(); check(!!job.edit.crop && mm.width < (await sharp(job.out).metadata()).width && mm.width > 50, 'crop shrinks the clipboard picture: ' + mm.width + 'x' + mm.height);
    await ev("document.getElementById('cropreset').click()"); await wait(600); { const c3 = await clipBuf(); check((await sharp(c3).metadata()).width === (await sharp(job.out).metadata()).width && await regionHidden(c3), 'reset crop = full size again, region still blurred'); };
    { // the watermark must survive scribbles over it and a crop that would cut it off
      const mt = await sharp(raw).metadata(); const pl = await pillFor(mt.width, mt.height);
      if (!pl) { console.log('  (picture too small for a watermark, skipped)'); } else {
        await ev("document.querySelector('[data-tool=pen]').click()"); await ev("(()=>{const z=document.getElementById('size'); z.value=24; z.dispatchEvent(new Event('input'));})()");
        for (let yy = pl.top - 4; yy <= pl.top + pl.h + 4; yy += 12) { await ptr('pointerdown', rect.left + (pl.left - 20) * k, rect.top + yy * k); await ptr('pointermove', rect.left + (pl.left + pl.w / 2) * k, rect.top + yy * k); await ptr('pointermove', rect.left + (pl.left + pl.w + 8) * k, rect.top + yy * k); await ptr('pointerup', rect.left + (pl.left + pl.w + 8) * k, rect.top + yy * k); }
        await wait(700);
        const cb = await clipBuf(); const cm = await sharp(cb).metadata();
        const px = await sharp(cb).extract({ left: pl.left, top: pl.top, width: pl.w, height: pl.h }).removeAlpha().raw().toBuffer(); let white = 0; for (let i = 0; i < px.length; i += 3) if (px[i] > 235 && px[i + 1] > 235 && px[i + 2] > 235) white++;
        check(cm.width === mt.width && white > 25, 'watermark text is still on top after scribbling a thick stroke over it (' + white + ' white px)');
        await ev("document.getElementById('b-undo').click()"); await wait(300);
      }
    }
    if (process.env.KB_SHOT) { await ev("document.querySelector('[data-tool=pen]').click()"); await ptr('pointerdown', gx - 80, gy - 40); await ptr('pointermove', gx + 60, gy - 20); await ptr('pointerup', gx + 60, gy - 20); await wait(300);
      await ev("document.querySelector('[data-tool=hl]').click()"); for (let r = 0; r < 2; r++) { const yy = gy + 40 + r * 26; await ptr('pointerdown', gx - 90, yy); await ptr('pointermove', gx - 20, yy + 3); await ptr('pointermove', gx + 90, yy - 2); await ptr('pointerup', gx + 90, yy - 2); }
      await ev("document.querySelector('[data-tool=hl]').click()"); await ev("document.querySelectorAll('.sw')[4].click()"); await wait(300); await ev("document.querySelector('[data-tool=hl]').click()"); await ptr('pointerdown', gx - 60, gy + 100); await ptr('pointermove', gx - 55, gy + 150); await ptr('pointerup', gx - 55, gy + 150); await wait(500); const img = await preview.webContents.capturePage(); fs.writeFileSync(process.env.KB_SHOT, img.toPNG()); }
    console.log(bad ? 'EDITTEST FAILED' : 'EDITTEST ok'); await ocr.close(); app.exit(bad ? 1 : 0); return;
  }
  const bt = process.argv.indexOf('--bartest'); // capture bar + window picker test
  if (bt > 0) {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const raw = fs.readFileSync(process.argv[bt + 1]); let bad = 0; const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
    flowShots = { full: raw }; showBar(); await wait(2500);
    check(bar && !bar.isDestroyed() && bar.isVisible(), 'bar window is visible');
    if (process.env.KB_SHOT && bar) { fs.writeFileSync(process.env.KB_SHOT, (await bar.webContents.capturePage()).toPNG()); await bar.webContents.executeJavaScript("document.getElementById('mode').click()"); await wait(700); fs.writeFileSync(process.env.KB_SHOT + '.menu.png', (await bar.webContents.capturePage()).toPNG()); await bar.webContents.executeJavaScript("document.onclick()"); await wait(300); }
    ipcMain.emit('bar-act', {}, 'cancel'); await wait(800); check(!bar && !job, 'cancel closes the bar and captures nothing');
    // window mode: three fake windows, front to back: terminal on top of chrome on top of notepad (physical px)
    // front to back. Terminal sticks out to the right/bottom of Chrome; Notepad is behind both and does not touch Photos
    testWins = [{ x: 400, y: 100, w: 300, h: 150, title: 'Terminal' }, { x: 20, y: 20, w: 500, h: 200, title: 'Chrome' }, { x: 10, y: 10, w: 100, h: 60, title: 'Notepad' }, { x: 800, y: 20, w: 50, h: 50, title: 'Far window' }];
    flowShots = { full: raw }; cleanShot = raw; showBar(); await wait(1500);
    ipcMain.emit('bar-act', {}, 'window'); await wait(2500);
    check(winPickWin && !winPickWin.isDestroyed() && winPickWin.isVisible(), 'window picker overlay is open, bar stays'); check(bar && !bar.isDestroyed(), 'bar still there in window mode');
    if (process.env.KB_SHOT && winPickWin) fs.writeFileSync(process.env.KB_SHOT + '.pick.png', (await winPickWin.webContents.capturePage()).toPNG());
    ipcMain.emit('winpick', {}, 1); await wait(4500); // click "Chrome"
    const meta = job && job.raw ? await sharp(job.raw).metadata() : {};
    check(meta.width === 680 && meta.height === 230, 'clicking Chrome captured Chrome plus the whole Terminal in front of it that sticks out (680x230), got ' + meta.width + 'x' + meta.height);
    check(!winPickWin && !bar, 'picker and bar closed after the pick');
    // the chosen mode is remembered: Window was picked above, so the next capture starts in Window mode
    check(cfgGet().mode === 'window', 'Window mode was saved as the remembered mode');
    job = null; await startSelect(); await wait(2500);
    check(winPickWin && !winPickWin.isDestroyed() && barMode === 'window', 'next capture starts in Window mode (picker open, bar shows Window)');
    ipcMain.emit('bar-act', {}, 'rect'); await wait(1500);
    check(cfgGet().mode === 'rect' && !winPickWin, 'switching back to Rectangle is remembered too (picker closed)');
    ipcMain.emit('bar-act', {}, 'cancel'); await wait(800); check(!bar, 'cancel closes the bar');
    job = null; testWins = null; flowShots = { full: raw }; cleanShot = raw; showBar(); await wait(1500);
    ipcMain.emit('bar-act', {}, 'full'); await wait(2500);
    check(!job && winPickWin && !winPickWin.isDestroyed() && barMode === 'full' && cfgGet().mode === 'full', 'Full screen does NOT capture at once: it waits for one click and is remembered');
    if (process.env.KB_SHOT && winPickWin) fs.writeFileSync(process.env.KB_SHOT + '.full.png', (await winPickWin.webContents.capturePage()).toPNG());
    ipcMain.emit('winpick', {}, 0); await wait(4000); check(job && job.raw && job.raw.length === raw.length, 'the click captured the whole screen into the scan');
    job = null; await startSelect(); await wait(2500);
    check(winPickWin && !winPickWin.isDestroyed() && barMode === 'full', 'next capture starts in Full screen mode (waits for a click)');
    ipcMain.emit('bar-act', {}, 'rect'); await wait(1500); ipcMain.emit('bar-act', {}, 'cancel'); await wait(800);
    check(cfgGet().mode === 'rect', 'back to Rectangle (left as default after the test)');
    { // pressing the hotkey several times in a row must open ONE selection, not pile up screenshots and overlays
      saveMode('window'); testWins = [{ x: 0, y: 0, w: 300, h: 200, title: 'A' }]; job = null;
      let opened = 0; const origLog = console.log; console.log = (...a) => { if (a[0] === 'keyblur: opening selector') opened++; origLog(...a); };
      await Promise.all([startSelect(), startSelect(), startSelect()]); console.log = origLog;
      check(opened === 1, 'three presses in a row open one selection, got ' + opened);
      ipcMain.emit('bar-act', {}, 'cancel'); await wait(800); saveMode('rect'); testWins = null;
      check(!flowShots && cfgGet().mode === 'rect', 'after cancelling, the next press is accepted again and the mode is back to Rectangle');
    }
    console.log(bad ? 'BARTEST FAILED' : 'BARTEST ok'); await ocr.close(); app.exit(bad ? 1 : 0); return;
  }
  const st = process.argv.indexOf('--selecttest'); // selector test: fake the library's OK and SAVE events with a real image, check nothing raw leaks
  if (st > 0) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-sel-')); app.setPath('pictures', tmp);
    const raw = fs.readFileSync(process.argv[st + 1]); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    let bad = 0; const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) bad++; };
    const sel = getSelector(); check(!!sel, 'selector created');
    const sharp = require('sharp'); const m = await sharp(raw).metadata();
    const clean = await scan(raw); check(clean.regions.length > 0, 'clean scan finds secrets: ' + clean.regions.length);
    // "drawing": paint an opaque box over the first secret, like a person scribbling on it before pressing OK
    const g = clean.regions[0]; const box = await sharp({ create: { width: Math.max(2, Math.round(g.x1 - g.x0)), height: Math.max(2, Math.round(g.y1 - g.y0)), channels: 3, background: '#ffffff' } }).png().toBuffer();
    const drawn = await sharp(raw).composite([{ input: box, left: Math.round(g.x0), top: Math.round(g.y0) }]).png().toBuffer();
    const drawnScan = await scan(drawn); console.log('regions on DRAWN image alone:', drawnScan.regions.length, '(clean:', clean.regions.length + ')');
    cleanShot = raw; const data = { display: { width: m.width, height: m.height }, bounds: { x: 0, y: 0, width: m.width, height: m.height } };
    const ab = drawn.buffer.slice(drawn.byteOffset, drawn.byteOffset + drawn.byteLength);
    const fakeSave = fs.readdirSync(tmp).length;
    sel.emit('ok', { preventDefault() {} }, new Uint8Array(drawn), data); // the patched preload sends a Uint8Array, not a Buffer
    await wait(500); while (!job || !job.ready) await wait(200);
    check(job.regions.length === clean.regions.length, 'regions come from the CLEAN image (' + job.regions.length + ')');
    check(Buffer.from(job.raw).length > 1000 && !Buffer.from(job.raw).equals(raw), 'base image is the drawn one');
    const items = await clipboard.read(); const blob = items.length ? await items[0].getType('image/png').catch(() => null) : null;
    const clipBuf = blob ? Buffer.from(await blob.arrayBuffer()) : null;
    check(!!clipBuf && clipBuf.length > 1000, 'clipboard has an image'); check(!clipBuf.equals(drawn) && !clipBuf.equals(raw), 'clipboard image is neither the raw nor the drawn selection');
    // the same through the real IPC channel the library listens to (library must not write a raw file / raw clipboard)
    cleanShot = raw; ipcMain.emit('SCREENSHOTS:save', {}, ab, data); await wait(1500); while (!job || !job.ready) await wait(200);
    check(fs.readdirSync(tmp).length === fakeSave, 'Save button wrote no raw file to disk');
    console.log(bad ? 'SELECTTEST FAILED' : 'SELECTTEST ok'); await ocr.close(); app.exit(bad ? 1 : 0); return;
  }
  if (i > 0) {
    const t = Date.now();
    const r = await scan(fs.readFileSync(process.argv[i + 1]));
    fs.writeFileSync(process.argv[i + 2], r.out);
    console.log(`SELFTEST ok regions=${r.regions.length} ms=${Date.now() - t} electron=${process.versions.electron}`);
    await ocr.close(); app.quit(); return;
  }
  const ok = globalShortcut.register('CommandOrControl+Shift+K', startFlow); // the one capture key (PrintScreen is left to Windows, so nobody has to change a Windows setting)
  if (!ok) new Notification({ title: 'keyblur', body: L('Ctrl+Shift+K is already used by another app, so keyblur cannot start from the keyboard. Use the tray icon (Capture now) instead.') }).show();
  globalShortcut.register('CommandOrControl+Shift+F', safe); // old behaviour: whole screen at once, no selection
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'icon-32.png')));
  tray.setToolTip('keyblur');
  buildTray();
  console.log('keyblur ready. Ctrl+Shift+K registered:', ok);
});
app.on('window-all-closed', (e) => e.preventDefault()); // live in the tray
app.on('will-quit', () => globalShortcut.unregisterAll());
