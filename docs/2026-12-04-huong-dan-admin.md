# Hướng dẫn admin / kho cho tính năng mới (đêm 03–04/12/2026)

Dành cho admin và nhân viên kho. Mỗi mục: làm gì, ai dùng được, đi đâu, từng bước, giới hạn, rủi ro, cách kiểm và hoàn tác. Nhãn nút lấy từ mã nguồn admin trên `origin/main` 225ee3b7e; mục nào chưa lên PROD có ghi rõ. **Chưa có ảnh chụp màn hình**: máy dựng đang quá tải và chưa chạy được admin cục bộ có dữ liệu; thêm ảnh khi có môi trường thử.

Trạng thái ghi theo `git merge-base --is-ancestor` với `origin/main`; "LIVE" nghĩa là đã nằm trong bản đang chuẩn bị/đã lên, chưa kiểm trên PROD thật.

| Mục | Tính năng | Ai dùng | Trạng thái |
|---|---|---|---|
| 1 | Sửa sản phẩm hàng loạt (ẩn/hiện, nhãn, giá Giờ vàng) | ADMIN | LIVE (một commit sửa nhỏ của W138 `5298f0fcd` chưa vào main) |
| 2 | Lọc đơn theo giờ + in phiếu soạn | Đơn hàng, KHO, KE_TOAN | LIVE |
| 3 | Thẻ "Vận hành 12.12": đơn chờ đóng gói quá 2 giờ | ADMIN | LIVE |
| 4 | Đối soát Pancake ↔ web | ADMIN | LIVE |
| 5 | Xem trước mọi tin gửi khách | ADMIN, MARKETING | LIVE |
| 6 | Gói quà + thiệp lời chúc | ADMIN bật cờ; KHO đọc phiếu | CHƯA hoàn toàn: commit tính năng LIVE, commit sửa theo review (`a8f8c9560`, `524305f6b`) CHƯA vào main |
| 7 | Hỏi đáp trên trang món | ADMIN bật cờ; STAFF/ADMIN trả lời | CHƯA LIVE (chỉ nhánh `feat/tubu-w161`) |

---

## 1. Sửa sản phẩm hàng loạt (W138 + W158)

**Là gì:** chọn tối đa 100 sản phẩm, xem trước "trước → sau", rồi áp dụng một lần: ẩn/hiện, gắn/gỡ nhãn (vd `12.12`), hoặc đặt giá Giờ vàng theo khung giờ.
**Ai dùng:** chỉ ADMIN (cả giao diện lẫn API).
**Đi đâu:** menu admin → nhóm "Bán hàng" → "Kiểm tra sản phẩm" → tab "Lỗi dữ liệu" → khối "Sửa sản phẩm hàng loạt (ẩn/hiện, nhãn 12.12, giá Giờ vàng)" (bấm để mở).

**Các bước**
1. Mở khối, chọn một trong ba chế độ: "Ẩn / hiện", "Gắn / gỡ nhãn", "Giá Giờ vàng theo khung giờ".
2. Ở ô "Thêm sản phẩm (gõ tên, tối đa 100)": gõ tên, bấm "Thêm" (nút đổi thành "Đã chọn"). Món đang ẩn hiện "(đang ẩn)". Bỏ một món bằng nút ×.
3. Điền thông số:
   - Ẩn/hiện: chọn "Ẩn" hoặc "Hiện".
   - Nhãn: "Nhãn cần gắn (cách nhau bằng dấu phẩy)" (gợi ý `12.12`) và/hoặc "Nhãn cần gỡ".
   - Giờ vàng: "Tên đợt" (≥ 3 ký tự), "Bắt đầu", "Kết thúc", "Giảm (%)" (số nguyên 1–90), "Số suất mỗi phân loại" (≥ 1).
4. Bấm "Xem trước". Bảng hiện từng dòng "Sẽ đổi" hoặc "Bỏ qua" kèm lý do.
5. Đọc kỹ bảng, rồi bấm "Áp dụng N dòng". Hộp "Áp dụng sửa hàng loạt" hiện ra: chọn "Áp dụng N dòng" hoặc "Xem lại".
6. Thành công: "Đã áp dụng cho N sản phẩm." hoặc "Đã tạo đợt Giờ vàng: N dòng giá".

**Giới hạn**
- Tối đa 100 sản phẩm mỗi lượt. Giá Giờ vàng làm tròn xuống và bị kẹp theo mức giảm tối thiểu/tối đa đã cấu hình. Mặc định theo báo cáo W138 (chờ PO xác nhận): tên đợt ≤ 120 ký tự, số suất ≤ 100.000, giảm 1–90%.
- Giá Giờ vàng không sửa giá gốc nên đồng bộ Pancake không ghi đè.
- Dữ liệu đổi giữa lúc xem trước và áp dụng thì máy chủ báo 409: xem trước lại.
- Ô "suất mỗi khách" chưa có trên giao diện; để trống thì dùng khoá cấu hình `flashsale.default_per_user_limit`.

**Rủi ro / đừng làm**
- Đợt Giờ vàng: hộp xác nhận là kiểu "nguy hiểm", đọc kỹ. Từ W158, nếu MỘT dòng lỗi thì CẢ đợt bị từ chối (trước đó vẫn tạo phần còn lại).
- Không mở 2 tab áp cùng một đợt (tab sau bị từ chối).
- Chưa chạy thử tranh chấp trên Postgres thật: thử với 2–3 món trước 12.12 rồi mới làm lượt lớn.

**Kiểm / hoàn tác:** mọi lượt ghi vào sổ thao tác quản trị (`AdminAuditLog`, loại `PRODUCT_BULK_*`). Ẩn/hiện và nhãn: làm lại thao tác ngược. Giờ vàng: không tự hoàn tác, xoá đợt ở màn quản lý Giờ vàng; kiểm bằng danh sách đợt Giờ vàng.

---

## 2. Lọc đơn theo giờ và in phiếu soạn (W127)

**Là gì:** thêm lọc theo GIỜ trong ngày (giờ Việt Nam) cạnh ô ngày; dùng chung cho danh sách đơn, số đếm, xuất CSV và "In phiếu soạn".
**Ai dùng:** xem đơn theo vai Đơn hàng; in phiếu soạn: KHO; xuất CSV: KE_TOAN.
**Đi đâu:** "Bán hàng" → "Đơn hàng" (`/admin?tab=orders`). Ô "Từ giờ" / "đến giờ" chỉ hiện SAU khi đã chọn ngày. Nút "In phiếu soạn (N đơn)" ở thanh công cụ.

**Các bước**
1. Chọn "Từ ngày" và "đến". (Có nút chọn nhanh khoảng ngày.)
2. Nhập "Từ giờ" và "đến giờ" (ví dụ 20:00 đến 22:00 của đêm 12/12: lấy trọn phút 22:00).
3. Lọc thêm trạng thái hoặc thanh toán nếu cần.
4. Bấm "In phiếu soạn (N đơn)": in mọi đơn khớp bộ lọc. Hoặc "Xuất CSV" để lấy mọi đơn khớp.

**Giới hạn:** phiếu soạn tối đa 200 đơn mỗi lần. Đổi hoặc bỏ lọc ngày thì xoá giờ. Giờ bắt đầu sau giờ kết thúc cùng ngày: báo lỗi và khoá xuất.
**Lưu ý:** phiếu soạn CỐ Ý che số điện thoại (giấy để trên bàn kho). Nhãn vận đơn thật (có SĐT, mã vạch) in từ Pancake/Gomdon; Tubu không in nhãn giao hàng hàng loạt.
**Kiểm / hoàn tác:** chỉ đọc, không có gì cần hoàn tác.

---

## 3. Thẻ "Vận hành 12.12": đơn chờ đóng gói quá 2 giờ (W151)

**Là gì:** dòng thứ 4 của thẻ "Vận hành 12.12" cho biết bao nhiêu đơn đã xác nhận mà chưa đóng gói quá 2 giờ.
**Ai dùng:** ADMIN. **Đi đâu:** "Hay dùng" → "Hôm nay" → thẻ "Vận hành 12.12" → dòng "N đơn chờ đóng gói quá 2 giờ" (hoặc "Không có đơn nào chờ đóng gói quá …").

**Các bước:** mở "Hôm nay", xem thẻ, bấm dòng để xổ danh sách (mã đơn, tuổi, tiền), rồi vào "Đơn hàng" để xử lý từng đơn.
**Cách tính:** đơn `CONFIRMED` chưa `PACKED`, kho Tubu; tuổi tính từ mốc muộn hơn giữa ngày tạo và ngày thanh toán; chỉ 7 ngày gần nhất; danh sách tối đa 10 đơn; ngưỡng 120 phút; thẻ tự làm mới 60 giây. Không đếm đơn đối tác tự giao.
**Rủi ro:** chưa có liên kết bấm thẳng sang đơn; định nghĩa "chờ xử lý" và ngưỡng 2 giờ chờ PO xác nhận; câu SQL mới chỉ thử trên DB cục bộ gần trống, hãy so một vài đơn với màn "Đơn hàng".
**Kiểm / hoàn tác:** chỉ đọc.

---

## 4. Đối soát Pancake ↔ web (W129)

**Là gì:** so danh mục Pancake với web: lệch giá, lệch tồn, bán/tắt khác nhau, món thiếu một bên, ẩn trên StoreCake (chỉ để biết).
**Ai dùng:** tab này chỉ ADMIN (trang "Đối soát tồn Pancake" chung cho KHO + ADMIN).
**Đi đâu:** `/admin/doi-soat-kho` → tab "So với web" (tiêu đề "Đối soát Pancake và web"; đường dẫn trực tiếp `?tab=pancake-web`).

**Các bước**
1. Mở trang, chọn tab "So với web".
2. Đọc tóm tắt: số biến thể Pancake, số biến thể web đã gắn, số dòng cần xem, giờ đọc.
3. Lọc bằng các chip cờ (nặng trước: Pancake đã xoá mà web còn bán; web còn bán nhưng không thấy trên Pancake; lệch giá; Pancake còn bán web đang tắt; có trên Pancake chưa có trên web; lệch tồn).
4. Cần số mới: bấm "Đọc lại".
5. Muốn đủ mọi dòng: bấm "Tải tệp" (kèm cột "Cách xử lý").

**Giới hạn:** kết quả giữ 5 phút; "Đọc lại" tối đa 1 lần mỗi 30 giây; bảng chỉ hiện các dòng nặng nhất (phần còn lại có trong tệp tải về). MỖI lần bấm đọc là một lượt đọc cả danh mục Pancake.
**Rủi ro:** đọc dở (thiếu trang, ít hơn tổng báo, danh mục rỗng, quá nửa món web "không thấy trên Pancake") thì hiện lỗi chứ không hiện báo cáo: chờ rồi thử lại. Đừng bấm "Đọc lại" dồn dập. Chưa chạy thật trên PROD: chạy thử một lần bằng tài khoản ADMIN và so vài dòng với Pancake.
**Kiểm / hoàn tác:** chỉ đọc, không ghi DB, không ghi Pancake. Sửa lệch ở Pancake rồi chạy "Đồng bộ danh mục Pancake" (Sức khoẻ hệ thống); giá sửa tay ở web sẽ bị lượt đồng bộ ghi đè.

---

## 5. Xem trước mọi tin gửi khách (W133)

**Là gì:** dựng chữ của mọi mẫu tin bằng giá trị giả và tự phát hiện lỗi: biến chưa điền, ngoặc `{{ }}`, `undefined`/`NaN`, hai dấu cách, thiếu dấu tiếng Việt, dài hơn 500 ký tự.
**Ai dùng:** ADMIN và nhân viên MARKETING.
**Đi đâu:** nhóm "Nội dung" → "Mẫu thông báo" → tab "Xem trước" → nút "Xem trước & kiểm tra mọi tin gửi khách" (khi mở đổi thành "Ẩn xem trước tin gửi khách").

**Các bước**
1. Mở "Mẫu thông báo", bấm nút xem trước.
2. Mặc định chỉ hiện tin CÓ VẤN ĐỀ (lên đầu). Không lỗi: hiện "Không có tin nào có vấn đề."
3. Chọn "Tất cả" để xem đủ. Mỗi mẫu có bản đầy đủ và bản "câu ghi chú để trống".
4. Sửa mẫu ở tab, mở lại xem trước để kiểm.

**Giới hạn:** chỉ tải khi mở. Phủ bảng mẫu thông báo (Zalo/ZNS và trong app) cùng thư xác nhận đơn và thư mã đăng nhập; chưa phủ tin Zalo OA dựng bằng mã.
**Lưu ý:** KHÔNG có nút "gửi thử" (cố ý); giá trị là giả, không dùng SĐT/email thật. Mẫu admin đã sửa trên PROD có thể khác seed trong mã.
**Kiểm / hoàn tác:** chỉ đọc.

---

## 6. Gói quà + thiệp lời chúc (W139)

**Là gì:** khách tick "Gói quà + thiệp lời chúc" và gõ lời chúc ở bước thanh toán (web + Mini); kho thấy trên phiếu soạn và trên đơn Pancake.
**Ai dùng:** ADMIN bật cờ; KHO đọc phiếu soạn.
**Cờ:** `checkout.gift_wrap_enabled`, MẶC ĐỊNH TẮT, ở trang cờ tính năng admin (có hộp cảnh báo khi bật).
**TRƯỚC KHI BẬT:** nhánh `feat/tubu-w139-01` còn commit sửa theo review (`a8f8c9560`, và sửa chữ `524305f6b`) CHƯA vào `origin/main`; commit sửa có liên quan lọc ghi chú. Hỏi T1 xác nhận đã lên PROD rồi mới bật.

**Các bước**
1. ADMIN bật cờ.
2. Khách tick ô, gõ lời chúc (để trống = gói quà, không thiệp).
3. Kho: "Đơn hàng" → "In phiếu soạn (N đơn)". Mỗi đơn có khung "Gói quà + thiệp: …" hoặc "Gói quà, không kèm thiệp".
4. Viết thiệp đúng chữ trong khung.
5. Đơn lên Pancake với đoạn "GÓI QUÀ + THIỆP".

**Giới hạn:** lời chúc ≤ 200 ký tự, một dòng. Phí gói quà luôn 0đ. Chỉ hàng Tubu giao; đơn đối tác tự giao không có gói quà; giỏ toàn hàng đối tác bị từ chối. Cờ tắt mà vẫn gửi yêu cầu gói quà: bị từ chối.
**Rủi ro:** lời chúc có từ "momo" có thể bị ẩn thành "(đã ẩn nội dung thanh toán)" ở đoạn Pancake (phiếu soạn Tubu thì không). Khách không thấy lại lựa chọn ở chi tiết đơn và không sửa được lời chúc sau khi đặt. Tắt cờ thì đơn cũ vẫn giữ dòng "Gói quà".
**Kiểm / hoàn tác:** đặt thử một đơn, xem phiếu soạn. Hoàn tác: tắt cờ.

---

## 7. Hỏi đáp trên trang món (W161) — CHƯA LIVE

**Là gì:** khối "Hỏi đáp" ở trang món, dựng từ bài Cộng đồng loại câu hỏi gắn món; chỉ hiện câu trả lời của STAFF/ADMIN (nhãn "Chuyên gia Tubu") hoặc câu "hay nhất" do người hỏi chọn. Mini chỉ đọc (không có nút đặt câu hỏi).
**Cờ:** `catalog.qa_enabled`, MẶC ĐỊNH TẮT; cần `community.public_preview` đang bật. Chỉ có trên nhánh `feat/tubu-w161`: các bước dưới đây áp dụng KHI nhánh lên PROD.

**Các bước (khi đã lên)**
1. Chuẩn bị vài câu trả lời thật của STAFF/ADMIN trong Cộng đồng (bật khi khối còn trống là xấu).
2. Kiểm dữ liệu có cấu trúc FAQPage bằng công cụ Rich Results Test.
3. Bật `catalog.qa_enabled`.
4. Khách đăng nhập bấm "Đặt câu hỏi" ở trang món (mở `/cong-dong?hoi=<slug>`).
5. Nhân viên trả lời ngay trong Cộng đồng.

**Giới hạn:** tối đa 3 câu mỗi khối; cache ISR 300 giây cộng cache API nên gỡ bài có thể ~10 phút mới biến mất; câu "hay nhất" sau bình luận thứ 20 không được chọn; gói Mini vượt trần tổng thêm 1.419 B (đã báo).
**Rủi ro:** bật khi chưa có người trả lời thì khối trống. Đã che SĐT/email và chặn từ cấm, link lạ. **Hoàn tác:** tắt cờ (nội dung biến mất sau tối đa ~10 phút).

---

## Việc còn mở cho chủ (từ các báo cáo)
- W138: xác nhận mặc định (tên đợt ≤ 120, số suất ≤ 100.000, giảm 1–90%); có thêm ô "suất mỗi khách" không (W158).
- W151: xác nhận định nghĩa "chờ xử lý" và ngưỡng 2 giờ.
- W129: chạy thử một lần trên PROD bằng ADMIN.
- W139: xác nhận commit sửa đã lên trước khi bật `checkout.gift_wrap_enabled`.
- W161: chọn hướng Mini (mặc định: chỉ đọc), nâng trần bundle Mini, rồi mới bật `catalog.qa_enabled`.
