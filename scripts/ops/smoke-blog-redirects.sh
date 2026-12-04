#!/usr/bin/env bash
# Smoke THẬT (tuỳ chọn, KHÔNG chạy trong CI) cho luật 301/302 blog: dựng httpd:2.4 và nginx:stable bằng Docker, đưa cấu hình sinh sẵn vào bằng
# `docker cp` (bind-mount tệp từ /private/tmp lỗi trên Docker Desktop), rồi curl --path-as-is danh sách URL live + các ca biên và so Location/mã/Cache-Control.
#
#   scripts/ops/smoke-blog-redirects.sh [thư-mục-kết-quả]     # mặc định: thư mục tạm; in đường dẫn kết quả
# Cần: docker, ảnh httpd:2.4 và nginx:stable đã có sẵn (dùng --pull never, không tải gì), cổng 18200 (Apache) và 18201 (nginx). Dọn container khi xong.
# Thoát 0 nếu mọi khẳng định đạt và Apache/nginx trả cùng Location + mã; 1 nếu có lệch.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT=${1:-$(mktemp -d)}
mkdir -p "$OUT"
AP=18200; NG=18201
URLS="$ROOT/scripts/ops/data/wp-live-urls-20261114.txt"
cleanup() { docker rm -f w309-apache w309-nginx >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup

# --- Apache: bật mod_rewrite + mod_headers + AllowOverride, .htaccess = khối sinh sẵn + giả lập khối WordPress (mọi đường khác ra 200)
docker run -d --pull never --name w309-apache -p $AP:80 httpd:2.4 >/dev/null || exit 2
docker exec w309-apache sh -c "sed -i 's/^#LoadModule rewrite_module/LoadModule rewrite_module/; s/^#LoadModule headers_module/LoadModule headers_module/' conf/httpd.conf && sed -i '/<Directory \"\/usr\/local\/apache2\/htdocs\">/,/<\/Directory>/ s/AllowOverride None/AllowOverride All/' conf/httpd.conf"
{ cat "$ROOT/ops/blog-wp/blog-purchase-redirects.htaccess"; printf '\n# BEGIN WordPress\n<IfModule mod_rewrite.c>\nRewriteBase /\nRewriteCond %%{REQUEST_FILENAME} !-f\nRewriteRule . /index.html [L]\n</IfModule>\n# END WordPress\n'; } > "$OUT/htaccess"
docker cp "$OUT/htaccess" w309-apache:/usr/local/apache2/htdocs/.htaccess
docker exec w309-apache httpd -t 2>&1 | tail -1
docker exec w309-apache httpd -k graceful

# --- nginx: map (http) trong conf.d, server include khối sinh sẵn, location / trả 200
docker run -d --pull never --name w309-nginx -p $NG:80 nginx:stable >/dev/null || exit 2
cat > "$OUT/default.conf" <<'CONF'
server {
    listen 80;
    server_name _;
    include /etc/nginx/blog-purchase-redirects.nginx.conf;
    location / { return 200 "wp\n"; }
}
CONF
docker cp "$ROOT/ops/blog-wp/blog-purchase-redirects.nginx-http.conf" w309-nginx:/etc/nginx/conf.d/00-blog-map.conf
docker cp "$ROOT/ops/blog-wp/blog-purchase-redirects.nginx.conf" w309-nginx:/etc/nginx/blog-purchase-redirects.nginx.conf
docker cp "$OUT/default.conf" w309-nginx:/etc/nginx/conf.d/default.conf
docker exec w309-nginx nginx -t 2>&1 | tail -1
docker exec w309-nginx nginx -s reload
sleep 2

# --- danh sách thử: URL live (bỏ dòng chú thích) + ca biên
{
  grep -v '^#' "$URLS" | grep -v '^$' | sed 's#^https\?://[^/]*##'
  cat <<'CASES'
/gio-hang/
/gio-hang-moi/
/thanh-toan/
/tai-khoan/
/tai-khoan/lost-password/?key=SECRET&login=an&_wpnonce=zz
/cart/?key=SECRET&id=7
/checkout/order-received/99/?key=wc_order_SECRET
/my-account/lost-password/?key=SECRET&login=an
/product/khong-co-trong-bang/?ref=CTV01&utm_source=zalo
/product/x%0d%0aSet-Cookie:%20a=b
/product/ca%2Dphe%2Dtrung/
//product/x
/shop/page/2/
/shop/abc/?ref=A
/?add-to-cart=42
/
/2026/11/30/tet-2027-qua-tang/
/product-category/linh-tinh/?q=a%2Bb%E1
/product/banh-mam-gao-lut-bh-nong/?x=a%2Bb%E1
CASES
} > "$OUT/paths.txt"

probe() { # $1 cổng, $2 đường dẫn → "mã|Location|Cache-Control" (CR/LF trong header bị gạch bằng awk)
  curl -s -o /dev/null -D - --path-as-is -m 8 "http://127.0.0.1:$1$2" | tr -d '\r' | awk 'NR==1{c=$2} tolower($0) ~ /^location:/{l=substr($0,11)} tolower($0) ~ /^cache-control:/{h=substr($0,16)} END{print c "|" l "|" h}'
}
: > "$OUT/result.tsv"
while IFS= read -r p; do
  [ -z "$p" ] && continue
  printf '%s\t%s\t%s\n' "$p" "$(probe $AP "$p")" "$(probe $NG "$p")" >> "$OUT/result.tsv"
done < "$OUT/paths.txt"

FAIL=0
fail() { echo "SAI: $*"; FAIL=1; }
row() { grep -F -m1 "$(printf '%s\t' "$1")" "$OUT/result.tsv"; }
field() { echo "$1" | cut -f"$2"; }
# 1) Apache và nginx cùng mã + Location
DIFF=$(awk -F'\t' '{split($2,a,"|"); split($3,n,"|"); if (a[1]!=n[1] || a[2]!=n[2]) print $1 "\tAPACHE=" $2 "\tNGINX=" $3}' "$OUT/result.tsv")
[ -n "$DIFF" ] && { echo "Apache và nginx khác nhau:"; echo "$DIFF"; FAIL=1; }
# 2) khẳng định theo ca
expect() { # $1 đường dẫn, $2 mã, $3 regex Location (rỗng = không có Location)
  local r; r=$(row "$1") || { fail "$1 không có trong kết quả"; return; }
  for col in 2 3; do
    local v; v=$(field "$r" $col); local code=${v%%|*}; local rest=${v#*|}; local loc=${rest%%|*}
    [ "$code" = "$2" ] || fail "$1 cột $col: mã $code, cần $2"
    if [ -z "$3" ]; then [ -z "$loc" ] || fail "$1 cột $col: không được có Location ($loc)"; else echo "$loc" | grep -Eq "$3" || fail "$1 cột $col: Location '$loc' không khớp $3"; fi
  done
}
S=${SMOKE_STATUS:-302}
expect /gio-hang/ $S '^https://tubutree\.com/gio-hang$'
expect /gio-hang-moi/ 200 ''
expect /thanh-toan/ $S '^https://tubutree\.com/thanh-toan$'
expect /tai-khoan/ $S '^https://tubutree\.com/tai-khoan$'
expect '/tai-khoan/lost-password/?key=SECRET&login=an&_wpnonce=zz' $S '^https://tubutree\.com/tai-khoan$'
expect '/cart/?key=SECRET&id=7' $S '^https://tubutree\.com/gio-hang$'
expect '/checkout/order-received/99/?key=wc_order_SECRET' $S '^https://tubutree\.com/thanh-toan$'
expect '/product/khong-co-trong-bang/?ref=CTV01&utm_source=zalo' $S '^https://tubutree\.com/san-pham\?ref=CTV01&utm_source=zalo$'
expect '/product/x%0d%0aSet-Cookie:%20a=b' $S '^https://tubutree\.com/san-pham$'
expect '/product/ca%2Dphe%2Dtrung/' $S '^https://tubutree\.com/'
expect '//product/x' $S '^https://tubutree\.com/san-pham$'
expect '/shop/abc/?ref=A' $S '^https://tubutree\.com/san-pham\?ref=A$'
expect '/?add-to-cart=42' $S '^https://tubutree\.com/gio-hang\?add-to-cart=42$'
expect / 200 ''
expect /2026/11/30/tet-2027-qua-tang/ 200 ''
# 3) query của đích ?q= không bị mã hoá hai lần (%25 là dấu hiệu)
grep -E '^\S+\s' "$OUT/result.tsv" | cut -f2,3 | grep -q '%25' && { echo "SAI: có %25 (mã hoá hai lần) trong Location"; grep -E '%25' "$OUT/result.tsv"; FAIL=1; }
# 4) không khoá bí mật nào trong Location; không CR/LF lọt vào header
grep -q 'SECRET' <(cut -f2,3 "$OUT/result.tsv" | grep -E '^[0-9]{3}\|' ) && { echo "SAI: khoá bí mật xuất hiện trong Location"; FAIL=1; }
# 5) Cache-Control chỉ trên chuyển hướng (3xx), không trên 200
awk -F'\t' '{for(i=2;i<=3;i++){split($i,x,"|"); if (x[1]==200 && x[3]!="") print "SAI: Cache-Control trên 200: " $1 " = " x[3]; if (x[1]~/^30/ && x[3]!="public, max-age=3600") print "SAI: thiếu Cache-Control trên chuyển hướng: " $1 " = " x[3]}}' "$OUT/result.tsv" | tee "$OUT/cache.txt"
[ -s "$OUT/cache.txt" ] && FAIL=1
echo "tổng ${FAIL:+kết quả}: $(wc -l < "$OUT/result.tsv") đường dẫn; kết quả ở $OUT/result.tsv"
[ "$FAIL" = 0 ] && echo "SMOKE ĐẠT" || echo "SMOKE CÓ LỆCH"
exit $FAIL
