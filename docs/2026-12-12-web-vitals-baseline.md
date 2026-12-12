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

# R45b – Đo lại sau R45 (12/12)

## Cách đo
- Chủ cho phép đọc PROD qua proxy (12/12). Proxy mới chỉ-đọc: chỉ chuyển GET tới API PROD, nhớ đệm; OPTIONS trả tại chỗ; POST/PUT/PATCH/DELETE bị chặn 405, không chuyển (49 lượt POST của trang, đều bị chặn). Không đăng nhập, không đặt đơn. 136 lượt GET (131 URL khác nhau) tới API PROD, sau đó đọc từ bộ nhớ đệm.
- Build local `next build` + `next start`, mọi biến Pixel/FB để trống. Đã kiểm HTML cả 5 trang: 0 chỗ có `fbq` / `connect.facebook.net`. Không chạy Lighthouse vào domain PROD.
- Lighthouse 13 mobile (mặc định), chỉ Performance, 3 lần mỗi trang, lấy trung vị. Slug mẫu: `nuoc-rua-chen-fuwa3e-500ml-185d77`, `thong-gio-va-bao-ho-khi-don-dep` (slug R44 không còn ghi lại; dữ liệu PROD hôm nay cũng khác hôm R44, nên số tuyệt đối không so thẳng với bảng R44).

## Sau R45 (HEAD b45c2bbae)
| Trang | Điểm | FCP ms | LCP ms (3 lần) | CLS | TBT ms | JS KB | Ảnh KB | Tổng KB |
|---|---:|---:|---|---:|---:|---:|---:|---:|
| `/` | 79 | 1357 | 5591 (5432/5594/5591) | 0 | 15 | 996 | **302** | 1654 |
| `/san-pham` | 86 | 1363 | 4172 (4696/4172/3824) | 0 | 0 | 770 | 102 | 1120 |
| `/san-pham/[slug]` | 89 | 1509 | 3678 (3516/5879/3678) | 0 | 9 | 574 | 1532 | 2335 |
| `/cam-nang` | 81 | 1356 | 5051 (5051/5887/4981) | 0 | 0 | 445 | 498 | 1159 |
| `/cam-nang/[slug]` | 100 | 1357 | 1357 | 0 | 0 | 435 | 51 | 667 |

## So sánh A/B cùng ngày, cùng dữ liệu (bản trước R45 = chỉ `image-src.ts` cũ)
| Trang | Bản | Điểm | LCP ms (3 lần) | Ảnh KB | Tổng KB |
|---|---|---:|---|---:|---:|
| `/` | trước R45 | 84 | 4498 (3759/5617/4498) | 1283 | 2634 |
| `/` | sau R45 | 79 | 5591 (5432/5594/5591) | **302** | **1654** |
| `/san-pham` | trước R45 | 83 | 4683 (4540/4683/5005) | 102 | 1119 |
| `/san-pham` | sau R45 | 86 | 4172 (4696/4172/3824) | 102 | 1120 |

## Kết luận trung thực
- Byte ảnh Trang chủ giảm **981 KB** (1283 → 302), tổng trang −980 KB: R45 đạt mục tiêu giảm byte. `/san-pham` không đổi byte (đúng: R45 không chạm).
- LCP lab hôm nay 3,5–5,9 s, cao hơn hẳn R44 (1,6–1,9 s) ở CẢ bản trước và sau R45, và dao động 2 s giữa các lần của cùng một bản (cả `/san-pham`, nơi R45 không đổi gì). Nguyên nhân khả dĩ: hôm nay trang kéo thêm ảnh Shopee thật từ CDN ngoài internet (không qua proxy), nên mô phỏng chịu độ trễ mạng thật. Chênh LCP trước/sau R45 nằm trong nhiễu: KHÔNG kết luận R45 làm LCP tốt hơn hay xấu đi. Điểm `/` 84 → 79 cũng nằm trong khoảng nhiễu này (LCP trước R45 có lần 5617 ms, sau R45 5432–5594 ms).
- CLS 0 và TBT ≤ 15 ms ở cả 5 trang; Cẩm nang chi tiết 100 điểm.
- Việc đề xuất đợt sau nếu muốn LCP chắc chắn: đo lại trên máy có mạng ổn định hoặc đặt ảnh Shopee qua proxy cục bộ để loại nhiễu mạng.

# R48 – Ổn định LCP `/cam-nang` (12/12)

## Nguyên nhân
- Trang `/cam-nang` có bài nổi bật (ảnh LCP) + lưới bên dưới. Lưới đặt `priority` cho 2 thẻ đầu, nên HTML có 3 ảnh `loading=eager fetchpriority=high` cùng lúc: 2 ảnh lưới tranh băng thông với ảnh LCP.
- Ảnh thẻ chưa khai `width`/`height` (chỉ có `aspect-ratio`).

## Đã làm (web only, 0 đổi giao diện)
- `article-list.tsx`: chỉ ảnh đầu danh sách mới `priority`, và chỉ khi trang KHÔNG có bài nổi bật (tìm kiếm / chủ đề). Có bài nổi bật thì toàn bộ ảnh lưới tải lười, bài nổi bật là ảnh ưu tiên duy nhất.
- `article-card.tsx`: ảnh bìa khai `width=1200 height=675` + `height:auto` (khung vẫn 16:9 theo `aspect-ratio`).
- HTML sau sửa: đúng 1 ảnh `fetchpriority=high`, đúng 1 `<link rel=preload as=image>` (React tự thêm, cùng ảnh hero); ảnh lưới `loading=lazy`.
- KHÔNG thêm `srcset`/`sizes` cho ảnh bìa: ảnh nằm ở `wp-content` của blog, chưa có bản thu nhỏ đã kiểm chứng; đoán đường dẫn bản nhỏ có thể gãy ảnh. Để đợt sau nếu chủ muốn tạo bản 640w.
- Spec mới `cam-nang/article-list.lcp.spec.tsx` (3 ca: có bài nổi bật 0 ảnh ưu tiên, không có thì đúng 1, kích thước + khung 16:9).

## Cách đo (cùng điều kiện R45b)
- Chủ đã cho phép đọc PROD qua proxy chỉ-GET (12/12); proxy chặn POST/PUT/PATCH/DELETE (405), không đăng nhập, không đặt đơn. Lighthouse chỉ vào `localhost` (build local), không vào domain PROD.
- Build `next build` + `next start`, biến Pixel/FB trống; HTML kiểm: 0 chỗ có `fbq` / `connect.facebook.net` (cả bản trước và sau).
- Lighthouse 13.6.0 mobile, chỉ Performance, 3 lần mỗi bản, cùng ngày, cùng dữ liệu, cùng proxy. Trước = HEAD ad9166261, sau = HEAD + R48.

## Số đo `/cam-nang`
| Bản | Điểm | FCP ms | LCP ms (3 lần) | CLS | TBT ms | Số ảnh / KB | Tổng KB |
|---|---:|---:|---|---:|---:|---|---:|
| trước R48 | 78 | 1354 | **5943** (5942/5943/5948) | 0 | 0 | 9 / 499 | 1163 |
| sau R48 | 83 | 1357 | **4752** (3746/4752/5649) | 0 | 0 | 9 / 499 | 1163 |

## Kết luận trung thực
- Trung vị LCP 5943 → 4752 ms (−1,2 s), điểm 78 → 83. Nhưng bản sau dao động 3,7–5,6 s giữa 3 lần, còn bản trước đều 5,94 s: 3 lần chưa đủ để nói chắc mức cải thiện; hướng (giảm tranh băng thông) khớp cơ chế. Số byte ảnh không đổi (9 ảnh, 499 KB): lợi ích là thứ tự tải, không phải dung lượng.
- FCP, CLS, TBT không đổi. LCP tuyệt đối vẫn cao hơn R44 (1,6–3,4 s) vì hôm nay lab đang nhiễu (xem R45b).

## Gate R48
- `pnpm lint:parity` xanh; `tsc --noEmit` web exit 0; eslint 3 file chạm sạch.
- vitest web (`app/cam-nang`, `components/articles`, `components/home`): 57 file, 647 qua, 0 đỏ.
- `web-budget.cjs`: cả 6 route trong ngưỡng (`/thanh-toan` 340.312 / 340.600).
