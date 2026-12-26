# Hướng dẫn admin cài chiến dịch 12.12 đúng mốc giờ Việt Nam

Viết ngày 04/12/2026. Chỉ là tài liệu, không đổi mã. Đọc cùng `2026-12-04-playbook-1212.md` (lịch bật) và `2026-12-04-runbook-van-hanh-1212.md` (người trực).

**Ghi PROD là việc của chủ hoặc người chủ giao.** Hướng dẫn này nói *điền gì, bấm đâu, kiểm thế nào*; người trực không tự ghi.

## 0. Một quy tắc cho cả bài
Mọi ô chọn ngày giờ ở admin là **giờ Việt Nam (UTC+7)**. Riêng các khoá cấu hình `campaign.*` (mục 4) là chuỗi giờ UTC có chữ `Z`. Hệ thống lưu giờ UTC, không có giờ mùa hè.

| Giờ Việt Nam | Giờ UTC (trong cấu hình/API) |
|---|---|
| 00:00 ngày 10/12 | 17:00 ngày 09/12 |
| 00:00 ngày 12/12 | 17:00 ngày 11/12 |
| 23:59:59 ngày 12/12 | 16:59:59 ngày 12/12 |
| **00:00 ngày 13/12** | **17:00 ngày 12/12** |

Muốn "bán hết ngày 12/12" thì mốc kết thúc là **00:00 ngày 13/12**, không phải 23:59 ngày 12/12.

## 1. Giờ vàng (tab Giờ vàng)

**Cách A: tạo từng đợt.** Bấm **Tạo đợt** ở góc phải, ngăn "Tạo đợt giờ vàng" mở ra:
1. Điền **Tên đợt** (ví dụ "12.12 buổi tối").
2. **Bắt đầu lúc**: chọn ngày dạng dd/mm/yyyy, giờ 00 đến 23, phút 00/15/30/45.
3. **Kết thúc lúc**: để bán đến hết 12/12, chọn ngày **13/12/2026**, giờ **00**, phút **00**.
4. Bấm **Tạo đợt giờ vàng**, rồi bấm **Sửa** ở dòng đợt vừa tạo để thêm món.

Ô phút chỉ có 00/15/30/45, **không có 23:59**. Đừng tìm 23:59: chọn 00:00 ngày hôm sau. Ô ngày luôn hiện dd/mm/yyyy, không bị đảo thành mm/dd.

**Cách B: tạo hàng loạt khung mặc định.** Bấm **Tạo đợt**, xuống phần "Khung giờ mặc định". Nút "Tạo khung giờ N ngày tới" dùng khoá `flashsale.slots` (tab Cấu hình). Mặc định hai khung 12:00 và 20:00, mỗi khung 2 giờ. Mốc đã bắt đầu thì bỏ qua; mốc chồng giờ với đợt đã có thì không tạo. Nút này tạo khung cho 2 ngày tới: bấm ngày 11/12 sẽ tạo luôn khung 20:00–22:00 ngày 12/12. Muốn khung tối 12/12 chạy tới 00:00 ngày 13/12, **tạo tay (cách A) trước khi bấm nút**. Nếu khung 20:00 đã có, bấm **Sửa** ở dòng đó và đổi "Kết thúc lúc (sửa)" thành 13/12 00:00. Kéo dài đợt đã có mà món trùng thì máy chủ từ chối thêm cùng món vào hai đợt chồng giờ.

Qua mốc kết thúc, đợt hết hiệu lực ngay (giá, suất, trang Giờ vàng đều kiểm theo giờ kết thúc). Không cần tắt tay.

## 2. Combo và mua kèm (tab Combo và mua kèm)
1. **Tên bộ**, **% giảm mỗi món** (không vượt trần % đang cấu hình, mặc định 50%).
2. **Bắt đầu lúc (giờ Việt Nam)** và **Kết thúc lúc (giờ Việt Nam)**: cùng kiểu ô như Giờ vàng. Hết 12/12 thì chọn 13/12 00:00.
3. Tick **Đang bật** khi sẵn sàng. Tồn tính theo từng combo ở thẻ "Vận hành 12.12".

## 3. Mã giảm giá (tab Mã giảm giá → Tạo mã)
**Mã 12.12 đang TẮT.** `TUBU1212`, `XANH1212` và 3 combo Tết được ghi lên PROD ở trạng thái tắt. Chủ phải bật ở danh sách mã (và combo ở tab Combo và mua kèm) trước 10/12, theo playbook. Nếu cột trạng thái ghi "Đã tắt" là chưa bật; mã đã tắt thì dù đúng ngày vẫn không dùng được.

Ô mã giảm giá chỉ chọn **ngày** (dd/mm/yyyy), không chọn giờ:
- **Bắt đầu từ ngày**: mã có hiệu lực từ **00:00** ngày đó.
- **Hết hạn ngày**: mã hết hiệu lực lúc **23:59:59** ngày đó.
- Ví dụ mã 12.12: bắt đầu 10/12, hết hạn 12/12. Mã chạy từ 00:00 ngày 10/12 đến 23:59:59 ngày 12/12.

Ghi chú: mã hết 23:59:59,000, tức hụt khoảng 1 giây so với "00:00 ngày 13/12". Khách không nhận ra; ghi ở đây để đối chiếu khi đọc dữ liệu (xem mục 7).

Đổi hạn mã đang chạy: bấm **Sửa** ở dòng mã, trong ngăn có ô "Đổi hạn đến" và nút "Lưu hạn", cũng chốt 23:59:59 của ngày chọn. Rút ngắn hạn thì hệ thống cảnh báo vì khách đã nhận mã cũng bị hết sớm.

**Gửi lệnh trực tiếp tới API (người làm kỹ thuật):** ngày thuần `2026-12-12` được hiểu theo giờ Việt Nam sau sửa W264 (bắt đầu 00:00, hết hạn cuối ngày). Bản cũ hiểu là 00:00 UTC, tức 07:00 sáng giờ VN, làm mã "hết 12/12" chết lúc 7 giờ sáng. **Chỉ dùng được khi bản sửa W264 đã lên PROD** (chưa kiểm; W264 nằm ở nhánh release #9 `wave/w272r9-release`, chưa gộp main). Chuỗi giờ không múi giờ như `2026-12-12T23:59:59` bị bản cũ đọc theo múi giờ máy chủ: đừng dùng. Cách an toàn: luôn gửi chuỗi có múi giờ, ví dụ `2026-12-12T23:59:59+07:00`. Sau W264, Giờ vàng và combo từ chối chuỗi thiếu múi giờ với lỗi 400.

## 4. Cờ chiến dịch (tab Cấu hình)
Khoá `campaign.*` theo playbook mục 2. Hai mốc kết thúc khối Trang chủ và `/tet` (`campaign.sale1212_home_ends_at`, `campaign.tet_landing_countdown_to`) mặc định `2026-12-12T16:59:59Z` = 23:59:59 ngày 12/12 giờ VN. Đã đúng, đừng đổi. Chữ `Z` ở cuối nghĩa là giờ UTC. **Đừng gõ giờ Việt Nam vào ô này**: gõ `2026-12-12T23:59:59Z` thì khối chạy muộn 7 giờ, tới 06:59:59 sáng ngày 13/12 giờ VN.

## 5. Kiểm lại sau khi cài

| Cần kiểm | Mở | Phải thấy |
|---|---|---|
| Đợt Giờ vàng/combo | danh sách ở tab tương ứng | giờ bắt đầu và kết thúc hiển thị giờ VN đúng ý: kết thúc ghi 13/12 00:00 |
| Mã giảm giá | tab Mã giảm giá | mã đã bật (không ghi "Đã tắt"); dòng mã ghi đúng ngày hết hạn; trạng thái "Sắp diễn ra" trước 10/12, rồi đang chạy; "Đã hết hạn" chỉ sau 23:59:59 ngày 12/12 |
| Khách thấy đúng | `/gio-vang`, Trang chủ, thanh toán | khối đếm ngược, đợt đang chạy, nhập mã ra đúng số giảm |
| Số liệu trong ngày | admin → **Theo dõi 12.12** | xem dưới |

**Trang Theo dõi 12.12** (đường dẫn `/admin/theo-doi-1212`): chỉ đọc. Có các khối: Đơn hôm nay theo giờ, Thanh toán qua cổng (ZaloPay, VNPay), Món bán nhiều hôm nay, Hàng sắp hết (kho Tubu), Lỗi máy chủ (5xx) mấy phút qua, Lỗi khách gặp mấy phút qua. Không tính đơn thử, huỷ, hoàn tiền, lỗi thanh toán. Trang này **chưa bật mặc định**: chủ bật ở Cấu hình → Bật/tắt tính năng → "Trang Theo dõi 12.12 cho admin". Trang nằm ở nhánh release #8 (`wave/w246r8-release`); **chưa kiểm đã lên PROD chưa**.

Kiểm đơn thử: dùng COD, huỷ ngay, ghi giờ. Trang Theo dõi 12.12 bỏ đơn huỷ nên không đếm đơn thử đã huỷ; các màn đếm theo đơn khác (thẻ Vận hành 12.12, báo cáo) vẫn có thể thấy đơn thử, nên ghi giờ để lọc.

Kiểm mốc đúng ranh giới: lúc 23:55 ngày 12/12 đợt còn chạy, mã còn dùng được; lúc 00:05 ngày 13/12 đợt đã đóng, khối 12/12 ẩn, mã báo hết hạn.

## 6. Lỗi hay gặp

| Thấy gì | Nguyên nhân thường gặp | Làm gì |
|---|---|---|
| "Ngày hết hạn đã qua. Chọn ngày hết hạn từ hôm nay trở đi." | chọn ngày hết hạn trước hôm nay | chọn lại từ hôm nay trở đi |
| "Ngày kết thúc phải sau ngày bắt đầu" / "Ngày hết hạn không được sớm hơn ngày bắt đầu" (mã), "Giờ kết thúc phải sau giờ bắt đầu…" (Giờ vàng) | đảo ngày/giờ, hoặc kết thúc ≤ bắt đầu | sửa ngày; Giờ vàng kết thúc 00:00 phải là ngày **hôm sau** |
| Đợt Giờ vàng kết thúc sớm 1 ngày | chọn 12/12 00:00 thay vì 13/12 00:00 | sửa thành 13/12 00:00 |
| Đợt đóng sớm 15 phút | chọn 23:45 vì không có 23:59 | chọn 00:00 ngày kế |
| Khối Trang chủ tắt muộn 7 giờ | gõ giờ VN vào ô UTC của cờ `campaign.*` | trả về `2026-12-12T16:59:59Z` |
| Mã "hết hạn 12/12" chết lúc 07:00 | gửi ngày thuần tới API bản chưa sửa W264 | gửi `...T23:59:59+07:00` hoặc đợi bản có W264 |
| Tạo đợt/combo qua API báo 400 về múi giờ | chuỗi giờ thiếu `+07:00` hoặc `Z` (sau W264) | thêm múi giờ |
| Khung mặc định không tạo thêm | mốc đã bắt đầu hoặc chồng giờ đợt đã có | bình thường; tạo tay |
| Mã đúng ngày vẫn không dùng được | mã còn "Đã tắt" | chủ bật mã |
| Combo không hiện giá | combo chưa tick "Đang bật" hoặc ngoài khung giờ | bật và kiểm giờ |
| Không thấy trang Theo dõi 12.12 | cờ chưa bật hoặc bản chưa lên | báo chủ |

## 7. Cần chủ chốt
1. Mã `TUBU1212`/`XANH1212` đã có PROD ở 23:59:59.000 VN (W264). Chấp nhận hụt ~1 giây, hay sửa bằng UPDATE PROD (chờ chủ).
2. Khung Giờ vàng/combo bán hết 12/12: dùng mốc **13/12 00:00** (W264 đề xuất `2026-12-12T17:00:00Z`).
3. Trang Theo dõi 12.12: chủ bật cờ khi nào (đề xuất bật từ 11/12 để kiểm trước).
