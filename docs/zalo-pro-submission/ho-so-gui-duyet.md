# Hồ sơ nộp lại Mini App Tubu Tree

Làm mới 29/12/2026 cho lần nộp sau bản 46. Các bước bấm ở [RUNBOOK.md](RUNBOOK.md). Chữ xin quyền lấy từ `apps/miniapp/zalo-permissions.json`.

Quy định đọc lại ngày 29/12/2026 trên trang công khai của Zalo:
- Chính sách kiểm duyệt (trang không ghi ngày cập nhật): https://miniapp.zaloplatforms.com/documents/zalo-mini-app-censorship-policy/
- Ngành hàng có điều kiện (cập nhật 15/04/2025): https://miniapp.zaloplatforms.com/documents/zalo-mini-app-developer-program-agreement/regulated-products-and-services/
- Giấy tờ theo ngành (cập nhật 04/12/2025): https://miniapp.zaloplatforms.com/documents/zalo-mini-app-developer-program-agreement/mini-app-verification/
- Xin quyền (cập nhật 15/12/2026): https://docs.zaloplatforms.com/docs/MA/intro/request-permission
- Báo trạng thái đơn Checkout (cập nhật 15/12/2026): https://docs.zaloplatforms.com/docs/MA/checkoutSdk/apis/updateOrderStatus

## 1. Zalo từng từ chối vì gì, bản này trả lời ra sao

| Bản | Zalo viết | Bản này | Bằng chứng trong mã | Còn chờ |
| --- | --- | --- | --- | --- |
| 41 | Đã tích hợp Checkout SDK nhưng chưa ghi nhận thanh toán qua Checkout SDK | Mọi đơn có tiền trong Mini App đều mở `createOrder` của SDK. Máy chủ hỏi lại Zalo rồi mới xác nhận đơn | `check:zalo-pro`: `mini.flow`, `mini.no-bypass`, `server.gate`, `server.bypass`; `zalo-checkout-cod.miniapp.spec.ts` | Một giao dịch thật với khoá thật |
| 46 | "Mini App có phát sinh giao dịch thanh toán nhưng chưa tích hợp Checkout SDK." | SDK có lại trong gói. Chuyển khoản và Ví Tubu không còn là cách trả trong Mini App, chỉ còn trên website | `check:zalo-pro`: `mini.sdk`, `mini.no-bypass`; máy chủ từ chối cả bản Mini App cũ | Như trên |
| 46 | "App cần thực hiện cập nhật đủ các trạng thái giao dịch sau khi thanh toán gồm thành công, thất bại." | Giao xong và đã thu tiền: báo thành công (1). Huỷ hoặc giao hỏng: báo thất bại (-1). Hoàn tiền sau khi giao: báo 2. Lỗi thì gửi lại, quá số lần thì báo quản trị | `zalo-order-status.service.ts`; `check:zalo-pro`: `cod.order-status` | Nhìn thấy hai trạng thái trên trang quản lý Checkout |

Thư từ chối bản 46 chỉ nêu hai ý trên, không nhắc trò chơi, Cộng đồng hay ngành hàng.

## 2. Các mục trên trang quản lý

| Mục | Giá trị | Trạng thái |
| --- | --- | --- |
| Xác thực chủ sở hữu, doanh nghiệp | Đã nộp cùng bản 46 | Đã xong 22/12. Mở trang xem còn hiệu lực |
| Tên hiển thị | `Tubu Tree` | Có sẵn |
| Danh mục | Giữ danh mục đã dùng cho bản 46 | Xem lại trên trang |
| Mô tả | Mục 3 | Dán |
| Logo | `assets/icon-512-nen-trang.png` (512×512, nền trắng) | Có sẵn |
| Ảnh màn hình | 7 ảnh 1080×1920, mục 5 | Có sẵn |
| Chính sách bảo mật | `https://tubutree.com/chinh-sach/bao-mat` | Có sẵn |
| Điều khoản | `https://tubutree.com/chinh-sach/dieu-khoan` | Có sẵn |
| Quyền | Mục 4 và hai ảnh `quyen-*.png` | Dán |
| Checkout SDK | Chỉ bật COD. Notify URL `https://api.tubutree.com/api/webhooks/zalo-checkout/notify`. Callback URL `https://api.tubutree.com/api/webhooks/zalo-checkout` | Điền theo RUNBOOK mục 2 |
| Ghi chú cho người duyệt | Mục 6 | Dán |

## 3. Chữ soạn sẵn

Mô tả ngắn:

> Đồ dùng trong nhà và thực phẩm từ thiên nhiên, của các thương hiệu Việt.

Mô tả đầy đủ:

> Tubu Tree bán đồ dùng trong nhà và thực phẩm làm từ nguyên liệu thiên nhiên của các thương hiệu Việt: nước rửa chén, nước giặt, đồ cho bé, cà phê, nông sản.
>
> Trên Tubu Tree, bạn có thể:
> - Tìm sản phẩm, xem thành phần và đánh giá của người đã mua.
> - Đặt hàng giao tận nơi, trả tiền khi nhận hàng.
> - Theo dõi đơn hàng.
> - Lưu mã giảm giá, tích Điểm Xanh khi mua hàng.
> - Mua túi Refill để dùng lại chai cũ, đổi vỏ chai và rác tái chế lấy quà.

Mô tả phiên bản:

> Đặt hàng trả tiền khi nhận (COD), xác nhận qua Checkout SDK của Zalo. Cập nhật trạng thái giao dịch thành công và thất bại về Zalo. Bỏ chuyển khoản và Ví Tubu khỏi bước thanh toán.
>
> Chương trình có thời hạn: vòng quay Tết Xanh, từ 28/12/2026 đến 08/02/2027.

Khi sửa chữ: không nhắc mỹ phẩm hay chăm sóc da (Mini App đang ẩn hai nhóm này, người duyệt tìm không thấy), không chèn link, không viết "diệt khuẩn", "kháng khuẩn", "100%", "tốt nhất". Không hứa nhắn shop qua Zalo OA: gói này không khai OA nên nút nhắn OA không hiện.

## 4. Lý do xin quyền

`pnpm check:zalo-review` đối chiếu tệp JSON với lời gọi zmp-sdk thật. Sửa chữ thì sửa ở tệp JSON trước.

| Quyền | Lý do | Khi nào hỏi | Ảnh |
| --- | --- | --- | --- |
| Số điện thoại (`scope.userPhonenumber`) | Điền sẵn số điện thoại nhận hàng và gắn đơn hàng, điểm, quà tặng, mã giảm giá của khách vào đúng một tài khoản. | Chỉ khi khách mở biểu mẫu địa chỉ đầu tiên (hỏi một lần) hoặc bấm Điền nhanh từ Zalo, nhận quà khách mới, lưu mã giảm giá, liên kết đơn và điểm đã mua, gửi yêu cầu đổi rác. Không hỏi lúc mở Mini App. | `quyen-so-dien-thoai-ten.png` |
| Vị trí (`scope.userLocation`) | Tìm điểm nhận rác tái chế gần khách nhất và xác nhận nhân sự chấm công đúng điểm làm việc. | Chỉ khi khách bấm Dùng vị trí của tôi ở danh sách điểm đổi rác, chọn gửi rác tại điểm khi tạo yêu cầu đổi rác, hoặc nhân sự bấm chấm công. Không hỏi lúc mở Mini App. | `quyen-vi-tri.png` |
| Tên (`scope.userInfo`) | Điền sẵn tên người nhận trong sổ địa chỉ khi tài khoản chưa có tên. | Chỉ khi khách mở biểu mẫu địa chỉ đầu tiên (hỏi một lần) hoặc bấm Điền nhanh từ Zalo. Không hỏi lúc mở Mini App. | `quyen-so-dien-thoai-ten.png` |

Checkout SDK và quét mã không cần xin quyền.

## 5. Ảnh màn hình

Lượt "Gói nộp Zalo" trên GitHub dựng gói phát hành rồi chụp trên đúng gói đó. Tải ảnh ở mục Artifacts, tên `anh-gui-duyet`, hoặc:

```bash
gh run download <mã lượt> -n anh-gui-duyet -D <thư mục>
```

Ô tải lên đòi khổ khác thì đặt `STORE_SHOTS_SIZE=<rộng>x<cao>x<tỉ lệ>`, ví dụ `390x844x3` ra 1170×2532.

Món, giá, ảnh và phí giao trong ảnh lấy từ cửa hàng đang chạy. Tài khoản, địa chỉ, đơn hàng, điểm và điểm nhận rác là dữ liệu mẫu, không có dữ liệu khách. Màn chọn COD của Zalo chỉ hiện trong Zalo, nên cũng phải chụp trên điện thoại.

## 6. Ghi chú cho người duyệt

> Bản này sửa hai ý trong thư từ chối bản 46.
>
> 1. Mọi đơn có tiền đều thanh toán qua Checkout SDK, cách trả là COD. Bước thanh toán không còn chuyển khoản hay ví riêng.
> 2. Sau khi thanh toán, Tubu Tree cập nhật trạng thái giao dịch về Zalo: thành công khi giao xong và đã thu tiền, thất bại khi huỷ đơn hoặc giao không thành.
>
> Cách thử:
> 1. Mở một sản phẩm, bấm Thêm vào giỏ, mở Giỏ hàng rồi Thanh toán.
> 2. Thêm địa chỉ nhận hàng, bấm Đặt hàng. Màn thanh toán của Zalo mở ra, chọn COD.
> 3. Mini App báo đặt hàng thành công. Đơn nằm ở mục Đơn hàng.
> 4. Bấm Huỷ đơn trong chi tiết đơn: giao dịch chuyển sang thất bại trên trang quản lý Checkout.
>
> Nếu đóng màn của Zalo giữa chừng, đơn ở trạng thái chờ xác nhận. Mở chi tiết đơn và bấm Xác nhận đặt hàng để làm tiếp.

## 7. Rủi ro còn lại

Trạng thái cờ đọc từ cấu hình công khai ngày 29/12.

| # | Quy định | Mini App đang có | Hướng xử lý |
| --- | --- | --- | --- |
| R1 | Có thanh toán thì phải dùng Checkout SDK | Đã làm, xem mục 1 | Thử bốn ca trên điện thoại trước khi nộp |
| R2 | Danh mục cấm có "trò chơi điện tử (game)" | Vườn Xanh và vòng quay Tết đang bật | Bản 46 cũng có trò chơi, thư từ chối không nhắc. Giữ nguyên. Bị hỏi thì tắt lối vào |
| R3 | Mục 4.6 cấm đăng bài, thích, bình luận | Cộng đồng đang bật xem công khai | Như R2 |
| R4 | Mục 4.5 cấm rút tiền, trả thưởng | Không còn rút về ngân hàng. Hoa hồng chỉ chuyển vào Ví Tubu | Đã xử lý |
| R5 | Mục 4.1: không dẫn ra ngoài Mini App | Chỉ mở link `zalo.me`, `oa.zalo.me`. Tám màn quản trị, đối tác, nhân sự và nhiệm vụ vòng quay có link ngoài chỉ cho chép link | Đã xử lý |
| R6 | Chế phẩm diệt khuẩn gia dụng: "không được phép phát triển chức năng mua bán" | Đã rà tên và mô tả của 102 món đang hiện (29/12): không món nào có chữ "diệt khuẩn", "kháng khuẩn", "sát khuẩn", "diệt côn trùng" | Đã xử lý. Sửa mô tả sau này thì tránh các chữ đó |
| R7 | Mỹ phẩm là ngành có điều kiện | Mini App ẩn hai nhóm Mỹ phẩm thiên nhiên và Chăm sóc cá nhân. Hai món nước rửa tay Fuwa3e 2L từng lọt, bản này ẩn nốt, còn 100 trên 168 món | Đã xử lý |
| R8 | Ngành Thực phẩm & FMCG cần "Giấy chứng nhận cơ sở đủ điều kiện an toàn thực phẩm" | Mini App bán cà phê, granola, mật hoa dừa | Chủ chuẩn bị giấy, Zalo hỏi thì nộp |
| R9 | Mục 4.2 cấm nội dung sai lệch. Không có quy định riêng về chữ "100%", "tốt nhất" | 20 món ghi "100% sản phẩm chính hãng", 8 món trong đó ghi thêm "100% từ mật hoa dừa tự nhiên". Không mô tả nào ghi "tốt nhất" | Giữ nếu có chứng từ. Muốn chắc thì chủ cho sửa ở trang quản trị sản phẩm |
| R10 | Mục 4.8: tiêu đề chính sách phải nói rõ là của Mini App nào | Tiêu đề chỉ ghi "Điều khoản sử dụng", "Chính sách bảo mật"; đoạn mở đầu có tên Mini App Zalo "Tubu Tree" | Chủ quyết có thêm "của Mini App Tubu Tree" vào tiêu đề không |
| R11 | Chính sách mở trong Mini App phải khớp cách bán | Sáu chính sách đang đăng còn nói cách trả của website như của cả Mini App | Nhập bản sửa cùng lúc lên bản, xem RUNBOOK mục 3 |
| R12 | Mục 9.4: chương trình có thời hạn phải ghi ngày bắt đầu và kết thúc | Vòng quay Tết ghi 28/12/2026 đến 08/02/2027 trong mô tả phiên bản | Đã xử lý |
| R13 | Người duyệt phải thử được thanh toán | Từ 02/01 website và Mini App đang tạm ngưng đặt hàng (`checkout.ordering_paused`): khách thường không có nút mua nên không làm được các bước ở mục 6 | Chủ quyết trước khi nộp: mở đặt hàng trong thời gian duyệt, hoặc nộp khi vẫn khoá và chấp nhận có thể bị từ chối |
