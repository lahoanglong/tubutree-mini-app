# 04. Rủi ro pháp lý và kế toán

**Đây không phải ý kiến pháp lý.** Người viết là kỹ sư, không đọc được bản gốc các văn bản trên cổng chính phủ từ máy làm việc. Mỗi mục ghi mức chắc chắn. Mọi câu hỏi dưới đây là việc của **luật sư** hoặc **kế toán trưởng/tư vấn thuế**, trước khi bất kỳ dòng mã nào của phiếu quà được viết. Căn cứ pháp lý lấy cùng nguồn và cùng mức tin cậy như `docs/2026-12-04-phap-ly/checklist.md` (xem bảng mức tin cậy ở đó).

Cách đọc cột "Mức chắc chắn": **Cao** = đọc thẳng từ mã hay điều khoản của chính Tubu Tree; **Trung bình** = hiểu biết chung, cần xác nhận; **Thấp** = giả thuyết, chưa có căn cứ trong tay.

## A. Rủi ro lớn nhất: tiền khách nạp trước

| # | Rủi ro | Vì sao | Mức chắc chắn | Biện pháp trong thiết kế | Hỏi ai |
|---|---|---|---|---|---|
| A1 | Bán thẻ rồi cộng vào Ví Tubu mâu thuẫn điều khoản | Điều khoản mục 6 ghi Ví "không thể nạp tiền mặt vào", "không rút được", "không phải ví điện tử hay tài khoản thanh toán do ngân hàng hoặc tổ chức được cấp phép cung cấp" | **Cao** (chữ của chính ta) | Phiếu đóng vòng, sổ riêng, không chạm `walletBalance` | Chủ |
| A2 | Phát hành công cụ thanh toán/tiền điện tử cần giấy phép | Khi tổ chức nhận tiền trước và cho người dùng dùng thanh toán *cho bên thứ ba* hoặc đổi ra tiền, có thể thuộc dịch vụ trung gian thanh toán/ví điện tử (nhóm văn bản về thanh toán không dùng tiền mặt, trong đó NĐ 52/2024/NĐ-CP) | **Thấp/Trung bình** (chưa đọc bản gốc) | Đóng vòng: chỉ mua hàng của chính Tubu Tree, không rút, không đổi tiền, không chuyển nhượng, không mua dịch vụ của bên khác | **Luật sư**: phiếu chỉ dùng mua hàng của chính chủ có nằm ngoài diện cấp phép không; điều kiện nào làm nó rơi vào diện đó |
| A3 | Hạn dùng bị coi là điều khoản bất lợi cho người tiêu dùng | Phiếu hết hạn là khách mất tiền đã trả | **Trung bình** (Luật BVQLNTD 19/2023 nói chung về điều khoản giao dịch theo mẫu) | Hạn 12 tháng, công bố trước khi mua + ở màn phiếu + nhắc 30 và 7 ngày | **Luật sư**: có mức hạn tối thiểu hay cách xử lý số dư hết hạn bắt buộc nào không |
| A4 | Quyền đơn phương chấm dứt/hoàn tiền của người mua online | Luật TMĐT 122/2025 và NĐ 248/2026 có quy định liên quan (đã ghi ở checklist B5 là chỗ luật sư kiểm) | **Thấp/Trung bình** | Hoàn đủ nếu chưa dùng đồng nào trong 7 ngày; sau đó không hoàn trừ khi luật bắt buộc | **Luật sư**: mốc 7 ngày và phạm vi hoàn có đủ không; phiếu có thuộc nhóm ngoại lệ không |
| A5 | Rửa tiền / dùng phiếu làm phương tiện chuyển giá trị | Mua phiếu bằng tiền nguồn không rõ rồi tặng cho người khác | **Trung bình** | Trần mỗi phiếu 5.000.000đ (CHECK DB), trần ngày mỗi người mua, chỉ tài khoản thật, chỉ chuyển khoản qua ngân hàng (có dấu vết), không rút/chuyển nhượng sau khi nhận | **Luật sư**: Tubu Tree có thuộc diện đối tượng báo cáo theo luật phòng chống rửa tiền không; ngưỡng nào cần lưu hồ sơ nhận biết khách hàng |

## B. Kế toán và thuế

| # | Vấn đề | Nội dung | Mức chắc chắn | Hỏi ai |
|---|---|---|---|---|
| B1 | Ghi nhận lúc bán phiếu | Tiền nhận trước hàng hoá chưa giao: nên là khoản **nhận trước/doanh thu chưa thực hiện (nợ phải trả)**, chưa phải doanh thu | **Trung bình** | Kế toán xác nhận tài khoản và cách ghi |
| B2 | Hoá đơn GTGT lúc bán phiếu | Thiết kế giả định: **không xuất hoá đơn lúc bán**, xuất hoá đơn của đơn hàng khi giao hàng được thanh toán bằng phiếu (như đơn thường, người mua hàng thực tế là bên nhận) | **Thấp** (giả thuyết; thực tế về hoá đơn cho "phiếu quà/thẻ quà tặng" cần cơ quan thuế/kế toán) | **Kế toán/tư vấn thuế**: xuất hoá đơn lúc bán hay lúc dùng; ai là bên mua trên hoá đơn khi người mua ≠ người nhận; đơn dùng một phần phiếu ghi sao |
| B3 | Doanh thu và thuế khi phiếu được dùng | Phần phiếu là tiền khách đã trả trước: ghi doanh thu và thuế đầu ra tại ngày giao | **Trung bình** | Kế toán |
| B4 | Phiếu hết hạn | Số dư hết hạn chuyển thành thu nhập khác? có chịu thuế? có phải xuất hoá đơn? | **Thấp** | **Kế toán/tư vấn thuế** |
| B5 | Hoàn tiền phiếu chưa dùng | Hoàn tiền cho người mua: cần chứng từ; liên quan B1 | **Trung bình** | Kế toán |
| B6 | Hoa hồng CTV, Điểm Xanh, cashback trên đơn trả bằng phiếu | Thiết kế: tính trên giá trị đơn thật (phần phiếu là tiền thật đã trả trước); chủ có thể chọn không tính cho phần phiếu | Quyết định sản phẩm, không phải luật | Chủ quyết; kế toán biết ảnh hưởng thuế TNCN hoa hồng |
| B7 | Báo cáo công nợ phiếu | Cần số "phiếu chưa dùng" theo hạn để đối chiếu sổ cái | **Cao** (nhu cầu) | Thiết kế có `GET /admin/gift-cards/liability` + CSV; kế toán duyệt cột |
| B8 | Phương án 1 (mã `CLAIM` thủ công) | Hệ thống thấy là **giảm giá**, không phải nhận trước: doanh thu/hoá đơn có thể ghi sai nếu kế toán không tách tay | **Cao** (từ cách `coupons` hoạt động) | Kế toán duyệt cách tách trước khi dùng |

## C. Dữ liệu cá nhân và nội dung

| # | Vấn đề | Biện pháp | Mức chắc chắn | Hỏi ai |
|---|---|---|---|---|
| C1 | Thu thông tin người nhận (tên, lời nhắn) | v1 chỉ thu **tên người nhận + lời nhắn** do người mua nhập, không thu SĐT/email người nhận; người mua tự gửi link. Lời nhắn làm sạch như ghi chú đơn | **Trung bình** (Luật BVDLCN 91/2025 nói chung: thu tối thiểu, mục đích rõ) | Luật sư xác nhận cần thông báo gì với người mua |
| C2 | Gửi thẳng cho người nhận qua Zalo/email | Chưa làm ở v1: người nhận chưa đồng ý nhận tin, và liên quan quy định tin nhắn | **Trung bình** | Luật sư + chủ, sau này |
| C3 | Nhật ký thử mã sai chứa IP | Lưu băm IP, giữ ngắn hạn | **Trung bình** | Theo chính sách dữ liệu hiện có |
| C4 | Lời nhắn có nội dung xấu/lừa đảo | Làm sạch, giới hạn độ dài, cho CSKH thu hồi | **Cao** (kỹ thuật) | CSKH |

## D. Điều khoản và công bố (chữ dành cho chủ/luật sư dán, không tự sửa trên web)

Bản `legal.*` đã lưu ở Quản trị **ghi đè** bản mặc định trong mã, nên chữ cho phiếu quà chủ phải dán thủ công vào Quản trị. Điểm cần có (nháp ý, chưa phải chữ cuối):
- Phiếu là tiền trả trước để mua hàng của Tubu Tree, **không phải Ví Tubu**, không đổi ra tiền mặt, không rút, không chuyển nhượng sau khi nhận, không dùng để mua phiếu khác.
- Mệnh giá, hạn dùng, cách xem số dư, nhận bằng mã.
- Không dùng cho hàng của gian hàng đối tác tự giao (theo luật Ví hiện có).
- Đơn dùng phiếu bị huỷ/trả: phần phiếu hoàn về đúng phiếu, hạn tối thiểu 30 ngày kể từ ngày hoàn nếu phiếu đã hết hạn (nếu chủ/luật sư chấp nhận).
- Quyền hoàn tiền người mua khi chưa dùng (7 ngày) và ngoại lệ luật bắt buộc.
- Mất mã: chỉ cấp lại khi phiếu chưa dùng, sau khi xác minh người mua.
- Sửa mục 6 điều khoản Ví để nói rõ phiếu quà **không** vào Ví (tránh hiểu nhầm).

## E. Rủi ro vận hành/kỹ thuật của chính tính năng

| Rủi ro | Mức độ | Biện pháp |
|---|---|---|
| Dùng đôi, trừ tiền sai (vùng tiền) | cao | khoá advisory + unique sổ + CHECK + đối soát hằng ngày + **Opus reviewer bắt buộc ở wave C** + spec race trên Postgres thật |
| Hoàn đơn làm phiếu vượt mệnh giá hay hoàn nhiều lần | cao | `refundedAmount` ≤ `amount` (CHECK), `balance` ≤ `initialAmount` (CHECK), `REFUND` unique theo tham chiếu |
| Mã bị lộ/đoán | trung bình | 16 ký tự ngẫu nhiên, băm, giới hạn tốc độ, thông báo chung chung |
| Kho thu COD nhầm đơn đã trả bằng phiếu | trung bình | đường "đơn 0đ"; dòng ghi trên phiếu soạn hàng + Pancake |
| Phiếu ảnh hưởng hồ sơ Zalo | trung bình | Mini chỉ giữ/dùng, mua chỉ ở web |
| Gói Mini vượt trần | đã có | quyết trần trước khi thêm giao diện Mini |
| Migration | thấp | 3 bảng mới, không đụng bảng cũ; áp được và không trôi lệch (đã kiểm) |

## Danh sách câu hỏi gửi luật sư (tối thiểu)
1. Phiếu quà đóng vòng (chỉ mua hàng của chính Tubu Tree, không rút, không chuyển nhượng, mệnh giá ≤ 5.000.000đ) có nằm ngoài diện dịch vụ trung gian thanh toán/phát hành tiền điện tử cần giấy phép không? Điều kiện nào thì rơi vào diện đó?
2. Có mức hạn dùng tối thiểu hay quy định xử lý số dư hết hạn nào áp cho phiếu/thẻ trả trước bán cho người tiêu dùng không? Mức 12 tháng ổn không?
3. Quyền hoàn tiền của người mua khi chưa dùng: mốc 7 ngày có đủ không; sau đó không hoàn có được không?
4. Người mua ≠ người nhận: ai là người tiêu dùng được bảo vệ, thông báo điều khoản cho ai?
5. Thu tên + lời nhắn của người nhận do người mua nhập có cần thông báo hay đồng ý gì thêm theo luật dữ liệu cá nhân?
6. Có nghĩa vụ phòng chống rửa tiền nào với việc bán phiếu có trần mệnh giá và chuyển khoản qua ngân hàng?

## Danh sách câu hỏi gửi kế toán (tối thiểu)
1. Ghi nhận tiền nhận trước từ bán phiếu vào tài khoản nào; có phải xuất hoá đơn lúc bán không?
2. Xuất hoá đơn lúc phiếu được dùng: người mua ghi ai khi người tặng ≠ người nhận; đơn dùng một phần phiếu và phần còn lại tiền mặt/chuyển khoản ghi thế nào?
3. Số dư phiếu hết hạn hạch toán thế nào và có thuế/hoá đơn không?
4. Hoàn tiền phiếu chưa dùng cần chứng từ gì?
5. Báo cáo công nợ phiếu (`liability`, CSV) cần cột nào để đối chiếu sổ?
6. (Phương án 1) Cách tách khoản nhận trước ngoài hệ thống khi bán phiếu thủ công bằng mã `CLAIM`.
