# Thông báo website với Bộ Công Thương: bản cập nhật 03/12/2026

Soạn cho chủ Tubu Tree. Đây không phải tư vấn pháp lý. Chữ pháp lý trong web và Mini App vẫn là bản nháp chờ chủ duyệt.
Session KHÔNG tạo tài khoản và KHÔNG nộp hồ sơ trên online.gov.vn. Đó là việc của chủ (tài khoản, giấy tờ, chữ ký số).

Bộ hồ sơ 15/11 chỉ còn dùng được phần bảng khai báo và link chính sách (phần thủ tục đã cũ, xem mục 4): `docs/launch/bo-cong-thuong-submission-pack-2026-11-15.md` (bảng khai báo, 5 link chính sách, checklist, lệnh kiểm sau deploy). Tài liệu này chỉ bổ sung: kết quả rà 03/12, việc còn thiếu, và lưu ý về luật mới.

## 1. Kết luận ngắn

- Code chính đã đủ (chân trang, Mini, 5 chính sách, huy hiệu ẩn khi chưa có link). Đã sửa chữ dẫn luật; còn thiếu chữ: giá/VAT, thời hạn khiếu nại, người đại diện.
- Luật đã đổi (xem mục 4–5): NĐ 52/2013 và 85/2021 hết hiệu lực 01/07/2026; thông báo do UBND tỉnh xác nhận qua Cổng dịch vụ công quốc gia, không còn là Bộ Công Thương như bộ hồ sơ 15/11.
- Một chỗ chữ pháp lý còn thiếu: câu về giá đã gồm VAT hay chưa (mục 3, cần chủ trả lời sự thật).

## 2. Bảng rà tuân thủ (web + Mini)

| Yêu cầu | Tình trạng | Nơi kiểm |
|---|---|---|
| Tên DN, MST, địa chỉ, hotline, email ở chân trang | Có, cả máy tính và điện thoại | `apps/web/src/components/site-footer.tsx`, `packages/app-core/src/legal-core.ts` (`footerCompanyLine`) |
| Số ĐKDN, ngày cấp, nơi cấp | Có (ngày 09/06/2026, TP.HCM, mặc định cho Tubu Tree; admin nhập thì lấy giá trị admin) | cùng file trên |
| Người đại diện theo pháp luật | Hiện khi admin nhập `company.representative`. CHƯA nhập thì không hiện | Quản trị, Cấu hình, Thông tin cửa hàng |
| Điều khoản / quy chế (có hướng dẫn đặt hàng) | Có `/chinh-sach/dieu-khoan` | `docs/legal-drafts/dieu-khoan.md` |
| Bảo mật thông tin, quyền của chủ dữ liệu | Có, dẫn Luật 91/2025/QH15, NĐ 356/2025/NĐ-CP, Luật TMĐT 122/2025 và NĐ 248/2026 (đã bỏ NĐ 52/2013, 85/2021) | `docs/legal-drafts/bao-mat.md` mục 8–9 |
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

NĐ 248/2026 Điều 8 khoản 1 yêu cầu nêu rõ giá đã hay chưa gồm các chi phí. Web chưa có câu này, và session không được tự khẳng định một sự thật về thuế. Chủ chọn một:

- (a) Giá đã gồm VAT: thêm vào Quản trị, Cấu hình, `legal.dieu-khoan`, mục 3: "Giá niêm yết đã bao gồm thuế giá trị gia tăng (nếu có). Phí vận chuyển hiển thị riêng trước khi bạn đặt hàng."
- (b) Giá chưa gồm VAT: câu khác, cần chủ cho nội dung.

Bản đã lưu trên PROD ghi đè bản nháp trong repo, nên sửa ở Quản trị mới có tác dụng, không cần deploy. Session không ghi PROD.

## 4. Việc của chủ (theo Nghị định 248/2026/NĐ-CP, đã đối chiếu 03/12)

CẢNH BÁO: bộ hồ sơ 15/11 viết theo NĐ 52/2013 và NĐ 85/2021. Hai nghị định này HẾT HIỆU LỰC từ 01/07/2026 (NĐ 248/2026, Điều 52 khoản 3). Phần "Bước trên cổng" của bộ 15/11 cần đọc lại theo mục này. Bảng khai báo và link chính sách ở bộ 15/11 vẫn dùng được.

1. Website của Tubu Tree bán trực tiếp và có đặt hàng trực tuyến, nên phải được XÁC NHẬN THÔNG BÁO TRƯỚC KHI VẬN HÀNH (Điều 23 khoản 1). Hiện web đang chạy mà chưa thông báo: văn bản không nêu hạn riêng cho nền tảng chưa từng thông báo (Điều 53 chỉ cho nền tảng đã xác nhận trước 01/07/2026 chạy tới hết 30/06/2027). Nên nộp sớm.
2. Cơ quan xác nhận là UBND cấp tỉnh (Điều 24 khoản 5), không còn là Bộ Công Thương như bộ 15/11. Nộp trực tuyến trên Cổng dịch vụ công quốc gia (Phụ lục I, Mục I). Các bước cụ thể trên giao diện cổng chưa đọc được (trang online.gov.vn là trang động, công cụ đọc không thấy nội dung): chủ mở cổng và làm theo màn hình.
3. Hồ sơ: Tờ khai Mẫu số 01 (Phụ lục II) + giấy phép nếu ngành có điều kiện (Điều 24 khoản 1). Tờ khai hỏi: chủ quản, người đại diện, người chịu trách nhiệm quản lý vận hành, địa chỉ website, chủ tên miền, LOGO website, đơn vị hosting, ứng dụng theo hệ điều hành (nơi tải + logo), loại hàng, ngôn ngữ, và liên kết 7 chính sách (bảo mật, khiếu nại, giá, thanh toán, giao hàng, đổi trả/hoàn tiền). Mini App Zalo khai ở bảng ứng dụng khi đã phát hành.
4. Thời hạn: phản hồi trong 03 ngày làm việc kể từ khi hồ sơ đầy đủ, hợp lệ, một trong ba kết quả: xác nhận, yêu cầu làm rõ, từ chối. Không làm rõ trong 60 ngày thì hồ sơ tự chấm dứt (Phụ lục I, Mục I, Bước 2). Phí: văn bản không nêu trong phần đã đọc, chưa xác minh.
5. Kết quả: chủ nhận "biểu tượng xác nhận điện tử đã thông báo để gắn trên nền tảng"; bấm vào biểu tượng dẫn về trang công bố ở Hệ thống quản lý hoạt động thương mại điện tử (Phụ lục I Mục I Bước 2; Điều 45 khoản 2 điểm a). Dán đường dẫn xác nhận vào Quản trị, Cấu hình, `company.bct_notice_url`. Code chấp nhận https `online.gov.vn` hoặc `*.gov.vn`, nên vẫn đúng. Cổng có thể gửi thêm mã nhúng HTML qua email (theo kết quả tìm kiếm, chưa đọc hướng dẫn gốc).
6. Thay đổi tên miền, người đại diện, giấy ĐKDN, nội dung công khai: phải sửa đổi thông báo trong 20 ngày làm việc (Điều 23 khoản 3). Vi phạm có thể bị chấm dứt thông báo (khoản 5 điểm b). Mức phạt: không nằm trong nghị định này, chưa xác minh.
7. Không dán link/huy hiệu khi chưa được xác nhận.

Nội dung mẫu: Tubu Tree là nền tảng kinh doanh trực tiếp (bán hàng của chính công ty), thủ tục THÔNG BÁO. Không dùng thủ tục ĐĂNG KÝ (Điều 25, 27: dành cho nền tảng trung gian, mạng xã hội TMĐT, Bộ Công Thương xác nhận, đề án hoạt động, 07 ngày). Giữ `/merchant` đóng với khách: mở gian hàng bên thứ ba công khai sẽ chuyển Tubu Tree sang nhóm trung gian.

## 5. Đối chiếu văn bản gốc (03/12/2026)

Nguồn đọc: toàn văn NĐ 248/2026/NĐ-CP trên [dulieuphapluat.vn](https://dulieuphapluat.vn/van-ban/thuong-mai-van-ban/nghi-dinh-2482026nd-cp-huong-dan-luat-thuong-mai-dien-tu-1389723.html) (đọc 100.000 ký tự đầu; phần cuối gồm Mẫu 01 đọc riêng), đối chiếu thêm [thuvienphapluat.vn](https://thuvienphapluat.vn/van-ban/Thuong-mai/Nghi-dinh-248-2026-ND-CP-huong-dan-Luat-Thuong-mai-dien-tu-713280.aspx) và [online.gov.vn](https://online.gov.vn/SCT_HT) (trang động, chưa đọc được nội dung). CHƯA mở được bản trên vanban.chinhphu.vn và moit.gov.vn (không ra kết quả tìm kiếm). Trích dẫn qua công cụ tóm tắt tự động, nên số Điều/Khoản cần chủ hoặc luật sư mở văn bản gốc xác nhận lại trước khi nộp.

| Điều | Nội dung | Tubu Tree hiện tại |
|---|---|---|
| Luật 122/2025/QH15 | Hiệu lực 01/07/2026 | |
| NĐ 248/2026, Điều 52 | Hiệu lực 01/07/2026; xác thực danh tính người bán, người livestream từ 01/01/2027; NĐ 52/2013 và 85/2021 hết hiệu lực | Đã sửa chữ dẫn luật trong code (mục 6) |
| Điều 4 | Công khai tên, trụ sở, người đại diện, số ĐKDN/MST | Thiếu NGƯỜI ĐẠI DIỆN (chưa nhập `company.representative`) |
| Điều 5 | Chính sách bảo mật có tối thiểu 8 nhóm (mục đích, thời gian lưu, bên tiếp cận, biện pháp bảo mật, quyền sửa/xoá, khiếu nại...) | Bản nháp bao phần lớn; chưa đếm đủ 8 nhóm theo văn bản gốc: cần rà |
| Điều 7 | Khiếu nại: ít nhất 1 kênh trực tuyến, quy trình, thời hạn phản hồi ban đầu, thời hạn giải quyết dự kiến | Có kênh + quy trình; chỉ có thời hạn 24 giờ cho đổi trả, khiếu nại khác chưa có số ngày: CẦN CHỦ CHỌN SỐ NGÀY |
| Điều 8 khoản 1 | Giá phải nêu đã gồm hay chưa gồm các chi phí liên quan | THIẾU. Chủ trả lời mục 3 |
| Điều 10 | Thanh toán, hoàn tiền, điểm tích luỹ không đổi ra tiền mặt | Có (Điểm Xanh không rút tiền mặt: cần xác nhận câu chữ) |
| Điều 13 | Giao hàng: phương thức, thời hạn, phạm vi, kiểm hàng nếu có | Có |
| Điều 14 | Đổi trả: điều kiện, thời hạn, quy trình, phương thức, chi phí hoàn trả | Có; kiểm lại có nêu chi phí hoàn trả |
| Điều 16 | Chấm dứt dịch vụ: trường hợp, hiệu lực, thông báo, hoàn tiền | Chưa thấy mục riêng trong điều khoản (có tạm khoá tài khoản mục 11?): cần rà |
| Điều 17 khoản 1a | Công bố tại màn hình chính hoặc có liên kết rõ ràng | Chân trang có link 7 chính sách: đạt |
| Điều 23, 24, Phụ lục I | Thông báo, UBND tỉnh, Cổng DVC quốc gia, 03 ngày, biểu tượng | Mục 4 |
| Điều 53 | Nền tảng đã xác nhận trước 01/07/2026 chạy tới 30/06/2027 | Không áp dụng (chưa xác nhận) |

## 6. Code, chữ đã sửa và còn lại

Đã sửa (0 migration):
- `packages/app-core/src/legal-core.ts` và `legal.ts`: bản nháp chính sách bảo mật dẫn Luật 122/2025/QH15 và NĐ 248/2026/NĐ-CP thay cho NĐ 52/2013, 85/2021. Spec cập nhật, đảm bảo không còn dẫn hai nghị định cũ.
- `docs/legal-drafts/bao-mat.md`: cùng câu.
- Test: `vitest run ./src/legal.spec.ts ./src/legal-core.spec.ts` = 123 xanh.

Còn lại, cần quyết định của chủ hoặc ghi PROD (session không tự làm):
- Bản bảo mật đã LƯU trên PROD (migration w11-02) vẫn dẫn NĐ 52/85. Sửa ở Quản trị, Cấu hình, `legal.bao-mat`: thay câu bằng câu mới ở trên. Không cần deploy. Lệnh kiểm trong bộ 15/11 (`grep -c "52/2013/NĐ-CP"` phải in 1) nay ĐẢO: sau khi sửa phải in 0.
- Điều 8: câu giá đã gồm VAT (mục 3).
- Điều 7: thêm số ngày giải quyết khiếu nại (chủ chọn).
- Điều 4: nhập `company.representative`.
- Điều 16: rà mục chấm dứt dịch vụ.
- Điều 5: rà đủ 8 nhóm.

## 6b. Tờ khai Mẫu 01 điền sẵn (W108)

Quản trị, Cấu hình, thẻ "Thông tin cửa hàng & chính sách", nút "Tải tờ khai thông báo (Mẫu 01)" tải tệp `to-khai-thong-bao-mau-01.md`. Tệp điền sẵn từ các ô đã LƯU (`company.*`, hotline, email, địa chỉ website, link 5 chính sách). Ô chưa có dữ liệu thật ghi `[CHƯA CÓ: ...]` (chủ tên miền, logo, hosting, người vận hành, ngành hàng, ngày nộp, và người đại diện nếu chưa nhập): chủ tự điền, không có gì bị bịa. Danh sách ô lấy từ bản đọc Mẫu 01 qua trang trung gian: đối chiếu với tờ khai trên Cổng dịch vụ công quốc gia trước khi nộp. Trang Về Tubu Tree (web) nay có dòng đơn vị vận hành và huy hiệu (khi có link hợp lệ), cùng chữ với Mini App.

## 7. Checklist chụp ảnh lưu hồ sơ (trước khi nộp)

- [ ] Chân trang web, khổ máy tính và điện thoại (có đủ tên DN, MST, địa chỉ, hotline, email, người đại diện).
- [ ] Trang Về Tubu Tree trong Mini App (khối đơn vị vận hành).
- [ ] 5 trang chính sách, mỗi trang không còn "BẢN NHÁP".
- [ ] Trang thanh toán: dòng đồng ý 5 chính sách trên nút Đặt hàng.
- [ ] Màn hình xác nhận của Bộ + chân trang có huy hiệu (sau khi duyệt).

## 8. Mini App Zalo

Chưa xác minh có thủ tục BCT riêng cho Mini App hay không (hỏi luật sư; tờ khai Mẫu 01 ghi khai thêm khi Mini App phát hành). Zalo có yêu cầu riêng khi gửi duyệt (xác thực chủ sở hữu, giấy tờ ngành nghề, điều khoản, webhook). Hiện kẹt ở KYB, theo ghi chú dự án ngày 30/11. Huy hiệu BCT đã có trên trang Về Tubu Tree của Mini, bật theo cùng `company.bct_notice_url`.
