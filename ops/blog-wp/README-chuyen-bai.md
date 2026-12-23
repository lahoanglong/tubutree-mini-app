# Chuyển bài blog sang Cẩm nang: cài, kiểm, gỡ

Mục tiêu: mỗi bài chỉ còn một địa chỉ trên Google. Khách mở bài cũ ở `blog.tubutree.com` được đưa thẳng tới `https://tubutree.com/cam-nang/<slug>`.

Đang có 5 bài: `cach-lau-ban-tho-ngay-tet`, `don-nha-don-tet-lich-don-tung-phong`, `giat-chan-man-cuoi-nam`, `qua-tet-ca-phe`, `qua-tet-cho-bo-me`.

**CHƯA CÀI GÌ.** Mọi bước trên máy chủ do chủ hoặc người quản trị WordPress làm. Bài gốc trên blog giữ nguyên, không xoá, không sửa.

## Thứ tự
1. Đưa bản web mới lên `tubutree.com`.
2. Sửa cấu hình Apache của `tubutree.com` (mục B).
3. Dán luật vào blog (mục A): thử 302, đúng rồi đổi 301.

Làm sai thứ tự không gây vòng lặp. Chưa làm bước 1 hoặc 2 thì địa chỉ cũ `tubutree.com/2026/11/30/<slug>/` chỉ đi thêm một chặng qua blog.

## A. Cài trên blog (ZenCloud)

### A1. Kiểm trước
Cả 5 dòng phải ra `200`. Có dòng khác `200` thì dừng: luật sẽ đưa khách vào trang trống.

```bash
for s in cach-lau-ban-tho-ngay-tet don-nha-don-tet-lich-don-tung-phong giat-chan-man-cuoi-nam qua-tet-ca-phe qua-tet-cho-bo-me; do
  curl -s -o /dev/null -w "%{http_code} $s\n" https://tubutree.com/cam-nang/$s
done
```

### A2. Sao lưu
Trong trình quản lý tệp của hosting, mở thư mục gốc của blog. Tải tệp `.htaccess` về máy, rồi chép thêm một bản tên `.htaccess.truoc-cam-nang`.

### A3. Dán luật thử (302)
1. Lấy khối 302: `node scripts/ops/build-blog-article-redirects.mjs --status 302`. Lệnh này chỉ in ra màn hình, không sửa tệp nào.
2. Chép từ dòng `# BEGIN TUBU CAM NANG` tới dòng `# END TUBU CAM NANG`.
3. Dán vào **đầu** `.htaccess`, trên `# BEGIN LSCACHE` và `# BEGIN WordPress`. Dán dưới khối WordPress thì luật không chạy.
4. Lưu. Vào WP admin, LiteSpeed Cache, chọn **Purge All**.

Máy chủ dùng cấu hình nginx thì dán `blog-article-redirects.nginx.conf` vào khối `server { }` của blog, trên mọi `location ~` khác, rồi chạy `nginx -t` và reload. Các khối này có `add_header` riêng nên không thừa kế header khai ở cấp trên (ví dụ HSTS); cần thì chép thêm vào.

Blog hiện chạy LiteSpeed sau nginx và có đọc `.htaccess`, nên dùng bản `.htaccess`.

### A4. Kiểm
```bash
B=https://blog.tubutree.com
for s in cach-lau-ban-tho-ngay-tet don-nha-don-tet-lich-don-tung-phong giat-chan-man-cuoi-nam qua-tet-ca-phe qua-tet-cho-bo-me; do
  curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" "$B/2026/11/30/$s/?utm_source=thu"
done
curl -s -o /dev/null -w "%{http_code} trang chủ blog\n" $B/
curl -s -o /dev/null -w "%{http_code} bài khác\n" $B/2026/04/16/nuoc-rua-chen-an-toan-cho-da-tay/
curl -sI $B/2026/11/30/qua-tet-ca-phe/ | grep -i '^cache-control'
```

Đúng khi:
- 5 dòng đầu ra `302` (sau này là `301`), tới đúng `https://tubutree.com/cam-nang/<slug>?utm_source=thu`.
- Trang chủ blog và bài khác vẫn `200`.
- Dòng cuối có `max-age=3600`.

Trang blog lỗi 500 thì gỡ ngay theo A6.

### A5. Đổi sang 301
Sau 1 tới 2 ngày không có lỗi, thay khối 302 bằng khối trong `blog-article-redirects.htaccess`. Purge All rồi kiểm lại như A4.

**Lưu ý trước khi đổi:** ngày 23/12, luật mua hàng đang chạy trên blog trả 301 nhưng không có `Cache-Control`, có thể vì máy chủ bỏ qua dòng `Header`. Nếu A4 cũng không thấy `max-age=3600`, trình duyệt của khách có thể nhớ 301 rất lâu, gỡ luật cũng không quên ngay. Chỉ đổi sang 301 khi chắc chắn bài ở lại Cẩm nang. Google cũng coi 301 là dời hẳn, khó đảo lại.

Sau khi đổi: trong Search Console, mở từng địa chỉ Cẩm nang và chọn **Yêu cầu lập chỉ mục**.

### A6. Gỡ
1. Xoá từ `# BEGIN TUBU CAM NANG` tới `# END TUBU CAM NANG` trong `.htaccess`. Nếu blog lỗi thì chép bản `.htaccess.truoc-cam-nang` về.
2. Purge All.
3. Mở `https://blog.tubutree.com/2026/11/30/qua-tet-ca-phe/` ở cửa sổ ẩn danh: phải ra bài cũ, mã `200`.

## B. Cấu hình Apache của tubutree.com (VPS Vietnix)
Bản cũ có một luật đẩy mọi địa chỉ `/năm/tháng/ngày/...` sang blog trước khi web kịp xử lý. Bản mới bỏ luật đó. Chỉ làm sau khi bản web mới đã chạy.

Chạy trên VPS bằng root, trong thư mục repo:

```bash
V=/www/server/panel/vhost/apache/tubutree.com.conf; AP=/www/server/apache/bin/apachectl; TS=$(date +%Y%m%d-%H%M%S)
diff $V ops/vietnix-vhost-apex.conf.cutover
```

`diff` chỉ được khác ở luật ngày tháng và chú thích quanh nó. Có khác biệt nào nữa thì dừng và báo lại. Đúng thì chạy tiếp:

```bash
cp -a $V /root/tubutree.com.conf.bak.$TS
cp ops/vietnix-vhost-apex.conf.cutover $V
if $AP configtest; then $AP -k graceful; else cp -a /root/tubutree.com.conf.bak.$TS $V; $AP configtest; fi
```

Apache này dùng chung với Chợ Deli: chỉ `graceful`, không `restart`.

Kiểm:

```bash
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://tubutree.com/2026/11/30/qua-tet-ca-phe/
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://tubutree.com/2026/04/16/nuoc-rua-chen-an-toan-cho-da-tay/
```

Dòng đầu phải tới thẳng `/cam-nang/qua-tet-ca-phe`. Dòng sau vẫn tới `blog.tubutree.com`.

Gỡ: chép `/root/tubutree.com.conf.bak.<giờ>` về chỗ cũ, `configtest`, rồi `graceful`.

## C. Chuyển thêm bài
1. Kiểm kê, chỉ đọc: `pnpm --filter @tubutree/api blog:inventory`.
2. Xem thử: `pnpm --filter @tubutree/api blog:import-articles -- --posts=<slug>,<địa chỉ blog>`. Có thể dùng `--file=<đường dẫn đầy đủ>`, mỗi dòng một bài.
3. Ghi: thêm `--apply --confirm-db=<DB đích script in ra>`. Bài luôn vào dạng **nháp**. Bài đang đăng không bị ghi đè.
4. Admin sửa các câu bị chặn, thêm ảnh đại diện nếu thiếu, rồi đăng.
5. **Chỉ khi bài đã đăng**: thêm một dòng vào `apps/web/src/lib/blog-migrated-posts.json`, dạng `"/năm/tháng/ngày/slug-cũ": "slug-cẩm-nang"`.
6. Sinh lại luật: `node scripts/ops/build-blog-article-redirects.mjs`. Đưa web lên trước, rồi làm lại mục A.

Ảnh trong bài vẫn nằm ở `blog.tubutree.com/wp-content/uploads/`. Không xoá thư mục này và không tắt blog khi chưa chép ảnh đi.
