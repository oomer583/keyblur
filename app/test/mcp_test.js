// End-to-end test of the MCP server over stdio: node test/mcp_test.js <good.png> <degraded.png> <fakes.txt>
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const fs = require('fs'), path = require('path'), os = require('os');
const { createOcr } = require('../src/ocr');
const [good, bad, fakesFile] = process.argv.slice(2);
let fails = 0; const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
(async () => {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(__dirname, '..', 'src', 'mcp.js')] }));
  const tools = (await c.listTools()).tools; check(tools.length === 1 && tools[0].name === 'redact_image', 'one tool: redact_image');
  const call = async (args) => { const r = await c.callTool({ name: 'redact_image', arguments: args }); const t = JSON.parse(r.content.find((x) => x.type === 'text').text); return { r, t, img: r.content.find((x) => x.type === 'image') }; };

  let x = await call({ path: path.resolve(good) });
  check(x.t.status === 'redacted' && x.img && x.t.secretsFound > 0, `good screenshot: redacted, ${x.t.secretsFound} regions`);
  check(!JSON.stringify(x.t).match(/ghp_|sk-proj|Kj82|Hx7q/), 'metadata never contains secret text');
  const outPng = path.join(os.tmpdir(), 'mcp_out.png'); fs.writeFileSync(outPng, Buffer.from(x.img.data, 'base64'));
  const o = await createOcr(); const lines = await o.ocr(fs.readFileSync(outPng)); await o.close();
  const txt = lines.map((l) => l.map((w) => w.t).join('')).join(' ');
  const leaks = []; for (const f of fs.readFileSync(fakesFile, 'utf8').split('\n').filter(Boolean)) for (let i = 0; i + 6 <= f.length; i++) if (txt.includes(f.slice(i, i + 6))) leaks.push(f.slice(i, i + 6));
  check(leaks.length === 0, 'returned image: no readable piece of any fake secret ' + leaks.join(','));

  x = await call({ path: path.resolve(bad) });
  check(x.t.status === 'needs_user_review' && !x.img && x.t.warnings.length > 0, 'degraded image: needs_user_review, NO image returned (' + x.t.warnings[0] + ')');
  x = await call({ path: path.resolve(bad), user_confirmed: true });
  check(x.t.status === 'redacted' && x.img, 'degraded image + user_confirmed: redacted image returned');

  for (const [p, why] of [['relative.png', 'relative path'], ['/etc/passwd', 'not an image'], ['/nonexistent/a.png', 'missing file']]) {
    x = await call({ path: p }); check(x.r.isError && !x.img, 'rejected: ' + why);
  }
  await c.close(); console.log(fails ? 'MCP TEST FAILED' : 'MCP TEST ok'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
