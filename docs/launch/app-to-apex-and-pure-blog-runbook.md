# Runbook: chuyển app.tubutree.com sang tubutree.com (301) và blog thuần

Trạng thái gốc (đo 28/11, xem `docs/ai/apex-host-and-bulk-qr-print.md`): apex `tubutree.com` ĐÃ là web mới; `app.tubutree.com` chỉ là bí danh cùng bản dựng, gắn noindex. `blog.tubutree.com` chạy WordPress ở ZenCloud (ngoài repo). Runbook này KHÔNG cutover apex (việc đó đã xong); chỉ còn: kiểm điều kiện, bật 301 `app.*`, làm blog thuần.

Cờ `LEGACY_APP_HOST_REDIRECT` và dòng compose truyền nó vào container web nằm ở nhánh `feat/tubu-w303-app-host-301` (W303): phải được merge và web dựng lại MỘT LẦN (build thường, có mã mới) trước khi cờ có tác dụng; sau đó bật/tắt chỉ cần restart. Chưa merge W303 thì mục B và mục `app-http` ở C chưa áp dụng được.

Mặc định: cờ 301 **TẮT**. Bật là việc của chủ, sau khi xong mục A. Mỗi bước có **Lệnh kiểm**, **Quay lại**, **Ai làm**. Mọi lệnh chạy trong `/opt/tubutree` trên VPS (`docker-compose.vietnix.yml`, xem `docs/launch/deploy-rollback-runbook.md`).

Có hai cách làm 301, chọn MỘT, không cài cả hai (mỗi yêu cầu sẽ bị chuyển hai lần):
- **Cờ trong web** (khuyến nghị): biến `LEGACY_APP_HOST_REDIRECT`, đọc lúc chạy trong `apps/web/src/middleware.ts` (hàm `legacyAppRedirectTarget` ở `apps/web/src/lib/tenant-subdomain.ts`). Giữ `?ref=`, utm, card, code; miễn `/opengraph-image*`, `/dang-nhap/callback`, `/dang-nhap/google`.
- **Vhost Apache dự phòng**: `ops/vietnix-vhost-app.conf.redirect` (không động `ops/vietnix-vhost-app.conf.phase2`). Chỉ dùng khi web không chạy được cờ.

## A. Điều kiện phải đạt TRƯỚC khi bật

### A1. CORS_ORIGINS của API có tubutree.com
- Vì sao: sau 301, khách đăng nhập ở apex; API chỉ nhận cookie khi Origin nằm trong danh sách (`apps/api/src/common/cors.ts`). Thiếu thì 403 khi đăng nhập/làm mới phiên.
- **Lệnh kiểm**: `docker inspect tubutree-api-1 --format '{{range .Config.Env}}{{println .}}{{end}}' | grep '^CORS_ORIGINS='` phải chứa `https://tubutree.com`; hoặc `bash ops/pre-cutover-check.sh` dòng `cors-origins` READY.
- **Quay lại**: bỏ origin vừa thêm khỏi `.env`, `docker compose -f docker-compose.vietnix.yml up -d --no-deps api`.
- **Ai làm**: chủ (sửa `.env` trên VPS); agent chỉ đọc.

### A2. AUTH_COOKIE_DOMAIN phủ cả hai host
- Vì sao: cookie phiên phải dùng được ở apex lẫn subdomain. Giá trị mong đợi `.tubutree.com` (xem `apps/api/src/modules/auth/refresh-cookie.ts`, `apps/api/src/config/go-live/env-checks.ts`).
- **Lệnh kiểm**: `docker inspect tubutree-api-1 --format '{{range .Config.Env}}{{println .}}{{end}}' | grep '^AUTH_COOKIE_DOMAIN='` ra `.tubutree.com`; hoặc `pnpm run go-live:check` (mục `env.cookie_domain`).
- **Quay lại**: đặt lại giá trị cũ trong `.env`, `up -d --no-deps api`. Khách đang đăng nhập phải đăng nhập lại.
- **Ai làm**: chủ.

### A3. redirect_uri Zalo (và Google nếu dùng) có tubutree.com
- Vì sao: web dựng `redirect_uri = <origin>/dang-nhap/callback` (`apps/web/src/lib/auth-context.tsx:203`). Callback trên `app.*` được MIỄN 301 để đăng nhập bắt đầu ở `app.*` kết thúc ở `app.*` (state PKCE nằm sessionStorage theo origin); nhưng đăng nhập mới ở apex cần `https://tubutree.com/dang-nhap/callback` đã đăng ký ở Zalo.
- **Lệnh kiểm**: mở trang cấu hình ứng dụng Zalo, xác nhận cả `https://app.tubutree.com/dang-nhap/callback` và `https://tubutree.com/dang-nhap/callback` có trong danh sách. Thử đăng nhập Zalo thật ở apex trên điện thoại.
- **Quay lại**: không cần (chỉ thêm, không bỏ). Giữ cả hai tới khi hết `app.*`.
- **Ai làm**: chủ (tài khoản Zalo; agent không có quyền).

### A4. Hồ sơ Bộ Công Thương khai đúng tên miền
- Vì sao: hồ sơ 15/11 (`docs/launch/bo-cong-thuong-submission-pack-2026-11-15.md`) có thể khai `app.tubutree.com`; 301 làm tên miền đó không còn là website bán hàng.
- **Lệnh kiểm**: chủ mở hồ sơ đã nộp, đối chiếu tên miền khai. Nếu là `app.*`: nộp bổ sung sang `tubutree.com` trước hoặc cùng lúc bật.
- **Quay lại**: tắt cờ (mục B) rồi `app.*` phục vụ lại như cũ.
- **Ai làm**: chủ tự nộp (agent không nộp).

### A5. Giữ `app.*` khoảng 12 tháng
- Vì sao: link cũ đã in/chia sẻ (QR, tin Zalo, Mini App dựng link từ host này) vẫn phải chạy.
- **Lệnh kiểm**: `dig +short app.tubutree.com` vẫn ra IP VPS; `bash ops/check-edge.sh` không báo DNS/chứng chỉ `app.*` sắp hết. Chứng chỉ `app.*` phải còn gia hạn (cert-app trong `bash ops/pre-cutover-check.sh`).
- **Quay lại**: không có gì để quay.
- **Ai làm**: chủ (không xoá DNS/vhost/cert của `app.*`).

### A6. Điều kiện tiên quyết W324 (ref hoa hồng CTV qua đổi host)
- Vì sao: `localStorage`/`sessionStorage` theo origin. Khách mở `app.*/?ref=A` hôm trước rồi quay lại bằng link không có `?ref` thì sau 301 mất ref chờ, CTV mất hoa hồng. Giỏ khách và cờ phiên cũng mất khi sang origin mới.
- Sửa nằm ở W324 (cookie `Domain=.tubutree.com` cùng hạn, apex đọc dự phòng khi localStorage trống, sau cờ riêng, mặc định TẮT). Nhánh W324 dựng TỪ `feat/tubu-w303-app-host-301`, nên phải merge W303 trước W324.
- **Lệnh kiểm**: `git log origin/main --oneline --grep 'tubu-w303'` và `--grep 'tubu-w324'` đều ra commit trước khi bật cờ 301; test vitest của W324 xanh. Chưa có W324 mà vẫn muốn bật: chấp nhận mất ref chờ của khách đã mở link `app.*` trước đó (chủ quyết).
- **Quay lại**: tắt cờ W324 (cờ riêng, restart web).
- **Ai làm**: agent (merge/test) + chủ (quyết bật).

## B. Bật và tắt cờ 301

Cờ là biến LÚC CHẠY, không build lại. Container web không có `env_file`; biến vào container qua dòng `LEGACY_APP_HOST_REDIRECT: ${LEGACY_APP_HOST_REDIRECT:-}` trong `environment:` của `docker-compose.vietnix.yml` (và `docker-compose.prod.yml`), lấy giá trị từ `/opt/tubutree/.env`. Thiếu dòng đó trong compose thì đặt biến cũng vô tác dụng.

### B1. Bật
1. Sửa `/opt/tubutree/.env`: thêm `LEGACY_APP_HOST_REDIRECT=1`.
2. `docker compose -f docker-compose.vietnix.yml up -d --no-deps web` (khởi động lại web; không build, không đụng api/postgres/redis). Cờ KHÔNG tự nạp lại khi web đang chạy.
- **Lệnh kiểm**:
  - `docker inspect tubutree-web-1 --format '{{range .Config.Env}}{{println .}}{{end}}' | grep '^LEGACY_APP_HOST_REDIRECT='` ra `=1`.
  - `curl -sI 'https://app.tubutree.com/san-pham/x?ref=A&utm_source=t'` ra `301` và `location: https://tubutree.com/san-pham/x?ref=A&utm_source=t`, kèm `cache-control: public, max-age=300`.
  - `curl -sI https://app.tubutree.com/opengraph-image.png` KHÔNG ra 301.
  - `curl -sI https://tubutree.com/` và một gian hàng CTV `https://<ctv>.tubutree.com/` không đổi.
  - `bash ops/check-edge.sh`; `bash ops/pre-cutover-check.sh` dòng `app-http` READY (xem mục C).
- **Quay lại**: B2.
- **Ai làm**: chủ (đặt biến + restart); agent chỉ chạy lệnh kiểm có quyền đọc.

### B2. Tắt (quay lại)
1. Xoá dòng `LEGACY_APP_HOST_REDIRECT` (hoặc đặt `0`/`off`) trong `/opt/tubutree/.env`.
2. `docker compose -f docker-compose.vietnix.yml up -d --no-deps web`.
- **Lệnh kiểm**: `curl -sI https://app.tubutree.com/` ra `200` và `x-robots-tag: noindex, nofollow`.
- Lưu ý: trình duyệt/CDN giữ 301 tới 5 phút (`max-age=300`); trình duyệt đã nhận 301 vẫn tới apex trong khoảng đó.
- **Ai làm**: chủ.

### B3. Vhost Apache dự phòng (chỉ khi KHÔNG dùng cờ)
- Cài `ops/vietnix-vhost-app.conf.redirect` thay phase2 theo mục cập nhật vhost trong `docs/launch/deploy-rollback-runbook.md` (sao lưu `.bak`, configtest, graceful; Apache dùng chung với ChoDeli/WordPress nên configtest lỗi là chép `.bak` về ngay).
- **Lệnh kiểm**: như B1 (301, giữ query, miễn `/opengraph-image*`, `/dang-nhap/callback`, `/dang-nhap/google`, acme-challenge).
- **Quay lại**: chép lại `.bak` của phase2 và graceful.
- **Ai làm**: chủ.

## C. Báo đỏ giả sau khi bật (đã xử lý một phần)

- `ops/pre-cutover-check.sh` dòng `app-http`: trước đây cần đúng `200`. Nay chấp nhận thêm `301`/`308` có `Location` bắt đầu `https://tubutree.com/` (CANON_HOST); chuyển hướng tới chỗ khác (hoặc không có Location, hoặc 302) vẫn là ACTION_NEEDED. Có ca kiểm trong `ops/test-pre-cutover-check.sh` (mục 7a).
- `docs/2026-10-28-review/tools/deploy/dep3-check.sh` (bước 11 smoke): in `web / 301` và `web /san-pham 301` khi cờ bật; đây là kết quả đúng chứ không phải lỗi, nhưng khi đó nó không còn thử bản dựng thật ở `app.*`. KHÔNG sửa script (đó là tài liệu lịch sử của một lần deploy); khi cờ đang bật, đọc hai dòng này là "301 sang tubutree.com" và tự thử `curl -s -o /dev/null -w '%{http_code}\n' https://tubutree.com/` (phải 200).
- `ops/check-edge.sh` kiểm `app.*`: cần đọc dòng HTTP của `app.*` như trên khi cờ bật.

## D. Blog thuần (blog.tubutree.com, ZenCloud, ngoài repo)

Mọi thao tác trên ZenCloud do chủ hoặc người quản trị làm; agent không có quyền và không gọi mạng ghi.

### D1. Đo hiện trạng (chỉ đọc)
- **Lệnh kiểm**: `node scripts/ops/wp-public-export.mjs` (GET sitemap + REST, không ghi WordPress; xem đầu tệp để biết tham số) để lập danh sách bài/trang/sản phẩm; `node scripts/ops/check-cutover-redirects.mjs --base https://tubutree.com --urls scripts/ops/data/wp-live-urls-20261114.txt --blog proxy` cho bảng luật hiện có.
- **Quay lại**: không (chỉ đọc).
- **Ai làm**: agent chạy; chủ xác nhận kết quả.

### D2. Bỏ giỏ hàng ở blog
- Ưu tiên tính năng sẵn có: tắt plugin WooCommerce trong WP admin (giữ dữ liệu) cộng bộ luật chuyển hướng các đường mua hàng cũ (`/product/...`, `/shop`, `/cart`, `/checkout`, `/my-account`, và `/gio-hang`, `/thanh-toan`, `/tai-khoan` chỉ có ở blog) về `https://tubutree.com/...` (nguồn luật: `apps/web/src/lib/legacy-wp-redirects.ts`; bộ luật sinh sẵn ở `ops/blog-wp/`, nhánh `feat/tubu-w309-blog-301`).
- **Cài lần đầu bằng mã 302** (bộ luật mặc định đã là 302, kèm `Cache-Control: public, max-age=3600` chỉ trên câu trả lời chuyển hướng). Trình duyệt không nhớ 302 vĩnh viễn nên gỡ khối là hết chuyển. Sau vài ngày, khi D1 kiểm danh sách URL sạch, sinh lại bằng `node scripts/ops/build-blog-pure-redirects.mjs --status 301` và cài đè.
- **Vị trí**: Apache: dán khối `.htaccess` TRÊN dòng `# BEGIN WordPress` (dưới `# END WordPress` thì luật đường dẫn chết, chỉ `/?add-to-cart` còn chạy). nginx: tệp `.nginx.conf` trong `server { }` trước `location /`, tệp `.nginx-http.conf` trong `http { }` (cần cho `Cache-Control`).
- **Lệnh kiểm** (sau khi cài, mã 302 lần đầu; 301 sau khi đổi):
  - `curl -sI https://blog.tubutree.com/gio-hang/` ra `302` (hoặc `301`) tới `https://tubutree.com/gio-hang`; `curl -sI https://blog.tubutree.com/gio-hang-moi/` KHÔNG chuyển hướng.
  - `curl -sI https://blog.tubutree.com/shop/` và `curl -sI https://blog.tubutree.com/product/<slug-bất-kỳ>/` cùng chuyển hướng (không chỉ add-to-cart).
  - `curl -sI 'https://blog.tubutree.com/my-account/lost-password/?key=X&login=Y'` ra Location KHÔNG có `key=`/`login=`.
  - `curl -sI https://blog.tubutree.com/gio-hang/ | grep -i 'cache-control: public, max-age=3600'` PHẢI có kết quả. Không có (host thiếu mod_headers hoặc máy chủ không phải Apache/nginx thường, ví dụ LiteSpeed chưa kiểm cờ `env=`, `NE`, `QSD`) thì KHÔNG đổi sang 301: 301 sẽ bị nhớ lâu hơn dự kiến.
  - `curl -sI https://blog.tubutree.com/` và một bài viết `/YYYY/MM/DD/...` KHÔNG có `Cache-Control: public, max-age=3600` do khối này.
  - nginx: khối server có `add_header` nên mất các `add_header` thừa kế từ `http { }` (ví dụ HSTS); chép chúng vào khối server rồi kiểm lại `curl -sI https://blog.tubutree.com/` còn đủ header cũ.
  - `curl -s https://blog.tubutree.com/ | grep -ci woocommerce` ra 0 hoặc chỉ còn trong tài sản tĩnh.
- **Quay lại**:
  - Bật lại plugin WooCommerce (đảo ngược tức thì, dữ liệu còn nguyên).
  - Bản 302: xoá khối luật (và tệp http của nginx) rồi graceful/reload; trình duyệt đã ghé có thể giữ địa chỉ đích tối đa 1 giờ (`max-age=3600`), không lâu hơn.
  - Bản 301: xoá khối như trên. Trình duyệt giữ 301 tối đa 1 giờ (`max-age=3600`) nếu Cache-Control có mặt (đã kiểm ở trên); nhưng Google coi 301 là địa chỉ đã dời vĩnh viễn và chuyển chỉ mục sang đích, việc đó khó đảo lại. Vì vậy KHÔNG đổi sang 301 trước khi D1 sạch. Bản 301 để cài, không commit đè bản 302 trong repo.
- **Ai làm**: chủ/người quản trị WP.

### D3. 132 bài chép từ fuwa.com.vn
- Đang noindex nhưng vẫn công khai. Mặc định coi là chưa có quyền đăng lại: chuyển về Bản nháp trong WordPress (ẩn, giữ dữ liệu) tới khi viết lại. Danh sách và chiến lược: `docs/2026-11-30-seo/chien-luoc.md`.
- **Lệnh kiểm**: các URL đó trả 404/410 hoặc yêu cầu đăng nhập sau khi chuyển nháp.
- **Quay lại**: đổi trạng thái bài về Đã đăng.
- **Ai làm**: chủ quyết quyền nội dung; người quản trị WP thao tác.

### D4. Hồ sơ Bộ Công Thương cho blog
- Hồ sơ khai blog không có chức năng đặt hàng và mọi đường mua hàng cũ ở blog 301 về `tubutree.com`; chỉ đúng sau D2. Giữ bằng chứng (đầu ra `check-cutover-redirects.mjs --blog proxy`) vào `docs/launch/`.
- **Ai làm**: chủ.

## Câu cần chủ chốt (kèm mặc định)
1. Hồ sơ Bộ Công Thương khai `app.*` hay `tubutree.com`? Mặc định: coi là `app.*`, nộp bổ sung trước khi bật.
2. `CORS_ORIGINS` và `AUTH_COOKIE_DOMAIN` PROD thật ra sao? Mặc định: CHƯA kiểm (tài liệu này không đọc PROD).
3. Bật cờ lúc nào? Mặc định: GIỮ TẮT cho tới khi A1–A4 xong và W324 đã merge.
4. Fuwa có cho đăng lại 132 bài? Mặc định: không, chuyển Bản nháp.
