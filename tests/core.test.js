/* Kiểm thử phần logic thuần (js/core.js). Chạy:  node --test tests/
   Không cần cài thêm gì: dùng bộ kiểm thử có sẵn của Node (từ bản 18). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/core.js');

/* ---------- Chữ, băm, tên tệp ---------- */
test('norm: bỏ BOM và đổi xuống dòng Windows/Mac cũ về \\n', () => {
  assert.equal(C.norm('﻿a\r\nb\rc'), 'a\nb\nc');
});

test('hash: ổn định, khác nội dung thì khác mã, có kèm độ dài', () => {
  assert.equal(C.hash('xin chào'), C.hash('xin chào'));
  assert.notEqual(C.hash('xin chào'), C.hash('xin chao'));
  assert.match(C.hash('abc'), /^[0-9a-f]+\.3$/);
  // cùng nội dung, khác kiểu xuống dòng => sau norm thì trùng
  assert.equal(C.hash(C.norm('a\r\nb')), C.hash(C.norm('a\nb')));
});

test('esc: thoát ký tự HTML', () => {
  assert.equal(C.esc('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
});

test('uniqueName: thêm số thứ tự chưa dùng', () => {
  assert.equal(C.uniqueName('a.md', ['a.md']), 'a (2).md');
  assert.equal(C.uniqueName('a.md', ['a.md', 'a (2).md', 'a (3).md']), 'a (4).md');
  assert.equal(C.uniqueName('README', ['README']), 'README (2)');
});

test('readMins: ~200 từ mỗi phút, tối thiểu 1 phút', () => {
  assert.equal(C.readMins('một hai'), 1);
  assert.equal(C.readMins(Array(1000).fill('từ').join(' ')), 5);
});

test('isMdFile / isImgFile', () => {
  assert.ok(C.isMdFile({ name: 'Ghi Chu.MD' }));
  assert.ok(C.isMdFile({ name: 'x', type: 'text/markdown' }));
  assert.ok(!C.isMdFile({ name: 'a.pdf', type: 'application/pdf' }));
  assert.ok(C.isImgFile({ name: 'a.JPEG' }));
  assert.ok(C.isImgFile({ name: 'blob', type: 'image/png' }));
  assert.ok(!C.isImgFile({ name: 'a.md', type: '' }));
});

test('dayLabel: nhóm theo ngày', () => {
  const now = new Date(2026, 5, 15, 10).getTime(), day = 864e5;
  assert.equal(C.dayLabel(now - 3600e3, now), 'Hôm nay');
  assert.equal(C.dayLabel(now - day, now), 'Hôm qua');
  assert.equal(C.dayLabel(now - 5 * day, now), '7 ngày qua');
  assert.equal(C.dayLabel(now - 20 * day, now), '30 ngày qua');
  assert.equal(C.dayLabel(new Date(2025, 0, 3).getTime(), now), 'Tháng 1/2025');
});

/* ---------- Gập chữ không dấu ---------- */
test('fold: bỏ dấu, chữ thường, giữ nguyên độ dài', () => {
  const s = 'Đường Phố Ẩm Thực';
  assert.equal(C.fold(s), 'duong pho am thuc');
  assert.equal(C.fold(s).length, s.length);
});

test('foldMap: xử lý chữ dạng NFD và ánh xạ đúng vị trí gốc', () => {
  const nfd = 'Việt Nam'.normalize('NFD'); // dấu là ký tự riêng
  const f = C.foldMap(nfd);
  assert.equal(f.s, 'viet nam');
  const i = f.s.indexOf('nam');
  assert.equal(nfd.slice(f.map[i], f.map[i + 2] + 1), 'Nam');
});

test('slugify: tên mục không dấu, không trùng', () => {
  const used = {};
  assert.equal(C.slugify('Cài đặt nhanh', used), 'cai-dat-nhanh');
  assert.equal(C.slugify('Cài đặt nhanh', used), 'cai-dat-nhanh-2');
  assert.equal(C.slugify('!!!', used), 'muc');
  assert.equal(C.slugify('  Hello, World!  ', {}), 'hello-world');
});

/* ---------- Neo và gắn lại chú thích ---------- */
function annOn(text, quote, extra) {
  const s = text.indexOf(quote);
  assert.ok(s >= 0, 'đoạn trích phải có trong văn bản');
  const a = Object.assign({ id: 'a' + s, s, e: s + quote.length, t: 'hl', c: 'y' }, extra);
  C.anchor(a, text);
  return a;
}

test('anchor: lưu đoạn trích và ngữ cảnh hai bên', () => {
  const p = 'Mở đầu. Đây là câu cần đánh dấu. Kết thúc.';
  const a = annOn(p, 'câu cần đánh dấu');
  assert.equal(a.q, 'câu cần đánh dấu');
  assert.ok(p.slice(0, a.s).endsWith(a.pre));
  assert.ok(p.slice(a.e).startsWith(a.suf));
  assert.ok(a.pre.length <= C.CTX && a.suf.length <= C.CTX);
});

test('reanchor: thêm chữ phía trước => chú thích dời theo', () => {
  const p0 = 'Đoạn một.\n\nĐoạn hai có ý quan trọng.\n\nĐoạn ba.';
  const rec = { anns: [annOn(p0, 'ý quan trọng')], plen: p0.length };
  const p1 = 'Lời mở đầu mới rất dài được thêm vào.\n\n' + p0;
  const r = C.reanchor(rec, p1);
  assert.equal(r.kept, 1);
  assert.equal(r.lost, 0);
  assert.equal(r.moved, 1);
  const a = rec.anns[0];
  assert.equal(p1.slice(a.s, a.e), 'ý quan trọng');
});

test('reanchor: đoạn trích lặp lại => chọn chỗ có ngữ cảnh khớp', () => {
  const p0 = 'Mục A: xem thêm. Mục B: xem thêm. Mục C: xem thêm.';
  const a = annOn(p0, 'xem thêm', {});
  // chọn lần xuất hiện thứ hai (Mục B)
  a.s = p0.indexOf('xem thêm', p0.indexOf('Mục B')); a.e = a.s + 'xem thêm'.length; C.anchor(a, p0);
  const rec = { anns: [a], plen: p0.length };
  const p1 = 'Thêm. ' + p0;
  C.reanchor(rec, p1);
  const b = rec.anns[0];
  assert.equal(p1.slice(b.s, b.e), 'xem thêm');
  assert.ok(p1.slice(0, b.s).endsWith('Mục B: '));
});

test('reanchor: khác khoảng trắng / hoa thường vẫn tìm được', () => {
  const p0 = 'Trước. Học máy là một nhánh của AI. Sau.';
  const rec = { anns: [annOn(p0, 'Học máy là một nhánh')], plen: p0.length };
  const p1 = 'Trước. HỌC  MÁY là\nmột nhánh của AI. Sau.';
  const r = C.reanchor(rec, p1);
  assert.equal(r.kept, 1);
  const a = rec.anns[0];
  assert.equal(p1.slice(a.s, a.e), 'HỌC  MÁY là\nmột nhánh');
});

test('reanchor: sửa giữa đoạn dài => khớp phần đầu và phần cuối', () => {
  const q = 'Thuật toán sắp xếp nhanh chia mảng thành hai phần quanh một phần tử chốt';
  const p0 = 'Mở đầu. ' + q + '. Kết.';
  const rec = { anns: [annOn(p0, q)], plen: p0.length };
  const p1 = 'Mở đầu. ' + q.replace('chia mảng', 'tách dãy số') + '. Kết.';
  const r = C.reanchor(rec, p1);
  assert.equal(r.kept, 1);
  const a = rec.anns[0];
  assert.ok(p1.slice(a.s, a.e).startsWith('Thuật toán sắp xếp'));
  assert.ok(p1.slice(a.s, a.e).endsWith('phần tử chốt'));
});

test('reanchor: đoạn bị xóa => chuyển sang "bị lạc", có lại thì gắn lại được', () => {
  const p0 = 'Câu thứ nhất. Câu sẽ bị xóa đi mất. Câu cuối.';
  const rec = { anns: [annOn(p0, 'Câu sẽ bị xóa đi mất')], plen: p0.length };
  const p1 = 'Câu thứ nhất. Câu cuối.';
  let r = C.reanchor(rec, p1);
  assert.equal(r.lost, 1);
  assert.equal(r.lostNew, 1);
  assert.equal(rec.anns.length, 0);
  assert.equal(rec.lost.length, 1);
  // nội dung được khôi phục => chú thích bị lạc tự quay về
  r = C.reanchor(rec, p0);
  assert.equal(r.back, 1);
  assert.equal(rec.lost.length, 0);
  assert.equal(p0.slice(rec.anns[0].s, rec.anns[0].e), 'Câu sẽ bị xóa đi mất');
});

test('fillAnchors / noQ: chỉ điền neo cho chú thích chưa có', () => {
  const p = 'abc def ghi';
  const rec = { anns: [{ s: 4, e: 7 }, { s: 0, e: 3, q: 'giữ nguyên' }] };
  assert.ok(C.noQ(rec.anns[0]));
  C.fillAnchors(rec, p);
  assert.equal(rec.anns[0].q, 'def');
  assert.equal(rec.anns[1].q, 'giữ nguyên');
  assert.equal(rec.plen, p.length);
});

/* ---------- Đường dẫn trong thư mục ---------- */
test('normPath / dirOf / joinPath', () => {
  assert.equal(C.normPath('a/./b/../c/%C3%A1nh.png'), 'a/c/ánh.png');
  assert.equal(C.dirOf('docs/guide/intro.md'), 'docs/guide');
  assert.equal(C.dirOf('README.md'), '');
  assert.equal(C.joinPath('docs/guide', '../img/a.png?raw=1#x'), 'docs/img/a.png');
  assert.equal(C.joinPath('proj/docs', '/img/a.png'), 'proj/img/a.png');
  assert.equal(C.joinPath('docs', 'https://x.com/a.png'), null);
  assert.equal(C.joinPath('docs', '#muc'), null);
  assert.equal(C.joinPath('docs', 'data:image/png;base64,xx'), null);
});

test('refsOf: lấy đường dẫn tương đối của ảnh và link tham chiếu', () => {
  const md = [
    '![a](img/a.png)',
    '![b]( <img/b c.png> )',
    '<img alt="x" src="./img/c.jpg">',
    '![web](https://x.com/d.png)',
    '[ref]: ../shared/e.svg "tiêu đề"',
  ].join('\n');
  assert.deepEqual(C.refsOf(md).sort(), ['../shared/e.svg', './img/c.jpg', 'img/a.png', 'img/b'].sort());
});

/* ---------- Link GitHub / GitLab / Gist ---------- */
test('rawUrl: đổi link trang xem sang link tệp gốc', () => {
  assert.equal(C.rawUrl('https://github.com/u/r/blob/main/docs/a.md'), 'https://raw.githubusercontent.com/u/r/main/docs/a.md');
  assert.equal(C.rawUrl('https://github.com/u/r'), 'https://raw.githubusercontent.com/u/r/HEAD/README.md');
  assert.equal(C.rawUrl('https://github.com/u/r.git'), 'https://raw.githubusercontent.com/u/r/HEAD/README.md');
  assert.equal(C.rawUrl('https://gitlab.com/g/sub/p/-/blob/main/a.md'), 'https://gitlab.com/g/sub/p/-/raw/main/a.md');
  assert.equal(C.rawUrl('https://gist.github.com/u/0123abcd'), 'https://gist.githubusercontent.com/u/0123abcd/raw');
  assert.equal(C.rawUrl('https://example.com/a.md'), 'https://example.com/a.md');
});

test('blobOf / hostOf / nameOf / isMdUrl', () => {
  assert.equal(C.blobOf('https://raw.githubusercontent.com/u/r/main/a.png'), 'https://github.com/u/r/blob/main/a.png');
  assert.equal(C.hostOf('https://www.example.com/x'), 'example.com');
  assert.equal(C.hostOf('không phải link'), '');
  assert.equal(C.nameOf('https://raw.githubusercontent.com/u/r/main/Ghi%20ch%C3%BA.md'), 'Ghi chú.md');
  assert.equal(C.nameOf('https://gist.githubusercontent.com/u/abc/raw'), 'abc.md');
  assert.ok(C.isMdUrl('https://x.com/a.markdown?x=1#h'));
  assert.ok(!C.isMdUrl('https://x.com/a.html'));
});

/* ---------- Đọc thành tiếng ---------- */
test('ttsLangOf: nhận ra tài liệu tiếng Việt / tiếng Anh', () => {
  assert.equal(C.ttsLangOf('Hôm nay trời đẹp, chúng ta cùng học lập trình.'), 'vi');
  assert.equal(C.ttsLangOf('This is a short guide to the tool and how to use it.'), 'en');
  assert.equal(C.ttsLangOf('1234 ---'), 'vi');
});

test('ttsLangFor: câu không dấu trong tài liệu Việt vẫn đọc giọng Việt', () => {
  assert.equal(C.ttsLangFor('Cài đặt', 'en'), 'vi');
  assert.equal(C.ttsLangFor('Python Flask API', 'vi'), 'vi');
  assert.equal(C.ttsLangFor('This is the way to use it', 'vi'), 'en');
  assert.equal(C.ttsLangFor('Python Flask API', 'en'), 'en');
});

test('ttsChunk: cắt đoạn dài, không mất chữ', () => {
  const long = Array(120).fill('Đây là một câu khá dài để thử.').join(' ');
  const parts = C.ttsChunk(long);
  assert.ok(parts.length > 1);
  parts.forEach(p => assert.ok(p.length <= 200, 'đoạn quá dài: ' + p.length));
  assert.equal(parts.join(' ').replace(/\s+/g, ' '), long.replace(/\s+/g, ' '));
  const noSpace = 'x'.repeat(450);
  assert.deepEqual(C.ttsChunk(noSpace).map(s => s.length), [200, 200, 50]);
});

test('voiceScore: giọng tự nhiên tiếng Việt được ưu tiên', () => {
  const vs = [
    { name: 'Microsoft An - Vietnamese (Vietnam)', lang: 'vi-VN', localService: true },
    { name: 'Google Tiếng Việt', lang: 'vi-VN', localService: false },
    { name: 'Microsoft HoaiMy Online (Natural) - Vietnamese (Vietnam)', lang: 'vi-VN', localService: false },
    { name: 'Linh', lang: 'vi-VN', localService: true },
  ];
  const best = vs.slice().sort((a, b) => C.voiceScore(b) - C.voiceScore(a));
  assert.equal(best[0].name, vs[2].name);
  assert.equal(best[best.length - 1].name, vs[0].name);
  assert.ok(C.isNatural(vs[2]) && !C.isNatural(vs[3]));
  assert.equal(C.shortName(vs[2]), 'HoaiMy Online (Natural)');
  assert.ok(C.isLang({ lang: 'vi_VN' }, 'vi'));
  assert.ok(!C.isLang({ lang: 'en-US' }, 'vi'));
});

test('platform: nhận diện thiết bị để hướng dẫn cài giọng', () => {
  const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
  assert.equal(C.platform(win, 0), 'win');
  assert.equal(C.platform(win + ' Edg/120', 0), 'win-edge');
  assert.equal(C.platform('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 5), 'ios');
  assert.equal(C.platform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), 'ios'); // iPad giả làm Mac
  assert.equal(C.platform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), 'mac');
  assert.equal(C.platform('Mozilla/5.0 (Linux; Android 14)', 5), 'android');
  assert.equal(C.platform('Mozilla/5.0 (X11; CrOS x86_64)', 0), 'chromeos');
  assert.equal(C.platform('', 0), 'linux');
});

/* ---------- Tra từ ---------- */
test('lookupLinks: chọn đúng từ điển và chiều dịch', () => {
  const en = C.lookupLinks('algorithm', 'vi');
  assert.equal(en[0][0], 'Từ điển');
  assert.match(en[0][1], /cambridge\.org\/.*\/algorithm$/);
  assert.match(en[1][1], /tl=vi/);
  const vi = C.lookupLinks('thuật toán', 'vi');
  assert.match(vi[0][1], /vi\.wiktionary\.org/);
  assert.match(vi[1][1], /tl=en/);
  const sentence = C.lookupLinks('one two three four', 'en');
  assert.notEqual(sentence[0][0], 'Từ điển'); // câu dài: không tra từ điển
  assert.ok(sentence.every(l => l[1].startsWith('https://')));
});
