# W122: đo hiệu năng web trên điện thoại (lab, cục bộ), 04/12/2026

Kết luận ngắn: ở mức đo được, web khổ điện thoại đã sát mức sàn của bản dựng này (CLS 0, TBT dưới 50 ms, ảnh LCP có preload `fetchPriority=high`, font preload, CSS ~39 kB gzip trong 4 tệp). Không tìm thấy lỗi CLS/LCP nào để sửa, nên wave này KHÔNG đổi mã. Số dưới đây là mốc "trước" cho các wave sau so sánh.

## Cách đo (không chạm PROD)
- Gốc `origin/main` 30342da7c. API build từ chính nhánh, chạy trên máy với Postgres Docker `tubutree_perf` (1.544 sản phẩm dữ liệu giả) + Redis tạm.
- Ảnh sản phẩm giả trỏ về máy chủ ảnh cục bộ (JPEG 800×800 ~4 kB), để ảnh LCP tải được. Kích thước ảnh thật lớn hơn nên LCP thật sẽ cao hơn con số này.
- Web: `next build` + `next start -p 3132` với `NEXT_PUBLIC_API_BASE_URL=http://localhost:3001/api`.
- Công cụ có sẵn của repo: `scripts/perf/lab-vitals.mjs` (Chromium của Playwright, 390×844 có cảm ứng, CPU chậm 4 lần, mạng Slow 4G như Lighthouse mobile, mỗi lần một ngữ cảnh trống, trung vị 5 lần). Không chạy `lighthouse` bản npm (cần tải mạng); lab-vitals đo cùng các chỉ số LCP/CLS/TBT.
```bash
bash scripts/perf/warm-routes.sh http://localhost:3132
node scripts/perf/lab-vitals.mjs --base http://localhost:3132 --api http://localhost:3001 --runs 5 --net slow4g \
  --pages /,/san-pham,/san-pham/<slug>,/gio-hang,/vuon-xanh,/ban-chay
```
Chế độ `--signed-in` của công cụ ghép API qua https nên không dùng được với API cục bộ http: chưa đo khách đã đăng nhập.

## Số đo (Slow 4G, CPU ×4, khách chưa đăng nhập)
| Trang | HTML gzip (B) | FCP = LCP (ms) | CLS | TBT (ms) | Tác vụ dài | First Load JS (build) |
|---|---:|---:|---:|---:|---|---:|
| `/` | 29.044 | 1.708 | 0 | 17 | 2 / 117 ms | 300 kB |
| `/san-pham` | 23.194 | 1.704 | 0 | 5 | 1 / 56 ms | 233 kB |
| `/san-pham/<slug>` | 29.912 | 1.684 | 0,0001 | 47 | 2 / 147 ms | 305 kB |
| `/gio-hang` | 15.845 | 1.636 | 0 | 0 | 1 / 50 ms | 264 kB |
| `/vuon-xanh` | 17.545 | 1.652 | 0 | 0 | 1 / 50 ms | (không in) |
| `/ban-chay` | 28.667 | 1.768 | 0 | 1 | 2 / 100 ms | 208 kB |
JS dùng chung của mọi trang: 106 kB.

## Vì sao không sửa
- LCP trùng FCP (~1,7 s): ảnh LCP đã vẽ ngay lúc có nội dung đầu tiên; thời gian còn lại là vòng mạng + CSS chặn vẽ của mô phỏng Slow 4G.
- Ảnh LCP của trang chủ và trang danh sách có `<link rel="preload" as="image" fetchPriority="high">`; 3 font preload; `polyfills` là `noModule` (trình duyệt mới không tải).
- CSS chặn vẽ: 4 tệp, tổng ~39 kB gzip. JS phụ thuộc gọn (`react-query`, `lucide-react`, `@sentry/browser`, `@zxing/library`, `qrcode`).
- CLS: 0 trên mọi trang khách; 0,0001 ở trang sản phẩm (không đáng kể).

## Chưa làm / có thể xem tiếp
- Trang chủ nạp thêm ~50 tệp JS do Next tự prefetch link nhìn thấy sau khi `load` (tổng 92 tệp, 2,2 MB chưa nén lúc mạng rảnh, chỉ 42 tệp là JS khởi đầu). Không làm chậm LCP đo được, nhưng cạnh tranh băng thông mạng yếu; thử `prefetch={false}` cho link dưới màn hình cần đo LCP/TBT thật trước/sau trên thiết bị thật.
- Đo khách đã đăng nhập (giỏ, tài khoản): cần chế độ cục bộ http cho `signed-in-fixtures.mjs`.
- Đo trên ảnh thật (kích thước thật) và thiết bị thật: số ở đây chỉ là mô phỏng.
