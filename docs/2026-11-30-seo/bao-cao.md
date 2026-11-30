# Rà SEO tubutree.com trước 12/12 (30/11/2026)

Phạm vi: web `apps/web`. Chỉ đọc trang công khai trên PROD (bản `a30e26d38`). Không đổi giao diện, không sửa dữ liệu sản phẩm trong DB.

## 1. Kết quả rà trên PROD

Đã quét đủ 157 địa chỉ trong sitemap, thêm 2 trang 404 và vài trang lọc.

Phần đang tốt (không cần sửa):

- `robots.txt` chặn đúng khu riêng (quản trị, giỏ, thanh toán, tài khoản), có dòng sitemap.
- `www.tubutree.com` và `http://` đều chuyển về `https://tubutree.com/` (mã 301).
- Mọi trang sản phẩm có canonical đúng, đúng 1 thẻ H1, có Open Graph và ảnh chia sẻ.
- Dữ liệu cấu trúc trang sản phẩm: Product + Offer (giá VND, còn hàng/hết hàng, đổi trả 7 ngày, phí giao) + BreadcrumbList; 100/117 trang có thêm FAQPage.
- Giá và tình trạng hàng khớp trang: 111 còn hàng, 6 hết hàng.
- Trang chủ có Organization (tên pháp lý, MST, địa chỉ, hotline) và `sameAs` đủ 6 kênh: Facebook, TikTok, Shopee, Lazada, YouTube, Instagram.
- Không trang sản phẩm nào trùng tiêu đề hay trùng mô tả meta.
- Trang 404 trả đúng mã 404 và có `noindex`.
- Lighthouse khổ điện thoại (trang sản phẩm): SEO 100, Accessibility 100, Best Practices 100.
- Tốc độ trang sản phẩm (điện thoại 375px, CPU chậm 4 lần, mạng 4G): LCP 0,35 giây, CLS 0. Máy chủ trả trang sản phẩm và trang chủ trong khoảng 0,03 giây.
- Ảnh trong trang đều có thuộc tính `alt`. Ảnh chính trang sản phẩm mang tên sản phẩm. Ảnh thẻ sản phẩm ở các kệ dùng `alt=""` vì tên đã nằm ngay cạnh (đúng cho trình đọc màn hình).

## 2. Lỗi đã sửa trong nhánh này

| # | Lỗi trên PROD | Đã sửa thành |
|---|---|---|
| 1 | Tiêu đề trang sản phẩm lặp tên thương hiệu: "Nước giặt cho bé Pineboo 2,1L \| Pineboo — Tubu Tree" | Bỏ đuôi thương hiệu khi tên đã có: "Nước giặt cho bé Pineboo 2,1L chính hãng — Tubu Tree" |
| 2 | Không trang sản phẩm nào có chữ "chính hãng" trong tiêu đề | Thêm "chính hãng" khi cả tiêu đề vẫn ≤ 65 ký tự, chỉ cho hàng Tubu Tree tự bán. Hàng gian hàng đối tác và gian hàng ngừng nhận đơn không có chữ này (cùng luật huy hiệu hiện có). Ước tính trên dữ liệu PROD (cả 117 đều do Tubu Tree bán): 92/117 trang có chữ này; tên quá dài thì giữ nguyên tên |
| 3 | 74/117 mô tả meta ngắn dưới 120 ký tự (Google hay tự lấy đoạn khác thay vào) | Mô tả ngắn của hàng Tubu Tree tự bán được nối câu "Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc." và bỏ câu cũ "Mua tại Tubu Tree." để không lặp. Câu nối chỉ thêm khi vừa đủ chỗ (không bị cắt giữa chừng). Mô tả đủ dài giữ nguyên. JSON-LD vẫn giữ mô tả gốc |
| 4 | Mô tả trang danh mục ghi "mỹ phẩm" cho cả danh mục Cà phê, Thực phẩm, Tẩy rửa. Tiêu đề chỉ có tên danh mục ("Cho bé — Tubu Tree") | Tiêu đề: "Cho bé: sản phẩm thiên nhiên chính hãng — Tubu Tree" (tên danh mục dài thì rút gọn để ≤ 65 ký tự). Mô tả không gán loại hàng sai, dài 120–160 ký tự |
| 5 | Tiêu đề trang thương hiệu dùng dấu "✓" ("Hector ✓ — Tubu Tree"); Google hay bỏ ký hiệu này | "Hector chính hãng — Tubu Tree" (chỉ thương hiệu đã xác minh) |
| 6 | Mô tả trang thương hiệu chỉ 35–46 ký tự (chỉ có khẩu hiệu) | Nối câu "Mua sản phẩm Hector chính hãng tại Tubu Tree, giao nhanh toàn quốc." khi mô tả ngắn |
| 7 | Trang "Chọn Chuẩn Xanh" mất hậu tố: tiêu đề chỉ là "Chọn Chuẩn Xanh" | Layout `/vuon-xanh` dùng mẫu tiêu đề, trang con có lại "— Tubu Tree" |

File đã đổi: `apps/web/src/lib/product-seo.ts`, `apps/web/src/lib/home-seo.ts`, `apps/web/src/app/brand/[slug]/page.tsx`, `apps/web/src/app/vuon-xanh/layout.tsx`, kèm test. Màn admin "Duyệt SEO sản phẩm" (`catalog-seo-bulk.tsx`) thêm một câu báo nhân viên rằng web tự thêm "chính hãng" và câu nơi bán.

Chủ đã đồng ý (30/11): tiêu đề và mô tả nhân viên đã duyệt trong admin được web thêm "chính hãng" và câu nơi bán (nếu còn chỗ).

Sau khi deploy, Google cần vài ngày đến vài tuần để thấy tiêu đề mới. Nên vào Search Console nộp lại sitemap để Google quét sớm hơn.

## 3. Việc còn lại (chưa sửa, cần chủ hoặc phiên khác)

Dữ liệu sản phẩm (phiên lo nội dung DB):

1. 27 sản phẩm không có ảnh nào (ví dụ Dầu gội Fuselab Hoa cam 50g, Xoài sấy dẻo BH.Nong). Google không hiện ô sản phẩm có giá khi thiếu ảnh. Một số còn thiếu cả mô tả và hết hàng: nên thêm ảnh, hoặc tạm ẩn khỏi web.
2. Khoảng 9 tiêu đề SEO trong DB bị cắt giữa câu, ví dụ "… Giảm Gãy Rụng 500ml – Cho", "… 50ml x 10 bổ", "… 400g gồm 18". Cần soạn lại ngắn gọn.
3. Mô tả meta soạn tự động lặp tên sản phẩm hai lần ("Nước giặt cho bé Pineboo 2,1L. Nước giặt sinh học cho bé Pineboo…"). Nên viết lại theo công dụng.
4. Sản phẩm Fuselab đang gắn thương hiệu "Tubu Tree". Nếu Fuselab là thương hiệu riêng thì nên tách để dữ liệu cấu trúc đúng.
5. Chưa trang sản phẩm nào có đánh giá, nên Google chưa hiện sao. Cần mời khách đã mua viết đánh giá.

Code (để đợt sau, đụng giao diện hoặc cần quyết định):

6. Trang danh mục dùng dạng `/san-pham?category=cat-baby`. Địa chỉ có dấu "?" bị dựng lại mỗi lượt (không lưu sẵn); lúc quét có lượt mất 1,4 giây, các lượt sau 0,07–0,27 giây. Nên có địa chỉ riêng như `/danh-muc/cho-be`.
7. Mỗi thương hiệu có hai trang gần giống nhau: `/brand/hector` và `/san-pham?brand=Hector`, cả hai tự khai canonical về chính mình. Nên để trang thứ hai trỏ canonical về `/brand/hector`.
8. Trang `/dai-ly` có 2 thẻ H1 (file giao diện, không sửa ở đây).
11. Trang thương hiệu `/brand/<slug>` gần như không có liên kết nội bộ trong HTML máy chủ: trang chủ, `/san-pham`, `/hub-san-pham` và trang sản phẩm trên PROD đều có 0 liên kết tới đó. Chỉ `/san-pham?brand=X` có 1 liên kết, cộng với sitemap. Phiên giao diện bỏ hàng chip thương hiệu ở trang chủ (nhánh `claude/tubu-w68-03-giao-dien-37c3e0`), nhưng hàng chip đó vốn không nằm trong HTML máy chủ nên Google không mất gì. Nên thêm một cột "Thương hiệu" ở chân trang (dựng ở máy chủ), hoặc cho vệt "Trang chủ › thương hiệu" ở trang sản phẩm trỏ về `/brand/<slug>`. Đây là sửa file giao diện, để đợt sau.
9. Trang 404 dùng tiêu đề mặc định "Tubu Tree — Sống xanh An Lành". Không hại SEO vì đã `noindex`, nhưng tab trình duyệt khó phân biệt.
10. Trang chính sách có mô tả ngắn (56–80 ký tự).

## 4. Từ khoá mùa 12/12 và Tết Đinh Mùi 2027

Tết Nguyên Đán 2027 rơi vào 06/02/2027. Khách bắt đầu tìm quà Tết từ giữa tháng 12. Các từ dưới đây chọn theo hàng đang bán; chưa có số lượt tìm thật. Nên kiểm trong Google Search Console hoặc Keyword Planner trước khi chốt.

Mùa 12/12 (đến 12/12):

- nước giặt hữu cơ cho bé, nước giặt sinh học cho bé (Pineboo)
- nước ngâm rửa rau củ quả, nước ngâm rau an toàn (Fuwa3e)
- nước rửa chén sinh học, nước rửa chén hữu cơ, gel rửa chén cho máy
- nước lau sàn tinh dầu quế, nước lau sàn sả chanh
- refill nước giặt 10L, mua refill tiết kiệm
- sale 12/12 đồ gia dụng xanh, khuyến mãi 12.12 sản phẩm hữu cơ

Mùa Tết:

- quà Tết xanh, quà Tết sức khỏe, quà Tết cho bố mẹ
- hộp quà Tết hạt dinh dưỡng, bánh hạt hộp thiếc (BH.Nong)
- quà Tết đông trùng hạ thảo (Hector)
- quà Tết cà phê, cà phê sầu riêng làm quà (Le Plateau)
- mật hoa dừa, đường hoa dừa hữu cơ (Sokfarm)
- dọn nhà đón Tết, bộ tẩy rửa sinh học dọn nhà Tết
- quà Tết doanh nghiệp, quà Tết nhân viên (kênh đại lý)

Trang đích nên có:

1. Trang chiến dịch 12/12 (ví dụ `/chien-dich/sale-12-12`). Hệ thống chiến dịch đã có sẵn và tự vào sitemap khi đang chạy, admin chỉ cần tạo, không cần code. Nên mở trước 05/12 để Google kịp quét.
2. Trang "Quà Tết xanh 2027" (ví dụ `/chien-dich/qua-tet-xanh-2027`): gom combo đông trùng hạ thảo, hạt, cà phê, mật hoa dừa. Nên mở trước 15/12.
3. Trang "Dọn nhà đón Tết": gom nước lau sàn, rửa chén, tẩy rửa, refill 10L. Mở từ đầu tháng 1.
4. Trang `/bo-qua-tang` đang có: nên sửa tiêu đề và mô tả theo mùa Tết (đổi trong code, cần chủ duyệt chữ).
5. Trang "Ngâm rau đúng cách": bài hướng dẫn kèm sản phẩm Fuwa3e, giữ quanh năm.

## 5. Cổng kiểm

- tsc `apps/web` và `packages/app-core`: xanh.
- eslint `apps/web`: xanh, 0 cảnh báo.
- vitest `apps/web`: 1013 tệp, 18109 test xanh. vitest `packages/app-core`: 6114 test xanh (gồm luật chữ `terminology.spec`).
- `wave-preflight`: 0 lỗi.
- Reviewer soát 1 lượt, đã sửa: chỉ hứa "chính hãng"/"giao nhanh" cho hàng Tubu Tree tự bán; câu nối không bị cắt giữa chừng; không cắt nhầm "mua tại Tubu Tree" giữa câu; bỏ dấu ":"/"—" trước khi chấm câu; so tên thương hiệu theo nguyên từ; nhận cả "chính hãng" không dấu; tiêu đề danh mục dài không quá 65 ký tự; câu giới thiệu thương hiệu không lặp "Tubu Tree".
- Chưa kiểm trên trình duyệt bản chạy thật của nhánh: thay đổi chỉ nằm ở thẻ meta, đã kiểm bằng test.

Kế hoạch SEO các tháng tới, kèm việc đã làm trên blog ngày 30/11: [chien-luoc.md](chien-luoc.md).
