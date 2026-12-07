/* =====================================================================
   sw.js – Service worker của UPMD: cho phép mở ứng dụng khi không có mạng.
   - Trang và mã của ứng dụng: lấy bản mới trên mạng trước, mất mạng thì dùng bản đã lưu.
   - Thư viện (vendor/) và phông chữ (fonts/): lưu kèm ứng dụng, nội dung cố định theo phiên bản,
     nên lấy bản đã lưu trước cho nhanh. KaTeX, Mermaid chỉ được lưu khi tài liệu cần tới.
   - Mọi thứ ở trang khác (tệp mở từ link, ảnh trên web…) đi thẳng ra mạng, không lưu.
   Đổi VER khi cần xóa bộ nhớ đệm cũ (bắt buộc khi thay tệp trong vendor/ hoặc fonts/).
   ===================================================================== */
var VER = 'upmd-v4'; // v4: thư viện và phông chữ lưu kèm ứng dụng, không dùng CDN
var SHELL = ['./', './js/core.js', './js/render.js', './app.js', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png',
  './vendor/marked.min.js', './vendor/purify.min.js', './vendor/highlight.min.js', './fonts/fonts.css'];
var STATIC = /\/(vendor|fonts)\//;

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VER).then(function (c) {
    // lưu từng tệp riêng: một tệp lỗi không làm hỏng cả lần cài
    return Promise.all(SHELL.map(function (u) { return c.add(u).catch(function () {}); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== VER; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function putCache(req, res) {
  if (res && res.ok && !res.redirected) {
    var copy = res.clone();
    caches.open(VER).then(function (c) { c.put(req, copy); });
  }
  return res;
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // trang khác: để trình duyệt tự xử lý

  // trang chính: mạng trước, mất mạng thì dùng bản đã lưu
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(function (res) { return putCache('./', res); })
      .catch(function () { return caches.match('./'); }));
    return;
  }

  // thư viện và phông chữ: bản đã lưu trước
  if (STATIC.test(url.pathname)) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(function (hit) {
      return hit || fetch(req).then(function (res) { return putCache(req, res); });
    }));
    return;
  }

  // mã của ứng dụng: mạng trước
  e.respondWith(fetch(req).then(function (res) { return putCache(req, res); })
    .catch(function () { return caches.match(req, { ignoreSearch: true }); }));
});
