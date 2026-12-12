# Meta Pixel cho web tubutree.com (R57)

Cập nhật 12/12 16:00: bỏ banner xin đồng ý, pixel gắn âm thầm cho mọi khách (theo chủ).

Pixel: **Tubu Tree Web**, ID `1689967375869335` (ID công khai, không phải bí mật).

## Cách hoạt động
- ID đọc lúc chạy từ `/api/config/public` (`metaPixelId`), khoá cấu hình `storefront.meta_pixel_id`. Đổi ID hay tắt: tab Cấu hình của admin, **không build lại web**.
- Mặc định (chưa có dòng trong DB) là ID trên. Xoá trắng giá trị (chuỗi rỗng) = tắt hẳn: không hiện thẻ xin phép, không request. Giá trị sai khuôn (không phải 15–16 chữ số) cũng là tắt.
- Chỉ web. Mini App không dùng pixel.
- **Không có banner xin đồng ý** (chủ chốt 12/12: gắn âm thầm). Khi cấu hình có ID, mọi khách đều được gắn pixel: dựng `fbq`, `autoConfig` TẮT, `init`, PageView, rồi nạp `fbevents.js` sau sự kiện `load`. Không thẻ `noscript`.
- Sự kiện: PageView, ViewContent (trang sản phẩm), AddToCart, InitiateCheckout, Purchase (`value` VND, `currency` VND, `content_ids` = SKU khi có).
- Không gửi SĐT, email, tên, địa chỉ. Chỉ SKU, giá, số lượng, tổng tiền.

## Trang và địa chỉ được đo
- Chỉ trang công khai (trang chủ, /san-pham, sản phẩm, giỏ, /thanh-toan, cẩm nang, chiến dịch, chính sách…). Danh sách ở `apps/web/src/lib/meta-pixel-policy.ts`.
- Trang mang mã đơn hay dữ liệu riêng (`/don/…`, `/thanh-toan/chuyen-khoan/…`, `/tai-khoan/…`, `/moi/…`, `/dang-nhap`, `/admin`…) không gửi gì.
- PageView chỉ do mã của web gửi (sau khi lọc trang). `startMetaPixel` đặt `fbq.disablePushState = true` và `fbq.allowDuplicatePageViews = true` trước `init`, nên `fbevents.js` không bọc `history.pushState` và không tự gửi PageView kèm URL đầy đủ (cả phần `#`) khi Next.js đổi trang. Thiếu hai cờ này thì `/don/<mã>#k=<khoá>` lọt sang Meta (review R61, B1). Test: `meta-pixel.spec.ts` (hai cờ) và e2e "đổi trang sau khi pixel chạy".
- Địa chỉ có tham số ngoài `utm_*`, `fbclid`, `gclid` (ví dụ `?ref=`, `?q=`) thì trang đó không gửi gì.
- Vào web từ một trang giới thiệu riêng tư hay có tham số lạ thì pixel không nạp ở lượt mở đó.
- Purchase gửi ngay lúc đặt thành công, khi khách còn ở `/thanh-toan` (địa chỉ sạch), không chờ sang trang đơn.
- Khách chưa đăng nhập (đặt không cần tài khoản): Purchase và InitiateCheckout chỉ có tổng tiền và số lượng, chưa có SKU (giỏ khách không lưu SKU).

## Bật trên PROD
1. Deploy API + web như thường. API trả `metaPixelId` mặc định ngay (không cần migration, không cần seed). Từ lúc đó pixel chạy cho mọi khách.
2. Muốn **chưa chạy pixel** lúc deploy: trước khi deploy, đặt `storefront.meta_pixel_id` = `""` ở tab Cấu hình, rồi điền ID khi sẵn sàng. Trong lúc chờ có thể bật sớm bằng cách điền ID. (Khoá có luật ghi nên ghi được kể cả khi chưa có dòng.)
3. Seed tham chiếu (`seed-reference`) nạp dòng mặc định bằng ID trên, không ghi đè giá trị admin đã đổi.
4. Kiểm: mở tubutree.com ở cửa sổ ẩn danh. Sau khi trang tải xong có `fbevents.js` và `facebook.com/tr?id=1689967375869335&ev=PageView`. Dùng Meta Pixel Helper hoặc Events Manager > Test events. Không chạy Lighthouse vào PROD.
5. Tắt khẩn cấp: xoá trắng `storefront.meta_pixel_id`. Trình duyệt đang mở dừng ở lần tải trang kế tiếp (cấu hình công khai cache tối đa vài phút).

## Việc còn lại phía Meta
- Domain `tubutree.com` đã xác minh trong Business Manager chưa? (cần cho tối ưu theo sự kiện).
- Muốn quảng cáo danh mục (catalog): `content_ids` là SKU, nguồn cấp sản phẩm phải dùng đúng SKU làm `id`.

## Chính sách bảo mật
- Bản mặc định trong mã (`packages/app-core/src/legal.ts`, mục 8) đã ghi website dùng Meta Pixel, nêu dữ liệu đo và nói không gửi họ tên, SĐT, email, địa chỉ cho Meta.
- **Việc của chủ/admin:** nếu chính sách bảo mật đã được lưu và duyệt trong DB (trang Chính sách ở admin), bản đó thắng bản mặc định. Cần thêm đoạn tương tự vào bản đã duyệt, vì code không ghi được vào DB PROD. Trang chưa có bản duyệt thì web hiện bản mặc định (đã có đoạn này).
