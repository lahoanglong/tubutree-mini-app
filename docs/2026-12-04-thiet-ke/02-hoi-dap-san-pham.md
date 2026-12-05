# Thiết kế: hỏi đáp sản phẩm (Q&A)

## Mục tiêu
Khách hỏi công khai ngay trên trang sản phẩm ("dùng cho da nhạy cảm được không?", "bao lâu hết hạn?"), nhân viên Tubu trả lời; khách sau đọc lại thay vì nhắn CSKH. Giảm tin nhắn lặp, tăng niềm tin, thêm nội dung thật cho SEO.

## Hiện trạng
- Không có mô hình Q&A. Gần nhất: `FaqEntry` (FAQ do admin soạn, nạp vào AI tư vấn, không công khai theo sản phẩm), chat CSKH một-một (`support-chat`), đánh giá có duyệt (`Review`, bộ lọc "chữ cấm"), Cẩm nang có bộ lọc hai mức (`articleClaimReport`: chặn câu hứa chữa bệnh/diệt khuẩn/so sánh tuyệt đối, cảnh báo từ nhạy cảm) và FAQPage JSON-LD từ mảng câu hỏi đang vẽ.
- Trang sản phẩm web đã tự dựng FAQ chung (`pdpGeneratedFaq`, chỉ web), không phải câu hỏi của khách.

## Quyết định thiết kế
- Ai hỏi: tài khoản đã đăng nhập (web Email/Zalo, Mini). Khách vãng lai không hỏi được (chống rác). Hỏi không cần đã mua (đề xuất; chủ quyết).
- Ai trả lời: nhân viên có quyền CSKH hoặc ADMIN, từ admin. Món của gian hàng đối tác (`fulfiller = MERCHANT`) chuyển câu hỏi cho đối tác trả lời hoặc ẩn nút hỏi (chủ quyết; đề xuất: ẩn nút, dùng "Nhắn gian hàng").
- Chỉ HIỆN công khai câu hỏi ĐÃ DUYỆT và ĐÃ CÓ trả lời. Câu chưa trả lời chỉ chủ câu hỏi và admin thấy.
- Câu hỏi và câu trả lời qua bộ lọc hai mức của Cẩm nang (chặn câu hứa y tế; cảnh báo từ nhạy cảm cần người duyệt xác nhận) để trang sản phẩm không có lời hứa công dụng do khách hay nhân viên viết vô ý.
- Chặn: số điện thoại, email, link ngoài, tên người khác, chữ tục. Cắt dài: câu hỏi ≤ 300 ký tự, trả lời ≤ 1.000.
- Giới hạn: tối đa 5 câu hỏi mỗi người mỗi ngày, 1 câu chưa trả lời mỗi người mỗi sản phẩm; throttle theo IP/tài khoản (cùng cơ chế throttler của API).

## Dữ liệu (migration)
```prisma
model ProductQuestion {
  id          String   @id @default(cuid())
  productId   String
  product     Product  @relation(fields: [productId], references: [id], onDelete: Cascade)
  userId      String
  user        User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  body        String   @db.VarChar(300)
  status      String   @default("PENDING") // PENDING | ANSWERED | HIDDEN | REJECTED
  isVisible   Boolean  @default(false)     // true chỉ khi ANSWERED và đã qua bộ lọc
  answers     ProductAnswer[]
  createdAt   DateTime @default(now())
  answeredAt  DateTime?
  @@index([productId, status, answeredAt(sort: Desc)])
  @@index([userId, createdAt])
  @@map("product_questions")
}
model ProductAnswer {
  id          String   @id @default(cuid())
  questionId  String
  question    ProductQuestion @relation(fields: [questionId], references: [id], onDelete: Cascade)
  answeredById String            // tài khoản nhân viên/ADMIN
  body        String   @db.VarChar(1000)
  warnAck     String[] @default([])  // từ cảnh báo người duyệt đã xác nhận (như Article.warnAck)
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  @@index([questionId])
  @@map("product_answers")
}
```
- Hai bảng mới, không đụng bảng cũ. `onDelete: Cascade` theo sản phẩm; theo user: khi xoá tài khoản thì ẩn danh hoá `body` của câu hỏi đã trả lời (giữ nội dung hữu ích, bỏ liên kết người) thay vì xoá, đi cùng luồng xoá tài khoản hiện có (`data-retention`, `account-deletion`): cần ghi vào checklist xoá tài khoản.
- Tên người hỏi KHÔNG hiện (chỉ "Khách hàng") để khỏi lộ danh tính.

## API
- Công khai: `GET /products/:slug/questions?limit=` (chỉ `isVisible`, mới trả lời trước, đệm STATIC như `for-product`).
- Khách (đăng nhập): `POST /products/:slug/questions {body}` (kiểm cờ, bộ lọc, giới hạn, sản phẩm công khai); `GET /me/questions` (câu của mình kèm trạng thái).
- Admin: `GET /admin/questions?status=`, `POST /admin/questions/:id/answer {body, warnAck?}`, `POST /admin/questions/:id/hide`; quyền `ADMIN` + vai trò CSKH (thêm dòng vào bảng quyền staff, `staff-permissions.matrix.spec`).
- Thông báo cho người hỏi khi có trả lời: thông báo trong app (mẫu `PRODUCT_QUESTION_ANSWERED`, thêm vào danh sách mẫu và số "+N mới" của spec nạp), Zalo/ZNS chỉ khi chủ duyệt (liên quan OA, wave W95).

## Giao diện (web + Mini)
- Trang sản phẩm: khối "Hỏi đáp" dưới Chi tiết: tối đa 3 câu đã trả lời mới nhất, "Xem tất cả", nút "Đặt câu hỏi" (đăng nhập). Không có câu nào thì chỉ nút hỏi, không khối rỗng. Dùng thành phần dòng gập hiện có, không thẻ mới.
- Trang "Câu hỏi của tôi" (trạng thái, trả lời) trong Tài khoản; hàng đợi trả lời ở Admin (tab mới hoặc thẻ trong Cẩm nang/CSKH).
- Dữ liệu cấu trúc: `QAPage`/`FAQPage` JSON-LD CHỈ khi có ít nhất một câu đã trả lời đang hiện; dựng từ đúng các câu đang vẽ.

## Rủi ro và chặn
- Lời hứa công dụng/y tế do nhân viên viết: bộ lọc hai mức + người duyệt xác nhận từ cảnh báo.
- Spam/quảng cáo: chỉ đăng nhập, giới hạn tần suất, lọc link/số điện thoại, ẩn một chạm ở admin.
- Quyền riêng tư: không hiện tên, không giữ thông tin cá nhân người hỏi khi xoá tài khoản.
- Chất lượng SEO: trang không có câu nào không khai QAPage.

## Cần chủ quyết
1. Ai trả lời và trong bao lâu (đề xuất: CSKH, cam kết nội bộ ≤ 1 ngày làm việc, quá hạn hiện ở thẻ admin).
2. Cho khách chưa mua hỏi không (đề xuất: có).
3. Món đối tác: ẩn nút hay chuyển cho đối tác.
4. Thông báo khi có trả lời: chỉ trong app hay cả Zalo (cần OA).
5. Cờ `catalog.qa_enabled` mặc định tắt; bật sau khi có người trả lời sẵn sàng và có 10–20 câu mẫu thật.

## Kế hoạch wave (1 wave vừa, ~3 bước)
1. Migration 2 bảng + Prisma + cờ + quyền staff + mẫu thông báo.
2. API (hỏi, trả lời, ẩn, công khai) với bộ lọc dùng lại `articleClaimReport`, giới hạn, test (race: hai lần hỏi cùng lúc, trả lời sai trạng thái); xoá tài khoản ẩn danh hoá.
3. Web + Mini khối Hỏi đáp, trang "Câu hỏi của tôi", hàng đợi admin; JSON-LD; Opus reviewer (dữ liệu người viết, tin gửi khách); gate: jest api, vitest hai app, preflight, parity, đo gói Mini.

## Tiêu chí nghiệm thu
- Khách đăng nhập hỏi → câu chưa hiện công khai; nhân viên trả lời → hiện ở trang sản phẩm web và Mini sau tối đa 5 phút; người hỏi nhận thông báo; câu có "chữa khỏi…" bị chặn lúc trả lời; cờ tắt thì mọi thứ như hôm nay.
