# Thư viện đi kèm

Các tệp trong thư mục này được tải nguyên bản từ CDN chính thức, không sửa đổi.
Mã SRI (sha384) của mỗi tệp đã được đối chiếu khớp với mã dùng trong `index.html` và `app.js`.

| Tệp | Phiên bản | Nguồn | Giấy phép |
|---|---|---|---|
| `marked.min.js` | marked 12.0.2 | cdnjs | MIT |
| `purify.min.js` | DOMPurify 3.1.6 | cdnjs | Apache 2.0 hoặc MPL 2.0 |
| `highlight.min.js` | highlight.js 11.9.0 | cdnjs | BSD-3-Clause |
| `mermaid.min.js` | Mermaid 10.9.1 | jsDelivr (npm) | MIT |
| `katex/` (js, css, phông .woff2) | KaTeX 0.16.9 | jsDelivr (npm) | MIT, xem `katex/LICENSE` |

Phông chữ trong `../fonts/` (Literata, JetBrains Mono, Atkinson Hyperlegible) tải từ Google Fonts,
dùng giấy phép SIL Open Font License 1.1.

**Khi nâng phiên bản:** thay tệp, tính lại SRI (`openssl dgst -sha384 -binary tệp | openssl base64 -A`),
cập nhật mã trong `index.html` / `app.js`, và đổi `VER` trong `sw.js`.
