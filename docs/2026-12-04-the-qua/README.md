# Thẻ quà tặng điện tử (W168): thiết kế, CHƯA code

Ngày 04/12/2026. Chỉ thiết kế, không có dòng mã nào. Mọi thứ cần chủ duyệt ghi ở cuối trang này. Nhánh `docs/tubu-w168`, gốc `origin/main` 225ee3b7e.

## Kết luận ngắn

1. **Tubu Tree chưa có thẻ quà.** Có mã giảm giá, Điểm Xanh, Ví Tubu, gói quà + thiệp (W139, cờ tắt), combo quà Tết. Chưa có thứ nào cho khách **trả tiền trước để tặng người khác dùng mua hàng sau**.
2. **Tuyệt đối không nhét tiền thẻ quà vào Ví Tubu.** Điều khoản Ví (mục 6, `docs/legal-drafts/dieu-khoan.md`) đang ghi: Ví không nạp tiền mặt vào được, không rút được, và *không phải ví điện tử*. Bán thẻ rồi cộng vào Ví là nạp tiền mặt vào Ví, mâu thuẫn điều khoản và có thể thành hoạt động phải xin phép (xem `04`).
3. **Nếu làm, làm "phiếu quà đóng vòng"**: chỉ dùng mua hàng Tubu Tree giao, sổ riêng, có hạn dùng, không đổi ra tiền, không rút, không chuyển qua lại, không dùng để mua phiếu khác.
4. **Đề nghị đi theo giai đoạn**, rủi ro tăng dần:
   - **G0, không code, dùng được ngay cho Tết:** gói quà + thiệp (W139) và combo quà Tết; hoặc bán "phiếu" thủ công bằng mã `CLAIM` có kế toán duyệt cách ghi sổ (xem `01`, mục "Phương án 1").
   - **G1, làm thật khi chủ + luật sư + kế toán gật đầu:** phiếu quà đóng vòng, 4 wave nhỏ, mỗi wave có cờ tắt (xem `05`).
5. Dữ liệu cho G1 đã được **kiểm thật** trên Postgres tạm: 3 bảng, 2 kiểu liệt kê, 9 chỉ mục, 5 ràng buộc CHECK. Áp sạch sau 360 migration, không trôi lệch, 8 ca vi phạm ràng buộc đều bị chặn. Xem `02`, `migration.sql`, `schema-additions.prisma`.

## Các tệp

| Tệp | Nội dung |
|---|---|
| `01-hien-trang-va-phuong-an.md` | Hiện trạng đọc từ mã, 3 phương án, so sánh, khuyến nghị |
| `02-du-lieu.md` | Mô hình dữ liệu, bất biến, kết quả kiểm trên Postgres thật |
| `03-luong-api-giao-dien.md` | Luồng mua, nhận, dùng, hoàn, hết hạn; API; giao diện web + Mini; chống lạm dụng |
| `04-rui-ro-phap-ly-ke-toan.md` | Bảng rủi ro, câu hỏi cho luật sư và kế toán (có ghi mức chắc chắn) |
| `05-ke-hoach-wave.md` | Chia wave, cờ, test, ai duyệt cái gì |
| `migration.sql` | SQL migration đề xuất (đã kiểm) |
| `schema-additions.prisma` | Phần thêm vào `schema.prisma` (đã kiểm) |

## Việc chủ cần quyết (theo thứ tự)

1. **Có làm thẻ quà không, và khi nào?** Khuyến nghị: Tết 2027 dùng G0; G1 sau Tết nếu muốn.
2. **Đồng ý nguyên tắc "đóng vòng"** (không Ví, không rút, không chuyển nhượng, không mua phiếu bằng Điểm/Ví/mã giảm giá).
3. **Mệnh giá và trần**: đề xuất 100.000 / 200.000 / 500.000đ, tối đa 5.000.000đ mỗi phiếu (đã là ràng buộc CHECK), tối đa 5.000.000đ mỗi người mua mỗi ngày.
4. **Hạn dùng**: đề xuất 12 tháng kể từ ngày phát hành, công bố rõ trước khi mua. Luật sư cho biết có mức tối thiểu nào không.
5. **Phiếu chưa dùng có được hoàn tiền cho người mua không**: đề xuất hoàn đủ nếu chưa dùng đồng nào trong 7 ngày, sau đó không hoàn trừ khi luật bắt buộc (luật sư xác nhận).
6. **Kế toán**: tiền nhận trước ghi "nhận trước/chưa thực hiện"; ghi doanh thu và xuất hoá đơn khi phiếu được dùng mua hàng. Kế toán xác nhận cách ghi lúc bán và lúc hết hạn.
7. **Mini App**: chỉ cho giữ và dùng phiếu, mua phiếu chỉ ở web (tránh động tới hồ sơ duyệt Zalo).
8. **Kênh gửi cho người nhận**: v1 người mua tự chia sẻ link/mã (không thu số điện thoại, email người nhận). Gửi thẳng qua Zalo/email cần xin đồng ý và cân nhắc luật dữ liệu cá nhân.

## Không làm (cố ý)

Nạp tiền mặt vào Ví. Rút/hoàn tiền mặt phần phiếu chưa dùng ngoài trường hợp luật bắt buộc. Chuyển phiếu giữa tài khoản sau khi đã nhận. Mua phiếu bằng Điểm Xanh, Ví, mã giảm giá hay phiếu khác. Dùng phiếu cho hàng gian hàng đối tác tự giao. Khách vãng lai mua phiếu. Thanh toán ZaloPay/VNPay cho phiếu ở bản đầu (chỉ chuyển khoản có đối soát).
