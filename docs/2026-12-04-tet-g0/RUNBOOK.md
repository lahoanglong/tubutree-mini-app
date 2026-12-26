# Tết 2027 theo G0: gói quà + thiệp, combo Tết, mã nhận tay

Chủ chốt 04/12 (W168): chỉ làm G0. KHÔNG làm thẻ quà/Ví quà (G1). Tài liệu này CHỈ hướng dẫn bật; không có bước nào tự chạy. Mọi thao tác ghi PROD do chủ (hoặc người chủ giao) bấm tay. Bổ sung cho runbook ngày 12.12 (`docs/2026-12-04-runbook-van-hanh-1212.md`).

## 1. Hiện trạng (đọc từ git ngày 04/12, chưa đọc PROD)
| Thứ | Mã đã có trên PROD? | Đang bật? |
|---|---|---|
| Gói quà + thiệp (W139) | Có. Cả bản sửa sau review (`a8f8c9560`) đã nằm trong `main` | TẮT (`checkout.gift_wrap_enabled`, không có dòng seed) |
| Trang `/tet` (W99) | Có | TẮT (`campaign.tet_landing_enabled`): `/tet` trả 404, noindex, không vào sitemap |
| 3 combo Tết (An Khang, Sum Vầy, Đủ Đầy) | Script `campaign:1212-tet` đã chạy ghi PROD ngày 02/12 theo ghi nhận cũ | TẮT (tạo ra đã tắt) |
| Mã 12.12 (TUBU1212, XANH1212) | cùng lần trên | TẮT |
| Mã nhận tay ≤50 (quà tặng) | Không cần mã mới trong code: dùng "Thẻ in tặng mã (mã ẩn)" có sẵn | chưa tạo |

Người trực xác nhận lại trước khi bật bằng thẻ admin **"Sẵn sàng chiến dịch"** (campaign-readiness): thẻ hiện từng mã/combo ở trạng thái đang bật, sắp tới, tắt, hết hạn, hay chưa có. Combo "chưa có" nghĩa là script chưa chạy ở PROD: DỪNG, báo chủ.

## 2. Thứ tự bật (từng bước, xem ảnh 375px rồi mới bước sau)
Cờ bật ở **Admin → Cấu hình / Cờ tính năng**. Chữ trên trang có thể mất tới ~10 phút mới thấy (cache cấu hình 60 giây + ISR 300 giây).

### Bước A: combo Tết (không cần cờ)
1. Admin → Combo: mở từng combo Tết, kiểm món còn hàng, % giảm thật, hạn tới 05/02/2027 23:45.
2. Bật từng combo. Mở `/bo-qua-tang` (web) và Mini: thấy combo, nút "Thêm cả combo" đúng món, giá cả bộ đã giảm.
3. Đặt thử một đơn nhỏ bằng tài khoản test và đối chiếu tổng tiền ở bước thanh toán với giá niêm yết trừ mức giảm (giỏ khách có đường cũ chưa tính giảm combo, ghi nhận w50-01).

### Bước B: gói quà + thiệp (`checkout.gift_wrap_enabled`)
Điều kiện TRƯỚC khi bật: **kho đã có người và vật liệu gói** (công tắc admin có cảnh báo này).
1. Bật cờ. Ở thanh toán (web đăng nhập và Mini) hiện ô "Gói quà + thiệp lời chúc" nằm trong khối Ghi chú; tick mới hiện ô lời chúc (≤200 ký tự). Khách vãng lai web không có ô.
2. Đặt thử đơn, kiểm: (a) tổng tiền không đổi (phí gói quà luôn 0đ); (b) phiếu soạn hàng in khung "Gói quà + thiệp: …" hoặc "Gói quà, không kèm thiệp"; (c) khách ở chi tiết đơn KHÔNG thấy dòng `[Gói quà]` nội bộ; (d) đơn Pancake có đoạn `🎁 GÓI QUÀ + THIỆP`.
3. Giỏ chỉ toàn hàng đối tác giao: ô bị từ chối (đúng thiết kế).
Biết trước: lời chúc có chữ kiểu "momo", "chuyển khoản" bị che ở đoạn Pancake (phiếu soạn Tubu không bị); khách không thấy lại lựa chọn sau khi đặt và không sửa được lời chúc.

### Bước C: trang `/tet` (tuỳ chọn, SAU khi chủ duyệt chữ)
1. Chữ đã được chủ duyệt 26/12/2026. Combo giảm giá, mã giảm giá và đếm ngược ưu đãi (ở `/tet` và trong 5 bài Tết) đang ẩn bằng `TET_OFFERS_ON = false` ở `apps/web/src/lib/tet-landing-copy.ts`. Muốn hiện: đổi thành `true` rồi dựng và lên lại web; chỉ nhập mã ở bước 2 thì trang không hiện gì.
2. Đặt `campaign.tet_landing_coupon_code` (rỗng = không banner) và, nếu cần, `campaign.tet_landing_countdown_to` (mặc định hết đêm giao thừa 05/02/2027 giờ VN). Đặt `campaign.tet_landing_order_by` (dạng `YYYY-MM-DD`) khi đã chốt ngày cuối nhận đơn kịp Tết; để rỗng thì trang không ghi hạn.
3. Bật `campaign.tet_landing_enabled` = true (đúng kiểu boolean). Kiểm `curl -s https://tubutree.com/tet` có H1; `/sitemap.xml` có `/tet` sau vài phút.

## 3. Tạo ≤50 mã nhận tay (mỗi mã ≤500.000đ)
Cách hiểu: "≤500k" = **mức giảm mỗi mã không quá 500.000đ** (xem CẦN CHỦ CHỐT 1). Cam kết tối đa 50 × 500.000đ = **25.000.000đ**.

Dùng chỗ có sẵn: **Admin → Voucher → "Thẻ in tặng mã (mã ẩn)" → "Tạo đợt mới"**. Mỗi mã là mã CLAIM, **dùng một lần, một tài khoản** (API ép tổng lượt = 1), không hiện ở kho mã công khai. Form "Tạo mã giảm giá" thường KHÔNG chọn được loại CLAIM, đừng dùng nó cho việc này.
1. Tiền tố: 2–16 chữ in hoa không dấu hoặc số, vd `QUATET27`. Số lượng: **≤50** (API cho tới 2.000 mỗi lô, nên giữ ≤50 là luật vận hành, không phải luật hệ thống).
2. Loại **Giảm tiền**, Giá trị **≤500000**. Hệ thống chỉ chặn trên 5.000.000: **tự giữ trần 500.000**.
3. Đơn tối thiểu **lớn hơn mức giảm** (vd giảm 300.000 → tối thiểu 399.000); không thì hệ thống từ chối.
4. Hạn: đặt rõ (đề xuất tới 05/02/2027). Không tick "chỉ khách mới" nếu tặng khách cũ.
5. Tạo xong tải danh sách mã của lô, ghi sổ: mã nào gửi cho ai, ngày gửi.
6. Khách nhận bằng cách gõ mã ở giỏ (mã vào ví và áp luôn) hoặc mở link `?claim=<MÃ>`. Phải là **tài khoản thật** (đã xác minh số điện thoại hoặc Zalo); khách vãng lai không nhận được. Mã dùng một lần: người thứ hai nhận sẽ báo "đã được tài khoản khác nhận".
7. Nhân viên Marketing tạo được lô nhưng có trần riêng cho STAFF: nên để ADMIN tạo.
8. Thu hồi nếu gửi nhầm: tắt cả lô ở "Các lô đã tạo" (mã đã dùng giữ nguyên).

Theo dõi: thẻ mã bất thường và báo cáo lạm dụng mã ở tab Voucher. Mỗi mã chỉ một lượt nên thiệt hại tối đa là giá trị mã đó.

## 4. Tắt nhanh
| Việc | Cách | Mất dữ liệu? |
|---|---|---|
| Ngừng nhận gói quà | tắt `checkout.gift_wrap_enabled` (đơn đã đặt vẫn giữ dòng gói quà cho kho) | không |
| Ẩn `/tet` | tắt `campaign.tet_landing_enabled` (mất tới ~10 phút) | không |
| Ngừng combo | tắt từng combo ở Admin → Combo | không |
| Thu hồi mã nhận tay | tắt lô | không |

## 5. CẦN CHỦ CHỐT
1. "≤500k": **mức giảm mỗi mã** ≤500.000đ (tổng ≤25 triệu), hay tổng cả 50 mã ≤500.000đ? Đề xuất: mỗi mã.
2. Phí gói quà giữ **0đ**? (thu phí cần wave tiền riêng, Opus review bắt buộc).
3. Thiệp in từ **phiếu soạn hàng** (hiện tại) hay chữ trên đơn Pancake? Chưa có khổ thiệp riêng.
4. Chữ trang `/tet` duyệt chưa? Chưa duyệt thì để `/tet` tắt.
5. Ngày bật từng bước. Đề xuất: A trước, B khi kho sẵn sàng; không bật mới trong ngày 12/12.

## 6. Chưa kiểm
- Chưa đọc PROD: tình trạng combo/mã thật lấy từ ghi nhận cũ, người trực đối chiếu bằng thẻ "Sẵn sàng chiến dịch".
- Chưa chụp ảnh 375px thật cho ô gói quà, chưa thử trên Zalo thật.
- Chưa thử tạo một lô mã nhận tay thật (chỉ đọc luật API).
