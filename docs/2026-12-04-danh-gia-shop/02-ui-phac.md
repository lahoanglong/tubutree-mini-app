# 02. Giao diện phác (375 px, web khổ điện thoại = Mini App)

Chỉ phác, chưa có mã. Áp luật "chống nhồi nhét": mỗi dòng đánh giá thêm **đúng một nút chữ nhỏ**, không thêm hàng chip, không thêm thanh nổi. Chỗ chèn: `apps/web/src/app/san-pham/[slug]/product-reviews.tsx` và `apps/miniapp/src/components/reviews-section.tsx` (hai nơi đã dùng chung `packages/app-core` cho lọc/sắp xếp).

## 1. Một dòng đánh giá (khách thấy)

```
┌──────────────────────────────────────┐
│ ★★★★★  Khách Tubu           3 ngày   │
│ Mùi dễ chịu, rửa sạch, không rát tay │
│ [ảnh] [ảnh]                          │
│                                      │
│ Hữu ích · 12                         │   <- nút chữ, không viền, cao 44 px
│ ┌──────────────────────────────────┐ │
│ │ Phản hồi từ Tubu Tree            │ │   <- khối trả lời (chỉ khi có)
│ │ Cảm ơn bạn đã tin dùng ạ...      │ │
│ │ 2 ngày trước                     │ │
│ └──────────────────────────────────┘ │
└──────────────────────────────────────┘
```

- **Nút "Hữu ích"**: chữ + số, một dòng riêng dưới nội dung. Chưa bấm: chữ xám, số = `helpfulCount` (ẩn số khi 0). Đã bấm: chữ màu chủ đạo, đậm, `aria-pressed="true"`. Bấm lại là bỏ. Cập nhật số ngay (lạc quan); lỗi mạng thì hoàn lại và hiện toast ngắn.
- **Chưa đăng nhập**: bấm mở luồng đăng nhập sẵn có, sau đó quay lại đúng dòng.
- **Đánh giá của chính khách**: không hiện nút (hiện "N người thấy hữu ích" nếu > 0, chữ xám).
- **Khối trả lời**: nền xám nhạt, viền trái màu chủ đạo, thụt vào 12 px; tiêu đề "Phản hồi từ Tubu Tree" (hoặc tên gian hàng/thương hiệu) cỡ nhỏ, đậm; nội dung tối đa 5 dòng rồi "Xem thêm" **trong cùng khối** (không mở trang mới). Chữ thuần, không link.
- **Không thêm** hàng chip, biểu tượng nổi, hay huy hiệu "Shop đã trả lời" ở đầu danh sách.

## 2. Ô Sắp xếp (đã có từ W162)
Thêm đúng một mục vào ô chọn hiện có:

```
Sắp xếp:  [ Mới nhất        v ]
            Mới nhất
            Hữu ích nhất      <- mới
            Sao cao → thấp
            Sao thấp → cao
```
Không thêm ô, không thêm chip. Đổi thứ tự quay về đầu danh sách của thứ tự đó, giữ chip lọc đang chọn (như hôm nay).

## 3. Quản trị: tab Đánh giá (`apps/web/src/components/admin/reviews-tab.tsx`)
Mỗi dòng đánh giá thêm một nút "Trả lời" (hoặc "Sửa trả lời" khi đã có). Bấm mở hộp nhập ngay dưới dòng:

```
┌ Trả lời đánh giá ────────────────────┐
│ [ ô nhập, tối đa 1.000 ký tự        ]│
│ 312 / 1.000          [Huỷ] [Đăng]    │
│ Khách sẽ nhận một thông báo trong    │
│ app (chỉ lần đầu).                   │
└──────────────────────────────────────┘
```
- Bộ lọc thêm một lựa chọn "Chưa trả lời" vào bộ lọc có sẵn của tab.
- Đánh giá từ sàn: không hiện nút "Trả lời" (theo quy tắc bản đầu).
- Đánh giá đang ẩn: nút vô hiệu, ghi "Hiện lại đánh giá trước khi trả lời".
- Xoá trả lời: nút "Gỡ trả lời" có hộp xác nhận.

## 4. Đối tác (wave C)
Màn "Đánh giá" trong cổng đối tác: danh sách đánh giá của sản phẩm của họ, cùng hộp nhập như trên. Chỉ hiện sản phẩm của gian hàng/thương hiệu họ sở hữu.

## 5. Trạng thái và chữ
| Tình huống | Chữ |
|---|---|
| nút chưa bấm | "Hữu ích" |
| nút đã bấm | "Hữu ích · 12" (đậm, màu chủ đạo) |
| đánh giá của mình | "12 người thấy hữu ích" (không bấm được) |
| lỗi mạng khi bấm | "Chưa ghi nhận được lượt bấm. Bạn thử lại nhé." |
| quá tần suất | "Bạn bấm nhanh quá, đợi một chút nhé." |
| hộp trả lời: quá dài | "Tối đa 1.000 ký tự." |
| hộp trả lời: có link | "Chưa hỗ trợ đường dẫn trong phản hồi." |
| thông báo cho khách | "Tubu Tree đã phản hồi đánh giá của bạn về {tên món}." |

Chữ dùng "thương hiệu" (không dùng "nhãn": `terminology.spec` chặn).

## 6. Kiểm bắt buộc khi làm (wave B)
- Ảnh chụp 375 px web + Mini cho: dòng chưa/đã bấm, có/không khối trả lời, khối trả lời dài, ô Sắp xếp mở, hộp trả lời quản trị.
- Gói Mini: nút + khối trả lời phải nằm trong ngân sách trần entry (đo trước/sau).
- Danh sách 100 đánh giá vẫn cuộn mượt: nút Hữu ích không gọi mạng riêng từng dòng (một lần `helpful-mine` cho cả trang).
