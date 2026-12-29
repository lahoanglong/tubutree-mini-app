# Blog thuần: checklist cho blog.tubutree.com (WordPress ở ZenCloud)

Mục tiêu: `blog.tubutree.com` chỉ còn là blog. Mua hàng, giỏ, thanh toán, tài khoản đã ở `https://tubutree.com`. WordPress nằm NGOÀI repo này: mọi thao tác trên ZenCloud do **chủ hoặc người quản trị WP** làm; agent không có quyền và không gọi mạng. Mặc định mọi bước chỉ **tắt hoặc ẩn, không xoá**.

Đi cùng: luật chuyển hướng sinh sẵn `ops/blog-wp/blog-purchase-redirects.*` (W309/W309b) và `docs/launch/app-to-apex-and-pure-blog-runbook.md` mục D (D1 đo, D2 bỏ giỏ). Làm theo thứ tự: A0 → (Cách A hoặc Cách B) → luật chuyển hướng 302 → B, C, D → đổi 301.

Cột **Ai làm**: `chủ/WP` = chủ hoặc người quản trị WordPress/ZenCloud; `agent` = chạy được từ repo, không đụng ZenCloud.

## A0. Chuẩn bị (làm trước mọi thứ khác)
| Bước | Việc | Lệnh kiểm | Quay lại | Ai làm |
|---|---|---|---|---|
| A0.1 | Sao lưu cơ sở dữ liệu WordPress và thư mục `wp-content` (hosting hoặc plugin sao lưu). | Có tệp sao lưu mới hơn hôm nay, tải về mở được. | Không có gì để quay lại. | chủ/WP |
| A0.2 | Thử trên bản sao (staging) hoặc giờ thấp điểm. Chụp màn hình 5 bài Tết và 5 bài đứng đầu Search Console TRƯỚC khi đổi gì. | Có 10 ảnh "trước". | Không. | chủ/WP |
| A0.3 | Chốt loại máy chủ (Apache, nginx hay LiteSpeed) để chọn đúng tệp luật chuyển hướng. | `curl -sI https://blog.tubutree.com/ \| grep -i '^server:'` | Không. | chủ/WP |

## Cách A (ưu tiên): tắt plugin WooCommerce
Dùng nút sẵn có của WordPress, giữ nguyên dữ liệu đơn, khách, sản phẩm; bật lại là về như cũ.
| Bước | Việc | Lệnh kiểm | Quay lại | Ai làm |
|---|---|---|---|---|
| A.1 | WP admin → Plugins → WooCommerce → **Deactivate** (không bấm Delete). | `curl -s https://blog.tubutree.com/ \| grep -ci woocommerce` ra 0 hoặc chỉ còn trong tài sản tĩnh. | Plugins → Activate lại (tức thì, dữ liệu còn nguyên). | chủ/WP |
| A.2 | Mở 5 bài Tết và 5 bài top: tìm mã thô `[products]`, `[add_to_cart]`, `[woocommerce_...]` hiện ra chữ. | Mắt: không còn mã thô trong ảnh "sau". | Hiện mã thô: bật lại plugin rồi dùng Cách B thay vì Cách A. | chủ/WP |
| A.3 | Cài luật chuyển hướng (mặc định 302) theo `docs/launch/app-to-apex-and-pure-blog-runbook.md` D2. | `curl -sI https://blog.tubutree.com/gio-hang/` ra 302 tới `https://tubutree.com/gio-hang`. | Xoá khối luật, graceful/reload. | chủ/WP |

## Cách B (dự phòng): mu-plugin `tubu-pure-blog.php`
Chỉ khi tắt Woo làm vỡ giao diện hoặc bài. Plugin WooCommerce vẫn chạy nhưng không mua được gì, các trang mua hàng chuyển sang web mới.
| Bước | Việc | Lệnh kiểm | Quay lại | Ai làm |
|---|---|---|---|---|
| B.1 | Chép `ops/blog-wp/tubu-pure-blog.php` vào `wp-content/mu-plugins/` (tạo thư mục nếu chưa có). CHƯA đặt hằng thì tệp không đăng ký hook nào. | WP admin → Plugins → "Must-Use" có "Tubu Pure Blog"; blog vẫn chạy như cũ. | Xoá tệp. | chủ/WP |
| B.2 | Thêm `define('TUBU_PURE_BLOG', true);` vào `wp-config.php`, TRÊN dòng `That's all, stop editing`. | `curl -sI https://blog.tubutree.com/` ra 302 tới `/blog/` (chưa bật thì ra 200). `/cart/` không dùng để kiểm: máy chủ đã chuyển hướng sẵn. Trang đăng ký khách đóng. | Xoá dòng `define` (hoặc đặt `false`) rồi Purge All ở B.4. Nếu đã bấm Đăng/Lưu trong WP admin lúc đang bật thì xem lại Settings → General. | chủ/WP |
| B.3 | Kiểm `xmlrpc.php` đã bị tắt. | `curl -s -o /dev/null -w '%{http_code}' -d '' https://blog.tubutree.com/xmlrpc.php` không ra `200` kèm XML-RPC. | Như B.2. | chủ/WP |
| B.4 | WP admin → LiteSpeed Cache → **Purge All**. Không xoá bộ nhớ đệm thì khách vẫn thấy trang cũ còn giỏ. | `curl -s https://blog.tubutree.com/blog/ \| grep -c 'header-cart-link'` ra 0; `curl -sI https://blog.tubutree.com/` ra 302 tới `/blog/`. | Tắt ở B.2 rồi Purge All lần nữa. | chủ/WP |
| B.5 | Mở `/blog/`, một bài và `/qua-trinh-san-xuat-fuwa3e/` trên điện thoại và máy tính: đầu trang không còn "Giỏ hàng" và "Đăng nhập / Đăng ký", menu không còn "Sản phẩm". Còn sót thì gỡ tay: Appearance → Customize → Header (bỏ Cart, Account) và Appearance → Menus. | Mắt, ảnh "sau". | Thêm lại trong Customize, Menus. | chủ/WP |
| B.6 | Thanh trên cùng còn chữ "Giảm 15% cho đơn hàng từ 1.5tr (Khi mua tại website)": xoá ở Appearance → Customize → Header → Top Bar (chép lại nguyên văn trước khi xoá). Trước mọi lần sửa Header bằng tay, đặt `TUBU_PURE_BLOG` về `false`, sửa xong bật lại. Gõ "fuwa" vào ô tìm kiếm: phải ở lại blog và ra bài viết. | Mắt. | Dán lại chữ đã chép. | chủ/WP |

Cách B gỡ giỏ, tài khoản, giá, nút mua, kệ hàng, widget WooCommerce, mục menu mua hàng và chuyển trang chủ (kệ hàng) về `/blog/`. Đã kiểm bằng PHP thật với hàm WordPress giả: `node --test scripts/ops/tubu-pure-blog.test.mjs`. CHƯA chạy trên WordPress và giao diện Flatsome thật: tên phần tử đầu trang của Flatsome chưa đối chiếu với máy chủ, B.5 là bước xác nhận.

## B. Rank Math
| Bước | Việc | Lệnh kiểm | Quay lại | Ai làm |
|---|---|---|---|---|
| B1 | Titles & Meta → **Products** và **Product categories/tags**: đặt `noindex`; Sitemap Settings: bỏ Products khỏi sitemap. | Mở `https://blog.tubutree.com/sitemap_index.xml`: không còn `product-sitemap`. | Bật lại chỉ mục trong Rank Math. | chủ/WP |
| B2 | General Settings → Knowledge Graph / Local SEO: logo và tên tổ chức là **Tubu Tree** (hiện vẫn là logo Fuwa3e, xem `docs/2026-11-30-seo/chien-luoc.md`). | Công cụ Rich Results Test của Google đọc đúng tên tổ chức. | Đặt lại giá trị cũ. | chủ/WP |
| B3 | Breadcrumbs và liên kết nội bộ: link từ bài tới sản phẩm đã trỏ `https://tubutree.com/san-pham/...` (30/11); kiểm thêm link `blog.tubutree.com/product/...` còn sót. | `node scripts/ops/blog-product-links-report.mjs` (W329) hoặc tìm `/product/` trong nguồn bài. | Không (chỉ sửa link). | agent (báo cáo) + chủ/WP (sửa) |

## C. Canonical 5 bài Tết trùng với Cẩm nang
5 bài đã chuyển sang `https://tubutree.com/cam-nang/<slug>` (script `apps/api/scripts/import-blog-articles.ts`), bài gốc vẫn ở blog nên trùng nội dung. Mặc định: **bản Cẩm nang là bản chính**.

Cách chính: luật chuyển hướng 301 theo [README-chuyen-bai.md](README-chuyen-bai.md). Cài luật rồi thì bỏ qua bảng dưới: Google không còn đọc trang blog của 5 bài này. Chưa cài được thì đặt canonical như sau.

| Bước | Việc | Lệnh kiểm | Quay lại | Ai làm |
|---|---|---|---|---|
| C.1 | Với từng bài, Rank Math → Advanced → **Canonical URL** = địa chỉ Cẩm nang tương ứng: `cach-lau-ban-tho-ngay-tet` (ID 10145), `don-nha-don-tet-lich-don-tung-phong` (10146), `giat-chan-man-cuoi-nam` (10147), `qua-tet-cho-bo-me` (10148), `qua-tet-ca-phe` (10149). Đích: `https://tubutree.com/cam-nang/<slug>`. | `curl -s https://blog.tubutree.com/<slug>/ \| grep -io '<link rel="canonical"[^>]*>'` ra địa chỉ Cẩm nang; trang Cẩm nang đã có bài thật (không nháp). | Xoá ô Canonical (về tự trỏ). | chủ/WP |
| C.2 | Chỉ đặt canonical khi bài Cẩm nang tương ứng đã đăng (không ở nháp), nếu không canonical trỏ vào trang trống. | `curl -sI https://tubutree.com/cam-nang/<slug>` ra 200. | Như C.1. | chủ/WP |

## D. Bản quyền: 132 bài chép từ fuwa.com.vn
Ngày 30/11 đã so 172 bài blog với fuwa.com.vn: 15 bài đã viết lại (bỏ noindex), **132 bài còn noindex** nhưng vẫn công khai (`docs/2026-11-30-seo/chien-luoc.md`). Mặc định (chủ chưa xác nhận có giấy phép đăng lại): chuyển về **Bản nháp** (ẩn, giữ dữ liệu, đảo ngược được) tới khi viết lại. Nếu chủ có giấy phép của Fuwa thì bỏ mục này.
| Bước | Việc | Lệnh kiểm | Quay lại | Ai làm |
|---|---|---|---|---|
| D.1 | Xuất danh sách ID bài noindex ra tệp (WP-CLI trên ZenCloud): `wp post list --post_type=post --post_status=publish --meta_key=rank_math_robots --meta_compare=LIKE --meta_value=noindex --field=ID > /tmp/fuwa-ids.txt`. | `wc -l < /tmp/fuwa-ids.txt` ra **132**. Khác 132 thì DỪNG, không làm tiếp, báo lại. Không có WP-CLI: lọc Posts theo thẻ/meta trong Rank Math rồi chọn tay. | Không (chỉ đọc). Giữ tệp ID để quay lại. | chủ/WP |
| D.2 | Chuyển nháp: `wp post update $(cat /tmp/fuwa-ids.txt) --post_status=draft`. Các bài đã viết lại (đã bỏ noindex) không nằm trong danh sách nên không bị đụng. | Đếm bài `publish` giảm đúng 132; 5 bài Tết và 15 bài viết lại vẫn `publish`; Search Console sẽ báo các URL này 404 dần. | `wp post update $(cat /tmp/fuwa-ids.txt) --post_status=publish` (cần giữ tệp ID ở D.1). | chủ/WP |
| D.3 | Bài nháp không còn trong sitemap Rank Math; không thêm chuyển hướng cho các URL này (nội dung chưa có chỗ thay). | `curl -s https://blog.tubutree.com/post-sitemap.xml \| grep -c '<loc>'` giảm tương ứng. | Như D.2. | chủ/WP |

## E. Dữ liệu cá nhân (Nghị định 13/2023/NĐ-CP) và tài khoản
WooCommerce ở ZenCloud còn đơn hàng, tài khoản, SĐT, email khách. Tắt giỏ KHÔNG xoá dữ liệu.
| Bước | Việc | Lệnh kiểm | Quay lại | Ai làm |
|---|---|---|---|---|
| E.1 | **Tắt đăng ký tài khoản khách**: Settings → General → bỏ "Anyone can register"; WooCommerce → Settings → Accounts: bỏ đăng ký ở My Account và lúc thanh toán (Cách B đã làm sẵn bằng hằng). | `curl -s -o /dev/null -w '%{http_code}' 'https://blog.tubutree.com/wp-login.php?action=register'` không ra form đăng ký. | Bật lại các ô. | chủ/WP |
| E.2 | Không xoá, không nhập sang Tubu; ghi lại **ai được vào** WP admin/hosting và **giữ bao lâu** (chủ quyết thời hạn). | Có danh sách người được truy cập, đã đổi mật khẩu người đã nghỉ. | Không. | chủ |
| E.3 | Form bình luận có thông báo xử lý dữ liệu (Cách B thêm chữ mặc định; Cách A: thêm trong Settings → Discussion hoặc giao diện). Chủ xác nhận chữ với pháp lý. | Mở một bài: dưới ô bình luận có câu thông báo. | Gỡ câu. | chủ/WP |
| E.3b | `wp-login.php` và `xmlrpc.php` là bề mặt tấn công: bật giới hạn đăng nhập hoặc 2 bước; tắt XML-RPC (Cách B đã làm). | Đăng nhập sai nhiều lần bị khoá. | Gỡ plugin bảo mật. | chủ/WP |

## F. Hồ sơ Bộ Công Thương
Hồ sơ 15/11 khai blog **không có chức năng đặt hàng** và mọi đường mua hàng cũ ở blog chuyển về `tubutree.com`. Chỉ đúng sau khi xong Cách A hoặc B cộng luật chuyển hướng.
| Bước | Việc | Lệnh kiểm | Quay lại | Ai làm |
|---|---|---|---|---|
| F.1 | Lưu bằng chứng: đầu ra `node scripts/ops/check-cutover-redirects.mjs --blog proxy` (hoặc `smoke-blog-redirects.sh`) vào `docs/launch/`. | Có tệp kết quả kèm ngày. | Không. | agent + chủ/WP |
| F.2 | Chủ xác nhận hồ sơ đã nộp với tên miền nào (app.* hay tubutree.com); cập nhật hồ sơ nếu cần. | Chủ trả lời. | Không. | chủ |

## G. Đổi 302 sang 301
Chỉ khi D1 (runbook) báo danh sách URL sạch và `curl -sI https://blog.tubutree.com/gio-hang/` có `Cache-Control: public, max-age=3600`. Sinh bản 301 bằng `node scripts/ops/build-blog-pure-redirects.mjs --status 301`, cài đè, KHÔNG commit đè bản 302 trong repo. Quay lại: xem D2 trong runbook.
| Bước | Việc | Lệnh kiểm | Quay lại | Ai làm |
|---|---|---|---|---|
| G.1 | Cài bản 301 theo D2. | `curl -sI https://blog.tubutree.com/gio-hang/` ra 301. | Cài lại bản 302 (trình duyệt giữ tối đa 1 giờ; chỉ mục Google khó đảo). | chủ/WP |
