# Checklist pháp lý TMĐT: đối chiếu web và Mini App (04/12/2026)

Phạm vi: chỉ đọc và đề xuất. Không sửa chữ pháp lý nào trên web hay Mini App. Mọi chữ đề xuất bên dưới là NHÁP, chủ và luật sư duyệt rồi mới dán vào Quản trị (`legal.*`, `company.*`).

Đối chiếu với `origin/main` 4b46ad2c8. Các nhánh chưa gộp, có liên quan:
- `feat/tubu-w106` (fa9377db1): bỏ NĐ 52/85 khỏi bản mặc định chính sách bảo mật.
- `feat/tubu-w107` (5755bc620): chữ mặc định theo Luật 122/2025 và NĐ 248/2026, mục Khiếu nại, 4 chỗ `[CHỦ ĐIỀN]` trong `docs/legal-drafts/dieu-khoan.md`.
- `feat/tubu-w108` (75e92e55d): nút tải tờ khai Mẫu 01 và khối đơn vị vận hành ở `/gioi-thieu`.

Việc nộp thông báo (A3, A4) đã viết thành các bước đánh số, mỗi bước có mức xác minh, ở `docs/2026-12-03-bo-cong-thuong/README.md` mục 4. Bộ hồ sơ 15/11 (`docs/launch/bo-cong-thuong-submission-pack-2026-11-15.md`) đã lỗi thời, có cảnh báo ở đầu.

Cột "Hiện trạng" ghi theo `origin/main`. "Chờ chủ" là việc chỉ chủ làm được (sự thật về công ty, ghi PROD).

## Mức tin cậy của căn cứ pháp lý

Chưa ai đọc được bản gốc trên cổng chính phủ (vanban.chinhphu.vn, moit.gov.vn không mở được từ máy làm việc). Nguồn là toàn văn trên dulieuphapluat.vn qua công cụ tóm tắt và nhiều bài báo.

| Văn bản | Mức chắc chắn |
|---|---|
| Luật TMĐT 122/2025/QH15, hiệu lực 01/07/2026 | Số hiệu, ngày hiệu lực khớp nhiều nguồn |
| NĐ 248/2026/NĐ-CP, hiệu lực 01/07/2026, thay NĐ 52/2013 và 85/2021 (Điều 52 khoản 3) | Số hiệu nhiều nguồn; nội dung thay thế đọc từ một bản toàn văn. Số Điều dưới đây cần người mở bản gốc xác nhận |
| Luật BVDLCN 91/2025/QH15, hiệu lực 01/01/2026 | Khớp nhiều nguồn |
| NĐ 356/2025/NĐ-CP (thay NĐ 13/2023) | Chỉ thấy việc thay thế ở một bài; luật sư xác nhận |
| Luật BVQLNTD 19/2023/QH15 | Khớp nhiều nguồn |

Mọi dòng "Điều x" trong bảng là chỗ để luật sư đối chiếu, không phải trích dẫn đã kiểm.

## A. Thông tin doanh nghiệp và thông báo website

| # | Yêu cầu (nguồn) | Hiện trạng | Việc cần làm | Ai |
|---|---|---|---|---|
| A1 | Chân trang nêu tên, MST/số ĐKDN, ngày cấp, nơi cấp, địa chỉ, hotline, email (NĐ 248 Điều 4 và 8; theo danh mục BCT cũ) | Đạt. `components/site-footer.tsx` `LegalBlock` đọc `company.*` và hotline/email, cả web lẫn thanh điện thoại. Mini App có khối này ở `pages/about.tsx` | Chủ kiểm các ô `company.*` ở Quản trị đã đầy đủ chưa. Trước đây PROD từng trống (go-live FAIL `db.company_identity`) | Chủ |
| A2 | Người đại diện theo pháp luật (NĐ 248 Điều 4) | Thiếu dữ liệu. Chưa nhập `company.representative` thì chân trang không hiện | Chủ nhập họ tên người đại diện | Chủ |
| A3 | Thủ tục thông báo website bán hàng với cơ quan quản lý (NĐ 248 Điều 23-24, UBND tỉnh xác nhận qua Cổng DVC quốc gia, 03 ngày làm việc, kết quả là biểu tượng xác nhận điện tử) | Chưa nộp. Các bước đánh số, mỗi bước có mức xác minh: `docs/2026-12-03-bo-cong-thuong/README.md` mục 4. Nút tải tờ khai Mẫu 01 có trên nhánh `feat/tubu-w304-legal-moit` (W108), chưa vào main | Gộp W108 để tải tờ khai. Chủ nộp trên Cổng DVC bằng tài khoản của chủ, đối chiếu biểu mẫu gốc. Kênh cần khai (tubutree.com, app.*, Mini App): chưa xác minh, xem README 4.1 | Chủ |
| A4 | Huy hiệu đã thông báo | Ô chữ, ẩn khi `company.bct_notice_url` trống, chỉ chặn link sai dạng (phải `https`, tên miền `online.gov.vn` hoặc `*.gov.vn`). Link THEO DÕI hồ sơ cũng là `*.gov.vn` nên vẫn qua và sẽ bật huy hiệu: code không phân biệt được. Chữ huy hiệu cố định "Bộ Công Thương" có thể chưa đúng cơ quan xác nhận (UBND tỉnh; chưa xác minh) | Chỉ dán link của kết quả đã XÁC NHẬN, tự kiểm bằng cửa sổ ẩn danh (README 4.4). Chủ quyết chữ huy hiệu. Thay bằng logo chính thức khi có file | Chủ |
| A5 | Chỉ dùng huy hiệu thật, không tự vẽ | Đạt. Không có huy hiệu nào hiện khi chưa dán link | Giữ | |
| A6 | Có hoạt động như sàn (gian hàng CTV, nhãn đối tác) thì có thể thuộc nghĩa vụ khác của chủ sàn (Luật 122/2025) | Chưa xác minh | Luật sư cho ý kiến: gian hàng CTV/đối tác có làm Tubu Tree thành "sàn giao dịch TMĐT" không, và nếu có thì nghĩa vụ thêm là gì | Luật sư |

## B. Chính sách công khai

| # | Yêu cầu | Hiện trạng | Việc cần làm | Ai |
|---|---|---|---|---|
| B1 | Đủ lối vào: hướng dẫn mua hàng, thanh toán, vận chuyển, đổi trả, kiểm hàng, bảo mật, điều khoản | Đạt. Chân trang có Đổi trả, Kiểm hàng (neo), Điều khoản và các trang khác (`legal-core.ts` `FOOTER_POLICY_LINKS`); 5 trang `/chinh-sach/*` | Không | |
| B2 | Bảo mật: dẫn đúng luật hiện hành | LỆCH. Bản mặc định trên main (`legal-core.ts:349`) còn dẫn NĐ 52/2013, 85/2021, 13/2023. `legal.ts:124` dẫn NĐ 13/2023 | Gộp W106 + W107. Bản đã LƯU ở Quản trị (`legal.bao-mat`) ghi đè bản mặc định nên chủ phải sửa tay ở đó. Lệnh kiểm: tìm "52/2013" trong bản đã lưu phải ra 0 | Chủ + T1 gộp |
| B3 | Điều khoản: giá đã gồm hay chưa gồm thuế/chi phí (NĐ 248 Điều 8.1) | LỆCH. `legal-core.ts:340` và `legal.ts:38` ghi "Giá đã gồm thuế (nếu có)", câu mập mờ | Chủ trả lời sự thật: giá niêm yết đã gồm VAT chưa. W107 đã thay bằng câu trung tính, nhưng nên có câu chắc chắn sau khi chủ trả lời. Câu mẫu: xem mục "Chữ đề xuất" bên dưới | Chủ |
| B4 | Cơ chế khiếu nại, thời hạn xử lý (NĐ 248 Điều 7, chưa xác minh số Điều) | Thiếu trên main. W107 thêm mục Khiếu nại nhưng thời hạn là chỗ `[CHỦ ĐIỀN]` | Chủ chọn thời hạn (số ngày) rồi điền | Chủ |
| B5 | Đổi trả: thời hạn, điều kiện, thời gian hoàn tiền | Có. Mặc định 7 ngày từ khi giao thành công, hoàn tiền 7 ngày làm việc (`DEFAULT_LEGAL_VARS`, `LEGAL_REFUND_WORKING_DAYS`) | Luật sư kiểm quyền đơn phương trả hàng của người tiêu dùng trong bán hàng từ xa (Luật BVQLNTD 2023, NĐ 55/2024). Chưa xác minh thời hạn luật định | Luật sư |
| B6 | Tạm khoá, chấm dứt dịch vụ có thông báo trước | Thiếu trên main. W107 thêm Điều 16 nháp | Chủ điền thời hạn thông báo và hiệu lực | Chủ |
| B7 | Phiên bản và ngày hiệu lực của điều khoản | `dieu-khoan.md` còn dòng "Hiệu lực từ ngày 31/10/2026" | Đổi ngày khi dán bản mới | Chủ |
| B8 | Chính sách hiển thị bằng cùng một nguồn trên web và Mini App | Đạt. Cùng gói `app-core` (`legal.ts`) | Không | |

## C. Dữ liệu cá nhân

| # | Yêu cầu | Hiện trạng | Việc cần làm | Ai |
|---|---|---|---|---|
| C1 | Đồng ý khi đăng nhập | Đạt. `dang-nhap/page.tsx:189` "Bằng việc đăng nhập, bạn đồng ý với…" kèm link | Đổi chữ nếu luật sư cho rằng cần đồng ý riêng (tick) thay vì ngầm định. Chưa xác minh yêu cầu của Luật 91/2025 | Luật sư |
| C2 | Đồng ý khi đặt hàng | Đạt. `checkout.consentLine` "Đặt đơn nghĩa là bạn đồng ý Điều khoản & Chính sách" | Giống C1 | Luật sư |
| C3 | Đồng ý riêng cho tin nhắn Zalo (không bao gồm đồng ý chung) | Đạt. Ô "Nhận hành trình đơn hàng qua Zalo" có phiên bản chữ đồng ý đóng dấu ở máy chủ (`ORDER_ZALO_CONSENT_TEXT_VERSION`) | Giữ nguyên quy tắc: đổi chữ thì đổi phiên bản | |
| C4 | Quyền xem, sửa, xoá dữ liệu, rút đồng ý | Có. Xoá tài khoản gửi được trong app, sửa hồ sơ ở `tai-khoan/cai-dat` | Bảo mật nên nêu đúng các quyền theo Luật 91/2025 (W107 đã sửa bản mặc định). Thời hạn xử lý luật định: chưa xác minh | Luật sư |
| C5 | Thông báo vi phạm dữ liệu, chuyển dữ liệu ra nước ngoài, lưu trữ | Chưa xác minh. Bản nháp cố ý không ghi số giờ/số năm | Luật sư cho số cụ thể rồi mới thêm | Luật sư |
| C6 | Dữ liệu giấy tờ định danh của CTV/đại lý (CCCD, MST cá nhân) | Có thu thập (`bao-mat.md`). Nên đánh giá như dữ liệu nhạy cảm | Luật sư cho ý kiến cách đánh giá tác động, nếu luật yêu cầu hồ sơ | Luật sư |
| C7 | Thông tin xuất hoá đơn chỉ thu khi khách yêu cầu | Đạt. `thanh-toan/invoice-section.tsx` | Không | |

## D. Giá, hoá đơn, thanh toán

| # | Yêu cầu | Hiện trạng | Việc cần làm | Ai |
|---|---|---|---|---|
| D1 | Giá niêm yết ghi rõ gồm hay chưa gồm thuế/phí (NĐ 248 Điều 8.1) | Chưa có câu rõ ở giao diện. Không tìm thấy chữ "đã gồm VAT" ở trang sản phẩm, giỏ, thanh toán (chỉ ở điều khoản mặc định, mập mờ) | Chủ trả lời VAT. Sau đó đề xuất thêm một dòng ngắn dưới tổng tiền ở thanh toán và trong điều khoản. Đây là thay đổi chữ trên giao diện nên cần PO duyệt, W149 không làm | Chủ + PO |
| D2 | Phí vận chuyển hiện trước khi bấm đặt | Đạt theo điều khoản mặc định ("hiện trước khi bạn bấm đặt hàng") và thanh toán có dòng phí | Kiểm bằng mắt trên PROD một đơn thử | T1 |
| D3 | Tổng tiền phải trả hiện rõ ở bước thanh toán | Đạt (nút đặt hàng ghi tổng, `thanh-toan/page.tsx` `placeLabel` dùng `quote.total`) | Không | |
| D4 | Hoá đơn điện tử | Có luồng yêu cầu ở thanh toán. Việc phát hành hoá đơn nằm ngoài code | Chủ xác nhận quy trình xuất hoá đơn với kế toán | Chủ |
| D5 | Giá khuyến mãi, Giờ vàng, giá gạch có thật | Giá gạch lấy từ giá niêm yết hiện hành; có chặn giá ≤ 1.000đ ở khách (W88-01) | Luật sư kiểm quy định quảng cáo khuyến mại: thời gian áp dụng, giá gốc trước khuyến mại. Chưa xác minh | Luật sư |

## E. Thông tin sản phẩm và đánh giá

| # | Yêu cầu | Hiện trạng | Việc cần làm | Ai |
|---|---|---|---|---|
| E1 | Thông tin sản phẩm đúng (xuất xứ, thành phần, hạn dùng) | Có khối xuất xứ ở trang sản phẩm (`pdp-origin-guide.tsx`). Việc đúng sai phụ thuộc dữ liệu nhập | Quy trình duyệt mô tả hàng loạt (đợt 12/12) đã có; không tự khẳng định công dụng y tế | PO |
| E2 | Đánh giá khách hàng không bịa, phân biệt nguồn | Đạt. Đánh giá nhập từ sàn có nhãn "Từ sàn" (`shop-copy.ts`), dữ liệu có cấu trúc chỉ dùng đánh giá trong app (`product-seo.ts`) | Không | |
| E3 | Nhãn "chính hãng" | Câu "Hàng chính hãng tại Tubu Tree" nằm trong mô tả meta của mọi sản phẩm | Luật sư kiểm: cam kết chính hãng cần có hồ sơ nguồn gốc nhập hàng đỡ lưng. Chủ xác nhận có chứng từ | Chủ |

## F. Việc theo thứ tự đề xuất

1. Chủ trả lời 4 câu: giá gồm VAT chưa; người đại diện; số ngày khiếu nại; thông báo chấm dứt dịch vụ.
2. T1 gộp W106, W107 (sau khi chủ duyệt chữ), W108. Chủ dán lại `legal.dieu-khoan` và `legal.bao-mat` ở Quản trị vì bản đã lưu ghi đè bản mặc định.
3. Chủ nộp thông báo website trên Cổng DVC bằng tờ khai tải từ Quản trị. Có kết quả thì dán link vào `company.bct_notice_url`.
4. Gửi luật sư các mục "Luật sư" (A6, B5, C1, C2, C4, C5, C6, D5, E3) cùng bản gốc văn bản. Không dẫn số Điều vào chữ công khai cho đến khi luật sư xác nhận.
5. PO duyệt dòng "giá đã gồm VAT" ở thanh toán (D1) sau câu trả lời của chủ.

## Chữ đề xuất (NHÁP, chưa dán đâu cả)

Chỉ dùng khi chủ xác nhận đúng sự thật.

- Nếu giá đã gồm VAT: "Giá hiển thị đã bao gồm thuế giá trị gia tăng (VAT). Phí vận chuyển được tính riêng và hiện trước khi bạn bấm đặt hàng."
- Nếu giá chưa gồm VAT: "Giá hiển thị chưa bao gồm thuế giá trị gia tăng (VAT). Số tiền phải trả cuối cùng, gồm thuế và phí vận chuyển, hiện ở bước thanh toán trước khi bạn bấm đặt hàng."
- Dòng dưới tổng tiền ở thanh toán (nếu đã gồm VAT): "Đã gồm VAT."
- Khiếu nại: "Bạn có thể gửi khiếu nại qua hotline hoặc email ở chân trang. Tubu Tree phản hồi trong [CHỦ ĐIỀN] ngày làm việc kể từ khi nhận được."

## Không kiểm được

- Số Điều trích từ NĐ 248/2026 chưa đối chiếu bản gốc.
- Thời hạn luật định cho quyền dữ liệu, thông báo vi phạm, lưu chứng từ kế toán, đơn phương trả hàng.
- Biểu mẫu thông báo trên Cổng DVC (cổng là trang động, không đọc tự động được).
- Không đọc hay ghi PROD: nội dung `legal.*` và `company.*` đã lưu trên PROD chưa được xem. Mọi dòng "Hiện trạng" là theo code trên `origin/main`.
