# Giao diện trước 12/12: trang chủ gọn hơn và video sản phẩm

Ngày 30/11/2026. Nhánh `claude/tubu-w68-03-giao-dien-37c3e0`, đã push. Chưa merge vào main, chưa deploy, chưa đẩy ZMP.

## Chủ đã chọn

- Trang chủ theo phương án A, "hàng lên trước".
- Dịp 12/12 chỉ dẫn khách tới mã giảm giá. Không hứa mức giảm (%).

## Đã làm

### Trang chủ (Mini App và web điện thoại, giống nhau)

- Danh mục và "Bán chạy nhất" lên ngay dưới thẻ thành viên. Khách mở app thấy hàng ngay ở màn đầu.
- Bỏ hàng chip thương hiệu dưới danh mục. Khách vẫn lọc theo thương hiệu ở tab Danh mục và trong bộ lọc.
- Lưới lối tắt 8 ô (2 hàng) thành:
  - một hàng "Đổi rác lấy quà" rộng hết màn;
  - một hàng 4 ô: Giờ vàng (khi có suất), Vườn Xanh, Mua chung, "Thêm".
  - Các lối còn lại (Định kỳ, Kho quà, Mã giảm giá, Cộng đồng, Bộ quà tặng, Kiếm tiền) nằm trong ô "Thêm".
- Thẻ Noel thấp hơn: 184px còn 160px.
- Hàng dưới thẻ Noel đổi theo ngày:
  - Tới hết 12/12: "Mùa sắm 12/12 · còn N ngày", chạm vào thì mở trang mã giảm giá.
  - 13/12 đến 25/12: lịch quà 12 ngày như cũ.
  - Từ 26/12: "Quà Tết xanh", chạm vào thì mở trang Bộ quà tặng.
- Dải tròn Story đổi chữ "Story" thành "Xem".
- Chữ trên thẻ Noel rút ngắn cho vừa một dòng ở điện thoại nhỏ.

### Video ở trang sản phẩm

- Admin dán link YouTube vào ô mới "Video YouTube" trong ngăn sửa sản phẩm. Mỗi dòng một link, tối đa 6 link. Nhận được cả link `youtu.be/…` và `youtube.com/shorts/…`.
- Web: video là một ô trong dải ảnh. Ô hiện ảnh sản phẩm kèm nút phát; khách bấm thì video mới tải và phát ngay trong trang.
- Có nút "▶ Video" trên ảnh đầu để nhảy thẳng tới video. Nút có ở cả Mini App và web.
- Mini App: chỉ phát video dạng tệp mp4 (video Pancake), không nhúng YouTube. Lý do: chính sách Zalo cấm dẫn khách ra ngoài, mà logo YouTube trong khung video mở app YouTube.
- Đồng bộ Pancake và nội dung MSS không xoá link YouTube admin đã nhập.
- Không cần đổi cấu trúc dữ liệu (không có migration). Link lưu vào cột `videos` có sẵn.
- Bản Mini App đang phát hành không nhận link YouTube: API trả link YouTube ở một trường riêng. Nhờ vậy khách dùng bản Mini cũ không thấy ô video hỏng.

## Kiểm tra

- Toàn bộ test đã chạy và xanh:
  - app-core: 6 143 test;
  - Mini App: 10 374 test;
  - web: 18 070 test;
  - API: catalog, Pancake, MSS, 3 647 test.
- Test e2e Mini App (trình duyệt thật, API giả) cho trang chủ, lối tắt, Story, quà tặng: 96/96 xanh.
- Test e2e web (`apps/e2e/scripts/web-gate.sh`, máy chủ và DB tạm) cho 10 bộ test trang chủ, nhãn hàng, quà tặng, Noel, Story, axe: 281 xanh, 0 lỗi.
  - Lần đầu axe bắt lỗi ở hàng "Đổi rác lấy quà": hai dòng chữ dính nhau nên trình đọc màn hình đọc "quàMiễn". Đã thêm khoảng trắng giữa hai dòng (web và Mini), chạy lại xanh.
- Kiểm kiểu dữ liệu (tsc) sạch ở 5 gói.
- Cỡ gói Mini App vẫn dưới trần: tệp đầu 269 090 B (trần 319 488 B), cả gói 2 310 657 B (trần 2 406 400 B). Thẻ Noel vẫn tải lười (10 039 B).
- Đạt các bước kiểm giao diện: chỉ dùng token màu, Mini và web cùng thành phần, nút đủ vùng chạm 44px.
- Một lượt review độc lập (Opus): không có lỗi chặn. Đã sửa 3 lỗi lớn và các lỗi nhỏ đáng sửa (xem "Review" bên dưới).
- Ảnh trước và sau: xem mục "Ảnh" bên dưới.

## Việc của chủ

1. Duyệt và merge nhánh, rồi deploy. Release có đổi Mini App nên phải dựng lại và đẩy ZMP: token ZMP đang hết hạn, chủ cần chạy `zmp login` trước.
2. Tạo mã giảm giá cho 12/12 trong trang quản trị. Hàng "Mùa sắm 12/12" dẫn tới trang mã giảm giá; trang đó trống thì khách thấy rỗng.
3. Thêm combo hoặc bộ quà Tết. Từ 26/12, hàng "Quà Tết xanh" dẫn tới trang Bộ quà tặng.
4. Sau khi deploy, nhập link YouTube cho từng sản phẩm. Danh sách link do phiên sản phẩm soạn ở `docs/2026-11-30-san-pham-12-12/04-video-theo-san-pham.md`, nhánh `docs/tubu-2026-11-30-san-pham-12-12`. Ví dụ cho món mới:
   - tinh dầu treo xe: `youtube.com/shorts/OxbYYw1Iem0`
   - Visante 3in1: `youtube.com/shorts/7Ae6dDSLLoc`
   - matcha: `youtube.com/shorts/b0qHjxHOcMo`
   - xịt lau đồ chơi: `youtube.com/shorts/Q6LNGrnhTWU`

## Lưu ý

- Thẻ Noel chỉ thấp đi 24px (bản xem trước ghi khoảng 112px). Muốn thấp hơn nữa thì phải bỏ hàng dưới.
- Khối combo / Giờ vàng / banner vẫn đứng dưới dải Story, không đưa lên trên. Lý do: dữ liệu khối này về muộn, đặt cao thì trang bị nhảy khi tải.
- Bỏ chip thương hiệu không ảnh hưởng SEO. Phiên SEO đã kiểm: HTML máy chủ trang chủ trên PROD vốn không có liên kết nào tới trang thương hiệu. Đề xuất bù liên kết (cột "Thương hiệu" ở chân trang) nằm ở mục 3.11 báo cáo SEO, nhánh `feat/tubu-w70-03-seo`; nhánh này không sửa chân trang.
- Phạm vi: không đổi metadata, JSON-LD hay sitemap; không sửa nội dung sản phẩm trong DB.

## Review (một lượt)

Đã sửa:

- Đồng bộ Pancake có thể xoá link YouTube khi sản phẩm vừa có video Pancake vừa có 6 link YouTube.
- Bản Mini App cũ sẽ hiện ô video hỏng khi gặp link YouTube.
- Chữ thẻ Noel bị cắt trên điện thoại nhỏ.
- Tháng 3 đến tháng 10 (nếu chủ đề Noel còn bật) hiện lịch quà khoá.
- Chỉ số "có video" gửi sai ở web và Mini.
- Video tự phát lại khi vuốt quay về ô video.
- Mất tiêu điểm bàn phím khi bấm phát.
- Nhãn đọc của nút "Video".
- Dán 7 dòng có link trùng bị từ chối bằng câu tiếng Anh.
- Thiếu test hàng mùa sắm trên web.

Chưa sửa (ghi lại để biết):

- Link YouTube nhập trên Pancake không lên Tubu. Đồng bộ giả định Pancake chỉ gửi tệp video.

## Ảnh

Thư mục `anh/`, khổ 375px:

- `truoc-trang-chu.png`, `truoc-san-pham.png`: web PROD lúc 30/11.
- `sau-trang-chu-mini.png`: Mini App nhánh này, dữ liệu giả của bộ test. Không có kệ Bán chạy và thẻ Noel vì dữ liệu giả không có. Thấy: danh mục lên đầu, không còn chip thương hiệu, hàng "Đổi rác lấy quà" và hàng 4 ô.
- `sau-san-pham-mini.png`: trang sản phẩm Mini có video, nút "▶ Video" trên ảnh đầu.

Chưa chụp ảnh web nhánh này. Web điện thoại dùng cùng bố cục với Mini, và bộ test e2e web đã xanh.
