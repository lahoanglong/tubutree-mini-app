#!/usr/bin/env bash
# Kiểm trang chờ lúc web thay bản bằng Apache thật (HTTP/2, HTTP/1.1) và kiểm ops/them-trang-cho.sh trên một vhost giả. Cần httpd có mod_http2, node, openssl.
#   bash ops/test-trang-cho.sh
set -uo pipefail

OPS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HTTPD="${HTTPD:-/usr/sbin/httpd}"
MODS="${MODS:-/usr/libexec/apache2}"
if [ ! -x "$HTTPD" ] || [ ! -f "$MODS/mod_http2.so" ]; then echo "BỎ QUA: máy này không có httpd kèm mod_http2"; exit 0; fi

W="$(mktemp -d)"
PORT="${PORT:-24543}"
BACK="${BACK:-24100}"
NODE_PID=
cleanup() {
  [ -n "$NODE_PID" ] && kill "$NODE_PID" 2>/dev/null
  "$HTTPD" -f "$W/httpd.conf" -k stop >/dev/null 2>&1
  sleep 0.5
  rm -rf "$W"
}
trap cleanup EXIT
FAILED=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: mong '$3', thực tế '$2'"; FAILED=1; fi; }

mkdir "$W/logs"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost -keyout "$W/k.pem" -out "$W/c.pem" >/dev/null 2>&1
{
  echo "ServerRoot $W"
  echo "Listen 127.0.0.1:$PORT"
  echo "PidFile $W/pid"
  echo "ErrorLog $W/logs/err"
  echo "ServerName localhost"
  echo "Mutex sem"
  for m in mpm_event unixd authz_core headers alias rewrite ssl http2 proxy proxy_http; do echo "LoadModule ${m}_module $MODS/mod_$m.so"; done
  echo "Protocols h2 http/1.1"
  echo "Include $W/vhost.conf"
} > "$W/httpd.conf"
# Vhost giả có một luật riêng không nằm trong mẫu: chèn trang chờ không được làm mất nó.
cat > "$W/vhost.conf" <<EOF
<VirtualHost *:$PORT>
    SSLEngine on
    SSLCertificateFile $W/c.pem
    SSLCertificateKeyFile $W/k.pem
    RewriteEngine On
    RewriteRule ^/luat-rieng\$ /khac [R=302,L]

    ProxyPass / http://127.0.0.1:$BACK/ ttl=30
</VirtualHost>
EOF
cp "$W/vhost.conf" "$W/vhost.goc"
printf '#!/bin/sh\nexec %s -f %s "$@"\n' "$HTTPD" "$W/httpd.conf" > "$W/apachectl"
chmod +x "$W/apachectl"

# ok: web sống. reset: docker-proxy còn nghe nhưng container đã tắt. app500: chính Next trả 500.
backend() {
  [ -n "$NODE_PID" ] && { kill "$NODE_PID" 2>/dev/null; wait "$NODE_PID" 2>/dev/null; NODE_PID=; }
  [ "$1" = refused ] && return
  node -e '
    const [mode, port] = process.argv.slice(1);
    const server = mode === "reset"
      ? require("net").createServer((s) => { s.on("error", () => {}); s.once("data", () => s.resetAndDestroy()); })
      : require("http").createServer((q, r) => { r.statusCode = mode === "app500" ? 500 : 200; r.end("NEXT " + q.url); });
    server.listen(+port, "127.0.0.1");
  ' "$1" "$BACK" &
  NODE_PID=$!
  for _ in $(seq 40); do nc -z 127.0.0.1 "$BACK" 2>/dev/null && return; sleep 0.1; done
}
CB="https://127.0.0.1:$PORT/dang-nhap/callback?code=ma-1&state=s1"
get() { curl -sk --max-time 10 "$@" "$CB"; }
waits() { get "$1" | grep -c 'http-equiv=refresh content=3'; }
run() {
  VHOST="$W/vhost.conf" APACHECTL="$W/apachectl" BACKUP_DIR="$W/bk" CHECK_URL="https://localhost:$PORT/" CHECK_RESOLVE="localhost:$PORT:127.0.0.1" SRC="${SRC_OVERRIDE:-$OPS/vietnix-vhost-apex.conf.cutover}" \
    bash "$OPS/them-trang-cho.sh" "$@"
}

backend ok
"$W/apachectl" -k start
for _ in $(seq 40); do nc -z 127.0.0.1 "$PORT" 2>/dev/null && break; sleep 0.1; done

backend reset
check "chưa chèn: khách thấy trang lỗi của Apache (h2)" "$(waits --http2)" 0

backend ok
run >/dev/null; check "không có --apply thì không đổi vhost" "$(cmp -s "$W/vhost.conf" "$W/vhost.goc"; echo $?)" 0
run --apply >/dev/null; check "chèn xong mã 0" "$?" 0
check "giữ luật riêng của vhost" "$(grep -c luat-rieng "$W/vhost.conf")" 1
check "web sống thì tới Next, đủ code và state" "$(get --http2)" "NEXT /dang-nhap/callback?code=ma-1&state=s1"
run --apply >/dev/null
check "chạy lần hai không nhân đôi" "$(grep -c '^ *ErrorDocument' "$W/vhost.conf")" 3

for mode in reset refused; do
  backend "$mode"
  for proto in --http2 --http1.1; do check "$mode $proto: trang chờ tự tải lại" "$(waits "$proto")" 1; done
  check "$mode: không đổi địa chỉ (không chuyển hướng)" "$(get --http2 -o /dev/null -w '%{redirect_url}')" ""
  check "$mode: vẫn là mã lỗi 5xx, máy tìm kiếm không lưu" "$(get --http2 -o /dev/null -w '%{http_code}' | cut -c1)" 5
done
backend app500
check "lỗi 500 do Next trả giữ nguyên, không bị thay bằng trang chờ" "$(get --http2)" "NEXT /dang-nhap/callback?code=ma-1&state=s1"

backend ok
cp "$W/vhost.goc" "$W/vhost.conf"
sed 's/ErrorDocument 502/ErrorDocument KHONG_HOP_LE/' "$OPS/vietnix-vhost-apex.conf.cutover" > "$W/mau-hong"
SRC_OVERRIDE="$W/mau-hong" run --apply >/dev/null 2>&1; check "khối hỏng: mã thoát 1" "$?" 1
check "khối hỏng: vhost về đúng bản cũ" "$(cmp -s "$W/vhost.conf" "$W/vhost.goc"; echo $?)" 0

mkdir "$W/bin"
printf '#!/bin/sh\nexit 0\n' > "$W/bin/awk"
chmod +x "$W/bin/awk"
PATH="$W/bin:$PATH" run --apply >/dev/null 2>&1; check "vhost mới bị cụt: mã thoát 2" "$?" 2
check "vhost mới bị cụt: không đổi vhost" "$(cmp -s "$W/vhost.conf" "$W/vhost.goc"; echo $?)" 0

[ "$FAILED" = 0 ] && echo "TẤT CẢ ĐẠT"
exit "$FAILED"
