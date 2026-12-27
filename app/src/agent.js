'use strict';
// Agent filter: redact an image BEFORE an AI agent sees it. No Electron needed (used by the CLI and the MCP server).
//
// Result statuses:
//   "redacted"          -> .image is the redacted PNG (the raw pixels of a secret are never in it)
//   "needs_user_review" -> OCR was not confident enough to trust "no secret here". NO image is returned.
//                          The agent must ask the user. Only after the user agreed, call again with userConfirmed=true.
// The raw image is never returned in any case.
const sharp = require('sharp');
const { createOcr } = require('./ocr');
const { detectFromLines } = require('./detect');
const { mergeBoxes, redact } = require('./redact');

const LOW_CONF_WORD = 60;   // a word with OCR confidence below this counts as unreadable (same cut-off as the OCR's own retry rule)
// Calibrated on 34 real screenshots (unreadable-word share 15-39%, normal for busy UIs) against degraded copies (blur, tiny text, heavy JPEG: 42-100%).
const MAX_LOW_SHARE = 0.45; // more unreadable words than this (after the retries at 2x and 3x) = do not trust the scan
const MIN_WORD_H = 8;       // text smaller than this (px) cannot be read reliably

function assess(lines) {
  const ws = lines.flat().filter((w) => w.t.length >= 4);
  const low = ws.length ? ws.filter((w) => w.c < LOW_CONF_WORD).length / ws.length : 0;
  const hs = lines.flat().map((w) => w.y1 - w.y0).sort((a, b) => a - b);
  const medH = hs.length ? hs[Math.floor(hs.length / 2)] : 0;
  const reasons = [];
  if (low > MAX_LOW_SHARE) reasons.push(`low_confidence: ${(low * 100).toFixed(0)}% of the words are hard to read`);
  if (hs.length >= 5 && medH < MIN_WORD_H) reasons.push(`text_too_small: median word height ${medH.toFixed(1)} px`);
  return { lowShare: low, words: lines.flat().length, medianWordHeight: medH, reasons };
}

async function redactForAgent(input, { ocr, userConfirmed = false, seed = 7, watermark = false } = {}) {
  const own = !ocr; const engine = ocr || await createOcr();
  try {
    const png = await sharp(input).rotate().png().toBuffer(); // also normalises jpg/webp/bmp/gif and honours EXIF rotation
    const lines = await engine.ocr(png);
    const a = assess(lines);
    const boxes = detectFromLines(lines);
    const regions = mergeBoxes(boxes);
    const info = {
      secretsFound: regions.length,
      kinds: [...new Set(boxes.map((r) => r.kind).filter(Boolean))], // kinds only, never the text
      lowConfidenceShare: Number(a.lowShare.toFixed(3)), wordsRead: a.words, medianWordHeight: Number(a.medianWordHeight.toFixed(1)),
      warnings: a.reasons,
    };
    if (a.words === 0) info.warnings.push('no_text_found: the image has no readable text (a photo or a drawing?)'); // informational, does not block
    if (a.reasons.length && !userConfirmed) {
      return { status: 'needs_user_review', ...info,
        message: 'keyblur could not read this image reliably, so it cannot promise that no secret is in it. No image was returned. ' +
          'Ask the user to look at the screenshot and say whether it is safe to use. Only if they agree, call again with user_confirmed=true.' };
    }
    const out = await redact(png, regions, new Set(), { seed });
    return { status: 'redacted', ...info, image: watermark ? await require('./watermark').watermark(out) : out };
  } finally { if (own) await engine.close(); }
}

module.exports = { redactForAgent, assess };
