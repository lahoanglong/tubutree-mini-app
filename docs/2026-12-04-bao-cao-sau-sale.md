# Hướng dẫn chạy báo cáo sau sale 12.12 (SQL chỉ đọc)

Viết 04/12/2026. Đi kèm `2026-12-04-bao-cao-sau-sale.sql`. Chỉ đọc: file không ghi, không tạo bảng, tự đặt phiên chỉ đọc, giới hạn 60 giây mỗi lệnh và 2 giây chờ khoá.

## Ai chạy, ở đâu, khi nào
- Người có quyền đọc PROD (chủ giao). **Hỏi chủ trước khi đọc PROD** nếu chưa được phép trong phiên.
- Chạy từ 13/12 sau 00:30 (đơn 12/12 đã khép), tránh ±7 phút quanh :00/:30. Số của ngày chưa hết sẽ thiếu.
- Mỗi lần chạy mất dưới 1 giây trên DB thử (bảng nhỏ). **Trên PROD chưa đo**; nếu chậm, dừng bằng Ctrl+C.

## Cách chạy
Trên VPS, theo khối lệnh `psqlq` của runbook W226 (kết nối cùng DB). Ví dụ gọn:

```
psql -v ON_ERROR_STOP=1 -v day=2026-12-12 -f 2026-12-04-bao-cao-sau-sale.sql
```

- `day` là ngày **giờ Việt Nam** cần báo cáo. Không truyền thì mặc định 2026-12-12.
- Chạy qua docker: thêm `-e PGOPTIONS='-c default_transaction_read_only=on'` nếu muốn khoá chỉ đọc thêm một lớp (file đã tự đặt rồi).
- Muốn ra file: thêm `> bao-cao-12-12.txt`. Kết quả không có cột nào chứa số điện thoại hay địa chỉ khách; **đừng thêm cột đó vào**.

Mọi mốc giờ trong kết quả là **giờ Việt Nam**. Cửa sổ là 00:00 ngày `day` đến 00:00 ngày kế. Đơn lúc 23:30 ngày trước và 00:05 ngày sau bị loại (đã thử).

## 15 kết quả và cách đọc

| Mục | Cho biết | Chú ý khi đọc |
|---|---|---|
| 1. Tổng quan | đặt, hợp lệ, doanh thu, giá trị TB, huỷ, trả, chờ trả tiền, lỗi cổng, đơn có mã, tiền giảm mã | "doanh thu" là **giá trị đơn hợp lệ**, không phải "Doanh thu" của admin (tiền đã thu thật) |
| 1b. Hoàn một phần | đổi/trả đã duyệt trong ngày: tiền hàng + phí ship hoàn | không trừ vào mục 1; tự trừ tay khi cần số ròng |
| 2. Theo giờ | đơn hợp lệ và doanh thu từng giờ VN | giờ cao điểm đọc từ đây |
| 3. Món bán nhiều | top 20 món/loại, số lượng, số đơn, giá trị dòng | giá trị dòng chưa gồm ship nên không bằng mục 1; quà 0đ bị bỏ |
| 4a. Theo phương thức | tỉ lệ lỗi cổng ZaloPay/VNPay | "lỗi" = FAILED hoặc **đã huỷ khi còn chưa trả**; cổng hỏng không ghi FAILED nên chỉ đếm FAILED luôn ra 0 |
| 4b. Lệnh cổng | lệnh tạo, thành công, thất bại, chưa xong | một đơn có thể có nhiều lệnh (khách thử lại) |
| 5a, 5b. Huỷ | huỷ theo giờ đặt, theo phương thức, tiền đã trả trước chưa ghi hoàn | "chưa ghi hoàn" khác 0 thì kiểm đơn đó với kế toán |
| 6a. Giờ vàng | từng suất: giá, suất, đã bán, % và HẾT SUẤT | "đã bán" có thể gồm suất giữ bởi đơn chờ trả tiền, giảm lại khi huỷ; có thể lệch 6b |
| 6b. Dòng Giờ vàng | số đơn, số lượng, giá trị dòng giá Giờ vàng | chỉ đơn hợp lệ |
| 6c, 6d. Lỗi đặt hàng | PRICE_CHANGED, hết tồn theo giờ và theo bước | PRICE_CHANGED gồm cả **hết suất Giờ vàng** và **hết giờ**; `quote` = lúc xem giá, `place` = lúc bấm Đặt hàng |
| 7a. Mã dùng trong ngày | đơn, tiền giảm (cộng cả nhóm đơn tách), giá trị đơn | mã ghi ở đơn chính; tiền giảm đã cộng đơn cùng nhóm |
| 7b. Còn bao nhiêu lượt | mã công khai: giới hạn, đã dùng (đếm lượt thật), % | mã `HẾT LƯỢT`; mã cá nhân, lô thẻ không liệt kê |
| 7c. Lượt dùng mã trong ngày | số lượt ghi nhận | đối chiếu 7a |

## Khác với trang Theo dõi 12.12 và báo cáo admin
- Trang Theo dõi 12.12 đếm cả đơn chờ thanh toán; báo cáo này **không**. Hai tổng lệch đúng bằng đơn chờ trả tiền.
- Admin "Doanh thu" chỉ tính đơn đã thu tiền (đã thanh toán, hoặc COD đã giao), đã trừ hoàn một phần. Báo cáo này tính **giá trị đơn đã đặt và hợp lệ**, gồm COD chưa giao. Dùng báo cáo admin cho tiền thật.
- Đơn thử Giờ G đã dọn bị loại, giống admin. Đơn thử COD của người trực (huỷ ngay) tự bị loại vì trạng thái huỷ.

## Đã thử thế nào (Postgres 16 tạm, 365 migration, dữ liệu giả)
- Chạy hết 15 kết quả, 0 lỗi. Ngày trống (2026-12-20): 0 lỗi, số 0. Không truyền ngày: dùng 2026-12-12.
- Ghi vào DB bị từ chối ở phiên chỉ đọc.
- Số tay khớp: 15 đơn trong cửa sổ (không tính 2 đơn sát ranh giới và 1 đơn thử đã dọn), 10 hợp lệ, doanh thu 1.999.000đ, 2 lỗi cổng trên 6 đơn ZaloPay, tiền giảm 128.000đ, mã không giới hạn đếm đúng 2 lượt.
- Dữ liệu giả ở `2026-12-04-bao-cao-sau-sale-du-lieu-gia.sql` (không có dữ liệu thật). Muốn tự thử: dựng Postgres tạm, áp migration, nạp file đó, chạy báo cáo.

## Chưa kiểm
- Tốc độ và kết quả trên PROD thật (chưa được đọc).
- `payment_attempts` không có chỉ mục theo `createdAt`: mục 4b quét cả bảng; bảng nhỏ nên chấp nhận được.
- Đơn Giờ vàng của nhóm tách đơn, đơn Ví/COD hỗn hợp: chỉ thử với vài ca giả.
- Số PRICE_CHANGED lấy từ sự kiện `order_place_failed`: nếu sự kiện bị mất (ghi best-effort), số thấp hơn thực tế.
