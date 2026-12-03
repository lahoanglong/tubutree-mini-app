# Thông báo website với Bộ Công Thương: bản cập nhật 03/12/2026

Soạn cho chủ Tubu Tree. Đây không phải tư vấn pháp lý. Chữ pháp lý trong web và Mini App vẫn là bản nháp chờ chủ duyệt.
Session KHÔNG tạo tài khoản và KHÔNG nộp hồ sơ trên online.gov.vn. Đó là việc của chủ (tài khoản, giấy tờ, chữ ký số).

Bộ hồ sơ copy-paste gốc vẫn dùng được: `docs/launch/bo-cong-thuong-submission-pack-2026-11-15.md` (bảng khai báo, 5 link chính sách, checklist, lệnh kiểm sau deploy). Tài liệu này chỉ bổ sung: kết quả rà 03/12, việc còn thiếu, và lưu ý về luật mới.

## 1. Kết luận ngắn

- Code đã đủ: chân trang web, trang Về Tubu Tree của Mini App, 5 chính sách, huy hiệu BCT (ẩn khi chưa có link). Wave này không cần sửa code.
- Còn 4 việc của chủ (mục 4). Việc chặn nộp: giấy tờ và chữ ký số.
- Một chỗ chữ pháp lý còn thiếu: câu về giá đã gồm VAT hay chưa (mục 3, cần chủ trả lời sự thật).

## 2. Bảng rà tuân thủ (web + Mini)

| Yêu cầu | Tình trạng | Nơi kiểm |
|---|---|---|
| Tên DN, MST, địa chỉ, hotline, email ở chân trang | Có, cả máy tính và điện thoại | `apps/web/src/components/site-footer.tsx`, `packages/app-core/src/legal-core.ts` (`footerCompanyLine`) |
| Số ĐKDN, ngày cấp, nơi cấp | Có (ngày 09/06/2026, TP.HCM, mặc định cho Tubu Tree; admin nhập thì lấy giá trị admin) | cùng file trên |
| Người đại diện theo pháp luật | Hiện khi admin nhập `company.representative`. CHƯA nhập thì không hiện | Quản trị, Cấu hình, Thông tin cửa hàng |
| Điều khoản / quy chế (có hướng dẫn đặt hàng) | Có `/chinh-sach/dieu-khoan` | `docs/legal-drafts/dieu-khoan.md` |
| Bảo mật thông tin, quyền của chủ dữ liệu | Có, dẫn Luật 91/2025/QH15 và NĐ 356/2025/NĐ-CP, NĐ 52/2013, NĐ 85/2021 | `docs/legal-drafts/bao-mat.md` mục 8–9 |
| Xoá dữ liệu cá nhân | Có nút "Xoá tài khoản" trong Cài đặt, xử lý ≤ 3 ngày làm việc; có email và hotline cho các quyền khác | `tai-khoan/cai-dat` |
| Đổi trả, hoàn tiền | Có | `doi-tra.md` |
| Kiểm hàng khi nhận | Có (đổi trả mục 7, vận chuyển mục 4, link riêng ở chân trang) | `FOOTER_POLICY_LINKS` |
| Vận chuyển | Có, theo lịch kho đang chạy | `van-chuyen.md` |
| Thanh toán | Có (COD, VietQR, Ví, ZaloPay, Điểm Xanh), không lưu số thẻ | policy `thanh-toan` |
| Giải quyết khiếu nại | Có, điều khoản mục 15 (hotline, email, Zalo OA, đường ra cơ quan/tòa) | `dieu-khoan.md` |
| Có bước xác nhận trước khi đặt | Có: phí ship hiện riêng, dòng đồng ý 5 chính sách trên nút Đặt hàng (web + Mini) | trang thanh toán |
| Giá đã gồm VAT / phí | CHƯA nêu rõ. Điều khoản mục 3 chỉ nói "giá bằng đồng Việt Nam, phí ship hiện riêng". Xem mục 3 | `dieu-khoan.md:28` |
| Huy hiệu "Đã thông báo Bộ Công Thương" | Có ở chân trang web và Mini; ẩn khi `company.bct_notice_url` trống; chỉ nhận link https `online.gov.vn` hoặc `*.gov.vn` | `isBctNoticeUrl` |
| Hoá đơn điện tử theo yêu cầu | Có, nhập MST ở bước thanh toán | điều khoản mục 3 |

Lưu ý: huy hiệu hiện là ô chữ có biểu tượng, chưa phải hình logo chính thức của Bộ. Khi được duyệt, cổng online.gov.vn cho tải logo và mã nhúng. Nếu chủ muốn đúng hình chính thức, gửi file logo cho wave sau thay vào.

## 3. Việc cần chủ trả lời: giá đã gồm VAT chưa?

NĐ 52/2013 yêu cầu nêu rõ giá đã hay chưa gồm các chi phí. Web chưa có câu này, và session không được tự khẳng định một sự thật về thuế. Chủ chọn một:

- (a) Giá đã gồm VAT: thêm vào Quản trị, Cấu hình, `legal.dieu-khoan`, mục 3: "Giá niêm yết đã bao gồm thuế giá trị gia tăng (nếu có). Phí vận chuyển hiển thị riêng trước khi bạn đặt hàng."
- (b) Giá chưa gồm VAT: câu khác, cần chủ cho nội dung.

Bản đã lưu trên PROD ghi đè bản nháp trong repo, nên sửa ở Quản trị mới có tác dụng, không cần deploy. Session không ghi PROD.

## 4. Việc của chủ trên online.gov.vn

1. Chuẩn bị: bản scan Giấy chứng nhận ĐKDN, thông tin người đại diện, chữ ký số (Token) hoặc VNeID. Nhập tên người đại diện vào `company.representative` trước khi nộp.
2. Đăng ký tài khoản thương nhân, chờ duyệt tài khoản (ước tính 1–3 ngày làm việc, đối chiếu màn hình thật).
3. Chọn "Thông báo website thương mại điện tử bán hàng". Điền bảng ở mục 1 của bộ hồ sơ 15/11. Tên miền khai `tubutree.com` nếu DNS đã chuyển, chưa thì `app.tubutree.com`. Mini App chỉ khai kèm khi Zalo đã duyệt (hiện còn chờ KYB).
4. Dán 5 link chính sách. Trước đó mở từng link xem còn dòng "BẢN NHÁP" không (bản nháp không được chuyên viên chấp nhận).
5. Chờ Bộ xác nhận (ước tính 3–5 ngày làm việc kể từ khi hợp lệ, miễn phí). Nhận đường dẫn xác nhận, dán vào `company.bct_notice_url`. Web cập nhật chân trang tối đa 1 giờ.
6. Không dán link giả để thử. Hiện huy hiệu khi chưa duyệt có thể bị phạt (mức chưa đối chiếu văn bản gốc).

Nội dung mẫu: website của Tubu Tree chỉ bán hàng của chính công ty (có ghi gian hàng đối tác nhưng Tubu Tree là đầu mối nhận đơn, đổi trả, khiếu nại), nên thuộc nhóm THÔNG BÁO, không phải ĐĂNG KÝ sàn. Giữ `/merchant` đóng với khách như hiện nay. Nếu sau này mở gian hàng bên thứ ba công khai thì phải làm thủ tục riêng.

## 5. Luật mới: cần đối chiếu

- Luật Thương mại điện tử số 122/2025/QH15 có hiệu lực từ 01/07/2026. Nghị định 248/2026/NĐ-CP hướng dẫn (hiệu lực 01/07/2026) theo tìm kiếm ngày 03/12. Nguồn: [thuvienphapluat.vn](https://thuvienphapluat.vn/van-ban/Thuong-mai/Luat-Thuong-mai-dien-tu-2025-so-122-2025-QH15-662035.aspx), [misaeshop.vn](https://www.misaeshop.vn/?p=46009).
- CHƯA XÁC MINH: luật và nghị định mới có thay thủ tục thông báo ở NĐ 52/2013 và NĐ 85/2021 không, và cổng online.gov.vn có đổi biểu mẫu không. Cách an toàn: mở cổng, đọc hướng dẫn hiện hành, hỏi tổng đài của cổng trước khi nộp. Các chính sách trong repo vẫn dẫn NĐ 52/2013 và NĐ 85/2021 "và các văn bản sửa đổi, thay thế", nên chưa sai, nhưng nên bổ sung dẫn Luật 122/2025 sau khi luật sư xem.
- Bảo vệ dữ liệu cá nhân: bản nháp đã dẫn Luật 91/2025/QH15 và NĐ 356/2025/NĐ-CP (đã có từ các wave trước, chưa đối chiếu lại hôm nay).

## 6. Checklist chụp ảnh lưu hồ sơ (trước khi nộp)

- [ ] Chân trang web, khổ máy tính và điện thoại (có đủ tên DN, MST, địa chỉ, hotline, email, người đại diện).
- [ ] Trang Về Tubu Tree trong Mini App (khối đơn vị vận hành).
- [ ] 5 trang chính sách, mỗi trang không còn "BẢN NHÁP".
- [ ] Trang thanh toán: dòng đồng ý 5 chính sách trên nút Đặt hàng.
- [ ] Màn hình xác nhận của Bộ + chân trang có huy hiệu (sau khi duyệt).

## 7. Mini App Zalo

Không có thủ tục BCT riêng cho Mini App. Zalo có yêu cầu riêng khi gửi duyệt (xác thực chủ sở hữu, giấy tờ ngành nghề, điều khoản, webhook). Hiện kẹt ở KYB, theo ghi chú dự án ngày 30/11. Huy hiệu BCT đã có trên trang Về Tubu Tree của Mini, bật theo cùng `company.bct_notice_url`.
