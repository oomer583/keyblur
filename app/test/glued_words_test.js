// Plain words glued together by OCR (tiny word gap + "ı" read as "1") must NOT be hidden as a key. node test/glued_words_test.js
const { detectFromLines } = require('../src/detect');
// words with an explicit 5 px gap (below the 0.30*height space threshold), like the real false positive
const W = (parts) => { let x = 59; return [parts.map(([t, gap]) => { const w = { t, x0: x, y0: 699.5, x1: x + t.length * 9, y1: 723 }; x += t.length * 9 + gap; return w; })]; };
const keep = [
  W([['Loglar1', 5], ['yapistirirken', 5.5], ['terminalde', 13], ['cls', 13], ['sonrasi', 5]]),
  W([['Onemli1', 5], ['olanlarigoster', 5]]),
];
// built from pieces on purpose (GitHub secret scanning)
const key = ['Zx9Qw3Rt7Yu1Io5Pa8Sd2Fg4Hj6Kl0Mn'].join('');
const hide = [W([['token:', 13], [key, 5]]), W([['api_key=' + ['k3j9x8f2m1q7z5w4n6b0v8c2'].join(''), 5]])];
let bad = 0;
keep.forEach((l, i) => { if (detectFromLines(l).length) { bad++; console.log('FAIL (hidden by mistake) #' + i); } });
hide.forEach((l, i) => { if (!detectFromLines(l).length) { bad++; console.log('FAIL (not hidden) #' + i); } });
console.log(bad ? 'GLUED WORDS TEST FAILED' : `glued words test ok (${keep.length} kept, ${hide.length} hidden)`); process.exit(bad ? 1 : 0);
