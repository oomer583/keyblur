#!/usr/bin/env python3
"""
keyblur baseline benchmark: local OCR (Tesseract) + pattern detection, scored on the synthetic test set.

Usage:  python3 bench.py [data_dir]      (data_dir has images/ and ground_truth.csv)
Needs:  tesseract (binary), pytesseract, opencv-python, pillow

Measures, per image set:
  - recall  : how many ground-truth secrets are covered by predicted boxes
  - decoy FP: how many decoys (non-secrets) got boxed
  - extra FP: boxes that touch neither a secret nor a decoy
  - time    : seconds per image
"""
import csv
import math
import os
import re
import sys
import time
from collections import Counter, defaultdict

import cv2
import numpy as np
import pytesseract

COL_GAP = 3.0
PAD_X = float(os.environ.get("PAD_X", "0.9"))
PAD_Y = float(os.environ.get("PAD_Y", "0.35"))
THRESH = float(os.environ.get("THRESH", "0.5"))
DATA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "testdata")
UPSCALE = float(os.environ.get("UPSCALE", "2"))
PSM = os.environ.get("PSM", "6")

# ------------------------------------------------------------------ detection
def shannon(s):
    c = Counter(s)
    n = len(s)
    return -sum(v / n * math.log2(v / n) for v in c.values())


def luhn_ok(digits):
    total, alt = 0, False
    for ch in reversed(digits):
        d = ord(ch) - 48
        if alt:
            d *= 2
            if d > 9:
                d -= 9
        total += d
        alt = not alt
    return total % 10 == 0


# (name, compiled regex, group index of the secret part)
PATTERNS = [
    ("anthropic_key", re.compile(r"sk-ant-[A-Za-z0-9_\-]{20,}"), 0),
    ("openai_key", re.compile(r"sk-[A-Za-z0-9_\-\]\[| ]{20,}"), 0),
    ("github_token", re.compile(r"gh[pousr]_[A-Za-z0-9/|!]{30,}"), 0),
    ("aws_access_key_id", re.compile(r"AKIA[0-9A-Z]{16}"), 0),
    ("google_key", re.compile(r"AIza[0-9A-Za-z_\- ]{30,}"), 0),
    ("slack_token", re.compile(r"xox[baprs]-\s*\d{8,}[0-9A-Za-z\- ]*"), 0),
    ("slack_tail", re.compile(r"\d{9,}\s*-\s*[A-Za-z0-9]{20,}"), 0),
    ("stripe_key", re.compile(r"sk_(?:test|live)_[0-9a-zA-Z]{16,}"), 0),
    ("jwt", re.compile(r"eyJ[A-Za-z0-9_\-]{5,}\.[A-Za-z0-9_\-]{5,}\.[A-Za-z0-9_\-]{5,}"), 0),
    ("bearer", re.compile(r"[Bb]earer\s+([A-Za-z0-9._\-]{20,})"), 1),
    ("private_key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"), 0),
    ("db_password", re.compile(r":\s*/\s*/\s*[^:/\s]+:\s*([^@\s]{4,})\s*@"), 1),
    ("url_token", re.compile(r"[?&](?:token|access_token|api_key|key|secret|code)=([A-Za-z0-9._\-]{8,})"), 1),
    ("said_password", re.compile(r"(?i)\b(?:password|passwd|passcode|pwd)\s+(?:is|was)\s*[:=]?\s*[\"']?([^\s\"',;]{6,})"), 1),
    ("kv_secret", re.compile(r"(?i)(?:password|passwd|pass|secret|token|api[_-]?key)\s*[:=]\s*[\"']?([^\s\"']{6,})"), 1),
]
CARD_RE = re.compile(r"(?<![\d])(?:\d[ \-]?){13,19}(?![\d])")

B64_IMAGE_HEADS = ("iVBORw0KGgo", "/9j/", "R0lGOD", "UklGR", "JVBERi0", "PHN2Zy")
B64_HEAD4 = ("iVBO", "/9j/", "R0lG", "UklG", "JVBE", "PHN2")
UUIDISH_RE = re.compile(r"^[0-9A-Za-z]{7,9}-[0-9A-Za-z]{3,5}-[0-9A-Za-z]{3,5}-[0-9A-Za-z]{3,5}-[0-9A-Za-z]{11,13}$")
HEXISH = set("0123456789abcdefABCDEF" + "lIOo")


def _norm(s):
    return s.lower().replace("0", "o").replace("1", "l").replace("i", "l").replace("|", "l")


_HEAD4_N = tuple(_norm(h) for h in B64_HEAD4)


def has_image_head(s):
    return _norm(s[:4]) in _HEAD4_N


def looks_like_git_sha(tok):
    return 38 <= len(tok) <= 42 and sum(c in HEXISH for c in tok) / len(tok) >= 0.9

UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
HEX40_RE = re.compile(r"^[0-9a-fA-F]{40}$")
ENTROPY_TOKEN_RE = re.compile(r"[A-Za-z0-9+/=_\-]{20,}")


def entropy_candidates(line):
    """Fallback: long random-looking tokens, minus known harmless shapes."""
    out = []
    for m in ENTROPY_TOKEN_RE.finditer(line):
        tok = m.group(0)
        if UUID_RE.match(tok) or UUIDISH_RE.match(tok) or HEX40_RE.match(tok) or looks_like_git_sha(tok):
            continue
        if has_image_head(tok) or tok.startswith("sha512-") or tok.startswith("sha256-") or tok.startswith("sha1-"):
            continue
        if re.fullmatch(r"[a-z_\-]+", tok):  # plain words / snake_case
            continue
        if not (re.search(r"[A-Za-z]", tok) and re.search(r"\d", tok)):
            continue
        if shannon(tok) < 3.6:
            continue
        out.append(("entropy", m.start(), m.end()))
    return out


def find_spans(line):
    """Return (kind, start, end) spans in the line text."""
    spans = []
    for name, rx, g in PATTERNS:
        for m in rx.finditer(line):
            spans.append((name, m.start(g), m.end(g)))
    for m in CARD_RE.finditer(line):
        digits = re.sub(r"\D", "", m.group(0))
        if 13 <= len(digits) <= 19 and luhn_ok(digits):
            spans.append(("card_number", m.start(), m.end()))
    # skip entropy hits that sit inside a data-URI image or hold a known image head
    low = line
    if "integrity" in low or low.lstrip().startswith("commit"):
        return spans
    m = re.search(r"base64\s*,\s*", low)
    if m is None:
        spans.extend(entropy_candidates(line))
    else:
        after = low[m.end():]
        if not has_image_head(after):
            spans.extend(entropy_candidates(line))
    return spans


# ------------------------------------------------------------------ OCR
def ocr_lines(path):
    img = cv2.imread(path)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    if np.mean(gray) < 127:  # dark theme -> invert so text is dark on light
        gray = 255 - gray
    if UPSCALE != 1:
        gray = cv2.resize(gray, None, fx=UPSCALE, fy=UPSCALE, interpolation=cv2.INTER_CUBIC)
    data = pytesseract.image_to_data(
        gray, lang="eng", config="--oem 1 --psm %s -c preserve_interword_spaces=1" % PSM, output_type=pytesseract.Output.DICT
    )
    lines = defaultdict(list)
    for i, txt in enumerate(data["text"]):
        if not txt.strip() or float(data["conf"][i]) < 0:
            continue
        key = (data["block_num"][i], data["par_num"][i], data["line_num"][i])
        x, y, w, h = data["left"][i], data["top"][i], data["width"][i], data["height"][i]
        lines[key].append((txt, x / UPSCALE, y / UPSCALE, (x + w) / UPSCALE, (y + h) / UPSCALE))
    out = []
    for ws in lines.values():  # split a text line into separate UI columns at very large gaps
        ws = sorted(ws, key=lambda w: w[1])
        mh = float(np.median([w[4] - w[2] for w in ws])) or 1.0
        seg = [ws[0]]
        for w in ws[1:]:
            if w[1] - seg[-1][3] > COL_GAP * mh:
                out.append(seg)
                seg = []
            seg.append(w)
        out.append(seg)
    return out


EXTEND_TO_EOL = {"slack_tail", "anthropic_key", "openai_key", "github_token", "aws_access_key_id", "google_key",
                 "slack_token", "stripe_key", "jwt", "bearer", "url_token"}


def detect(path):
    boxes = []
    for words in ocr_lines(path):
        text = ""
        spans_w = []  # (start, end, word)
        words = sorted(words, key=lambda w: w[1])
        med_h = float(np.median([w[4] - w[2] for w in words])) or 1.0
        prev = None
        for w in words:
            if text:
                gap = w[1] - prev[3]
                if gap >= 0.30 * med_h:
                    text += " "
            spans_w.append((len(text), len(text) + len(w[0]), w))
            text += w[0]
            prev = w
        for kind, s, e in find_spans(text):
            hit = [w for (ws, we, w) in spans_w if ws < e and we > s]
            if not hit:
                continue
            x0 = min(w[1] for w in hit)
            y0 = min(w[2] for w in hit)
            x1 = max(w[3] for w in hit)
            y1 = max(w[4] for w in hit)
            # if the match covers only part of a word, shrink horizontally by character ratio (monospace-ish)
            first, last = hit[0], hit[-1]
            fs, fe = [(ws, we) for (ws, we, w) in spans_w if w is first][0]
            ls, le = [(ws, we) for (ws, we, w) in spans_w if w is last][0]
            if len(hit) == 1 and (s > fs or e < fe):
                cw = (first[3] - first[1]) / max(1, fe - fs)
                x0 = first[1] + cw * max(0, s - fs)
                x1 = first[1] + cw * min(fe - fs, e - fs)
            else:
                cwf = (first[3] - first[1]) / max(1, fe - fs)
                cwl = (last[3] - last[1]) / max(1, le - ls)
                if s > fs:
                    x0 = first[1] + cwf * (s - fs)
                if e < le:
                    x1 = last[1] + cwl * (e - ls)
            if kind in EXTEND_TO_EOL:
                lw = [w for w in words if w[1] >= x0 - 1]
                x1 = max([x1] + [w[3] for w in lw])
                y0 = min([y0] + [w[2] for w in lw])
                y1 = max([y1] + [w[4] for w in lw])
            if kind == "entropy" and (e - s) >= 0.5 * len(text):
                x0 = min(w[1] for w in words)
                x1 = max(w[3] for w in words)
            pad_x = PAD_X * med_h
            pad_y = PAD_Y * med_h
            boxes.append(dict(kind=kind, x0=x0 - pad_x, y0=y0 - pad_y, x1=x1 + pad_x, y1=y1 + pad_y))
    return boxes


# ------------------------------------------------------------------ scoring
def area(b):
    return max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])


def inter(a, b):
    x0, y0, x1, y1 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    return max(0.0, x1 - x0) * max(0.0, y1 - y0)


def coverage(gt, preds):
    """fraction of gt box area covered by the union of preds (approx: sum of intersections, capped at 1)."""
    a = area(gt)
    if a == 0:
        return 0.0
    return min(1.0, sum(inter(gt, p) for p in preds) / a)


def main():
    rows = list(csv.DictReader(open(os.path.join(DATA, "ground_truth.csv"), encoding="utf-8")))
    by_img = defaultdict(list)
    for r in rows:
        by_img[r["image"]].append(r)
    images = sorted(set(r["image"] for r in rows))

    total_time = 0.0
    sec_total = sec_hit = 0
    decoy_total = decoy_fp = 0
    extra_fp = 0
    per_type = defaultdict(lambda: [0, 0])
    decoy_type_fp = defaultdict(lambda: [0, 0])
    misses, fps = [], []
    for name in images:
        t0 = time.time()
        preds = detect(os.path.join(DATA, "images", name))
        dt = time.time() - t0
        total_time += dt
        pbox = [(p["x0"], p["y0"], p["x1"], p["y1"]) for p in preds]
        gts = by_img[name]
        used = set()
        for g in gts:
            gb = (float(g["x0"]), float(g["y0"]), float(g["x1"]), float(g["y1"]))
            cov = coverage(gb, pbox)
            if g["role"] == "secret":
                sec_total += 1
                per_type[g["type"]][1] += 1
                if cov >= THRESH:
                    sec_hit += 1
                    per_type[g["type"]][0] += 1
                else:
                    misses.append((name, g["type"], "len=%s sha=%s" % (g["text_len"], g["text_sha256"]), round(cov, 2)))
            else:
                decoy_total += 1
                decoy_type_fp[g["type"]][1] += 1
                if cov >= 0.3:
                    decoy_fp += 1
                    decoy_type_fp[g["type"]][0] += 1
                    fps.append((name, g["type"], "len=%s sha=%s" % (g["text_len"], g["text_sha256"]), round(cov, 2)))
            for i, p in enumerate(pbox):
                if inter(gb, p) > 0:
                    used.add(i)
        for i, p in enumerate(preds):
            if i not in used:
                extra_fp += 1
                fps.append((name, "extra:" + p["kind"], "", 0))
    n = len(images)
    print("=" * 60)
    print("images: %d   time/img: %.2fs   (UPSCALE=%s PSM=%s)" % (n, total_time / n, UPSCALE, PSM))
    print("secret recall : %d/%d = %.1f%%" % (sec_hit, sec_total, 100.0 * sec_hit / max(1, sec_total)))
    print("decoys boxed  : %d/%d = %.1f%%" % (decoy_fp, decoy_total, 100.0 * decoy_fp / max(1, decoy_total)))
    print("extra boxes   : %d (%.2f per image)" % (extra_fp, extra_fp / n))
    print("-" * 60)
    print("recall by type:")
    for t, (h, tot) in sorted(per_type.items(), key=lambda kv: kv[1][0] / kv[1][1]):
        print("  %-24s %d/%d" % (t, h, tot))
    print("decoys boxed by type:")
    for t, (h, tot) in sorted(decoy_type_fp.items(), key=lambda kv: -kv[1][0]):
        print("  %-24s %d/%d" % (t, h, tot))
    print("-" * 60)
    print("MISSED secrets:")
    for m in misses:
        print("  ", m)
    print("FALSE ALARMS:")
    for f in fps[:60]:
        print("  ", f)


if __name__ == "__main__":
    main()
