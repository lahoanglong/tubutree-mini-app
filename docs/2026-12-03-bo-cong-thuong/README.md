# Thông báo website với Bộ Công Thương: bản cập nhật 03/12/2026

Bảng việc theo thứ tự cho chủ: [../2026-12-04-ho-so-bct/README.md](../2026-12-04-ho-so-bct/README.md).

Soạn cho chủ Tubu Tree. Đây không phải tư vấn pháp lý. Chữ pháp lý trong web và Mini App vẫn là bản nháp chờ chủ duyệt.
Session KHÔNG tạo tài khoản và KHÔNG nộp hồ sơ trên online.gov.vn. Đó là việc của chủ (tài khoản, giấy tờ, chữ ký số).

Bộ hồ sơ 15/11 chỉ còn dùng được phần bảng khai báo và link chính sách (phần thủ tục đã cũ, xem mục 4): `docs/launch/bo-cong-thuong-submission-pack-2026-11-15.md` (bảng khai báo, 5 link chính sách, checklist, lệnh kiểm sau deploy). Tài liệu này chỉ bổ sung: kết quả rà 03/12, việc còn thiếu, và lưu ý về luật mới.

## 1. Kết luận ngắn

- Code chính đã đủ (chân trang, Mini, 5 chính sách, huy hiệu ẩn khi chưa có link). Đã sửa chữ dẫn luật; còn thiếu chữ: giá/VAT, thời hạn khiếu nại, người đại diện.
- Luật đã đổi (xem mục 4–5): NĐ 52/2013 và 85/2021 hết hiệu lực 01/07/2026; thông báo do UBND tỉnh xác nhận qua Cổng dịch vụ công quốc gia, không còn là Bộ Công Thương như bộ hồ sơ 15/11. Cả hai điểm này đọc từ một bản toàn văn trên trang trung gian, CHƯA đối chiếu bản gốc (Luật 122/2025 và NĐ 248/2026 chưa kiểm được trên cổng chính phủ).
- Một chỗ chữ pháp lý còn thiếu: câu về giá đã gồm VAT hay chưa (mục 3, cần chủ trả lời sự thật).

## 2. Bảng rà tuân thủ (web + Mini)

| Yêu cầu | Tình trạng | Nơi kiểm |
|---|---|---|
| Tên DN, MST, địa chỉ, hotline, email ở chân trang | Có, cả máy tính và điện thoại | `apps/web/src/components/site-footer.tsx`, `packages/app-core/src/legal-core.ts` (`footerCompanyLine`) |
| Số ĐKDN, ngày cấp, nơi cấp | Có (ngày 09/06/2026, TP.HCM, mặc định cho Tubu Tree; admin nhập thì lấy giá trị admin) | cùng file trên |
| Người đại diện theo pháp luật | Hiện khi admin nhập `company.representative`. CHƯA nhập thì không hiện | Quản trị, Cấu hình, Thông tin cửa hàng |
| Điều khoản / quy chế (có hướng dẫn đặt hàng) | Có `/chinh-sach/dieu-khoan` | `docs/legal-drafts/dieu-khoan.md` |
| Bảo mật thông tin, quyền của chủ dữ liệu | Có, dẫn Luật 91/2025/QH15, NĐ 356/2025/NĐ-CP, Luật TMĐT 122/2025 và NĐ 248/2026 (đã bỏ NĐ 52/2013, 85/2021); các số hiệu này chưa đối chiếu bản gốc, xem mục 5 | `docs/legal-drafts/bao-mat.md` mục 8–9 |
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

NĐ 248/2026 Điều 8 khoản 1 yêu cầu nêu rõ giá đã hay chưa gồm các chi phí (nguồn phụ, chưa đối chiếu bản gốc). Web chưa có câu này, và session không được tự khẳng định một sự thật về thuế. Chủ chọn một:

- (a) Giá đã gồm VAT: thêm vào Quản trị, Cấu hình, `legal.dieu-khoan`, mục 3: "Giá niêm yết đã bao gồm thuế giá trị gia tăng (nếu có). Phí vận chuyển hiển thị riêng trước khi bạn đặt hàng."
- (b) Giá chưa gồm VAT: câu khác, cần chủ cho nội dung.

Bản đã lưu trên PROD ghi đè bản nháp trong repo, nên sửa ở Quản trị mới có tác dụng, không cần deploy. Session không ghi PROD.

## 4. Việc của chủ (đánh số; mỗi bước ghi mức xác minh)

CẢNH BÁO: bộ hồ sơ 15/11 viết theo NĐ 52/2013 và NĐ 85/2021, hai nghị định này (theo NĐ 248/2026, Điều 52 khoản 3) hết hiệu lực từ 01/07/2026; phần thủ tục của bộ 15/11 đã lỗi thời. Bảng khai báo và link chính sách của bộ 15/11 vẫn dùng được.

Quy ước cột "Xác minh":
- ĐÃ KIỂM CODE: đối chiếu trong repo ngày 05/12/2026.
- NGUỒN PHỤ: đọc từ một bản toàn văn trên trang trung gian ([dulieuphapluat.vn](https://dulieuphapluat.vn/van-ban/thuong-mai-van-ban/nghi-dinh-2482026nd-cp-huong-dan-luat-thuong-mai-dien-tu-1389723.html)) qua công cụ tóm tắt; số Điều cần người mở bản gốc xác nhận.
- CHƯA XÁC MINH: chưa có nguồn đọc được.

Không bước nào dưới đây do session làm thay: tài khoản, giấy tờ, họ tên người đại diện, chữ ký số, ngày nộp và bấm nộp đều là việc của chủ.

| # | Việc của chủ | Xác minh |
|---|---|---|
| 1 | Xác định thủ tục: Tubu Tree bán hàng của chính công ty qua website có đặt hàng trực tuyến, nên là THÔNG BÁO website bán hàng, không phải ĐĂNG KÝ (đăng ký dành cho sàn trung gian, mạng xã hội TMĐT). Giữ `/merchant` đóng với khách: mở gian hàng bên thứ ba công khai có thể chuyển Tubu Tree sang nhóm trung gian (hỏi luật sư, checklist A6). | NGUỒN PHỤ (NĐ 248/2026, Điều 23, 25, 27). Việc `/merchant` đóng: chưa kiểm lại trên PROD |
| 2 | Chốt kênh cần khai (xem 4.1). Quyết định khai `tubutree.com` hay `app.tubutree.com` TRƯỚC khi nộp; đổi tên miền sau này phải sửa đổi thông báo. | Cách khai từng kênh: CHƯA XÁC MINH |
| 3 | Mở Cổng dịch vụ công quốc gia, đăng nhập bằng tài khoản của chủ, tìm thủ tục thông báo website thương mại điện tử bán hàng. Các bước trên giao diện chưa đọc được (cổng là trang động): làm theo màn hình thật và đối chiếu từng ô với Mẫu 01. | Cơ quan xác nhận là UBND cấp tỉnh qua Cổng DVC quốc gia: NGUỒN PHỤ (Điều 24 khoản 5; Phụ lục I Mục I). Giao diện cổng: CHƯA XÁC MINH |
| 4 | Tải tờ khai điền sẵn: Quản trị, Cấu hình, "Thông tin cửa hàng & chính sách", nút "Tải tờ khai thông báo (Mẫu 01)". Ô ghi `[CHƯA CÓ: ...]` chủ tự điền (xem 4.2). Đối chiếu từng ô với tờ khai trên cổng. | Nút và nội dung tệp: ĐÃ KIỂM CODE. Danh sách ô so với Mẫu 01 gốc: NGUỒN PHỤ (chưa đối chiếu bản gốc) |
| 5 | Chạy các lệnh kiểm ở 4.3 và chụp ảnh theo mục 7. Không nộp khi còn dòng "BẢN NHÁP" hoặc chữ dẫn NĐ 52/2013, 85/2021 ở trang công khai. | Lệnh: ĐÃ KIỂM CODE (trang và chữ); kết quả trên PROD: chưa chạy |
| 6 | Trả lời 4 câu chữ pháp lý để hoàn thiện chính sách trước khi nộp: giá đã gồm VAT chưa (mục 3); người đại diện (nhập `company.representative`); số ngày giải quyết khiếu nại; thời hạn thông báo trước khi chấm dứt dịch vụ. Chính sách đã LƯU trên PROD ghi đè bản mặc định, nên sửa ở Quản trị (`legal.*`). | Điều 4, 7, 8, 16: NGUỒN PHỤ; số ngày luật định: CHƯA XÁC MINH |
| 7 | Nộp hồ sơ: Tờ khai Mẫu 01 (Phụ lục II) cùng giấy phép nếu ngành có điều kiện, ký và nộp theo hướng dẫn của cổng. | Hồ sơ (Điều 24 khoản 1): NGUỒN PHỤ. Phí: CHƯA XÁC MINH |
| 8 | Chờ kết quả: 03 ngày làm việc kể từ khi hồ sơ đầy đủ, hợp lệ; một trong ba kết quả (xác nhận, yêu cầu làm rõ, từ chối). Không làm rõ trong 60 ngày thì hồ sơ tự chấm dứt. | NGUỒN PHỤ (Phụ lục I Mục I Bước 2) |
| 9 | Sau khi được XÁC NHẬN: dán đường dẫn xác nhận vào `company.bct_notice_url` theo 4.4. Không dán trước. | Cách dán và kiểm: ĐÃ KIỂM CODE. Dạng đường dẫn cổng sẽ cấp: CHƯA XÁC MINH |
| 10 | Về sau đổi tên miền, người đại diện, giấy ĐKDN hay nội dung công khai: sửa đổi thông báo trong 20 ngày làm việc. Mức phạt: không có trong phần đã đọc. | NGUỒN PHỤ (Điều 23 khoản 3, khoản 5 điểm b); mức phạt CHƯA XÁC MINH |

### 4.1 Kênh cần khai

| Kênh | Tình trạng | Xác minh |
|---|---|---|
| `tubutree.com` (kiến trúc đã chốt là website bán hàng chính, sau khi chuyển DNS) | Khai khi DNS đã ổn định (bộ 15/11 lưu ý 1) | Kiến trúc: ghi chú dự án. Có phải khai riêng hay không: CHƯA XÁC MINH |
| `app.tubutree.com` (hiện là địa chỉ web đang chạy) | Nếu vẫn phục vụ khách sau khi chuyển DNS thì có thể phải khai riêng hay khai chung | CHƯA XÁC MINH (hỏi luật sư hoặc cổng) |
| Mini App Zalo | Chưa phát hành (kẹt KYB). Tờ khai có bảng ứng dụng theo hệ điều hành; khai khi đã phát hành | Có phải thông báo riêng như "ứng dụng": CHƯA XÁC MINH |

Mặc định đề xuất, chủ quyết: khai `tubutree.com` sau khi DNS ổn định; hỏi luật sư về hai kênh còn lại. Số liệu kênh trong tờ khai tự lấy địa chỉ web từ cấu hình `NEXT_PUBLIC_SITE_URL` của bản chạy: chủ kiểm ô này trước khi nộp.

### 4.2 Bảng khai lấy từ cấu hình `company.*` (nhập ở Quản trị, Cấu hình, "Thông tin cửa hàng & chính sách")

| Ô trong tờ khai | Lấy từ | Nếu để trống |
|---|---|---|
| Tên chủ quản | `company.legal_name` | Dùng thông tin mặc định của Tubu Tree trong code |
| Mã số thuế | `company.tax_code` | Như trên |
| Địa chỉ trụ sở | `company.address` | Như trên |
| Số giấy chứng nhận ĐKDN | `company.business_registration_number` | Với Tubu Tree: dùng mã số thuế (mã doanh nghiệp trùng MST); công ty khác: ghi `[CHƯA CÓ]` |
| Ngày cấp, nơi cấp | `company.business_registration_date`, `company.business_registration_place` | Với Tubu Tree: giá trị mặc định trong code (nên đối chiếu với giấy chứng nhận, nơi cấp nên ghi đủ tên cơ quan cấp); công ty khác: `[CHƯA CÓ]` |
| Người đại diện theo pháp luật | `company.representative` | `[CHƯA CÓ]`; chân trang cũng không hiện. Chủ tự nhập, không ai nhập thay |
| Hotline, email | `support.hotline`, `support.email` | Mặc định hỗ trợ của Tubu Tree |
| Chủ tên miền, logo website, đơn vị hosting, người chịu trách nhiệm vận hành, ngành hàng, ngày nộp | Không có trong cấu hình | `[CHƯA CÓ]`: chủ tự điền trên tờ khai |

Cột "Nếu để trống" và tên khoá: ĐÃ KIỂM CODE (`packages/app-core/src/notification-form.ts`, `legal-core.ts`).

### 4.3 Lệnh kiểm trước khi nộp (chủ chạy trên máy mình, chỉ đọc)

Thay `https://SITE` bằng địa chỉ web sẽ khai; `<MST>` là mã số thuế công ty.

```bash
# 1. Năm trang chính sách đều mở được (kỳ vọng 200 cho cả 5)
for s in dieu-khoan bao-mat doi-tra van-chuyen thanh-toan; do curl -s -o /dev/null -w "%{http_code} $s\n" "https://SITE/chinh-sach/$s"; done
# 2. Không còn chữ BẢN NHÁP ở trang chính sách (kỳ vọng 0 cho từng trang)
for s in dieu-khoan bao-mat doi-tra van-chuyen thanh-toan; do echo -n "$s: "; curl -s "https://SITE/chinh-sach/$s" | grep -c "BẢN NHÁP"; done
# 3. Không còn dẫn nghị định đã hết hiệu lực ở chính sách bảo mật (kỳ vọng 0; ĐẢO so với bộ 15/11, bộ đó đòi 1)
curl -s "https://SITE/chinh-sach/bao-mat" | grep -c "52/2013"
# 4. Chân trang có mã số thuế (kỳ vọng >= 1)
curl -s "https://SITE/" | grep -c "<MST>"
# 5. Huy hiệu CHƯA hiện khi chưa có xác nhận (kỳ vọng 0 trước bước 9)
curl -s "https://SITE/" | grep -c "Đã thông báo"
```

Mức xác minh: tên trang chính sách và chữ "BẢN NHÁP", "Đã thông báo": ĐÃ KIỂM CODE; chưa chạy trên PROD (session không đọc PROD). Chữ "BẢN NHÁP" có thể còn trên PROD nếu chủ chưa duyệt chữ: đó là kết quả cần biết, không phải lỗi của lệnh. Kiểm bằng mắt thêm: Quản trị tải tờ khai, câu trạng thái "Còn N ô chờ điền".

### 4.4 Dán `company.bct_notice_url` (chỉ SAU khi có xác nhận)

1. Chỉ dán đường dẫn của kết quả đã XÁC NHẬN (biểu tượng xác nhận bấm vào dẫn về trang công bố trên Hệ thống quản lý hoạt động thương mại điện tử). KHÔNG dán đường dẫn theo dõi hồ sơ, tra cứu tình trạng, hay trang đăng nhập cổng: các trang này chưa phải xác nhận.
2. Vì sao phải tự kiểm: code (`isBctNoticeUrl`) chỉ chặn đường dẫn sai dạng (phải là `https`, không cổng, không tài khoản, tên miền `online.gov.vn` hoặc `*.gov.vn`). Một đường dẫn theo dõi hồ sơ cũng thuộc `*.gov.vn` nên VẪN qua được và sẽ bật huy hiệu. Code không phân biệt được: chủ là hàng rào cuối.
3. Cách kiểm trước khi dán: mở đường dẫn trong cửa sổ ẩn danh (không đăng nhập); trang phải hiện công khai tên công ty và tên miền đã thông báo. Cần đăng nhập hoặc không thấy tên miền thì KHÔNG dán.
4. Dán ở Quản trị, Cấu hình, "Thông tin cửa hàng & chính sách", ô liên kết xác nhận (khoá `company.bct_notice_url`), lưu. Ô báo lỗi khi đường dẫn sai dạng.
5. Sau khi lưu: tải lại chân trang web, trang Về Tubu Tree và Mini App; huy hiệu xuất hiện. Chụp ảnh lưu hồ sơ (mục 7).
6. Chữ huy hiệu hiện là "Đã thông báo Bộ Công Thương", cố định trong code. Cơ quan xác nhận theo tài liệu này là UBND tỉnh, nên chữ có thể chưa đúng: để chủ quyết (xem báo cáo W304, mục chủ chốt) trước khi dán link thật.

Nội dung mẫu: Tubu Tree là nền tảng kinh doanh trực tiếp (bán hàng của chính công ty), thủ tục THÔNG BÁO. Không dùng thủ tục ĐĂNG KÝ (Điều 25, 27: dành cho nền tảng trung gian, mạng xã hội TMĐT, Bộ Công Thương xác nhận, đề án hoạt động, 07 ngày): NGUỒN PHỤ.

## 5. Đối chiếu văn bản gốc (03/12/2026)

Nguồn đọc: toàn văn NĐ 248/2026/NĐ-CP trên [dulieuphapluat.vn](https://dulieuphapluat.vn/van-ban/thuong-mai-van-ban/nghi-dinh-2482026nd-cp-huong-dan-luat-thuong-mai-dien-tu-1389723.html) (đọc 100.000 ký tự đầu; phần cuối gồm Mẫu 01 đọc riêng), đối chiếu thêm [thuvienphapluat.vn](https://thuvienphapluat.vn/van-ban/Thuong-mai/Nghi-dinh-248-2026-ND-CP-huong-dan-Luat-Thuong-mai-dien-tu-713280.aspx) và [online.gov.vn](https://online.gov.vn/SCT_HT) (trang động, chưa đọc được nội dung). CHƯA mở được bản trên vanban.chinhphu.vn và moit.gov.vn (không ra kết quả tìm kiếm). Trích dẫn qua công cụ tóm tắt tự động, nên số Điều/Khoản cần chủ hoặc luật sư mở văn bản gốc xác nhận lại trước khi nộp.

| Điều | Nội dung | Tubu Tree hiện tại | Xác minh |
|---|---|---|---|
| Luật 122/2025/QH15 | Hiệu lực 01/07/2026 | | Số hiệu, ngày hiệu lực: nhiều nguồn khớp; nội dung chưa kiểm bản gốc |
| NĐ 248/2026, Điều 52 | Hiệu lực 01/07/2026; xác thực danh tính người bán, người livestream từ 01/01/2027; NĐ 52/2013 và 85/2021 hết hiệu lực | Đã sửa chữ dẫn luật trong code (mục 6) | NGUỒN PHỤ: một bản toàn văn, CHƯA đối chiếu bản gốc |
| Điều 4 | Công khai tên, trụ sở, người đại diện, số ĐKDN/MST | Thiếu NGƯỜI ĐẠI DIỆN (chưa nhập `company.representative`) | NGUỒN PHỤ: một bản toàn văn, CHƯA đối chiếu bản gốc |
| Điều 5 | Chính sách bảo mật có tối thiểu 8 nhóm (mục đích, thời gian lưu, bên tiếp cận, biện pháp bảo mật, quyền sửa/xoá, khiếu nại...) | Bản nháp bao phần lớn; chưa đếm đủ 8 nhóm theo văn bản gốc: cần rà | NGUỒN PHỤ: một bản toàn văn, CHƯA đối chiếu bản gốc |
| Điều 7 | Khiếu nại: ít nhất 1 kênh trực tuyến, quy trình, thời hạn phản hồi ban đầu, thời hạn giải quyết dự kiến | Có kênh + quy trình; chỉ có thời hạn 24 giờ cho đổi trả, khiếu nại khác chưa có số ngày: CẦN CHỦ CHỌN SỐ NGÀY | NGUỒN PHỤ: một bản toàn văn, CHƯA đối chiếu bản gốc |
| Điều 8 khoản 1 | Giá phải nêu đã gồm hay chưa gồm các chi phí liên quan | THIẾU. Chủ trả lời mục 3 | NGUỒN PHỤ: một bản toàn văn, CHƯA đối chiếu bản gốc |
| Điều 10 | Thanh toán, hoàn tiền, điểm tích luỹ không đổi ra tiền mặt | Có (Điểm Xanh không rút tiền mặt: cần xác nhận câu chữ) | NGUỒN PHỤ: một bản toàn văn, CHƯA đối chiếu bản gốc |
| Điều 13 | Giao hàng: phương thức, thời hạn, phạm vi, kiểm hàng nếu có | Có | NGUỒN PHỤ: một bản toàn văn, CHƯA đối chiếu bản gốc |
| Điều 14 | Đổi trả: điều kiện, thời hạn, quy trình, phương thức, chi phí hoàn trả | Có; kiểm lại có nêu chi phí hoàn trả | NGUỒN PHỤ: một bản toàn văn, CHƯA đối chiếu bản gốc |
| Điều 16 | Chấm dứt dịch vụ: trường hợp, hiệu lực, thông báo, hoàn tiền | Chưa thấy mục riêng trong điều khoản (có tạm khoá tài khoản mục 11?): cần rà | NGUỒN PHỤ: một bản toàn văn, CHƯA đối chiếu bản gốc |
| Điều 17 khoản 1a | Công bố tại màn hình chính hoặc có liên kết rõ ràng | Chân trang có link 7 chính sách: đạt | NGUỒN PHỤ: một bản toàn văn, CHƯA đối chiếu bản gốc |
| Điều 23, 24, Phụ lục I | Thông báo, UBND tỉnh, Cổng DVC quốc gia, 03 ngày, biểu tượng | Mục 4 | NGUỒN PHỤ: một bản toàn văn, CHƯA đối chiếu bản gốc |
| Điều 53 | Nền tảng đã xác nhận trước 01/07/2026 chạy tới 30/06/2027 | Không áp dụng (chưa xác nhận) | NGUỒN PHỤ: một bản toàn văn, CHƯA đối chiếu bản gốc |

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
