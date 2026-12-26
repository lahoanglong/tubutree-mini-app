# Hướng dẫn kho và giao vận Tubu ngày 12.12

Viết ngày 04/12/2026. Chỉ là tài liệu, không đổi mã. Dựa trên mã nhánh `wave/w246r8-release` (tên menu, nút, câu hỏi xác nhận), W127 (phiếu soạn), runbook 12.12. **Chưa thấy màn thật trên PROD**; nếu tên nút khác, báo để sửa tài liệu.

Dành cho: nhân viên kho, người đóng gói, người điều phối giao vận, CSKH xử lý hết hàng sau khi đã nhận đơn.

## 0. Ba điều cần nhớ
1. **Tồn kho gốc nằm ở Pancake.** Web đọc tồn từ đó; đơn Tubu có mã đơn bên Pancake để kho xử lý. Nhãn vận đơn thật (đủ số điện thoại, mã vạch) do **Pancake hoặc hãng vận chuyển** in, không in từ web.
2. **Phiếu soạn cố ý che số điện thoại** (giấy để trên bàn kho). Đừng chép số khách vào ghi chú chung, nhóm chat; cần tra thì dùng mã đơn dạng `TT...`.
3. **Người trực chỉ đọc; thay đổi đơn là việc nhân viên có quyền.** Theo quyền trong mã: nhân viên **Kho chỉ đánh dấu «Đã đóng gói»**, nhân viên **CSKH chỉ huỷ đơn**; mọi nút còn lại (Xác nhận, Giao vận, Đã giao, xác nhận tiền về) là **chỉ ADMIN**. «Giao vận» và «Đã giao» bình thường do Pancake báo về, admin bấm tay chỉ khi cần.

## 1. Luồng một đơn: soạn, đóng, giao
Menu admin → nhóm **Bán hàng** → **Đơn hàng**. Nút đổi trạng thái trong chi tiết đơn, theo thứ tự (cột "Ai bấm" theo quyền trong mã):

| Trạng thái | Nút | Ai bấm | Ghi chú |
|---|---|---|---|
| Chờ thanh toán | (chờ khách trả) | tự động | chuyển khoản chưa về; chưa soạn |
| Đã xác nhận | **Xác nhận** | admin | đơn đủ điều kiện soạn |
| Đã đóng gói | **Đã đóng gói** | kho hoặc admin | bấm sau khi bỏ hàng vào thùng |
| Giao vận | **Giao vận** | Pancake báo về; tay chỉ admin | hãng đã nhận hàng |
| Đã giao | **Đã giao hàng** (có hỏi xác nhận) | Pancake báo về; tay chỉ admin | **kích hoạt Điểm Xanh và hoa hồng CTV, mở đường trả hàng**: chỉ bấm khi chắc đã giao |
| Huỷ | **Huỷ đơn** | CSKH hoặc admin | xem mục 4 |

Đừng bấm "Đã giao hàng" sớm để dọn danh sách hay để mở Đổi / Trả: Điểm Xanh, hoa hồng đã chạy theo nút này, và đơn COD chưa thu đồng nào sẽ mở được đường trả hàng lấy tiền.

## 2. Soạn hàng hàng loạt (khung giờ cao điểm)
1. Vào **Đơn hàng**, lọc: trạng thái **Đã xác nhận**, chọn **ngày 12/12**.
2. Hai ô **Từ giờ / đến giờ** hiện ra khi đã chọn ngày: nhập khung giờ cần soạn (giờ Việt Nam). Giờ bắt đầu sau giờ kết thúc cùng ngày thì báo lỗi.
3. Sắp xếp **Cũ nhất trước** để đơn đặt sớm đi trước.
4. Tick từng đơn, hoặc chọn mọi đơn khớp bộ lọc, rồi bấm **In phiếu soạn**. Mỗi lượt tối đa **200 đơn**; nhiều hơn thì chia theo khung giờ.
5. Phiếu có hai phần: **Phần 1: Tổng hàng cần nhặt** (gom theo sản phẩm, có SKU, có ô "Đã nhặt") và **Phần 2: Phiếu đóng gói từng đơn** (người nhận, địa chỉ, tiền thu hộ nếu COD, ghi chú, quà, "Gói quà + thiệp" nếu có).
6. Soạn xong, quay lại danh sách, tick các đơn đã đóng và dùng thanh thao tác hàng loạt: **Xem trước: sang «Đã đóng gói»** rồi xác nhận. Màn kết quả cho từng đơn, đơn nào lỗi thì xử lý riêng.

Không có nhãn giao hàng hàng loạt in từ Tubu (cố ý, xem mục 0). In nhãn từ Pancake.

## 3. Ưu tiên đơn Giờ vàng
Danh sách đơn **không có bộ lọc riêng cho Giờ vàng** (đã dò các bộ lọc: loại đơn, thanh toán, nền tảng, ngày, giờ). Cách làm thực tế:
- Dùng **Từ giờ / đến giờ** trùng khung Giờ vàng (ví dụ 20:00–22:00) và sắp **Cũ nhất trước**. Đơn Giờ vàng thường dồn đúng khung đó, nhưng khung giờ này cũng lẫn đơn thường.
- Soạn khung Giờ vàng **trước**, rồi mới tới đơn thường: khách săn giá đúng giờ mong nhận sớm. Giá Giờ vàng đã chốt lúc khách đặt, không đổi theo thời gian soạn.
- Admin nhìn thẻ **Vận hành 12.12** (trang Hôm nay, chỉ admin thấy): dòng "đơn chờ đóng gói quá 2 giờ" phải bằng 0. Kho tự đếm ở danh sách: trạng thái Đã xác nhận, sắp Cũ nhất trước.

## 4. Hết hàng sau khi đã nhận đơn
Tình huống: kho phát hiện thiếu hàng (Pancake lệch với kệ) khi đã có đơn.

**Trước hết đối soát tồn:** menu **Đối soát tồn Pancake** (`/admin/doi-soat-kho`, tab `pancake-web`) cho thấy chỗ lệch. Màn này đọc cả danh mục: **đừng bấm liên tục** giữa giờ cao điểm.

| Tình huống | Làm gì | Hệ quả tiền |
|---|---|---|
| Đơn chưa đóng gói, thiếu **cả đơn** | **Huỷ đơn** (CSKH hoặc admin), chọn **Lý do huỷ** (bắt buộc, chỉ nội bộ) và ghi **Lý do báo khách** (khách đọc trong thông báo huỷ; ví dụ "Hết hàng") | Đã trả trước (Ví/ZaloPay/chuyển khoản/VNPay): **hoàn vào Ví Tubu của khách ngay**; trả lại Điểm Xanh đã dùng; huỷ luôn đơn bên Pancake. COD hoặc chưa trả: không có khoản hoàn |
| Thiếu **một phần**, đơn chưa giao | Hỏi khách. Khách không nhận thiếu: **huỷ cả đơn** như dòng trên. Khách đồng ý nhận thiếu: **báo admin xử lý tay**. **Không dùng Đổi / Trả**: yêu cầu đổi/trả chỉ khách tạo được, và chỉ khi đơn đã ở trạng thái Đã giao | tuỳ admin quyết; ghi lại số hoàn |
| Đơn đã giao, khách nhận thiếu | khách gửi yêu cầu đổi/trả (khi đơn đã Đã giao); CSKH hoặc admin duyệt ở **Đổi / Trả** | xem mục 5 |
| Đơn CTV lên hộ | huỷ như thường | hoàn cho **khách cuối** (vào Ví nếu số điện thoại đã có tài khoản; chưa có thì vào hàng chờ **Hoàn tiền khách** để chuyển khoản tay), không hoàn vào ví CTV |

Dặn kho: sau khi huỷ vì hết hàng, **cập nhật tồn ở Pancake** và báo người trực nếu món là món Giờ vàng, vì suất Giờ vàng đã bán có thể vượt tồn thực.

Câu nói với khách: dùng bộ câu mẫu CS (`2026-12-04-cau-tra-loi-mau-cs-1212.md`), câu 14 (giao thiếu/sai) và câu 12 (huỷ đơn).

## 5. Đổi / Trả và hoàn tiền
Menu **Bán hàng** → **Đổi / Trả** (CSKH hoặc admin duyệt). Admin thấy mục chung **Đổi trả và hoàn tiền** với hai tab **Đổi / Trả** và **Hoàn tiền khách**:
0. Chỉ có yêu cầu khi khách đã tạo, và chỉ với đơn đã ở trạng thái Đã giao.
1. Mở yêu cầu, xem **Sản phẩm khách trả**.
2. Chọn **Duyệt hoàn tiền** hoặc **Từ chối**. Từ chối bắt buộc ghi lý do (từ 3 ký tự), khách đọc được.
3. Trước khi duyệt hệ thống hiện số tiền hoàn: **Trả cả đơn** hoặc **Trả một phần**, kèm phí ship hoàn. Đọc kỹ trước khi bấm.
4. Tiền hoàn: về **Ví Tubu của khách, cộng ngay khi duyệt**, trừ khi khách chọn nhận bằng chuyển khoản (khoản vào hàng chờ **Hoàn tiền khách** để chuyển tay); khách cuối của đơn CTV cũng theo hàng chờ đó.
5. Khi hàng về kho, bấm **Đã nhận hàng về** (có hỏi xác nhận).

**Hoàn tiền khách** (admin: tab trong mục chung; kế toán: mục riêng) là hàng chờ các khoản phải chuyển tay: tiền dư, đơn CTV khách cuối, COD đã thu. Mỗi khoản cần người đối chiếu rồi bấm xác nhận; **không bấm khi chưa đối chiếu**.

## 6. COD (trả tiền khi nhận)
- Tiền thu hộ in sẵn trên **phiếu đóng gói** từng đơn: người đóng giữ đúng số để hãng thu.
- Đơn COD huỷ trước khi giao: không có khoản hoàn, chỉ huỷ đơn.
- Đơn COD đã giao rồi khách trả hàng: **bấm Duyệt hoàn tiền ở Đổi / Trả là hoàn ngay, hệ thống không hỏi hãng vận chuyển.** Đối chiếu với hãng (đã thu tiền chưa) **trước khi duyệt**; chưa chắc thì để chờ. Nút "Xác nhận hoàn" (hộp hỏi lại ghi "Xác nhận đã thu COD, hoàn cho khách") ở hàng chờ **Hoàn tiền khách** chỉ có cho yêu cầu do Pancake báo; chỉ bấm sau khi đã đối chiếu với hãng.
- COD khách từ chối nhận: xem mục 9 (chưa có quy trình ghi trong mã mà tôi đọc được).
- Đơn thử COD của người trực (07:30 sáng 12/12, đã được chủ cho phép): **huỷ ngay**, ghi giờ để lọc khỏi số liệu.

## 7. Tiền chuyển khoản về muộn
Đơn chuyển khoản mà tiền về muộn: nút **Đã nhận tiền** (đơn chờ thanh toán) hoặc **Ghi nhận tiền về muộn** (đơn đã huỷ/trả) ở chi tiết đơn, **chỉ ADMIN**. Chỉ bấm khi đã thấy tiền ở sao kê; số tiền nhập là số thực nhận (từ 1đ tới tổng đơn). Không có nút hoàn tác.

## 8. Báo ai khi có sự cố

| Thấy gì | Báo ai | Kèm |
|---|---|---|
| Đơn chờ đóng gói quá 2 giờ ≠ 0 | người phụ trách kho | số đơn, đơn cũ nhất |
| Pancake không nhận đơn / đơn có dấu cần xử lý | người trực kỹ thuật | mã đơn |
| Đơn Giờ vàng thiếu hàng hàng loạt | chủ + người phụ trách kho | món, số lượng thiếu |
| Hoàn tiền sai số, đơn trùng | chủ | mã đơn |

Tên, số điện thoại người trực điền ở "Ai trực" trong runbook.

## 9. Chưa kiểm / cần chủ chốt
- Nhãn nút và tên menu đọc từ mã nhánh release #8, chưa thấy trên PROD.
- Không có bộ lọc "Đơn Giờ vàng": muốn thêm thì cần việc mã riêng (chủ chốt có làm không).
- Quy trình khi khách từ chối nhận COD (mục 6): chủ hoặc người phụ trách kho điền.
- Số đơn tối đa một lượt phiếu soạn là 200; ngày sale có thể vượt: kho chia theo khung giờ.
- Chưa kiểm ai được ghi quyền "kho" và "CSKH" thật trên PROD; mục 0 ghi theo quy tắc vai trò trong mã.
