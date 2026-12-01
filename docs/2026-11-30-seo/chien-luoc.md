# Chiến lược SEO Tubu Tree, 12/2026 – 03/2027

Viết ngày 30/11/2026. Đi kèm [bao-cao.md](bao-cao.md): báo cáo đó có danh sách lỗi trên tubutree.com và bộ từ khoá 12/12, Tết.

## 1. Tình hình hiện tại

Search Console (thuộc tính Domain `tubutree.com`, tạo 30/11):

- Có 158 trang đã vào Google và 935 trang chưa vào. Số này tính tới 16/10.
- Từ 17/04 đến 10/2026 có 743 lượt bấm từ Google:
  - 510 lượt (69%) vào link sản phẩm cũ `/product/…` của WordPress. Các link này nay đã chuyển đúng về `/san-pham/…`.
  - 169 lượt (23%) vào bài blog. Riêng bài "nước rửa chén an toàn cho da tay" có 135 lượt.
  - 65 lượt vào các trang khác.
- Sitemap tubutree.com đã nộp 30/11, đọc được 157 trang.
- Ngày 30/11 đã xin Google quét 10 trang: trang chủ và 9 sản phẩm Fuwa3e đầu danh sách.

Web mới tubutree.com:

- Phần kỹ thuật đã sạch. 166/166 trang trong sitemap trả mã 200, không có trang chặn index, canonical đúng.
- Tiêu đề và mô tả sản phẩm đã có "chính hãng" và câu nơi bán. Phần này đã lên PROD `eb3a028ea`.
- Còn yếu ở 4 chỗ (chi tiết ở mục 3 của bao-cao.md):
  - 27 sản phẩm không có ảnh;
  - chưa trang nào có đánh giá, nên Google chưa hiện sao;
  - trang thương hiệu `/brand/…` gần như không có link nội bộ;
  - trang danh mục vẫn dùng dạng `?category=`.

Blog blog.tubutree.com (WordPress):

- Có 200 bài. 168 bài viết năm 2021–2022, 16 bài viết năm 2025–2026.
- Nhiều bài 2021 là bản sao bài trên fuwa.com.vn, mà trang đó vẫn đang chạy. Google coi đây là nội dung trùng, nên các bài này khó lên top.
- Có 27 bài cùng xoay quanh "gel/nước rửa chén cho máy", phần lớn viết trong 10/2022. Các bài này giành từ khoá của nhau.

## 2. Đã làm ngày 30/11

Trên blog (mọi thay đổi đều khôi phục được, vì xoá chỉ vào thùng rác và mỗi bài có bản lưu cũ):

- Bỏ vào thùng rác:
  - 69 trang mẫu của giao diện;
  - 8 mục mẫu;
  - 2 bài đăng trùng (bản "-2" của bài nước rửa chén an toàn và bài nước ngâm rửa).
- Đặt noindex cho 14 khối đầu trang, chân trang và bỏ chúng khỏi sitemap. Trang `/blog/` có mô tả mới.
- Đổi tên trang "Sample Page" thành "Về Fuwa3e". Menu "Về Fuwa3e" nay trỏ sang trang Câu chuyện Fuwa3e.
- 198/200 bài có thêm đoạn "Mua chính hãng tại Tubu Tree". Đoạn này dẫn tới 1–2 sản phẩm đúng chủ đề bài trên tubutree.com, kèm mã theo dõi `utm_source=blog`.
- Thay 735 link trỏ fuwa.com.vn:
  - nếu blog có bài cùng chủ đề thì trỏ về bài đó;
  - còn lại trỏ về trang sản phẩm, trang thương hiệu, `/dai-ly` hoặc `/tiet-kiem-refill` trên tubutree.com.
- Gỡ 521 ảnh hỏng khỏi 177 bài. Các ảnh này dẫn về fuwa.com.vn, nơi ảnh đã mất. Chỉ 10 ảnh còn tải được nên được giữ.
- Bài 9329 chưa có tiêu đề: đặt tiêu đề và đường dẫn mới, bỏ đoạn mã thừa.
- 10 bài năm 2022 có H1 thừa trong thân bài: đổi thành H2. Hiện mọi bài đều có đúng 1 H1.
- Viết lại mô tả của 26 bài quá ngắn hoặc quá dài. Hiện 200/200 bài có mô tả dài 120–160 ký tự.
- Rank Math:
  - đuôi tiêu đề bài đổi từ "- Sống xanh An Lành" thành "- Tubu Tree";
  - tên tổ chức và tên trang trong dữ liệu cấu trúc đổi từ "Fuwa3e" thành "Tubu Tree".
- Kết quả: số tiêu đề dài quá 65 ký tự giảm từ 81 xuống 47.

## 3. Nguyên tắc

1. Mỗi từ khoá chỉ một trang. Hai bài cùng ý thì gộp làm một rồi chuyển hướng 301, không để chúng tranh nhau.
2. Mỗi bài viết dẫn tới 1–2 sản phẩm đúng chủ đề, và mỗi trang sản phẩm có bài hướng dẫn liên quan. Blog làm việc kéo khách, trang sản phẩm làm việc bán.
3. Chỉ viết nội dung của riêng mình, không chép từ trang hãng. Nên dùng kinh nghiệm thật: ảnh tự chụp, cách dùng, câu hỏi của khách.
4. Đo bằng số. Mỗi tháng xem lượt bấm, vị trí trung bình và số đơn có nguồn `utm_source=blog`.

## 4. Kế hoạch theo giai đoạn

### Giai đoạn 1: từ nay đến 12/12

| Việc | Ai làm | Ghi chú |
| --- | --- | --- |
| Tạo trang chiến dịch 12/12 trong admin, mở trước 05/12 | Chủ | Không cần code. Trang tự vào sitemap. |
| Mỗi ngày xin Google quét 10 trang: sản phẩm bán chạy, trang thương hiệu, trang chiến dịch | Chủ hoặc phiên SEO | Google giới hạn khoảng 10 trang/ngày. |
| Khoảng 03/12, mở Search Console, xem URL mẫu của nhóm 404, 5xx, 403 rồi sửa | Phiên SEO | Thuộc tính mới nên Google chưa hiện URL mẫu. |
| Sửa tiêu đề mẫu "Webcake" trên shop/hello/meo/fuwa3e/hector.tubutree.com, hoặc đặt noindex trang nào không dùng | Chủ (trong Webcake) | Đang có trang để index với tiêu đề trống hoặc tiêu đề mẫu. |
| Sửa lỗi `/product/<slug không có>`: link này đang chuyển về `/san-pham/<slug>` rồi ra 404. Nên chuyển về `/san-pham` hoặc trang tìm kiếm | Phiên code `apps/web` | Lỗi nhỏ, nhưng 69% lượt bấm cũ đi qua link `/product/`. |
| Đã xong 30/11: gộp 2 bài "nước rửa chén an toàn cho da tay" (07/2026) vào bài 04/2026 (135 lượt bấm), rồi chuyển hướng 301 | Phiên SEO | Bài 04/2026 có thêm FAQ, mục sai lầm thường gặp, mục cách dùng. |

### Giai đoạn 2: 12/12 đến Tết (06/02/2027)

- Mở trang "Quà Tết xanh 2027" trước 15/12. Mở trang "Dọn nhà đón Tết" từ đầu tháng 1. Danh sách từ khoá ở mục 4 của bao-cao.md.
- Viết 2 bài mới mỗi tuần trên blog, theo từ khoá mùa vụ:
  - quà Tết sức khỏe cho bố mẹ;
  - cách dọn nhà đón Tết bằng sản phẩm sinh học;
  - ngâm rau củ ngày Tết;
  - giặt chăn màn cuối năm.

  Mỗi bài cần:
  - 1 ảnh tự chụp;
  - link tới trang chiến dịch và 2 sản phẩm;
  - phần câu hỏi thường gặp.
- Đã đăng 30/11: 5 bài mới cho món mùa Tết. Link mua mang `utm_campaign=tet-2027` để đếm riêng đơn mùa Tết. Các bài có link qua lại với nhau.
  - [Cách lau bàn thờ ngày Tết](https://blog.tubutree.com/2026/11/30/cach-lau-ban-tho-ngay-tet/): Nước lau bàn thờ, Lau đa năng.
  - [Dọn nhà đón Tết theo 4 tuần](https://blog.tubutree.com/2026/11/30/don-nha-don-tet-lich-don-tung-phong/): lau sàn, lau đa năng, combo nhà tắm, combo rửa chén, lau bàn thờ.
  - [Giặt chăn màn cuối năm](https://blog.tubutree.com/2026/11/30/giat-chan-man-cuoi-nam/): nước giặt 3,5L, refill 10L.
  - [Quà Tết cho bố mẹ](https://blog.tubutree.com/2026/11/30/qua-tet-cho-bo-me/): sữa hạt và trà BH.Nong, bánh hộp thiếc, Sokfarm, Hector, bao lì xì. Bài không nêu công dụng sức khỏe, chỉ nêu điều ghi trên trang sản phẩm.
  - [Quà Tết cà phê](https://blog.tubutree.com/2026/11/30/qua-tet-ca-phe/): cà phê muối, trứng, sầu riêng.

  Đã gắn ảnh đại diện cho 5 bài, lấy từ ảnh sản phẩm của gian hàng. Ảnh nước lau bàn thờ đã cắt bỏ phần chữ quảng cáo trên ảnh gốc ("an toàn cho trẻ em và phụ nữ có thai", "khử khuẩn hiệu quả"). Ảnh gốc của Lau đa năng và 2 ảnh sau của sữa hạt BH.Nong cũng có chữ công dụng, nên không dùng. Đã xin Google quét 5 bài trong Search Console. Nên thay bằng ảnh tự chụp khi có. Bài "ngâm rau củ ngày Tết" chưa viết, vì blog đã có 3 bài tự viết về ngâm rửa thực phẩm.
- Làm mới bài top "nước rửa chén an toàn cho da tay": thêm ảnh thật, cập nhật năm, thêm bảng so sánh có link mua.
- Đã xong 30/11: cụm 29 bài "rửa chén cho máy" được gộp thành 3 bài viết mới:
  - [cách chọn](https://blog.tubutree.com/2021/06/22/nuoc-rua-chen-dung-cho-may-rua-chen/);
  - [so sánh gel, bột, viên](https://blog.tubutree.com/2022/10/29/review-dung-dich-rua-chen-cho-may-an-toan-moi-nha-nen-so-huu/);
  - [cách dùng đúng](https://blog.tubutree.com/2022/10/29/bi-quyet-su-dung-rua-chen-may-huu-co-sieu-tiet-kiem/).

  26 bài còn lại đã chuyển hướng 301 về 3 bài trên và đã vào thùng rác. Trước khi gộp, cả cụm chỉ có 1 lượt bấm trong 6 tháng.
- Thêm 1 ảnh cho 20 bài nhiều lượt xem nhất. Hiện 162 bài không còn ảnh trong thân bài.
- Đổi logo trong Rank Math, mục Knowledge Graph, sang logo Tubu Tree. Hiện vẫn là logo Fuwa3e.

### Giai đoạn 3: sau Tết (tháng 2–3/2027)

- Đã làm ngày 30/11: xử lý bài chép từ fuwa.com.vn.
  - Cách dò: so từng bài blog với 470 bài của fuwa.com.vn, theo cụm 8 chữ liền nhau. 147/172 bài trùng từ 50% trở lên (142 bài viết năm 2021).
  - 10 bài có lượt bấm hoặc từ 100 lượt hiển thị trong 16 tháng: viết lại bằng lời mới, giữ nguyên URL.
  - 137 bài còn lại: đặt noindex, follow. Bài vẫn đọc được và vẫn có link mua, nhưng Google bỏ khỏi kết quả tìm kiếm. Muốn đưa bài nào trở lại thì viết lại bài đó rồi bỏ noindex.
  - Đợt 2, cùng ngày: viết lại thêm 5 bài theo món Fuwa3e bán chạy trên Shopee mà blog chưa có bài riêng, rồi bỏ noindex:
    - tẩy bồn cầu: [bồn cầu bị ố vàng](https://blog.tubutree.com/2021/08/12/cach-ve-sinh-bon-cau-bi-o-vang/), [sai lầm khi cọ rửa nhà tắm](https://blog.tubutree.com/2021/10/09/sai-lam-tay-rua-nha-tam-khong-the-khong-nam-vung/);
    - nước lau sàn: [sàn gỗ](https://blog.tubutree.com/2021/08/27/cach-chon-nuoc-lau-san-go/), [nhà có bé](https://blog.tubutree.com/2021/08/17/chon-nuoc-lau-san-an-toan-cho-be/);
    - nước giặt: [máy giặt cửa trước](https://blog.tubutree.com/2021/06/21/nuoc-giat-cho-may-giat-cua-truoc/).

    Không viết thêm bài về nước rửa chén và nước ngâm rửa thực phẩm, dù đây là 2 món bán chạy nhất. Blog đã có nhiều bài tự viết về 2 chủ đề này, viết thêm sẽ tranh từ khoá với nhau. Số bán lấy từ Kênh Người Bán Shopee (tệp `07-shopee.md` trên nhánh `docs/tubu-2026-11-30-san-pham-12-12`), vì web chưa có số bán công khai.
  - Sau 2 đợt, blog còn khoảng 40 bài để Google lập chỉ mục, toàn là nội dung riêng. 132 bài vẫn noindex.
- Cân nhắc chuyển blog về tubutree.com (ví dụ `/cam-nang/…`), chuyển hướng 301 từ blog cũ:
  - Lợi ích: sức mạnh của bài viết dồn về một tên miền, nơi có giỏ hàng.
  - Cần: một phiên code làm trang bài viết trên web, kèm sitemap và dữ liệu cấu trúc Article.
  - Nên làm sau Tết để không đụng mùa bán.
  - Thiết kế đầy đủ (bài viết + video ngắn trên web và Mini App, dời blog ở đợt 3): `docs/superpowers/specs/2026-11-30-cam-nang-bai-viet-video-design.md`.
- Mời khách đã mua viết đánh giá. Khi có đánh giá, Google hiện sao ở kết quả tìm kiếm.
- Có địa chỉ riêng cho danh mục (ví dụ `/danh-muc/cho-be`) và link nội bộ tới trang thương hiệu (mục 3 của bao-cao.md).

## 5. Việc hằng tuần (khoảng 30 phút)

1. Thứ Hai, mở Search Console:
   - Hiệu suất: 10 trang và 10 từ khoá nhiều lượt bấm nhất. Ghi lại để so với tuần trước.
   - Lập chỉ mục trang: xem có lỗi mới không.
2. Xin quét các trang mới hoặc vừa sửa, tối đa 10 trang/ngày.
3. Đăng 2 bài blog. Kiểm mỗi bài:
   - tiêu đề dưới 65 ký tự;
   - mô tả 120–160 ký tự;
   - 1 H1;
   - có ảnh;
   - có đoạn "Mua chính hãng tại Tubu Tree".
4. Cuối tháng: đếm khách và đơn có nguồn `blog`. Mọi link mua đặt từ blog đều mang `utm_source=blog`. Web đã ghi nguồn này khi khách vào lần đầu (`lib/entry-source.ts`). Admin xem ở Growth hub. Chưa kiểm nguồn `blog` hiện đúng trên màn đó.

## 6. Cần chủ quyết

1. Bài chép từ fuwa.com.vn đã xử lý ngày 30/11: viết lại 15 bài, 132 bài đang noindex. Có viết lại thêm không? Các món bán chạy đều đã có bài riêng, nên đợt sau nên chọn theo món mới hoặc món mùa Tết.
2. Có chuyển blog về tubutree.com sau Tết không?
3. Có gộp tiếp các cụm bài trùng chủ đề khác không? Cụm "da tay" và cụm "rửa chén cho máy" đã gộp ngày 30/11.
4. Ai viết 2 bài mỗi tuần, và ai chụp ảnh sản phẩm?
