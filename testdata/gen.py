#!/usr/bin/env python3
"""
Synthetic screenshot test set for a "find and blur secrets in screenshots" tool.

EVERYTHING here is FAKE. Secrets are random strings in real-looking formats.
Card numbers are the public test numbers payment providers publish.
No real key, token or password is used anywhere.

Run:  python3 gen.py        (deterministic: same seed -> same files)
Out:  images/pos_XX.(png|jpg)   images that contain fake secrets
      images/neg_XX.(png|jpg)   images with decoys that must NOT be blurred
      ground_truth.csv          where every secret/decoy is, in final pixel coords.
                                The secret text itself is NOT stored (only length + short sha256),
                                because realistic fake keys trigger GitHub push protection.
"""
import base64
import csv
import hashlib
import json
import math
import os
import random
import string

from PIL import Image, ImageDraw, ImageFont

SEED = 2026
rng = random.Random(SEED)

MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

OUT = os.path.dirname(os.path.abspath(__file__))
IMG_DIR = os.path.join(OUT, "images")
os.makedirs(IMG_DIR, exist_ok=True)

ALNUM = string.ascii_letters + string.digits
HEX = "0123456789abcdef"
B64 = ALNUM + "+/"
B64URL = ALNUM + "-_"


def rs(alphabet, n):
    return "".join(rng.choice(alphabet) for _ in range(n))


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


# ---------------------------------------------------------------- fake secrets
def s_openai():
    return "sk-proj-" + rs(B64URL, 48)


def s_anthropic():
    return "sk-ant-api03-" + rs(B64URL, 80)


def s_github():
    return "ghp_" + rs(ALNUM, 36)


def s_aws_id():
    return "AKIA" + rs(string.ascii_uppercase + string.digits, 16)


def s_aws_secret():
    return rs(B64, 40)


def s_google():
    return "AIza" + rs(B64URL, 35)


def s_slack():
    return "xoxb-%s-%s-%s" % (rs(string.digits, 12), rs(string.digits, 13), rs(ALNUM, 24))


def s_stripe():
    return "sk_test_" + rs(ALNUM, 24)


def s_bearer():
    return rs(ALNUM, 40)


def s_jwt():
    header = b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    payload = b64url(json.dumps({"sub": rs(string.digits, 10), "name": "Test User", "iat": 1766000000}, separators=(",", ":")).encode())
    sig = b64url(bytes(rng.getrandbits(8) for _ in range(32)))
    return "%s.%s.%s" % (header, payload, sig)


def s_password():
    return rs(ALNUM, 6) + rng.choice("!#$%&*") + rs(string.digits, 3) + rs(ALNUM, 3)


def s_hex32():
    return rs(HEX, 32)


# public test card numbers (published by payment providers)
TEST_CARDS = ["4242 4242 4242 4242", "5555 5555 5555 4444", "4000 0566 5566 5556", "3782 822463 10005"]

# ---------------------------------------------------------------- rendering
THEMES = {
    "dark": dict(bg=(30, 30, 30), bar=(45, 45, 48), fg=(212, 212, 212), key=(156, 220, 254), dim=(110, 110, 110), str=(206, 145, 120)),
    "light": dict(bg=(255, 255, 255), bar=(232, 232, 236), fg=(36, 36, 36), key=(0, 80, 160), dim=(150, 150, 150), str=(163, 21, 21)),
}


def render(lines, theme, fs, title, mono=True, numbers=False):
    """lines: list of lists of (text, role, type). role: n (normal) k (key name) s (secret) d (decoy)."""
    th = THEMES[theme]
    font = ImageFont.truetype(MONO if mono else SANS, fs)
    lh = int(fs * 1.55)
    margin = 24
    header = 36
    gutter = int(fs * 3.2) if numbers else 0
    widths = [font.getlength("".join(seg[0] for seg in ln)) for ln in lines]
    W = max(900, int(max(widths)) + 2 * margin + gutter)
    H = header + 2 * margin + lh * len(lines)
    img = Image.new("RGB", (W, H), th["bg"])
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, header], fill=th["bar"])
    for i, c in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
        d.ellipse([14 + i * 22, 11, 26 + i * 22, 23], fill=c)
    tf = ImageFont.truetype(SANS, 14)
    d.text((W // 2 - tf.getlength(title) / 2, 9), title, font=tf, fill=th["dim"])
    boxes = []
    y = header + margin
    for n, ln in enumerate(lines, 1):
        x = margin
        if numbers:
            d.text((x, y), str(n), font=font, fill=th["dim"])
        x = margin + gutter
        for text, role, typ in ln:
            col = {"n": th["fg"], "k": th["key"], "s": th["fg"], "d": th["fg"]}[role]
            if role == "n" and text.startswith(('"', "'")):
                col = th["str"]
            d.text((x, y), text, font=font, fill=col)
            w = font.getlength(text)
            if role in ("s", "d"):
                boxes.append(dict(role=role, type=typ, text=text, x0=x, y0=y, x1=x + w, y1=y + fs + 6))
            x += w
        y += lh
    return img, boxes


def N(t):
    return (t, "n", "")


def K(t):
    return (t, "k", "")


def S(t, typ):
    return (t, "s", typ)


def D(t, typ):
    return (t, "d", typ)


# ---------------------------------------------------------------- positive templates
def t_terminal():
    k = s_openai()
    return "Terminal", True, False, [
        [N("$ ls")],
        [N("app.py  README.md  requirements.txt")],
        [N("$ export OPENAI_API_KEY="), S(k, "openai_key")],
        [N("$ python app.py")],
        [N("Starting server on port 8000...")],
    ]


def t_env():
    return ".env - editor", True, True, [
        [K("DEBUG"), N("=true")],
        [K("PORT"), N("=3000")],
        [K("DATABASE_URL"), N("=postgres://admin:"), S(s_password(), "db_password"), N("@db.example.com:5432/app")],
        [K("STRIPE_SECRET_KEY"), N("="), S(s_stripe(), "stripe_key")],
        [K("OPENAI_API_KEY"), N("="), S(s_openai(), "openai_key")],
    ]


def t_chat():
    return "Direct message", False, False, [
        [K("alex"), N("  Today 14:02")],
        [N("hey, can you check the deploy?")],
        [K("you"), N("  Today 14:03")],
        [N("sure, which token do I use?")],
        [K("alex"), N("  Today 14:03")],
        [N("here: "), S(s_github(), "github_token")],
    ]


def t_dashboard():
    a, b = s_anthropic(), s_google()
    return "Console - API keys", True, False, [
        [K("Name        Key"), N("                                                         Created")],
        [N("production  "), S(a, "anthropic_key"), N("  2026-11-02")],
        [N("maps-web    "), S(b, "google_key"), N("  2026-12-01")],
    ]


def t_headers():
    return "DevTools - Network", True, False, [
        [N("GET /v1/me HTTP/1.1")],
        [K("Host"), N(": api.example.com")],
        [K("Accept"), N(": application/json")],
        [K("Authorization"), N(": Bearer "), S(s_jwt(), "jwt")],
        [K("User-Agent"), N(": Mozilla/5.0")],
    ]


def t_aws():
    return "~/.aws/credentials", True, True, [
        [N("[default]")],
        [K("aws_access_key_id"), N(" = "), S(s_aws_id(), "aws_access_key_id")],
        [K("aws_secret_access_key"), N(" = "), S(s_aws_secret(), "aws_secret_key")],
        [K("region"), N(" = eu-central-1")],
    ]


def t_pem():
    body = [rs(B64, 64) for _ in range(3)]
    return "id_rsa", True, True, [
        [S("-----BEGIN PRIVATE KEY-----", "private_key_header")],
        [S(body[0], "private_key_body")],
        [S(body[1], "private_key_body")],
        [S(body[2], "private_key_body")],
        [N("-----END PRIVATE KEY-----")],
    ]


def t_card():
    return "Checkout", False, False, [
        [K("Name on card:  "), N("Test Person")],
        [K("Card number:   "), S(rng.choice(TEST_CARDS), "card_number")],
        [K("Expiry:        "), N("12 / 29")],
        [K("Billing zip:   "), N("10001")],
    ]


def t_url():
    return "Browser", True, False, [
        [N("https://app.example.com/callback?state=ok&token="), S(s_hex32(), "url_token")],
        [N("")],
        [N("Signing you in...")],
    ]


def t_python():
    return "app.py", True, True, [
        [N("from openai import OpenAI")],
        [N("")],
        [N("client = OpenAI(api_key=\""), S(s_openai(), "openai_key"), N("\")")],
        [N("resp = client.responses.create(model=\"gpt\", input=\"hi\")")],
    ]


def t_json():
    return "config.json", True, True, [
        [N("{")],
        [N("  \"project\": \"demo\","), ],
        [N("  \"apiKey\": \""), S(s_google(), "google_key"), N("\",")],
        [N("  \"slackToken\": \""), S(s_slack(), "slack_token"), N("\"")],
        [N("}")],
    ]


def t_password():
    return "Notes", False, False, [
        [K("wifi password: "), S(s_password(), "password")],
        [K("router admin:  "), N("admin")],
        [K("router pass:   "), S(s_password(), "password")],
    ]


POS_TEMPLATES = [t_terminal, t_env, t_chat, t_dashboard, t_headers, t_aws, t_pem, t_card, t_url, t_python, t_json, t_password]


# ---------------------------------------------------------------- negative templates (decoys)
def sha():
    return rs(HEX, 40)


def uuid():
    h = rs(HEX, 32)
    return "%s-%s-%s-%s-%s" % (h[:8], h[8:12], h[12:16], h[16:20], h[20:])


def n_gitlog():
    return "git log", True, False, [
        [N("commit "), D(sha(), "git_sha")],
        [N("    fix: handle empty input")],
        [N("commit "), D(sha(), "git_sha")],
        [N("    feat: add export button")],
        [N("commit "), D(sha(), "git_sha")],
    ]


def n_uuid():
    return "users.json", True, True, [
        [N("{ \"id\": \""), D(uuid(), "uuid"), N("\", \"name\": \"Ada\" }")],
        [N("{ \"id\": \""), D(uuid(), "uuid"), N("\", \"name\": \"Linus\" }")],
        [N("{ \"id\": \""), D(uuid(), "uuid"), N("\", \"name\": \"Grace\" }")],
    ]


def n_paths():
    return "Explorer", True, False, [
        [D("C:\\Users\\student\\Documents\\school\\project_final_v3_REAL\\notes_2026_12_26.docx", "file_path")],
        [D("/home/student/projects/screenshot-tool/src/components/BlurPreview/index.tsx", "file_path")],
    ]


def n_longurl():
    return "Browser", True, False, [
        [D("https://www.example.com/search?q=how+to+blur+text+in+images&lang=en&page=2&sort=relevance", "long_url")],
        [D("https://docs.example.org/guides/getting-started/installation/windows/step-by-step-tutorial", "long_url")],
    ]


def n_integrity():
    return "package-lock.json", True, True, [
        [N("\"integrity\": \""), D("sha512-" + rs(B64, 86) + "==", "npm_integrity"), N("\",")],
        [N("\"integrity\": \""), D("sha512-" + rs(B64, 86) + "==", "npm_integrity"), N("\",")],
    ]


def n_orders():
    return "Orders", False, False, [
        [K("Order ID:   "), D("ORD-" + rs(string.ascii_uppercase + string.digits, 8), "order_code")],
        [K("Tracking:   "), D("TRK" + rs(string.digits, 14), "order_code")],
        [K("Ticket:     "), D("TCK-" + rs(string.ascii_uppercase + string.digits, 10), "order_code")],
    ]


def _b64_file(head, extra=120):
    return head + rs(B64, extra)


def n_b64_css_png():
    return "style.css", True, True, [
        [N(".logo { background: url(data:image/png;base64,"), D(_b64_file("iVBORw0KGgoAAAANSUhEUgAA"), "base64_image"), N("); }")],
    ]


def n_b64_html_jpeg():
    return "index.html", True, True, [
        [N("<img src=\"data:image/jpeg;base64,"), D(_b64_file("/9j/4AAQSkZJRgABAQ"), "base64_image"), N("\">")],
    ]


def n_b64_gif():
    return "page.html", True, True, [
        [N("<img src=\"data:image/gif;base64,"), D(_b64_file("R0lGODlhAQABAIAAAAAAAP"), "base64_image"), N("\">")],
    ]


def n_b64_webp():
    return "page.html", True, True, [
        [N("<img src=\"data:image/webp;base64,"), D(_b64_file("UklGRiIAAABXRUJQVlA4"), "base64_image"), N("\">")],
    ]


def n_b64_json():
    return "data.json", True, True, [
        [N("{ \"icon\": \""), D(_b64_file("iVBORw0KGgoAAAANSUhEUgAA"), "base64_image_no_prefix"), N("\" }")],
    ]


def n_colors():
    return "theme.css", True, True, [
        [K("--primary"), N(": #"), D(rs(HEX, 6), "hex_color"), N(";")],
        [K("--accent"), N(": #"), D(rs(HEX, 6), "hex_color"), N(";")],
        [K("--muted"), N(": #"), D(rs(HEX, 6), "hex_color"), N(";")],
    ]


def n_network():
    return "Network", True, False, [
        [N("MAC  "), D(":".join(rs(HEX, 2) for _ in range(6)), "mac")],
        [N("IPv6 "), D(":".join(rs(HEX, 4) for _ in range(8)), "ipv6")],
    ]


NEG_TEMPLATES = (
    [n_gitlog] * 3 + [n_uuid] * 2 + [n_paths] * 2 + [n_longurl] * 2 + [n_integrity] * 2 + [n_orders] * 2
    + [n_b64_css_png, n_b64_html_jpeg, n_b64_gif, n_b64_webp, n_b64_json, n_colors, n_network]
)
assert len(NEG_TEMPLATES) == 20, len(NEG_TEMPLATES)


# ---------------------------------------------------------------- build
def build_one(name, kind, tfunc, theme, fs, fmt, scale, rows):
    title, mono, numbers, lines = tfunc()
    img, boxes = render(lines, theme, fs, title, mono=mono, numbers=numbers)
    if scale != 1.0:
        w, h = img.size
        img = img.resize((int(w * scale), int(h * scale)), Image.LANCZOS)
    ext = "jpg" if fmt.startswith("jpg") else "png"
    fname = "%s.%s" % (name, ext)
    path = os.path.join(IMG_DIR, fname)
    if ext == "jpg":
        img.save(path, quality=int(fmt.split("q")[1]))
    else:
        img.save(path)
    for b in boxes:
        rows.append(dict(
            image=fname, kind=kind, role={"s": "secret", "d": "decoy"}[b["role"]], type=b["type"],
            text_len=len(b["text"]), text_sha256=hashlib.sha256(b["text"].encode()).hexdigest()[:16],
            x0=round(b["x0"] * scale), y0=round(b["y0"] * scale), x1=round(b["x1"] * scale), y1=round(b["y1"] * scale),
            theme=theme, font_px=fs, format=fmt, scale=scale,
        ))


def pick_variant(i):
    theme = "dark" if rng.random() < 0.55 else "light"
    fs = rng.choice([14, 18, 24])
    r = rng.random()
    fmt = "png" if r < 0.6 else rng.choice(["jpg q60", "jpg q40"])
    scale = 1.0 if rng.random() < 0.75 else 0.75
    return theme, fs, fmt, scale


def main():
    rows = []
    for i in range(30):
        theme, fs, fmt, scale = pick_variant(i)
        build_one("pos_%02d" % (i + 1), "pos", POS_TEMPLATES[i % len(POS_TEMPLATES)], theme, fs, fmt, scale, rows)
    for i, t in enumerate(NEG_TEMPLATES):
        theme, fs, fmt, scale = pick_variant(i)
        build_one("neg_%02d" % (i + 1), "neg", t, theme, fs, fmt, scale, rows)
    cols = ["image", "kind", "role", "type", "text_len", "text_sha256", "x0", "y0", "x1", "y1", "theme", "font_px", "format", "scale"]
    with open(os.path.join(OUT, "ground_truth.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=cols)
        w.writeheader()
        w.writerows(rows)
    secrets = sum(1 for r in rows if r["role"] == "secret")
    decoys = sum(1 for r in rows if r["role"] == "decoy")
    print("images:", len(set(r["image"] for r in rows)), "secrets:", secrets, "decoys:", decoys)


if __name__ == "__main__":
    main()
