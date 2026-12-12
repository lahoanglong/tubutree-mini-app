# R44 – Đo tốc độ web (điện thoại)

## Cách đo
- Bản build local `apps/web` (`next build` + `next start`), nhánh `feat/tubu-r44-web-vitals`. Dữ liệu thật qua proxy chỉ-đọc có nhớ đệm tới API PROD (mỗi URL GET đúng 1 lần, tổng ~40 lượt GET công khai). Không đo trực tiếp lên PROD.
- Lighthouse 13 mặc định mobile (mô phỏng 4G chậm, CPU 4×), chỉ nhóm Performance, 3 lần mỗi trang, lấy số trung vị. Máy local nên TTFB gần 0; số tuyệt đối chỉ để so trước/sau.
- Lưu ý đo: lần đo đầu cho CLS 0,133 ở trang sản phẩm là do proxy chưa cho preflight CORS (khối Đánh giá báo lỗi rồi thử lại mỗi giây). Sửa proxy, đo lại: CLS 0 ở cả 5 trang. Không phải lỗi của site.

## Baseline (trước)
| Trang | Điểm | FCP ms | LCP ms | CLS | TBT ms | JS KB | Ảnh KB | Tổng KB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `/` | 99 | 1359 | 1605 | 0 | 28 | 996 | 1739 | 3094 |
| `/san-pham` | 99 | 1356 | 1601 | 0 | 0 | 770 | 102 | 1123 |
| `/san-pham/[slug]` | 99 | 1355 | 1905 | 0 | 8 | 573 | 241 | 1031 |
| `/cam-nang` | 91 | 1355 | 3405 | 0 | 1 | 445 | 498 | 1162 |
| `/cam-nang/[slug]` | 100 | 1357 | 1357 | 0 | 0 | 435 | 57 | 675 |

Phần tử LCP: `/` = ảnh thẻ sản phẩm đầu (đã preload + fetchpriority); `/san-pham/[slug]` = ảnh gallery (fetchpriority high); `/cam-nang` = ảnh thẻ bài đầu (webp 120 KB, trước đó chưa có fetchpriority). JS = tổng byte script Lighthouse thấy (chưa chia gzip).

Phát hiện: `/` tải 2 ảnh Shopee gốc 1024px (1031 KB + 495 KB); ô 56px của thẻ combo kéo ảnh 495 KB. API chỉ đổi cỡ ảnh Pancake/Cloudinary, không đổi ảnh Shopee.

## Cải thiện (2, đều web-only, 0 đổi giao diện/hành vi)
1. `perf(r44)` ảnh Shopee cho ô ≤160px dùng hậu tố `_tn` của CDN (320px, ~50 KB thay vì ~1 MB); lỗi thì `useSizedImage` lùi về ảnh gốc. Áp ô combo 56px và kệ ngang 128/148px. Thẻ lưới (`width` 360, ~166px trên điện thoại) CHƯA áp: cần đổi ngưỡng/srcset, để đợt sau.
2. `perf(r44)` Cẩm nang: thẻ bài `priority` thêm `fetchpriority=high`.

## Sau
| Trang | Điểm | LCP ms | CLS | TBT ms | Ảnh KB | Tổng KB |
|---|---:|---:|---:|---:|---:|---:|
| `/` | 99 | 1606 | 0 | 25 | **1283** (−456) | **2639** (−455) |
| `/san-pham` | 100 | 1603 | 0 | 2 | 102 | 1123 |
| `/san-pham/[slug]` | 99 | 1908 | 0 | 18 | 241 | 1031 |
| `/cam-nang` | 91 | 3441 | 0 | 7 | 498 | 1162 |
| `/cam-nang/[slug]` | 100 | 1359 | 0 | 4 | 57 | 675 |

Kết luận trung thực: lab đã gần trần (FCP 1,36 s đồng đều, CLS 0). Ảnh Trang chủ giảm 456 KB. LCP không đổi trong sai số (±40 ms); `/cam-nang` dao động 2,6–3,4 s giữa các lần chạy, fetchpriority không cho thấy lợi ích đo được trong lab (vẫn giữ vì đúng chuẩn LCP, 0 rủi ro).

## Gate
- `pnpm lint:parity` xanh. `tsc --noEmit` (web) exit 0.
- Ngân sách JS (`web-budget.cjs`): cả 6 route trong ngưỡng; thêm +77 B gzip ở `/`, `/san-pham`, PDP, giỏ, thanh toán; `/thanh-toan` 340.252 / 340.600 (còn 348 B).
- HTML `/` với dữ liệu PROD hôm nay: 217.119 B > trần 215.000 B (trước thay đổi: 217.144 B). Có sẵn từ trước, CI bỏ qua bước này vì không có dữ liệu thật. Cần xử lý riêng.
- vitest web (lib, components/mini, articles, home, cam-nang): 4668 qua, 2 đỏ có sẵn (`home-combos.spec` "khách chưa đăng nhập", `use-cart-badge-count.spec` "cấu hình công khai chưa về"), đỏ cả khi bỏ 2 thay đổi R44.
- Tràn ngang 360/768 (scrollWidth − clientWidth) trên 5 trang: 0 hết. Spec `layout-narrow.web` của e2e chưa chạy (cần API + DB e2e).

## Chưa làm (để đợt sau)
- Ảnh Shopee ở thẻ lưới 166px vẫn tải bản 1 MB (cần srcset `_tn` với bề rộng khai đúng).
- CSS chặn render (4 tệp, ước ~0,6 s mô phỏng): inline CSS tới hạn đổi HTML mọi trang, rủi ro cao hơn mức yêu cầu.
- Polyfill ~12 KB trong chunk 2309 (Array.at/flat): cần soi nguồn gốc.

# R45 – Thẻ lưới Shopee + kiểm PDP/Cẩm nang

## Đã làm
- `perf(r45)` ảnh Shopee ở ô lưới 161–360px (thẻ sản phẩm ~166px): `srcset` = bản `_tn` khai 340w + ảnh gốc 1024w, `sizes` theo ô (hoặc `sizes` nơi gọi truyền vào). `src` vẫn là ảnh gốc cho trình duyệt không hiểu srcset. Máy 1x/2x chọn `_tn` (~50 KB) thay vì ~1 MB.
- Đường lùi: `srcset` lỗi → thử lại ảnh gốc không srcset (`useSizedImage` / `fallBackToOriginal`) → mới rơi về hình lá. Ảnh ngoài CDN Shopee, ảnh đã có `_tn`, ô ≤160px và ô >360px không đổi. `uploadedOnly` vẫn chặn.
- Spec mới: `image-src.spec.ts` (srcset, ngoài Shopee, ô to, uploadedOnly), `product-image.spec.tsx` (3 bậc lùi).

## Kiểm PDP / Cẩm nang (đọc mã, không đổi)
- `/san-pham/[slug]`: ảnh gallery đầu đã `fetchPriority=high`, kích thước khai báo; video/đánh giá/liên quan nằm dưới màn đầu.
- `/cam-nang/[slug]`: ảnh đầu đã `fetchPriority` (R44); `/cam-nang` thẻ bài đầu `priority` + `fetchpriority=high` (R44).
- Không cần sửa thêm.

## Số đo
- CHƯA đo lại Lighthouse R45: proxy chỉ-đọc tới API PROD của R44 không còn trên máy, dựng lại là đọc PROD cần chủ cho phép. Không bịa số. Ước tính theo R44: mỗi thẻ lưới Shopee giảm ~1 MB → ~50 KB; LCP lab dự kiến không đổi (lab đã gần trần).
- Đo bằng build local `next build` thật: ngân sách JS (`web-budget.cjs`) cả 6 route trong ngưỡng; `/thanh-toan` 340.314 / 340.600 (+62 B so R44, còn 286 B).

## Gate
- `pnpm lint:parity` xanh; `tsc --noEmit` web sạch; eslint file đã chạm sạch.
- vitest web (lib, components/mini, product-gallery, home, shop-page, campaign, catalog): 364 file, 4860 qua, 0 đỏ.
- Mini App không đổi (chỉ `apps/web`) nên không chạy `bundle-budget` Mini.
