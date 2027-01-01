# Renders 1920x1080 fake-desktop screenshots (fake secrets + decoys) in headless Chrome. Ground-truth boxes come from the DOM.
# Usage: python3 screen_gen.py <outdir>   (seed fixed; same files every time). Everything in the images is FAKE.
import random, string, base64, json, csv, os, sys
from playwright.sync_api import sync_playwright
rng = random.Random(20270101)
A = string.ascii_letters + string.digits; U = A + "-_"; HEX = "0123456789abcdef"
def rs(al, n): return "".join(rng.choice(al) for _ in range(n))
def b64u(b): return base64.urlsafe_b64encode(b).decode().rstrip("=")
def S(t, k): return f'<span class="S" data-k="{k}">{t}</span>'
def D(t, k): return f'<span class="D" data-k="{k}">{t}</span>'
def uu(): return "-".join(rs(HEX, n) for n in (8, 4, 4, 4, 12))
def sha(): return rs(HEX, 40)
def sec():
    jwt = ".".join([b64u(b'{"alg":"HS256","typ":"JWT"}'), b64u(json.dumps({"sub": rs(string.digits, 8)}).encode()), b64u(bytes(rng.getrandbits(8) for _ in range(32)))])
    return dict(openai="sk-proj-" + rs(U, 48), anth="sk-ant-api03-" + rs(U, 80), gh="ghp_" + rs(A, 36),
                akid="AKIA" + rs(string.ascii_uppercase + string.digits, 16), aws=rs(A + "+/", 40), bearer=rs(A, 40),
                dbpw=rs(A, 12), stripe="sk_test_" + rs(A, 24), jwt=jwt, pwd=rs(A, 8) + "!" + rs(string.digits, 3),
                slack="xoxb-%s-%s-%s" % (rs(string.digits, 12), rs(string.digits, 12), rs(A, 24)), google="AIza" + rs(U, 35))
THEMES = {  # bg, fg, panel, border, muted, accent
    "dark": ("#1f1f1e", "#e8e6df", "#2a2a28", "#3d3d3a", "#9a9890", "#d97757"),
    "vs": ("#1e1e1e", "#d4d4d4", "#252526", "#3c3c3c", "#858585", "#569cd6"),
    "light": ("#ffffff", "#1f2328", "#f6f8fa", "#d0d7de", "#656d76", "#0969da"),
    "term": ("#0c0c0c", "#cccccc", "#1a1a1a", "#333333", "#767676", "#3a96dd"),
}
def taskbar(th):
    ic = "".join(f'<div style="width:26px;height:26px;border-radius:6px;background:{c};margin:0 9px"></div>' for c in ["#4285f4", "#f4b400", "#0f9d58", "#7a5af5", "#ea4335", "#888", "#3b82f6", "#10b981"])
    return f'<div style="position:absolute;left:0;right:0;bottom:0;height:48px;background:#1c1c1c;border-top:1px solid #333;display:flex;align-items:center;justify-content:center">{ic}<span style="position:absolute;right:16px;color:#ddd;font:12px Arial">ENG<br>12:41</span></div>'
def frame(theme, body, title="", side="", font="Arial,Helvetica,sans-serif", fs=16, tb=True, lh=1.5):
    bg, fg, panel, bd, mu, ac = THEMES[theme]
    css = f"""*{{box-sizing:border-box}}body{{margin:0;width:1920px;height:1080px;overflow:hidden;background:{bg};color:{fg};font:{fs}px/{lh} {font};position:relative}}
.top{{height:40px;background:{panel};border-bottom:1px solid {bd};display:flex;align-items:center;padding:0 14px;color:{mu};font-size:13px;gap:14px}}
.tab{{padding:6px 14px;border-radius:8px 8px 0 0;background:{bg};color:{fg}}} .url{{flex:1;background:{bg};border-radius:14px;padding:5px 14px;color:{mu}}}
.side{{position:absolute;top:40px;left:0;width:300px;bottom:{48 if tb else 0}px;background:{panel};border-right:1px solid {bd};padding:14px;color:{mu};font-size:14px;overflow:hidden}}
.side div{{padding:6px 8px;border-radius:6px;white-space:nowrap;overflow:hidden}}
.main{{position:absolute;top:40px;left:{300 if side else 0}px;right:0;bottom:{48 if tb else 0}px;padding:26px 60px;overflow:hidden}}
pre,code{{font-family:Consolas,"DejaVu Sans Mono",monospace}} pre{{background:{panel};border:1px solid {bd};padding:12px 16px;border-radius:8px;margin:12px 0;white-space:pre-wrap;word-break:break-all;font-size:{fs-2}px;line-height:1.45}}
code{{background:{panel};padding:1px 5px;border-radius:4px;font-size:{fs-2}px}} h1,h2,h3{{font-weight:600;margin:14px 0 8px}} p{{margin:9px 0}}
table{{border-collapse:collapse;width:100%}} td,th{{border:1px solid {bd};padding:6px 10px;text-align:left;word-break:break-all}} a{{color:{ac}}} .mu{{color:{mu}}}
.bub{{background:{panel};border-radius:12px;padding:8px 14px;margin:8px 0;max-width:80%;word-break:break-all}} .me{{margin-left:auto;background:{ac};color:#fff}}
input{{width:70%;font:inherit;padding:8px;background:{panel};color:{fg};border:1px solid {bd};border-radius:6px}}"""
    sd = f'<div class="side">{side}</div>' if side else ""
    top = f'<div class="top"><div class="tab">{title}</div><div class="url">https://app.example.com/workspace</div></div>' if title else ""
    return f'<html><head><meta charset=utf-8><style>{css}</style></head><body>{top}{sd}<div class="main">{body}</div>{taskbar(theme) if tb else ""}</body></html>'
def sidebar(n=18):
    names = ["New chat", "Search", "Projects", "Library", "Scheduled tasks", "Explore", "Customize", "Recent", "Phone notification issue", "Tablet setup", "Weekly GitHub radar", "Homework help math", "Keyblur status", "Server restart", "Hackathon notes", "Budget plan", "Recipe ideas", "Travel tips", "Reading list"]
    return "".join(f"<div>{x}</div>" for x in names[:n])
CMDS = ["(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1GB", "Get-Process | Sort-Object CPU -Descending | Select-Object -First 8 Name, Id, CPU, Path", "Get-CimInstance Win32_Processor | Select-Object Name, NumberOfCores, MaxClockSpeed", "npx electron . --enable-logging", "node test/bench.js --data 4.0.0_best_int --workers 2,3 --repeat 2", "git checkout bench-ocr && git pull origin bench-ocr"]
def claude_url(): return f"https://claude.ai/chat/{uu()}?artifact=c32c72c1-{rs(HEX,4)}-{rs(HEX,4)}-{rs(HEX,4)}-{rs(HEX,12)}"
def scene_chat(theme, withsec):
    s = sec(); cmd = rng.choice(CMDS)
    sc = ""
    if withsec: sc = f"<p>I pasted the key by mistake, it was {S(s['openai'],'openai_key')} and then the build printed the token {S(s['gh'],'github_token')}, please rotate both.</p>"
    body = f"<h2>Phone notification issue</h2><p>Open the page <a>{D(claude_url(),'url_claude')}</a> and check the settings again. The app writes the log to <code>{D('C:\\Users\\student\\Desktop\\keyblur\\app\\bench-out\\summary.csv','file_path')}</code> when it finishes.</p><pre>PS C:\\Users\\student&gt; {D(cmd,'ps_command')}</pre><p>The measurement took about twelve seconds per image on the normal run and the second run was a little faster because the cache was warm. Commit {D(sha(),'git_sha')} contains the change.</p>{sc}<p class=mu>Claude is an AI and can make mistakes. Please double-check the answers you receive.</p><pre>PS C:\\Users\\student&gt; {D(rng.choice(CMDS),'ps_command')}\nName       Id   CPU\nchrome   1836  171.5</pre>"
    return frame(theme, body, "Chat - Claude", sidebar(), fs=16)
def scene_editor(theme, withsec):
    s = sec(); L = []
    ln = lambda i, t: f'<div style="display:flex"><span style="width:54px;color:#6e7681;text-align:right;padding-right:16px">{i}</span><span>{t}</span></div>'
    rows = [ "# production settings", "NODE_ENV=production", "PORT=8080", f"SESSION_ID={D(uu(),'uuid')}",
             (f"OPENAI_API_KEY={S(s['openai'],'openai_key')}" if withsec else "OPENAI_API_KEY=<set in vault>"),
             (f"DATABASE_URL=postgres://admin:{S(s['dbpw'],'db_password')}@db.example.com:5432/app" if withsec else "DATABASE_URL=postgres://localhost/app"),
             (f"STRIPE_KEY={S(s['stripe'],'stripe_key')}" if withsec else "STRIPE_KEY=unset"), "LOG_LEVEL=info", "", "# build info", f"GIT_SHA={D(sha(),'git_sha')}", f"ASSET_DIR={D('C:/Users/student/Desktop/project/public/assets/images','file_path')}",
             (f"AWS_SECRET_ACCESS_KEY={S(s['aws'],'aws_secret_key')}" if withsec else "AWS_REGION=eu-central-1")]
    code = "".join(ln(i + 1, r) for i, r in enumerate(rows * 2))
    body = f'<div style="font-family:Consolas,DejaVu Sans Mono,monospace;font-size:15px;line-height:1.55">{code}</div>'
    tree = "".join(f"<div>{x}</div>" for x in ["src", "  main.js", "  ocr.js", "  detect.js", "test", "  bench.js", ".env.production", "package.json", "README.md"] * 2)
    return frame(theme, body, ".env.production - editor", tree, font="Consolas,DejaVu Sans Mono,monospace", fs=15)
def scene_terminal(theme, withsec):
    s = sec(); rows = []
    for i in range(3):
        rows.append(f"PS C:\\Users\\student\\Desktop\\keyblur\\app&gt; {D(rng.choice(CMDS),'ps_command')}")
        rows.append(f"run,data,workers,images,avg_ms,median_ms,max_ms,startup_ms,peak_mem_mb")
        rows.append(f"1,4.0.0_best_int,2,50,{rng.randint(1000,1500)},{rng.randint(1000,1500)},3747,670,267")
        rows.append(f"commit {D(sha(),'git_sha')}")
        rows.append(f"log: {D('C:\\Users\\student\\AppData\\Local\\Temp\\keyblur-lang\\eng.traineddata','file_path')}")
    if withsec:
        rows += [f"PS C:\\Users\\student&gt; $env:ANTHROPIC_API_KEY", S(s['anth'], 'anthropic_key'), f"PS C:\\Users\\student&gt; curl -H 'Authorization: Bearer {S(s['bearer'],'bearer')}' https://api.example.com/v1/me", f"aws_access_key_id = {S(s['akid'],'aws_access_key_id')}"]
    body = '<div style="font-family:Consolas,DejaVu Sans Mono,monospace;font-size:15px;line-height:1.5;white-space:pre-wrap;word-break:break-all">' + "\n".join(rows * 2) + "</div>"
    return frame(theme, body, "Windows PowerShell", "", font="Consolas,DejaVu Sans Mono,monospace", fs=15)
def scene_docs(theme, withsec):
    s = sec()
    t = "<tr><th>Variable</th><th>Value</th></tr><tr><td>NODE_ENV</td><td>production</td></tr>"
    t += f"<tr><td>OPENAI_API_KEY</td><td>{S(s['openai'],'openai_key') if withsec else 'set in vault'}</td></tr><tr><td>REQUEST_ID</td><td>{D(uu(),'uuid')}</td></tr>"
    t += f"<tr><td>GITHUB_TOKEN</td><td>{S(s['gh'],'github_token') if withsec else 'unset'}</td></tr><tr><td>BUILD</td><td>{D(sha(),'git_sha')}</td></tr>"
    body = f"<h1>Configuration guide</h1><p>Rivers carry small amounts of dissolved minerals from rocks into the ocean and over millions of years the sea becomes saltier. In the same way a small service grows slowly as more settings are added.</p><h2>Environment</h2><table>{t}</table><p>Download from <a>{D('https://www.example.com/articles/2026/12/how-to-build-a-small-web-app-with-python-and-flask-step-by-step?utm_source=newsletter','url')}</a></p><p>Order number {D('A-48213-77','order_code')}, colors <code>{D('#1f2328','hex_color')}</code> <code>{D('#0d1117','hex_color')}</code>.</p><p>The password for the test account is {S(s['pwd'],'password') if withsec else 'kept in the team vault'} and it expires today.</p>"
    return frame(theme, body, "README - docs", sidebar(10), fs=17, font="Georgia,serif")
def scene_settings(theme, withsec):
    s = sec()
    body = f"<h2>API keys</h2><p class=mu>Manage the keys for your workspace. Keep them secret.</p><table><tr><th>Name</th><th>Key</th><th>Created</th></tr><tr><td>production</td><td>{S(s['google'],'google_key') if withsec else 'AIza••••••••••••••••••••'}</td><td>Dec 12</td></tr><tr><td>staging</td><td>{S(s['slack'],'slack_token') if withsec else 'xoxb-••••••••'}</td><td>Dec 18</td></tr><tr><td>webhook id</td><td>{D(uu(),'uuid')}</td><td>Dec 20</td></tr></table><p>Session: {D(uu(),'uuid')}</p><p>Install path <code>{D('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','file_path')}</code></p>"
    return frame(theme, body, "Settings", sidebar(12), fs=15)
def scene_log(theme, withsec):
    s = sec(); rows = []
    for i in range(34):
        r = f"2027-01-01 12:{rng.randint(10,59)}:{rng.randint(10,59)} INFO worker-{rng.randint(1,6)} request {D(uu(),'uuid')} done in {rng.randint(10,900)} ms path {D('/api/v1/items/'+rs(HEX,12),'file_path')}"
        rows.append(r)
    if withsec: rows.insert(11, f"2027-01-01 12:22:10 WARN config dump api_key={S(s['openai'],'openai_key')} token={S(s['gh'],'github_token')}")
    if withsec: rows.insert(25, f"2027-01-01 12:31:41 ERROR auth failed password={S(s['pwd'],'password')} jwt={S(s['jwt'],'jwt')}")
    body = '<div style="font-family:Consolas,DejaVu Sans Mono,monospace;font-size:12.5px;line-height:1.45;white-space:pre-wrap;word-break:break-all">' + "\n".join(rows) + "</div>"
    return frame(theme, body, "application.log", "", font="Consolas,DejaVu Sans Mono,monospace", fs=13)
SCENES = [("chat", scene_chat, ["dark", "light", "dark", "vs"]), ("editor", scene_editor, ["vs", "vs", "light", "term"]), ("term", scene_terminal, ["term", "term", "vs", "dark"]),
          ("docs", scene_docs, ["light", "light", "dark"]), ("settings", scene_settings, ["dark", "light", "vs"]), ("log", scene_log, ["vs", "term", "light"])]
def main(outdir):
    os.makedirs(outdir, exist_ok=True); rows = []; n = 0
    with sync_playwright() as p:
        br = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"]); pg = br.new_page(viewport={"width": 1920, "height": 1080})
        for name, fn, themes in SCENES:
            for i, th in enumerate(themes):
                withsec = (i % 3 != 2)  # roughly one in three pages has no secret at all
                html = fn(th, withsec); pg.set_content(html); pg.wait_for_timeout(80); n += 1
                fnm = f"scr_{n:02d}_{name}_{th}{'' if withsec else '_neg'}.png"; pg.screenshot(path=os.path.join(outdir, fnm))
                for o in pg.evaluate("""()=>[...document.querySelectorAll('span.S,span.D')].flatMap(e=>[...e.getClientRects()].map(r=>({role:e.className=='S'?'secret':'decoy',type:e.dataset.k,x0:r.left,y0:r.top,x1:r.right,y1:r.bottom})))"""):
                    rows.append([fnm, o["role"], o["type"], round(o["x0"], 1), round(o["y0"], 1), round(o["x1"], 1), round(o["y1"], 1)])
        br.close()
    with open(os.path.join(outdir, "screens_ground_truth.csv"), "w", newline="") as f:
        w = csv.writer(f); w.writerow(["image", "role", "type", "x0", "y0", "x1", "y1"]); w.writerows(rows)
    sec_n = sum(1 for r in rows if r[1] == "secret"); print(n, "images,", sec_n, "secrets,", len(rows) - sec_n, "decoys")
main(sys.argv[1] if len(sys.argv) > 1 else "screens")
