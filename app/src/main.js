'use strict';
// keyblur main process: global hotkey -> capture the screen -> scan locally -> auto-copy the REDACTED image.
// The raw screenshot is never written to disk or to the clipboard. All work is local, nothing uses the network.
const { app, BrowserWindow, globalShortcut, desktopCapturer, screen, clipboard, ClipboardItem, nativeImage, ipcMain, Tray, Menu, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { createOcr } = require('./ocr');
const { detectFromLines } = require('./detect');
const { redact: redactRaw, mergeBoxes } = require('./redact');
const { watermark } = require('./watermark');
const redact = async (...a) => watermark(await redactRaw(...a));

const PLACEHOLDER = 'keyblur: scanning… (the image is not ready yet)';
let ocr = null, tray = null, preview = null;
let job = null; // { raw: Buffer, regions, revealed:Set, out:Buffer }

const outDir = () => { const d = path.join(app.getPath('pictures'), 'keyblur'); fs.mkdirSync(d, { recursive: true }); return d; };
const stamp = () => { const n = new Date(), p = (x) => String(x).padStart(2, '0'); return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())} ${p(n.getHours())}-${p(n.getMinutes())}-${p(n.getSeconds())}`; };

async function captureScreen() {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const size = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
  const srcs = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
  const src = srcs.find((s) => String(s.display_id) === String(d.id)) || srcs[0];
  return src.thumbnail.toPNG();
}

// Scan a raw PNG buffer; resolves with {regions, out}. Used by the hotkey and by the self-test.
async function scan(raw) {
  const lines = await ocr.ocr(raw);
  const regions = mergeBoxes(detectFromLines(lines));
  if (process.env.KEYBLUR_DUMP) { // debug only: what OCR read and which regions were chosen (contains the screen TEXT - use fake secrets)
    try { fs.writeFileSync(path.join(os.homedir(), 'keyblur-dump.json'), JSON.stringify({ lines, regions }, null, 1)); } catch (e) { console.error(e); }
  }
  const revealed = new Set();
  const out = await redact(raw, regions, revealed);
  return { regions, revealed, out };
}

function showPreview() {
  if (preview && !preview.isDestroyed()) { preview.focus(); return; }
  preview = new BrowserWindow({ width: 1100, height: 720, title: 'keyblur', webPreferences: { preload: path.join(__dirname, 'ui', 'preload.js'), contextIsolation: true, sandbox: false } });
  preview.setMenuBarVisibility(false);
  preview.loadFile(path.join(__dirname, 'ui', 'preview.html'));
  preview.on('closed', () => { preview = null; });
}

const safe = () => onHotkey().catch((e) => { console.error("keyblur HATA:", e); try { clipboard.writeText(""); } catch {} });
async function onHotkey() {
  if (preview && !preview.isDestroyed()) preview.hide(); // never capture our own window
  await new Promise((r) => setTimeout(r, 150));
  let raw;
  try { raw = await captureScreen(); } catch (e) { new Notification({ title: 'keyblur', body: 'Could not capture the screen: ' + e.message }).show(); return; }
  if (process.env.KEYBLUR_RAW_DIR) { // TEST MODE ONLY: keep the raw capture so the detector can be evaluated offline (use FAKE secrets only)
    try { fs.mkdirSync(process.env.KEYBLUR_RAW_DIR, { recursive: true }); fs.writeFileSync(path.join(process.env.KEYBLUR_RAW_DIR, 'raw-' + stamp() + '.png'), raw); } catch (e) { console.error(e); }
  }
  clipboard.writeText(PLACEHOLDER); // a paste before the scan ends gives this text, never the raw screenshot
  job = { raw, regions: [], revealed: new Set(), out: null, ready: false };
  showPreview();
  preview.show();
  const send = (ch, ...a) => { if (preview && !preview.isDestroyed()) preview.webContents.send(ch, ...a); };
  preview.webContents.once('did-finish-load', () => send('scanning'));
  send('scanning');
  const t0 = Date.now();
  const r = await scan(raw);
  job = { raw, regions: r.regions, revealed: r.revealed, out: r.out, ready: true };
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([r.out], { type: 'image/png' }) })]); // clipboard: ALWAYS all regions closed, whatever is toggled later (Electron 45: write() takes ClipboardItem[])
  new Notification({ title: 'keyblur', body: `✓ Ready (${((Date.now() - t0) / 1000).toFixed(1)} s) – the clipboard has the fully redacted image` }).show();
  send('ready', { image: 'data:image/png;base64,' + r.out.toString('base64'), regions: r.regions.map(({ id, x0, y0, x1, y1 }) => ({ id, x0, y0, x1, y1 })) });
}

ipcMain.handle('toggle', async (_e, id) => {
  if (!job || !job.ready) return null;
  job.revealed.has(id) ? job.revealed.delete(id) : job.revealed.add(id);
  job.out = await redact(job.raw, job.regions, job.revealed);
  // the clipboard is NOT touched here: it always holds the fully redacted image (copy = for pasting into chats/AI)
  return 'data:image/png;base64,' + job.out.toString('base64');
});
ipcMain.handle('save', async () => {
  if (!job || !job.ready) return null;
  const f = path.join(outDir(), stamp() + '.png');
  fs.writeFileSync(f, job.out); // the saved FILE shows regions as toggled (opened ones stay readable), the clipboard never does
  return f;
});
ipcMain.on('close', () => { if (preview && !preview.isDestroyed()) preview.close(); job = null; });

app.whenReady().then(async () => {
  // Self-test without a screen: node_modules/.bin/electron . --selftest <image.png> <out.png>
  const i = process.argv.indexOf('--selftest');
  console.log('app ready'); ocr = await createOcr(); console.log('ocr created');
  if (i > 0) {
    const t = Date.now();
    const r = await scan(fs.readFileSync(process.argv[i + 1]));
    fs.writeFileSync(process.argv[i + 2], r.out);
    console.log(`SELFTEST ok regions=${r.regions.length} ms=${Date.now() - t} electron=${process.versions.electron}`);
    await ocr.close(); app.quit(); return;
  }
  const ok = globalShortcut.register('PrintScreen', safe);
  globalShortcut.register('CommandOrControl+Shift+K', safe); // backup if Windows keeps PrintScreen for Snipping Tool
  tray = new Tray(nativeImage.createEmpty());
  tray.setToolTip('keyblur');
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Capture now (PrintScreen / Ctrl+Shift+K)', click: safe }, { label: 'Quit', click: () => app.quit() }]));
  console.log('keyblur ready. PrintScreen registered:', ok);
});
app.on('window-all-closed', (e) => e.preventDefault()); // live in the tray
app.on('will-quit', () => globalShortcut.unregisterAll());
