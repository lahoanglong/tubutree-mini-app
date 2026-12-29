#!/usr/bin/env bash
# Diễn tập đổi bản trên máy KHÔNG phải PROD: dùng đúng docker-compose.vietnix.yml, ops/cua/nginx.conf và doi-ban.sh của repo, với api và web giả,
# một Apache thật đứng trước (như aaPanel) và tải đều đặn đi qua Apache. In số lượt lỗi của từng bước. Khoảng 3 phút.
#   bash tools/deploy/dien-tap/dien-tap.sh          chạy hết, dọn sạch khi xong; thoát 1 nếu có bước sai mong đợi
# Cần: docker, node, httpd (macOS có sẵn; Linux: APACHE=apache2 MODULES=/usr/lib/apache2/modules), cổng 14000, 14001, 18000, 18001 trống.
set -euo pipefail
[ ! -d /opt/tubutree ] || { echo "DỪNG: máy này có /opt/tubutree, không diễn tập trên PROD"; exit 2; }
GOC="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
APACHE="${APACHE:-httpd}"
MODULES="${MODULES:-/usr/libexec/apache2}"
export COMPOSE_PROJECT_NAME=tubu-dien-tap
# Nằm trong repo vì Docker trên macOS không thấy thư mục tạm của hệ thống.
T="$(mktemp -d "$GOC/.dien-tap.XXXXXX")"
SAI=0

don() {
  set +e
  [ ! -f "$T/ap/pid" ] || kill "$(cat "$T/ap/pid")"
  docker rm -f cua-tam >/dev/null 2>&1
  (cd "$T/repo" && docker compose -f docker-compose.vietnix.yml --profile cua down -v --remove-orphans >/dev/null 2>&1)
  docker rmi tubu-dien-tap-api tubu-dien-tap-web tubu-dien-tap-web:giu >/dev/null 2>&1
  rm -rf "$T"
}
trap don EXIT

mkdir -p "$T/repo/tools/deploy" "$T/repo/ops" "$T/ap" "$T/anh"
cp "$GOC/docker-compose.vietnix.yml" "$T/repo/"
cp -R "$GOC/ops/cua" "$T/repo/ops/"
cp "$GOC/tools/deploy/doi-ban.sh" "$T/repo/tools/deploy/"
cp "$GOC/tools/deploy/dien-tap/may-gia.cjs" "$T/anh/"
printf 'POSTGRES_PASSWORD=gia\nWEB_DOMAIN=example.test\nAPI_CPUS=0.5\nWEB_CPUS=0.5\n' > "$T/repo/.env"
cp "$T/repo/.env" "$T/env-goc"

# dung_anh <api|web> <số bản> [mili giây trước khi mở cổng]
dung_anh() {
  printf 'FROM node:22-alpine\nCOPY may-gia.cjs /m.cjs\nENV BAN_GIA=%s MO_CONG_SAU_MS=%s\nUSER node\nCMD ["node","/m.cjs"]\n' "$2" "${3:-3000}" > "$T/anh/Dockerfile.$1"
  docker build -q -t "tubu-dien-tap-$1" -f "$T/anh/Dockerfile.$1" "$T/anh" >/dev/null 2>&1
}

{
  printf 'ServerRoot "%s"\nServerName localhost\nPidFile %s/pid\nErrorLog %s/loi\nLogLevel warn\nMutex file:%s\n' "$T/ap" "$T/ap" "$T/ap" "$T/ap"
  printf 'Listen 127.0.0.1:18000\nListen 127.0.0.1:18001\n'
  # Bản Apache của Debian và Ubuntu dựng sẵn vài module (unixd) vào trong, không có tệp .so.
  for m in mpm_event authz_core unixd proxy proxy_http; do [ ! -e "$MODULES/mod_$m.so" ] || printf 'LoadModule %s_module %s/mod_%s.so\n' "$m" "$MODULES" "$m"; done
  # Cùng tham số với ops/vietnix-vhost-*.conf.
  for c in 0:14000 1:14001; do
    printf '<VirtualHost 127.0.0.1:1800%s>\nAllowEncodedSlashes NoDecode\nProxyPreserveHost On\nProxyPass / http://127.0.0.1:%s/ ttl=30\n</VirtualHost>\n' "${c%%:*}" "${c#*:}"
  done
} > "$T/ap/httpd.conf"

doi() { bash "$T/repo/tools/deploy/doi-ban.sh" "$@" 2>&1 | sed 's/^/    /'; return "${PIPESTATUS[0]}"; }
tai() { node "$GOC/tools/deploy/dien-tap/tai.mjs" "http://127.0.0.1:$1" "$2" 20 > "$T/$3"; }
dem_ban() { echo "$(docker compose -f docker-compose.vietnix.yml ps -aq web | grep -c .) $(docker compose -f docker-compose.vietnix.yml ps -aq api | grep -c .)"; }
# giet_khi <điều kiện> <lệnh doi-ban>: kill -9 đúng lúc điều kiện đúng, như hết RAM hoặc máy bị tắt.
giet_khi() {
  local dk="$1" p _
  shift
  bash "$T/repo/tools/deploy/doi-ban.sh" "$@" >/dev/null 2>&1 & p=$!
  for _ in $(seq 1 200); do if eval "$dk"; then break; fi; sleep 0.2; done
  kill -9 "$p" 2>/dev/null || { echo "  SAI  script xong trước khi kịp giết"; SAI=1; }
  wait "$p" 2>/dev/null || true
  sleep 2
}
ban() { curl -s -m 5 "http://127.0.0.1:$1/" | sed -n 's/.*"ban":"\([^"]*\)".*/\1/p'; }
mong() { if [ "$2" = "$3" ]; then echo "  ĐẠT  $1: $3"; else echo "  SAI  $1: mong $2, được $3"; SAI=1; fi; }
loi() { sed -n 's/.*"loi":\([0-9]*\).*/\1/p' "$T/$1"; }

cd "$T/repo"
echo "== dựng api và web bản 1, chưa có cửa"
dung_anh api api-1
dung_anh web web-1
doi api
doi web
"$APACHE" -f "$T/ap/httpd.conf"
sleep 1
mong "qua Apache" "web-1 api-1" "$(ban 18000) $(ban 18001)"

echo "== cách cũ: thay thẳng web, để thấy lỗi mà khách đang gặp"
dung_anh web web-1b
tai 18000 14 cu &
sleep 2
doi web
wait
echo "  $(cat "$T/cu")"
[ "$(loi cu)" -gt 0 ] || { echo "  SAI  cách cũ phải có lỗi, nếu không phép đo này không bắt được gì"; SAI=1; }

echo "== nhãn web đã sang bản chưa lên: bật cửa phải từ chối"
docker tag tubu-dien-tap-web tubu-dien-tap-web:giu
dung_anh web web-chua-len
rc=0
doi bat || rc=$?
docker tag tubu-dien-tap-web:giu tubu-dien-tap-web
mong "mã thoát" 2 "$rc"
mong "đang phục vụ" "web-1b api-1" "$(ban 18000) $(ban 18001)"

echo "== bật cửa bị giết giữa chừng: khách không biết gì, lần thay sau vẫn chạy và dọn sạch"
giet_khi '[ "$(docker compose -f docker-compose.vietnix.yml ps -aq web | grep -c .)" = 2 ]' bat
mong "đang phục vụ" "web-1b api-1" "$(ban 18000) $(ban 18001)"
if cmp -s "$T/env-goc" .env; then echo "  ĐẠT  .env chưa đổi"; else echo "  SAI  .env đã đổi"; SAI=1; fi
doi web
mong "đang phục vụ" "web-1b api-1" "$(ban 18000) $(ban 18001)"
mong "số container web và api" "1 1" "$(dem_ban)"

echo "== bật cửa (một lần), phía đọc đầu ra đóng sau dòng đầu như SSH rớt"
tai 18000 35 bat &
sleep 1
rc=0
bash tools/deploy/doi-ban.sh bat | head -n 1 >/dev/null || rc="${PIPESTATUS[0]}"
mong "mã thoát" 0 "$rc"
wait
grep 'trao cổng xong' .doi-ban.log | sed 's/^/    /'
rc=0
doi kiem || rc=$?
mong "kiểm cửa" 0 "$rc"
echo "  $(cat "$T/bat")"

echo "== đổi web và api sang bản 2 cùng lúc, có tải"
dung_anh web web-2
dung_anh api api-2
tai 18000 62 web2 & p1=$!
tai 18001 62 api2 & p2=$!
sleep 1
doi web & p3=$!
doi api & p4=$!
wait $p3 $p4 $p1 $p2
echo "  web $(cat "$T/web2")"
echo "  api $(cat "$T/api2")"
mong "lỗi khi đổi web" 0 "$(loi web2)"
mong "lỗi khi đổi api" 0 "$(loi api2)"
mong "đang phục vụ" "web-2 api-2" "$(ban 18000) $(ban 18001)"
mong "số container web và api" "1 1" "$(dem_ban)"

echo "== bản 3 hỏng (không bao giờ mở cổng): bản 2 phải còn nguyên, và container web khởi động lại vẫn tìm thấy"
dung_anh web web-3 99999999
tai 18000 14 hong &
rc=0
DEPLOY_HEALTH_TIMEOUT=10 doi web || rc=$?
wait
mong "mã thoát" 1 "$rc"
mong "lỗi" 0 "$(loi hong)"
mong "đang phục vụ" web-2 "$(ban 18000)"
docker restart -t 1 "$(docker compose -f docker-compose.vietnix.yml ps -q web)" >/dev/null
sleep 6
mong "sau khi container web khởi động lại" web-2 "$(ban 18000)"

echo "== header đi qua cửa không đổi"
h="$(curl -s --path-as-is "http://127.0.0.1:14001/a%2Fb//c?x=1" -H 'Host: api.example.test' -H 'X-Forwarded-For: 198.51.100.1, 203.0.113.9')"
dem=0
for k in '"url":"/a%2Fb//c?x=1"' '"host":"api.example.test"' '"x-forwarded-for":"198.51.100.1, 203.0.113.9"'; do
  case "$h" in *"$k"*) dem=$((dem + 1)) ;; *) echo "  thiếu $k" ;; esac
done
mong "đường dẫn, Host, X-Forwarded-For" 3 "$dem"

echo "== đổi web bị giết lúc chờ bản cũ rút, rồi up -d gõ tay: sua phải cứu được"
dung_anh web web-4
tai 18000 5 dem &
: > .doi-ban.log
giet_khi 'grep -q "đang chờ kết nối cũ" .doi-ban.log' web
wait
echo "  còn $(dem_ban) container web và api"
docker compose -f docker-compose.vietnix.yml up -d --no-build --no-deps web >/dev/null 2>&1
echo "  sau up -d, trước sua: '$(ban 18000)'"
doi sua
mong "đang phục vụ" "web-4 api-2" "$(ban 18000) $(ban 18001)"
doi web
mong "đang phục vụ" "web-4 api-2" "$(ban 18000) $(ban 18001)"
mong "số container web và api" "1 1" "$(dem_ban)"

echo "== bỏ cửa, về cách cũ"
doi tat
mong "đang phục vụ" "web-4 api-2" "$(ban 18000) $(ban 18001)"
if cmp -s "$T/env-goc" .env; then echo "  ĐẠT  .env trở lại như trước"; else echo "  SAI  .env khác lúc đầu"; SAI=1; fi
echo "== lỗi Apache ghi trong cả buổi"
grep -oE 'AH[0-9]+' "$T/ap/loi" | sort | uniq -c | sed 's/^/  /' || true
if [ "$SAI" = 0 ]; then echo "KẾT QUẢ: ĐẠT"; else echo "KẾT QUẢ: KHÔNG ĐẠT"; fi
exit "$SAI"
