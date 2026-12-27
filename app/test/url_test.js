// Plain repository / page addresses must NOT be hidden; URLs that carry a secret must be. node test/url_test.js
const { detectFromLines } = require('../src/detect');
const L = (txt) => { let x = 100; return [txt.split(' ').map((t) => { const w = { t, x0: x, y0: 10, x1: x + t.length * 10, y1: 30 }; x += t.length * 10 + 8; return w; })]; };
const keep = ['https://github.com/xk93jd82hfk29dj3/a8f3k29dj4h2x9q1', 'github.com/Qw8Er5Ty2Ui9Op3As/Zx7Cv1Bn4Mk8Lj2Hg3', 'https://github.com/oomer583/keyblur', 'From https://github.com/oomer583/Octo-arms-mcp.git', 'git@github.com:oomer583/keyblur.git',
  'github.com/oomer583/keyblur/releases/tag/v0.1.0', 'https://arbiter-hacks-v1.devpost.com/', 'https://learn.microsoft.com/en-us/answers/questions/1000962/gpo-change'];
// built from pieces on purpose: a complete webhook-shaped string in a committed file is blocked by GitHub's secret scanning
const hide = ['https://gist.github.com/oomer583/' + 'a8f3k29dj4h2x9q1b7c6d5e4f3a2b1c0', 'https://github.com/org/repo/raw/main/x?token=' + 'Zx9Kq2Lm7Rt4Vb8N', 'https://hooks.slack' + '.com/services/' + 'T01ABCDEF' + '/B02GHIJKL/' + 'Xy7Kq2Lm9Rt4Vb8Nc3Wd6Yh1', 'https://example.com/files/aB3dE6gH9jK2mN5pQ8sT1vW4yZ7cF0hJ3lN6',
  'https://s3.amazonaws.com/bucket/Zx9Kq2Lm7Rt4Vb8Nc3Wd6Yh1Jf5Pg0', 'https://api.example.com/v1/items?api_key=Zx9Kq2Lm7Rt4Vb8N', 'postgres://admin:Kj82mQw9xTz@db.example.com:5432/app'];
let bad = 0;
for (const t of keep) if (detectFromLines(L(t)).length) { bad++; console.log('FAIL (hidden by mistake):', t); }
for (const t of hide) if (!detectFromLines(L(t)).length) { bad++; console.log('FAIL (not hidden):', t); }
console.log(bad ? 'URL TEST FAILED' : `URL test ok (${keep.length} kept, ${hide.length} hidden)`); process.exit(bad ? 1 : 0);
