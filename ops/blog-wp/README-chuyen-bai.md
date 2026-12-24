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

### A2. Chọn loại máy chủ, sao lưu
Đo từ ngoài ngày 23/12: blog trả lời bằng `nginx/1.24.0 (Ubuntu)`, kể cả tệp tĩnh, trang lỗi và luật `/gio-hang/`. Khả năng cao máy chủ **không đọc `.htaccess`**. Hỏi quản trị ZenCloud: "Blog chạy nginx thuần, hay có LiteSpeed/Apache đọc `.htaccess`?"

- nginx thuần: làm **Cách 1**.
- Có đọc `.htaccess`: làm **Cách 2**.

Chép một bản của tệp sắp sửa ra ngoài thư mục web trước khi đổi.

### A3. Dán luật thử (302)

**Cách 1: nginx** (quản trị máy chủ làm)
1. Lấy khối thử: `node scripts/ops/build-blog-article-redirects.mjs --status 302 --format nginx`. Lệnh chỉ in ra màn hình, không sửa tệp nào.
2. Dán từ `# BEGIN TUBU CAM NANG` tới `# END TUBU CAM NANG` vào khối `server { }` cổng 443 của blog, trên mọi `location ~` khác.
3. Chạy `nginx -t`. Báo `test is successful` thì `systemctl reload nginx`. Có lỗi thì chép tệp cũ về, không reload.

Các khối này có `add_header` riêng nên không thừa kế header khai ở cấp trên (ví dụ HSTS). Cần thì chép thêm vào từng khối.

**Cách 2: `.htaccess`**
1. Lấy khối thử: `node scripts/ops/build-blog-article-redirects.mjs --status 302`.
2. Dán từ `# BEGIN TUBU CAM NANG` tới `# END TUBU CAM NANG` vào **đầu** `.htaccess`, trên `# BEGIN LSCACHE` và `# BEGIN WordPress`. Dán dưới khối WordPress thì luật không chạy.
3. Vào WP admin, LiteSpeed Cache, chọn **Purge All**.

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

Làm Cách 2 mà 5 dòng đầu vẫn ra `200`: máy chủ không đọc `.htaccess`. Xoá khối vừa dán rồi làm Cách 1.

Trang blog lỗi 500 thì gỡ ngay theo A6.

### A5. Đổi sang 301
Sau 1 tới 2 ngày không có lỗi, thay khối 302 bằng khối trong `blog-article-redirects.nginx.conf` (Cách 1) hoặc `blog-article-redirects.htaccess` (Cách 2). Làm lại bước 3 của A3 rồi kiểm như A4.

**Lưu ý trước khi đổi:** A4 phải thấy `max-age=3600`. Không thấy thì trình duyệt của khách có thể nhớ 301 rất lâu, gỡ luật cũng không quên ngay. Chỉ đổi sang 301 khi chắc chắn bài ở lại Cẩm nang. Google cũng coi 301 là dời hẳn, khó đảo lại.

Sau khi đổi: trong Search Console, mở từng địa chỉ Cẩm nang và chọn **Yêu cầu lập chỉ mục**.

### A6. Gỡ
1. Xoá từ `# BEGIN TUBU CAM NANG` tới `# END TUBU CAM NANG`. Blog lỗi thì chép tệp đã sao lưu về.
2. Cách 1: `nginx -t` rồi `systemctl reload nginx`. Cách 2: chọn Purge All.
3. Mở `https://blog.tubutree.com/2026/11/30/qua-tet-ca-phe/` ở cửa sổ ẩn danh: phải ra bài cũ, mã `200`.

**Chỉ bỏ một bài khỏi Cẩm nang** thì không xoá cả khối. Làm các bước sau **trước khi** gỡ bài đó xuống:
1. Xoá dòng của bài trong `apps/web/src/lib/blog-migrated-posts.json`.
2. Chạy `node scripts/ops/build-blog-article-redirects.mjs`.
3. Đưa web lên. Bỏ qua bước này thì `tubutree.com/2026/11/30/<slug>/` dẫn vào trang 404.
4. Trên blog, thay khối cũ bằng khối vừa sinh, để các bài còn lại vẫn chuyển hướng.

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
   Trên máy chủ thật, chạy trong container: `docker exec -w /app/apps/api tubutree-api-1 node_modules/.bin/tsx scripts/import-blog-articles.ts --posts=<slug>`. Ở đây dùng `--posts`, vì `--file` phải là tệp nằm trong container.
4. Admin sửa các câu bị chặn, thêm ảnh đại diện nếu thiếu, rồi đăng.
5. **Chỉ khi bài đã đăng**: thêm một dòng vào `apps/web/src/lib/blog-migrated-posts.json`, dạng `"/năm/tháng/ngày/slug-cũ": "slug-cẩm-nang"`.
6. Sinh lại luật: `node scripts/ops/build-blog-article-redirects.mjs`. Đưa web lên trước, rồi làm lại mục A.

Ảnh trong bài vẫn nằm ở `blog.tubutree.com/wp-content/uploads/`. Không xoá thư mục này và không tắt blog khi chưa chép ảnh đi.
