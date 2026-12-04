# Bản tin nội bộ: bản thứ 5, 6, 7 (04/12/2026)

Cho nhân viên Tubu Tree. Đọc phần của vai mình là đủ. Nói về cái bạn **thấy** và **làm**, không nói mã nguồn.
Nối tiếp bản tin bản thứ 4 (`docs/2026-12-04-thay-doi.md`).

## Một phút đầu tiên
- **Bản thứ 5, 6 và 7 đã lên trang** (bản 7 lên lúc 14:47 ngày 04/12). Không cần ai làm gì thêm: các tính năng mới của bản 7 đang TẮT, chủ bật từng cái sau.
- Phần lớn tính năng mới **đang TẮT**. Chỉ chạy khi chủ bật công tắc. Chưa bật thì khách chưa thấy: đừng hứa với khách.
- **Mini App trên Zalo vẫn là bản cũ.** Khách dùng Mini chưa thấy bản mới cho tới khi có bản Mini mới. Web thì thấy ngay khi công tắc bật.
- Công tắc đổi ở: admin → Cấu hình → thẻ "Bật/tắt tính năng". Chỉ chủ bật.

## Đã chạy thật (không cần công tắc)
| Việc | Ai thấy | Ghi chú |
|---|---|---|
| "Đã bán" ẩn khi dưới 10 | Khách | Món bán chưa tới 10 thì không ghi số. Đơn trả một phần được trừ khỏi số đã bán |
| Đánh giá nhập từ sàn: nhãn "Đã mua hàng" chỉ khi khớp đơn sàn đã giao | Khách | Trước đây mọi đánh giá sàn đều có nhãn. Đánh giá trong app giữ nguyên nhãn |
| Trang sản phẩm: mô tả/thành phần dự phòng gắn từ máy chủ | Khách | Không đổi gì nhìn thấy; Mini nhẹ hơn |
| Trang sản phẩm cho Google: sitemap lên tới 2.000 món | Google | Món thứ 501 trở đi trước đây không bao giờ vào sitemap |
| Mini: hết giờ Giờ vàng thì giá ở chip phân loại về giá thường | Khách Mini | Cần bản Mini mới |
| Admin: nhập đánh giá từ sàn (tab Đánh giá, mục gập "Nhập đánh giá từ sàn") | Marketing/Admin | Dán JSON, dòng bị chặn hiện lý do; dòng có ảnh mà thiếu "phân loại" bị chặn để khỏi gắn nhầm ảnh sang món khác |
| Admin: số "đã bán" nhập tay có kiểm hợp lệ và ghi ai/lúc nào | Admin | Số nhảy quá mạnh bị giữ, phải xác nhận. Thẻ ở tab Sức khoẻ vận hành |
| Thẻ "Vận hành 12.12" không còn lỗi 500 | Admin | Đã sửa lỗi truy vấn |

## Đã có nhưng TẮT (chờ chủ bật)
| Tính năng | Khách/nhân viên thấy gì khi bật | Ai dùng ở đâu | Lưu ý |
|---|---|---|---|
| Thẻ nhắc đánh giá | Thẻ trong hộp thông báo: "Chọn một món để viết đánh giá nhé." | Khách, thông báo | Bật được trước 10/12 |
| Nhắc giỏ bỏ quên | Thẻ nhắc món còn trong giỏ | Khách | Nhắc nhiều hơn trước: chủ chấp nhận mới bật |
| Hỏi đáp trên trang món | Khối "Hỏi đáp", tối đa 3 câu đã có người trả lời | Khách (web) | CHƯA bật: chờ chủ chốt cách kiểm duyệt câu trả lời |
| Gói quà + thiệp | Ô "Gói quà + thiệp lời chúc" ở bước thanh toán; kho thấy khung riêng trên phiếu soạn | Khách đăng nhập, kho | Bật khi kho có người + vật liệu. Phí 0đ |
| Nhắc mã sắp hết hạn | Tin nhắc mã | Khách | Chưa bật trước 12/12 |
| Bản tin theo dõi nhãn hàng | Tin gửi người theo dõi nhãn | Khách | Bản kèm mã chưa duyệt |
| Báo giá thấp hơn lúc xem | Tin báo giá món vừa xem đã giảm | Khách | Cần mẫu tin riêng |
| Tải ảnh/video đánh giá có chữ ký | Chỉ khách đã mua tải được; không đổi gì nhìn thấy | Hệ thống | Bật "bắt buộc" CHƯA: Mini cũ sẽ bị từ chối ảnh |
| Phễu đánh giá | Thẻ thống kê (chỉ đọc) ở admin | Marketing/Admin | Truy vấn nặng nhẹ: bật ngoài giờ cao điểm |
| "Hữu ích" + "Phản hồi của shop" (bản 7) | Nút "Hữu ích" dưới đánh giá; shop trả lời công khai | Khách; chỉ ADMIN trả lời | Bật sau khi bản 7 ổn |
| "Giảm X% từ khi bạn lưu" ở Yêu thích (bản 7) | Nhãn giá so với lúc khách lưu | Khách | Nhãn so với giá niêm yết, không phải giá Giờ vàng. Món lưu trước đó không có nhãn |
| Hộp định kỳ (bản 7) | Chưa có màn hình nào | — | KHÔNG bật cho khách |
| Phiếu quà (bản 7) | Chưa có gì | — | Chỉ có bảng rỗng. KHÔNG nói với khách là có |

## Theo vai
**Kho/đóng gói**
- Khi bật gói quà: phiếu soạn có khung viền "Gói quà + thiệp: <lời chúc>" hoặc "Gói quà, không kèm thiệp". Chép đúng chữ lên thiệp. Chưa có thiệp in riêng.
- Đơn của đối tác tự giao không gói quà.

**CSKH**
- Câu trả lời mẫu cho khách: `cau-hoi-khach-hay-gap.md` (cùng thư mục).
- Đừng hứa tính năng đang TẮT (Hữu ích, Hỏi đáp, hộp định kỳ, phiếu quà).
- Khách hỏi "sao không thấy…": kiểm khách dùng web hay Mini; Mini chưa có bản mới.

**Kế toán**
- Gói quà: phí luôn 0đ, tổng tiền đơn không đổi. Không có thay đổi tiền khác ở bản 5–7.
- Mã nhận tay (quà tặng ≤500.000đ/mã): xem `docs/2026-12-04-tet-g0/RUNBOOK.md`; nên ghi sổ mã nào gửi cho ai.

**Marketing/bán hàng**
- Nhập đánh giá sàn: dán JSON ở tab Đánh giá. Nhãn "Đã mua hàng" chỉ có khi gửi kèm mã đơn khớp đơn đã giao.
- Chữ trang `/tet` và mã 12.12 chờ chủ duyệt.

**Quản trị hệ thống**
- Bản 7 có 4 thay đổi cấu trúc dữ liệu (chỉ thêm, không xoá). Quay lại bản cũ vẫn được, trừ hộp định kỳ có món đang chạy (xem runbook release #7).
- Tab Vận hành: hai việc nền mới (hộp định kỳ 03:00, đối soát "Hữu ích" Chủ nhật 03:30); cả hai tự thoát êm khi công tắc tắt.
- Runbook ngày 12.12: `docs/2026-12-04-runbook-van-hanh-1212.md`.

## Việc chưa làm
- Bản Mini mới chưa phát hành: khách Mini chưa thấy gì của bản 5–7.
- Chữ pháp lý (đồng ý nhận tin), chữ `/tet`, mức thưởng: chờ chủ duyệt.
- Chưa kiểm bằng điện thoại thật ở 375px cho các màn mới; chưa thử trên Zalo thật.
