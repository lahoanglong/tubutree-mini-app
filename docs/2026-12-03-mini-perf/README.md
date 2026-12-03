# Mini App hiệu năng (tubu-w110, 03/12/2026): đo, số trước/sau, hướng cắt tiếp

## Đo được trong worktree
Build production của Mini App từ chối chạy khi thiếu `VITE_API_BASE_URL` https thật (`vite.config.mts assertMiniappBuildEnv`), nên worktree mới "không build được". Không sửa luật đó (nó chặn phát hành nhầm API localhost). Thay vào đó có công cụ đo riêng:

```
pnpm perf:mini                                   # build vào .perf/mini-www rồi đo
node scripts/perf/measure-mini.mjs --dir <build> --out a.json
node scripts/perf/measure-mini.mjs --diff a.json b.json
node scripts/perf/attribute-bundle.mjs <build có sourcemap> index 40   # byte của từng mô-đun trong gói đầu
```
Gói đo dùng `https://perf-measure.invalid/api` (tên miền `.invalid` không bao giờ phân giải, không thể gọi nhầm API thật). KHÔNG đưa gói đo lên Zalo; byte lệch gói phát hành chừng chục byte.
Sourcemap: `npx vite build --sourcemap --outDir <thư mục>` (biến môi trường như trên).

## Số trước/sau (cùng gốc `origin/main` 60593174b)
| số đo | trước | sau | đổi |
|---|---|---|---|
| CSS khởi động (gzip) | 11.989 B | 11.042 B | −947 B (−7,9%) |
| CSS khởi động (raw) | 56.354 B | 48.075 B* | −8.279 B |
| JS khởi động (raw / gzip) | 545.095 / 185.504 B | 545.095 / 185.497 B | 0 / −7 B |
| entry (raw) | 269.498 B | 269.498 B | 0 |
| tổng tệp JS | 220 | 220 | 0 |
| tổng bundle-budget | 2.394.802 B | 2.394.846 B | +44 B (còn 11.554 B tới trần 2.350 KiB) |
*tính bằng `tokens.css` còn lại; gzip mới là số khởi động thật.

Việc đã làm:
1. Ba khối CSS chỉ dùng ở màn lười chuyển khỏi `css/tokens.css` (nạp ở mọi lần mở) sang tệp riêng do chính thành phần nạp: `review-lightbox.css` (xem ảnh/video đánh giá), `ctv-featured.css` (sản phẩm nổi bật của CTV), `order-timeline.css` (tiến trình đơn). Vite tách CSS theo chunk lười nên mở app không còn trả 8 KB raw CSS này. Các spec đọc nguồn CSS đổi sang tệp mới. Test Mini: 573 file, 10.481 test xanh.
2. `loading="lazy" decoding="async"` cho ảnh còn thiếu: ô `Tile` (danh sách) và ảnh trong khung chat hỗ trợ. Ảnh LCP (bìa bài viết, banner đầu) giữ nguyên.

## Đã quét và KHÔNG cắt thêm được an toàn (gói đã sát trần từ các wave trước)
- Gói đầu (entry 263 KiB): mô-đun lớn nhất là bảng route `app.tsx` 15 KB (chủ yếu bản đồ preload), lucide-react 10,6 KB (53 biểu tượng, ~200 B/biểu tượng), `home-layout.ts` 8,5 KB, `react-transition-group` 8,5 KB (do zmp-ui), `shop-copy-boot` 6,9 KB. Không có mô-đun nào lớn bất thường; `experimentalMinChunkSize` thử về 0 chỉ bớt 1 KB entry, tăng chunk (đã ghi lý do ở vite.config.mts).
- Ảnh trong thẻ sản phẩm, banner, danh mục, bài viết, cộng đồng: đã `lazy` (36/42 tệp có `<img>`); còn lại là ảnh nhỏ cần hiện ngay (logo, avatar, QR).
- Dự phòng tải sẵn: sau khi rảnh, app tải sẵn 4 màn mua hàng (duyệt, chi tiết, giỏ, thanh toán) kéo theo ~87 chunk. Là chủ ý (bấm thẻ sản phẩm không chờ). Trong Zalo mã nằm trong gói cài sẵn nên không tốn mạng; chỉ phí phân tích mã lúc rảnh.

## Hướng cắt tiếp (xếp theo lợi / rủi ro)
1. Chuyển tiếp các khối trong `tokens.css` chỉ dùng ở màn lười ("Phản hồi nhận/tưới nước Vườn Xanh" 1,4 KB, "Số đều cho cả màn" 6,5 KB nếu tách được theo màn). Mỗi khối ~0,3–1 KB gzip; cần rà spec đọc nguồn.
2. Logo `tubu-logo-mark.png` đang nhúng base64 trong entry (4,2 KB raw): tách thành tệp (`?no-inline`) bớt ~3 KB gzip khỏi entry; đổi lại một yêu cầu tệp lúc vẽ header. Cần đo trong Zalo thật.
3. Dùng `lucide-react` qua một tệp biểu tượng dùng chung chỉ chứa biểu tượng của gói đầu để các chunk lười không kéo bản sao riêng (cần đo bundle-budget).

## Thời gian mở: giới hạn của phép đo
Ở trình duyệt thường Mini App dừng ở khung vỏ (cần ZMP host và phiên Zalo để vẽ Trang chủ). Chrome giả lập điện thoại (CPU 4×, Fast 4G) một lần cho thấy DCL 399 ms / load 929 ms lúc đầu và 992 / 1.611 ms ở lần sau cho cùng loại gói: nhiễu máy lớn hơn mọi khác biệt do thay đổi này, nên KHÔNG dùng làm số trước/sau. Thời gian mở thật (Trang chủ có dữ liệu) cần đo trong Zalo trên máy thật; số byte và số chunk ở trên là đại diện ổn định.
