# Renders fake-secret web pages in headless Chrome. GT boxes come from the DOM (span.S secrets, span.D decoys).
import random, string, base64, json, csv, hashlib, sys
from playwright.sync_api import sync_playwright
from PIL import Image
rng = random.Random(4242)
A = string.ascii_letters + string.digits; U = A + "-_"
def rs(al,n): return "".join(rng.choice(al) for _ in range(n))
def b64u(b): return base64.urlsafe_b64encode(b).decode().rstrip("=")
def S(t,k): return f'<span class="S" data-k="{k}">{t}</span>'
def D(t,k): return f'<span class="D" data-k="{k}">{t}</span>'
def sec():
    jwt=".".join([b64u(b'{"alg":"HS256","typ":"JWT"}'),b64u(json.dumps({"sub":rs(string.digits,8)}).encode()),b64u(bytes(rng.getrandbits(8) for _ in range(32)))])
    return dict(
     openai="sk-proj-"+rs(U,48), anth="sk-ant-api03-"+rs(U,80), gh="ghp_"+rs(A,36),
     akid="AKIA"+rs(string.ascii_uppercase+string.digits,16), aws=rs(A+"+/",40), bearer=rs(A,40),
     dbpw=rs(A,12), stripe="sk_test_"+rs(A,24), jwt=jwt, pwd=rs(A,8)+"!"+rs(string.digits,3), slack="xoxb-%s-%s-%s"%(rs(string.digits,12),rs(string.digits,12),rs(A,24)))
def page(theme, fs, font, body, width=1280):
    th={"light":("#ffffff","#1f2328","#f6f8fa","#d0d7de"),"dark":("#0d1117","#e6edf3","#161b22","#30363d"),"gray":("#2b2d31","#dbdee1","#1e1f22","#3f4147")}[theme]
    return f'''<html><head><meta charset=utf-8><style>
body{{margin:0;background:{th[0]};color:{th[1]};font:{fs}px/{1.5} {font};padding:28px 36px;width:{width-72}px}}
pre,code{{font-family:Consolas,"DejaVu Sans Mono",monospace}}
pre{{background:{th[2]};border:1px solid {th[3]};padding:14px 16px;border-radius:6px;margin:12px 0;white-space:pre-wrap;word-break:break-all}}
code{{background:{th[2]};padding:2px 5px;border-radius:4px}}
table{{border-collapse:collapse;width:100%}} td,th{{border:1px solid {th[3]};padding:6px 10px;text-align:left;word-break:break-all}}
.bub{{background:{th[2]};border-radius:10px;padding:8px 12px;margin:8px 0;max-width:70%;word-break:break-all}} .me{{margin-left:auto;background:#3b6ea5;color:#fff}}
input{{width:80%;font:inherit;padding:8px;background:{th[2]};color:{th[1]};border:1px solid {th[3]};border-radius:6px}}
h1,h2{{font-weight:600}} a{{color:#4493f8}}</style></head><body>{body}</body></html>'''
def build():
    s=sec(); P=[]
    P.append(("pos_web_01_light_env","light",15,"Arial,sans-serif",f"<h2>Setup</h2><p>Create a <code>.env</code> file:</p><pre>OPENAI_API_KEY={S(s['openai'],'openai_key')}\nGITHUB_TOKEN={S(s['gh'],'github_token')}\nAWS_ACCESS_KEY_ID={S(s['akid'],'aws_access_key_id')}\nAWS_SECRET_ACCESS_KEY={S(s['aws'],'aws_secret_key')}</pre><p>Then run <code>npm start</code>.</p>"))
    P.append(("pos_web_02_dark_small","dark",12,"Arial,sans-serif",f"<h2>Deploy notes</h2><pre>export ANTHROPIC_API_KEY={S(s['anth'],'anthropic_key')}\nexport STRIPE_KEY={S(s['stripe'],'stripe_key')}</pre><p>Do not commit this.</p>"))
    P.append(("pos_web_03_doc_inline","light",17,"Georgia,serif",f"<h1>Notes</h1><p>Hey, yesterday I tried the new API and it worked after I put the key {S(s['openai'],'openai_key')} into the config, but the dashboard still shows an error. Can you check why?</p><p>Also my login password is {S(s['pwd'],'password')} for the test account, just for today.</p>"))
    P.append(("pos_web_04_chat_light","light",15,"Arial,sans-serif",f"<div class=bub>hey can you look at this error</div><div class='bub me'>sure, what is it</div><div class=bub>token: {S(s['gh'],'github_token')}</div><div class='bub me'>do not paste tokens in chat lol</div><div class=bub>Authorization: Bearer {S(s['bearer'],'bearer')}</div>"))
    P.append(("pos_web_05_chat_dark_jpg","gray",16,"Arial,sans-serif",f"<div class=bub>did you get the slack thing working</div><div class=bub>yeah here: {S(s['slack'],'slack_token')}</div><div class='bub me'>nice</div><div class=bub>and the db: postgres://admin:{S(s['dbpw'],'db_password')}@db.example.com:5432/app</div>"))
    P.append(("pos_web_06_terminal_dark","dark",13,"Consolas,monospace",f"<pre>$ curl -H \"Authorization: Bearer {S(s['bearer'],'bearer')}\" https://api.example.com/v1/me\n{{\"id\": 4821, \"name\": \"test\"}}\n$ echo $AWS_ACCESS_KEY_ID\n{S(s['akid'],'aws_access_key_id')}</pre>"))
    P.append(("pos_web_07_json_small","light",12,"Consolas,monospace",f"<pre>{{\n  \"name\": \"demo\",\n  \"version\": \"1.0.0\",\n  \"config\": {{\n    \"token\": \"{S(s['jwt'],'jwt')}\",\n    \"timeout\": 30\n  }}\n}}</pre>"))
    P.append(("pos_web_08_table_light","light",14,"Arial,sans-serif",f"<h2>Environment variables</h2><table><tr><th>Name</th><th>Value</th></tr><tr><td>NODE_ENV</td><td>production</td></tr><tr><td>OPENAI_API_KEY</td><td>{S(s['openai'],'openai_key')}</td></tr><tr><td>PORT</td><td>8080</td></tr><tr><td>STRIPE_SECRET</td><td>{S(s['stripe'],'stripe_key')}</td></tr></table>"))
    P.append(("pos_web_09_email","light",15,"Arial,sans-serif",f"<p><b>From:</b> dev@example.com<br><b>Subject:</b> access</p><hr><p>Hi, here is the login for the server.<br>user: admin<br>password: {S(s['pwd'],'password')}</p><p>Card for the trial: {S('4242 4242 4242 4242','card_number')}</p>"))
    P.append(("pos_web_10_all_in_one","light",15,"Arial,sans-serif",f"<pre>OPENAI_API_KEY={S(s['openai'],'openai_key')}\nANTHROPIC_API_KEY={S(s['anth'],'anthropic_key')}\nGITHUB_TOKEN={S(s['gh'],'github_token')}\nAWS_ACCESS_KEY_ID={S(s['akid'],'aws_access_key_id')}\nAWS_SECRET_ACCESS_KEY={S(s['aws'],'aws_secret_key')}\nDATABASE_URL=postgres://admin:{S(s['dbpw'],'db_password')}@db.example.com:5432/app\nSTRIPE_KEY={S(s['stripe'],'stripe_key')}\nJWT={S(s['jwt'],'jwt')}</pre>"))
    P.append(("pos_web_11_readme_inline","light",16,"Arial,sans-serif",f"<h1>my-app</h1><p>Set <code>DATABASE_URL=postgres://admin:{S(s['dbpw'],'db_password')}@db.example.com:5432/app</code> and then start the server. For Slack use <code>{S(s['slack'],'slack_token')}</code>.</p>"))
    P.append(("pos_web_12_settings_input","gray",15,"Arial,sans-serif",f"<h2>API settings</h2><p>Your secret key</p><input value=\"\" id=i><p style='color:#999'>Keep this key private.</p><script>document.getElementById('i').value='';</script>"))
    # negatives
    sha=lambda: rs("0123456789abcdef",40); uu=lambda: "%s-%s-%s-%s-%s"%(rs("0123456789abcdef",8),rs("0123456789abcdef",4),rs("0123456789abcdef",4),rs("0123456789abcdef",4),rs("0123456789abcdef",12))
    P.append(("neg_web_01_git_log","dark",13,"Consolas,monospace",f"<pre>commit {D(sha(),'git_sha')}\nAuthor: Dev &lt;dev@example.com&gt;\n    fix login bug\n\ncommit {D(sha(),'git_sha')}\nAuthor: Dev &lt;dev@example.com&gt;\n    add tests</pre>"))
    P.append(("neg_web_02_uuid_table","light",14,"Arial,sans-serif",f"<table><tr><th>ID</th><th>Name</th></tr><tr><td>{D(uu(),'uuid')}</td><td>Alice</td></tr><tr><td>{D(uu(),'uuid')}</td><td>Bob</td></tr><tr><td>{D(uu(),'uuid')}</td><td>Carol</td></tr></table>"))
    P.append(("neg_web_03_integrity","light",12,"Consolas,monospace",f"<pre>\"node_modules/left-pad\": {{\n  \"version\": \"1.3.0\",\n  \"integrity\": \"{D('sha512-'+rs(A+'+/',86)+'==','integrity')}\"\n}}</pre>"))
    P.append(("neg_web_04_long_url","light",15,"Arial,sans-serif",f"<p>Source: <a>{D('https://www.example.com/articles/2026/12/how-to-build-a-small-web-app-with-python-and-flask-step-by-step?utm_source=newsletter&ref=homepage','url')}</a></p><p>Colors: #1f2328, #0d1117, #ffffff</p>"))
    P.append(("neg_web_05_article","light",17,"Georgia,serif","<h1>Why the sea is salty</h1><p>Rivers carry small amounts of dissolved minerals from rocks into the ocean. Over millions of years, water evaporates and the salts stay behind, so the sea slowly becomes saltier. Order number 48213, tracking 7731 9920 4415.</p>"))
    P.append(("neg_web_06_paths","dark",14,"Consolas,monospace",f"<pre>C:\\Users\\student\\Desktop\\projects\\keyblur\\bench\\bench.py\n/home/student/projects/keyblur/testdata/images/pos_01.png\nMAC 3c:22:fb:9a:11:07  IPv6 fe80::1ff:fe23:4567:890a</pre>"))
    return P
rows=[]
import os; os.makedirs("img", exist_ok=True)
with sync_playwright() as p:
    br=p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--no-sandbox"])
    pg=br.new_page(viewport={"width":1280,"height":560})
    for name,theme,fs,font,body in build():
        pg.set_content(page(theme,fs,font,body)); pg.wait_for_timeout(80)
        out=pg.evaluate("""()=>[...document.querySelectorAll('span.S,span.D')].flatMap(e=>[...e.getClientRects()].map(r=>({role:e.className=='S'?'secret':'decoy',type:e.dataset.k,x0:r.left,y0:r.top,x1:r.right,y1:r.bottom,len:e.textContent.length,sha:e.textContent})))""")
        fn=name+".png"; pg.screenshot(path="img/"+fn)
        if "jpg" in name:
            Image.open("img/"+fn).convert("RGB").save("img/"+name+".jpg",quality=55); import os; os.remove("img/"+fn); fn=name+".jpg"
        for r in out:
            rows.append(dict(image=fn,role=r["role"],type=r["type"],x0=r["x0"],y0=r["y0"],x1=r["x1"],y1=r["y1"],text_len=r["len"],text_sha256=hashlib.sha256(r["sha"].encode()).hexdigest()[:16]))
    br.close()
with open("gt.csv","w",newline="") as f:
    w=csv.DictWriter(f,fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)
print(len(set(r["image"] for r in rows)),"images",sum(r["role"]=="secret" for r in rows),"secrets",sum(r["role"]=="decoy" for r in rows),"decoys")
