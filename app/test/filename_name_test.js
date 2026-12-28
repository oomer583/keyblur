'use strict';
// File names and "Name1234" user names are not secrets and must stay visible; random keys next to them must still be hidden.
// All values below are made up.
const { detectFromLines } = require('../src/detect');

const hits = (s) => {
  let x = 0;
  const line = s.split(' ').map((t) => { const w = { t, x0: x, y0: 10, x1: x + t.length * 8, y1: 24 }; x += t.length * 8 + 8; return w; });
  return detectFromLines([line]);
};

const rnd = ['Zk3pQ9', 'xL2mVb', '7NwT4y', 'RsHj8c'].join('');
const keep = [
  'renaming the files from "Screenshot_2026-12-23_at_3.14.15_PM.png" to a searchable name',
  'saved as Screenshot_2026-12-23_at_3.14.15_PM.png today',
  'from \u201cScreenshot_2026-12-23_at_3.14.15_PM.png\u201d to a',
  'from \u201cfinal_report_for_the_big_client_v2.pdf\u201d to a',
  'report_final_2026-12-23_v2_approved_by_me.pdf',
  'reddit.com/user/FakeInteraction4417/',
  'redditcom/user/FakeInteraction4417/',
  'https://www.reddit.com/user/FakeInteraction4417/',
  'https://www.reddit.com/user/FakeInteraction4417/comments/',
  'https://www.reddit.com/u/FakeInteraction4417',
];
const hide = [
  'api key ' + rnd,
  'https://example.com/reset?token=' + rnd,
  'https://example.com/files/' + rnd + '/download',
  'client_secret=' + rnd,
  'redditcom/user/' + rnd + '/',
];

let bad = 0;
for (const s of keep) { const r = hits(s); if (r.length) { bad++; console.log('FAIL (should stay visible):', s, '->', r.map((q) => q.kind).join(',')); } }
for (const s of hide) { const r = hits(s); if (!r.length) { bad++; console.log('FAIL (should be hidden):', s); } }
console.log(bad ? 'FILENAME/NAME TEST FAILED' : 'filename/name test ok (' + keep.length + ' kept, ' + hide.length + ' hidden)');
process.exit(bad ? 1 : 0);
