'use strict';
// keyblur detector: OCR words -> secret boxes. Port of bench/bench.py (Python prototype).
// Local only: nothing here touches the network.

const COL_GAP = 3.0;
const PAD_X = 0.9;
const PAD_L_LABEL = 0.2; // pad on the label side of a NAME=value secret // pad on the label side of a NAME=value secret // same as PAD_L: the "NAME=" label-side rule is switched off (kept as a knob)
const PAD_L = 0.45; // smaller on the left so a "NAME=" label stays readable
const PAD_Y = 0.45;

function shannon(s) {
  const c = new Map();
  for (const ch of s) c.set(ch, (c.get(ch) || 0) + 1);
  let h = 0;
  for (const n of c.values()) { const p = n / s.length; h -= p * Math.log2(p); }
  return h;
}

function luhnOk(digits) {
  let total = 0, alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (alt) { d *= 2; if (d > 9) d -= 9; }
    total += d; alt = !alt;
  }
  return total % 10 === 0;
}

// [name, regex source, flags, group index of the secret part]
const PATTERNS = [
  ['anthropic_key', 'sk-ant-[A-Za-z0-9_\\-]{20,}', '', 0],
  ['openai_key', 'sk-[A-Za-z0-9_\\-\\]\\[| ]{20,}', '', 0],
  ['github_token', 'gh[pousr]_[A-Za-z0-9/|!]{30,}', '', 0],
  ['aws_access_key_id', 'AKIA[0-9A-Z]{16}', '', 0],
  ['google_key', 'A[Il1]za[0-9A-Za-z_\\- ]{30,}', '', 0],
  ['slack_token', 'xox[baprs]-\\s*\\d{8,}[0-9A-Za-z\\- ]*', '', 0],
  ['slack_tail', '\\d{9,}\\s*-\\s*[A-Za-z0-9]{20,}', '', 0],
  ['stripe_key', 'sk[_\\s]+(?:test|live)[_\\s]+[0-9a-zA-Z]{16,}', '', 0],
  ['jwt', 'eyJ[A-Za-z0-9_\\-]{5,}\\.[A-Za-z0-9_\\-]{5,}\\.[A-Za-z0-9_\\-]{5,}', '', 0],
  ['bearer', '[Bb]earer\\s+([A-Za-z0-9._\\-]{20,})', '', 1],
  ['private_key', '-----BEGIN [A-Z ]*PRIVATE KEY-----', '', 0],
  ['db_password', ':\\s*/\\s*/\\s*[^:/\\s]+:\\s*(\\S{4,})\\s*@(?=[A-Za-z0-9.\\-]+)', '', 1],
  // a shared-conversation link opens for ANYONE who has the address, so the id is a secret (normal chat addresses are not)
  ['chat_share_link', '(?:claude\\.ai|chatgpt\\.com|chat\\.openai\\.com|grok\\.com|gemini\\.google\\.com|perplexity\\.ai)/(?:share|s)/([A-Za-z0-9_\\-]{8,})', 'i', 1],
  ['url_token', '[?&](?:token|access_token|api_key|key|secret|code)=([A-Za-z0-9._\\-]{8,})', '', 1],
  // "my secrets are A1b2c3 and Z9y8x7": every following token that has a digit/symbol (joined by , ; & and/ve/ile) is a secret
  ['said_secret', '(?:secrets?|passwords?|keys?|tokens?|credentials?|api\\s*keys?|[sş]ifre(?:ler)?(?:im)?)\\s*(?:is|are|was|were|=|:)\\s*["\']?((?=[^\\s"\',;]*[\\d!@#$%^&*])[^\\s"\',;]{4,}(?:(?:\\s*[,;&]\\s*|\\s+(?:and|ve|ile|&)\\s+|\\s+)(?=[^\\s"\',;]*[\\d!@#$%^&*])[^\\s"\',;]{4,}){0,6})', 'i', 1],
  ['said_password', '(?:password|passwd|passcode|pwd)\\s*(?:is|was)\\s*[:=]?\\s*["\']?((?=[^\\s"\',;]*[\\d!@#$%^&*])[^\\s"\',;]{3,}(?:\\s+(?=\\S*[\\d!@#$%^&*|])[^\\s"\',;]+){0,2}|[^\\s"\',;]{6,})', 'i', 1],
  // Turkish: "Şifrem Zq8!..." / "parola: ..." (value must contain a digit or symbol, to skip normal words)
  ['tr_password', '(?<![A-Za-z0-9_])[sSşŞ]ifre(?:m|miz|si)?\\s*(?:[:=]|is|:)?\\s*["\']?((?=[^\\s"\',;]*[\\d!@#$%^&*])[^\\s"\',;]{6,})', 'i', 1],
  ['tr_password2', '(?<![A-Za-z0-9_])parola(?:m|miz|si)?\\s*(?:[:=])?\\s*["\']?((?=[^\\s"\',;]*[\\d!@#$%^&*])[^\\s"\',;]{6,})', 'i', 1],
  // value runs to end of line and may contain spaces: OCR often inserts fake spaces inside keys
  ['db_password_eol', '://[^\\s:/@]+:([^\\s@]{6,})@?$', '', 1],
  ['kv_secret', '(?:password|passwd|pass|secret|token|api[_-]?key|\\bkey)\\s*[:=]\\s*["\']?([^\\s"\'].{5,})$', 'i', 1],
].map(([n, src, fl, g]) => [n, new RegExp(src, 'gd' + fl), g]);

const CARD_RE = /(?<![\d])(?:\d[ \-]?){13,19}(?![\d])/g;
const B64_HEAD4 = ['iVBO', '/9j/', 'R0lG', 'UklG', 'JVBE', 'PHN2'];
const UUIDISH_RE = /^[0-9A-Za-z]{7,9}-[0-9A-Za-z]{3,5}-[0-9A-Za-z]{3,5}-[0-9A-Za-z]{3,5}-[0-9A-Za-z]{11,13}$/;
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const HEX40_RE = /^[0-9a-fA-F]{40}$/;
const ENTROPY_TOKEN_RE = /[A-Za-z0-9+/=_\-]{20,}/g;
const HEXISH = new Set('0123456789abcdefABCDEF' + 'lIOo');

const norm = (s) => s.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l').replace(/i/g, 'l').replace(/\|/g, 'l');
const HEAD4_N = B64_HEAD4.map(norm);
const hasImageHead = (s) => HEAD4_N.includes(norm(s.slice(0, 4)));
function looksLikeGitSha(tok) {
  if (tok.length < 38 || tok.length > 42) return false;
  let n = 0; for (const c of tok) if (HEXISH.has(c)) n++;
  return n / tok.length >= 0.9;
}

// "github.com/oomer583/keyblur" is a repository address, not a secret: inside a URL (no user:pass@), every slash-separated
// piece of 8+ characters is word-like (low entropy). Random tokens in paths (Slack webhooks, signed URLs) have high-entropy pieces and stay hidden.
const CHAT_URL_RE = /^(?:[A-Za-z][A-Za-z0-9+.\-]*:\/\/)?(?:www\.)?(?:claude\.ai|chatgpt\.com|chat\.openai\.com|gemini\.google\.com|grok\.com|perplexity\.ai|copilot\.microsoft\.com|chat\.deepseek\.com|chat\.mistral\.ai)\/[^\s?#]*$/i;
function isPlainUrlPath(line, idx, tok, hostRulesOnly) {
  if (!tok.includes('/')) return false;
  // conversation address in an AI chat app, even when OCR split it from its host or garbled the host: ".../chat/<uuid>", ".../c/<uuid>", ".../app/<hex id>"
  const cp = /(?:^|\/)(?:chat|c|app|project|g|thread)\/([^\/\s]+)$/.exec(tok);
  if (cp && !/\/(?:share|s)\//i.test(line.slice(Math.max(0, idx - 40), idx + tok.length)) &&
      (UUID_RE.test(cp[1]) || UUIDISH_RE.test(cp[1]) || /^[0-9a-fA-F]{16,32}$/.test(cp[1]))) return true;
  const run = (line.slice(0, idx).match(/\S*$/) || [''])[0] + tok;
  if (!/^[A-Za-z][A-Za-z0-9+.\-]*:\/\/[^@\s]*$/.test(run) && !/^[\w.\-]+\.[a-z]{2,}\//i.test(run)) return false;
  // address of a conversation in an AI chat app (claude.ai/chat/<id>, chatgpt.com/c/<id>, gemini.google.com/app/<id>, ...): it only opens for the signed-in owner,
  // so it is not a secret. "share" links open for anyone who has the address, so those stay hidden.
  if (CHAT_URL_RE.test(run) && !/\/(?:share|s)\//i.test(run)) return true;
  // owner and repository names on code hosts are public names, not secrets, however random they look (secrets there are keys like ghp_..., caught by their own rules).
  // gist.github.com is NOT included: a "secret gist" is protected only by its address.
  if (/^(?:[A-Za-z][A-Za-z0-9+.\-]*:\/\/)?(?:www\.)?(?:github\.com|gitlab\.com|bitbucket\.org|huggingface\.co)\/[^\s?#]*$/i.test(run)) return true;
  if (hostRulesOnly) return false;
  return tok.split(/[\/\-._]/).every((seg) => seg.length < 8 || shannon(seg) < 3.1 || /^[A-Za-z]+$/.test(seg) || isNameLike(seg));
}

// A user name such as "FakeInteraction4417" or "BlueRiver2093": letters (a long lowercase run, few capitals) and then at most a few digits.
// A random key has digits spread through it, so it never fits this shape.
function isNameLike(seg) {
  const m = /^([A-Za-z]+)(\d{0,6})$/.exec(seg);
  if (!m) return false;
  const letters = m[1], caps = (letters.match(/[A-Z]/g) || []).length;
  let run = 0, longest = 0;
  for (const ch of letters) { if (/[a-z]/.test(ch)) { run++; if (run > longest) longest = run; } else run = 0; }
  return longest >= 5 && caps <= 4 && caps <= 0.25 * letters.length;
}


// Code names written without spaces ("Win32_ComputerSystem).TotalPhysicalMemory/1GB", "NumberOfLogicalProcessors") are not secrets: they split at the capitals
// (and at . _ / - ) into pieces that all look like real words. A random key splits into one- and two-letter scraps, so it never passes.
function looksLikeCodeName(tok) {
  const parts = [];
  for (const seg of tok.split(/[^A-Za-z0-9]+/)) for (const m of seg.matchAll(/[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+/g)) parts.push(m[0]);
  const letters = parts.filter((p) => /^[A-Za-z]+$/.test(p));
  if (letters.length < 2 || /\d{4,}/.test(tok)) return false;
  const wordish = (p) => { const v = (p.match(/[aeiouyAEIOUY]/g) || []).length; return p.length >= 3 && v >= 1 && v / p.length >= 0.2 && v / p.length <= 0.75 && !/[^aeiouyAEIOUY]{5,}/.test(p); };
  const long = letters.filter((p) => p.length >= 3), scraps = letters.length - long.length;
  if (long.length < 3 || tok.length < 18 || scraps > 0.25 * letters.length) return false; // three real-looking words and a long run: a short random key must never pass by luck
  return long.every(wordish) && (tok.match(/\d/g) || []).length <= 3;
}

// A file name ("Screenshot_2026-12-23_at_3.14.15_PM.png", "IMG_..._final.pdf") is not a secret: nobody hides a key behind a known file extension, and a date in a name is not random.
// The entropy token stops at the dots, so look at the whole space-separated word around it.
const FILE_EXT_RE = /\.(?:png|jpe?g|gif|webp|bmp|svg|heic|pdf|txt|md|docx?|xlsx?|pptx?|csv|zip|rar|7z|mp[34]|mov|mkv|avi|wav|html?|css|jsx?|tsx?|py|java|cs|cpp|rs|go|log)$/i;
function isFileNameWord(line, tokStart, tokEnd) {
  const before = (line.slice(0, tokStart).match(/\S*$/) || [''])[0], after = (line.slice(tokEnd).match(/^\S*/) || [''])[0];
  const word = (before + line.slice(tokStart, tokEnd) + after).replace(/["'\u201c\u201d\u2018\u2019\u00bb)\],;:.!?]+$/, '');
  return FILE_EXT_RE.test(word) || /\d{4}-\d{2}-\d{2}/.test(line.slice(tokStart, tokEnd));
}

function entropyCandidates(line) {
  const out = [];
  for (const m of line.matchAll(ENTROPY_TOKEN_RE)) {
    let tok = m[0], off = 0;
    const lab = /^[A-Za-z_][A-Za-z0-9_]*[=:]+/.exec(tok); // keep "NAME=" visible, cover only the value
    if (lab && tok.length - lab[0].length >= 20) { off = lab[0].length; tok = tok.slice(off); }
    // an address on a private host can carry its secret as a UUID / long hex path piece ("https://my-box.ngrok-free.app/mcp/<uuid>"): hide that piece.
    // Chat-app conversation links and code-host repo names are recognised by isPlainUrlPath and stay visible.
    if (tok.includes('/') && /:\/\/|[\w-]+\.[a-z]{2,}\//i.test(line) && !isPlainUrlPath(line, m.index + off, tok, true)) {
      let pos = 0, found = false;
      for (const seg of tok.split('/')) {
        if (UUID_RE.test(seg) || /^[0-9a-fA-F]{32,}$/.test(seg)) { out.push(['entropy', m.index + off + pos, m.index + off + pos + seg.length]); found = true; }
        pos += seg.length + 1;
      }
      if (found) continue;
    }
    if (UUID_RE.test(tok) || UUIDISH_RE.test(tok) || HEX40_RE.test(tok) || looksLikeGitSha(tok)) continue;
    if (hasImageHead(tok) || tok.startsWith('sha512-') || tok.startsWith('sha256-') || tok.startsWith('sha1-')) continue;
    if (/^[a-z_\-]+$/.test(tok)) continue;
    if (!(/[A-Za-z]/.test(tok) && /\d/.test(tok))) continue;
    if (shannon(tok) < 3.6) continue;
    if (isFileNameWord(line, m.index + off, m.index + off + tok.length)) continue;
    if (looksLikeCodeName(tok)) continue;
    // Two ordinary words glued by OCR ("Loglar1yapistirirken": the "ı" read as "1", the space too small to see) look like a token.
    // A random key has many digits or many capitals; one digit and at most one capital is prose, not a key.
    { const digits = (tok.match(/\d/g) || []).length, caps = (tok.match(/[A-Z]/g) || []).length;
      if (digits <= 1 && caps <= 1 && !/[+\/=]/.test(tok)) continue;
      // Longer glued prose or a CamelCase user name ("FakeInteraction4417") is the same thing: one long run of lowercase letters
      // with only a few capitals and digits. A random key never has that (its characters are spread over the whole alphabet).
      let run = 0, longest = 0; for (const ch of tok) { if (/[a-zçğıöşü]/.test(ch)) { run++; if (run > longest) longest = run; } else run = 0; }
      if (longest >= 10 && caps >= 1 && digits <= 4 && digits + caps <= 0.35 * tok.length && !/[+\/=]/.test(tok.replace(/(^|[^A-Za-z0-9])[ur]\//g, '$1'))) continue; }
    if (isPlainUrlPath(line, m.index, tok)) continue;
    // OCR often loses the dot of "reddit.com" in an address bar, so the piece no longer looks like an address. A path of two or more
    // slash-separated pieces that are all short, word-like or "Name1234" user names is still not a key (a random key has high-entropy pieces).
    if (tok.includes('/') && tok.split('/').filter(Boolean).length >= 2 && tok.split(/[\/\-._]/).every((seg) => seg.length < 8 || shannon(seg) < 3.1 || /^[A-Za-z]+$/.test(seg) || isNameLike(seg))) continue;
    out.push(['entropy', m.index + off, m.index + off + tok.length]);
  }
  return out;
}

function findSpans(line) {
  const spans = [];
  for (const [name, rx, g] of PATTERNS) {
    rx.lastIndex = 0;
    for (const m of line.matchAll(rx)) {
      const ix = m.indices[g];
      if (ix) spans.push([name, ix[0], ix[1]]);
    }
  }
  for (const m of line.matchAll(CARD_RE)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhnOk(digits)) spans.push(['card_number', m.index, m.index + m[0].length]);
  }
  if (line.includes('integrity') || line.trimStart().startsWith('commit')) return spans;
  const b = /base64\s*,\s*/.exec(line);
  if (!b) spans.push(...entropyCandidates(line));
  else if (!hasImageHead(line.slice(b.index + b[0].length))) spans.push(...entropyCandidates(line));
  return spans;
}

// kinds that follow a spoken/written label ("my password is X"): never grow left over the label words themselves
const LABELLED = /^(said_|tr_password)/;
const PLAIN_WORD = /^[A-Za-zÇĞİÖŞÜçğıöşü]{1,14}[:=]?$/;
const EXTEND_TO_EOL = new Set(['slack_tail', 'anthropic_key', 'openai_key', 'github_token', 'aws_access_key_id',
  'google_key', 'slack_token', 'stripe_key', 'jwt', 'bearer', 'url_token', 'kv_secret', 'entropy']);

// Proportional fonts: estimate where character index i of a word starts using per-glyph widths (narrow i l t . : / ..., wide m w M W)
const GW = (c) => ('il.:;,\'|!jI1'.includes(c) ? 0.45 : 'frt/()[]{}-"`'.includes(c) ? 0.62 : 'mwMW@%'.includes(c) ? 1.5 : /[A-Z0-9#$&_=+?~^*<>]/.test(c) ? 1.1 : 1);
function charX(w, i) { // x position of the start of character i inside OCR word w
  const t = w.t, tot = [...t].reduce((a, c) => a + GW(c), 0) || 1;
  let acc = 0; for (let k = 0; k < Math.min(i, t.length); k++) acc += GW(t[k]);
  return w.x0 + (w.x1 - w.x0) * (acc / tot);
}
const median = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };

// words: [{t, x0, y0, x1, y1}] of ONE text line (already split into UI columns)
function detectLine(words) {
  const boxes = [];
  words = [...words].sort((a, b) => a.x0 - b.x0);
  const medH = median(words.map((w) => w.y1 - w.y0)) || 1;
  let text = '';
  const spansW = [];
  let prev = null;
  for (const w of words) {
    if (text && w.x0 - prev.x1 >= 0.30 * medH) text += ' ';
    spansW.push([text.length, text.length + w.t.length, w]);
    text += w.t; prev = w;
  }
  for (const [kind, s, e] of findSpans(text)) {
    const hit = spansW.filter(([ws, we]) => ws < e && we > s);
    if (!hit.length) continue;
    const hw = hit.map((h) => h[2]);
    let x0 = Math.min(...hw.map((w) => w.x0)), y0 = Math.min(...hw.map((w) => w.y0));
    let x1 = Math.max(...hw.map((w) => w.x1)), y1 = Math.max(...hw.map((w) => w.y1));
    const first = hw[0], last = hw[hw.length - 1];
    const [fs, fe] = spansW.find((x) => x[2] === first).slice(0, 2);
    const [ls, le] = spansW.find((x) => x[2] === last).slice(0, 2);
    if (hw.length === 1 && (s > fs || e < fe)) {
      x0 = charX(first, Math.max(0, s - fs));
      x1 = charX(first, Math.min(fe - fs, e - fs));
    } else {
      if (s > fs) x0 = charX(first, s - fs);
      if (e < le) x1 = charX(last, e - ls);
    }
    // OCR may cut one token into several words with tiny gaps: grow the box over every word that touches it,
    // so a partly-read key can never leave its tail uncovered.
    for (let grew = true; grew;) {
      grew = false;
      for (const w of words) {
        if (w.x0 > x1 && w.x0 - x1 < 0.55 * medH && !(LABELLED.test(kind) && PLAIN_WORD.test(w.t))) { x1 = w.x1; y0 = Math.min(y0, w.y0); y1 = Math.max(y1, w.y1); grew = true; }
        else if (w.x1 < x0 && x0 - w.x1 < 0.55 * medH && !(LABELLED.test(kind) && PLAIN_WORD.test(w.t))) { x0 = w.x0; y0 = Math.min(y0, w.y0); y1 = Math.max(y1, w.y1); grew = true; }
      }
    }
    if (EXTEND_TO_EOL.has(kind)) {
      // black out from the value start to the end of the secret: stop where ordinary prose resumes
      // (two plain lowercase words in a row, e.g. "into the"); never stop on a single word, a real key can contain one by chance.
      const lw = words.filter((w) => w.x0 >= x0 - 1);
      const plain = (w) => /^[a-z]{2,12}[.,;:!?]?$/.test(w.t);
      const specEnd = x1;
      let end = lw.length;
      for (let i = 0; i + 1 < lw.length; i++) {
        if (lw[i].x0 >= specEnd - 1 && plain(lw[i]) && plain(lw[i + 1])) { end = i; break; }
      }
      const keep = lw.slice(0, end);
      x1 = Math.max(x1, ...keep.map((w) => w.x1));
      y0 = Math.min(y0, ...keep.map((w) => w.y0));
      y1 = Math.max(y1, ...keep.map((w) => w.y1));
    }
    // value right after "NAME=" / "NAME: ": no left padding, so the label (and its "=") stays fully readable
    const afterLabel = /[=:]\s?$/.test(text.slice(Math.max(0, s - 2), s)) && s > 0;
    const padL = afterLabel ? PAD_L_LABEL : PAD_L;
    // after a spoken label ("my password is X") the padding must not eat the end of the label word before the value
    let boxX0 = x0 - padL * medH;
    if (LABELLED.test(kind)) { const pw = words.filter((w) => w.x1 <= x0 + 1 && w.x1 > boxX0 && PLAIN_WORD.test(w.t)); if (pw.length) boxX0 = Math.max(boxX0, Math.max(...pw.map((w) => w.x1)) + 1); }
    boxes.push({ kind, medH, afterLabel, cx0: Math.min(...words.map((w) => w.x0)), cx1: Math.max(...words.map((w) => w.x1)), rx0: x0, rx1: x1, x0: boxX0, y0: y0 - PAD_Y * medH, x1: x1 + PAD_X * medH, y1: y1 + PAD_Y * medH });
  }
  return boxes;
}

// words: flat list of {t,x0,y0,x1,y1,line} -> lines split at big gaps (separate UI columns)
function splitColumns(lines) {
  const out = [];
  for (const ws0 of lines) {
    const ws = [...ws0].sort((a, b) => a.x0 - b.x0);
    if (!ws.length) continue;
    const mh = median(ws.map((w) => w.y1 - w.y0)) || 1;
    let seg = [ws[0]];
    for (const w of ws.slice(1)) {
      if (w.x0 - seg[seg.length - 1].x1 > COL_GAP * mh) { out.push(seg); seg = []; }
      seg.push(w);
    }
    out.push(seg);
  }
  return out;
}

// OCR sometimes returns a word box that runs over the words after it (its right edge is too far right). Positions inside a word
// are estimated from its width, so a too-wide box shifts the estimate and can leave the start of a secret uncovered.
// A word cannot extend past the start of the next word on the same row: clamp it.
function clampOverlaps(lines) {
  return lines.map((l) => {
    const ws = l.map((w) => ({ ...w })).sort((a, b) => a.x0 - b.x0);
    for (let i = 0; i + 1 < ws.length; i++) if (ws[i].x1 > ws[i + 1].x0 + 1 && ws[i + 1].x0 > ws[i].x0) ws[i].x1 = ws[i + 1].x0 - 1;
    return ws;
  });
}

function detectFromLines(lines) {
  lines = clampOverlaps(lines);
  const boxes = [];
  for (const seg of splitColumns(lines)) boxes.push(...detectLine(seg));
  const all = lines.flat();
  growAcrossRow(boxes, all);
  boxes.push(...wrapContinuation(boxes, all));
  return boxes;
}

// A long secret can be soft-wrapped by the app (chat bubble, code block, terminal): the first row reaches the right margin
// and the rest continues on the next row, starting at the same left edge. Cover that tail too (chains of up to 4 rows).
function wrapContinuation(boxes, all) {
  const out = [];
  const plain = (w) => /^[a-z]{2,12}[.,;:!?]?$/.test(w.t);
  const looksLabel = (t) => /^[A-Za-z_][A-Za-z0-9_]*[=:]/.test(t);
  const queue = boxes.filter((b) => b.cx0 !== undefined && !b.kind.startsWith('card')).map((b) => ({ b, depth: 0 }));
  while (queue.length) {
    const { b, depth } = queue.shift();
    if (depth >= 4) continue;
    const h = b.medH, cy = (b.y0 + b.y1) / 2;
    // only words of THIS column (sidebars / side panels are other columns): starting inside the secret row's horizontal extent
    const col = all.filter((w) => w.x0 >= b.cx0 - 2 * h && w.x0 <= b.cx1 + 0.5 * h);
    const rowOf = (c) => col.filter((w) => Math.abs((w.y0 + w.y1) / 2 - c) <= 0.5 * h).sort((a, d) => a.x0 - d.x0);
    const row = rowOf(cy);
    if (!row.length) continue;
    const margin = Math.max(...col.filter((w) => Math.abs((w.y0 + w.y1) / 2 - cy) <= 7 * h).map((w) => w.x1));
    if (b.rx1 < margin - 2.5 * h) continue;              // the secret ended before the right margin: nothing wrapped
    const starts = [row[0].x0]; if (/^\d{1,4}$/.test(row[0].t) && row[1]) starts.push(row[1].x0); // editor line-number gutter
    const below = col.filter((w) => { const d = (w.y0 + w.y1) / 2 - cy; return d > 0.9 * h && d < 2.6 * h; });
    if (!below.length) continue;
    const ny = Math.min(...below.map((w) => (w.y0 + w.y1) / 2));
    const next = rowOf(ny).filter((w) => w.x1 <= margin + h);
    if (!next.length || !starts.some((x) => Math.abs(next[0].x0 - x) <= 1.2 * h)) continue; // continuation starts at the same left edge
    if (looksLabel(next[0].t) || /^\d{1,4}$/.test(next[0].t)) continue; // a new NAME=value line / line number, not a wrapped tail
    if (next.length > 3) continue;                        // a wrapped tail is one token (OCR may split it in 2-3), not a line of words
    const keep = [];
    for (let i = 0; i < next.length; i++) { if (plain(next[i]) && next[i + 1] && plain(next[i + 1])) break; if (i > 0 && next[i].x0 - next[i - 1].x1 > 3 * h) break; keep.push(next[i]); }
    if (!keep.length) continue;
    if (keep.length > 1 && keep.every(plain)) continue;
    if (keep.length === 1 && plain(keep[0]) && next.length > 1) continue;
    const nb = { kind: 'wrap', medH: h, cx0: b.cx0, cx1: b.cx1, rx0: keep[0].x0, rx1: Math.max(...keep.map((w) => w.x1)),
      x0: keep[0].x0 - PAD_L * h, x1: Math.max(...keep.map((w) => w.x1)) + PAD_X * h,
      y0: Math.min(...keep.map((w) => w.y0)) - PAD_Y * h, y1: Math.max(...keep.map((w) => w.y1)) + PAD_Y * h };
    out.push(nb); queue.push({ b: nb, depth: depth + 1 });
  }
  return out;
}

// OCR can cut one UI row into several fragments (even duplicated ones). Grow every box to the right over the
// words of ANY fragment on the same row, until ordinary prose resumes. A key's tail must never stay visible.
function growAcrossRow(boxes, allWords) {
  const plain = (w) => /^[a-z]{2,12}[.,;:!?]?$/.test(w.t);
  for (const b of boxes) {
    const cy0 = b.y0 + PAD_Y * b.medH, cy1 = b.y1 - PAD_Y * b.medH;
    const row = allWords
      .filter((w) => { const cy = (w.y0 + w.y1) / 2; return cy >= cy0 - 0.3 * b.medH && cy <= cy1 + 0.3 * b.medH && w.x0 >= b.rx1 - 2; })
      .sort((a, c) => a.x0 - c.x0);
    let cur = b.rx1, y0 = cy0, y1 = cy1;
    for (let i = 0; i < row.length; i++) {
      const w = row[i];
      // OCR leaves holes where it could not read glyphs: a key-like word (digits / mixed case) may sit far from the box
      const keyLike = w.t.length >= 6 && /\d/.test(w.t) && /[A-Za-z]/.test(w.t);
      if (w.x0 - cur > (keyLike ? 8 : COL_GAP) * b.medH) break;
      if (plain(w) && row[i + 1] && plain(row[i + 1])) break;
      cur = Math.max(cur, w.x1); y0 = Math.min(y0, w.y0); y1 = Math.max(y1, w.y1);
    }
    // key pieces to the LEFT (separate OCR fragment that holds the start of the key): only key-like words, so labels stay visible
    const left = allWords
      .filter((w) => { const cy = (w.y0 + w.y1) / 2; return cy >= cy0 - 0.3 * b.medH && cy <= cy1 + 0.3 * b.medH && w.x1 <= b.rx0 + 2; })
      .sort((a, c) => c.x1 - a.x1);
    let curL = b.rx0;
    for (const w of left) {
      const keyLike = w.t.length >= 6 && /\d/.test(w.t) && /[A-Za-z]/.test(w.t);
      if (!keyLike || curL - w.x1 > 8 * b.medH) break;
      curL = Math.min(curL, w.x0); y0 = Math.min(y0, w.y0); y1 = Math.max(y1, w.y1);
    }
    const grewLeft = curL < b.rx0;
    const prevX0 = b.x0;
    b.rx0 = curL; b.x0 = curL - (b.afterLabel && !grewLeft ? PAD_L_LABEL : PAD_L) * b.medH;
    if (LABELLED.test(b.kind) && !grewLeft) b.x0 = Math.max(b.x0, prevX0); // keep the label clamp from detectLine
    b.rx1 = cur; b.x1 = cur + PAD_X * b.medH; b.y0 = y0 - PAD_Y * b.medH; b.y1 = y1 + PAD_Y * b.medH;
  }
}

module.exports = { detectFromLines, detectLine, findSpans, splitColumns, PATTERNS };
