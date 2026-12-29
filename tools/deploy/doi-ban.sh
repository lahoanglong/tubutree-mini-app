#!/usr/bin/env bash
# Thay container api hoặc web mà khách không gặp trang lỗi: bản mới chạy cạnh bản cũ, khoẻ rồi cửa (service `cua`) mới đổi đích, bản cũ
# trả xong yêu cầu đang dở mới tắt. Image phải build xong trước khi gọi.
#   bash tools/deploy/doi-ban.sh api|web   thay một service (cửa chưa bật thì thay thẳng như trước nay, có vài giây ngắt)
#   bash tools/deploy/doi-ban.sh bat       bật cửa, làm MỘT lần, giờ vắng: ngắt vài giây ở lúc trao cổng 14000 và 14001
#   bash tools/deploy/doi-ban.sh tat       bỏ cửa, về cách cũ (ngắt tới khi api và web mở cổng lại)
#   bash tools/deploy/doi-ban.sh xem       đích hiện tại, container, RAM
# Lùi bản không ngắt: docker tag <image cũ> tubutree-web:latest && bash tools/deploy/doi-ban.sh web
# Thoát: 0 xong; 1 bản mới hỏng, bản cũ vẫn phục vụ; 3 thiếu RAM, chưa làm gì; 2 gọi sai hoặc trạng thái lạ, chưa làm gì.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.vietnix.yml}"
CHO_KHOE="${DEPLOY_HEALTH_TIMEOUT:-180}"
# Cửa giữ kết nối cũ của Apache tối thiểu 35 giây sau khi đổi đích (keepalive_min_timeout) và tối đa 60 giây (worker_shutdown_timeout).
CHO_RUT="${CHO_RUT:-75}"
CUA=''
# Đầu ra dài của docker: chỉ in khi có bước hỏng.
NHAT_KY="$(mktemp)"
trap 'rm -f "$NHAT_KY"' EXIT
MEMINFO="${MEMINFO:-/proc/meminfo}"
NGINX=(nginx -c /etc/nginx/cua/nginx.conf)

dc() { docker compose -f "$COMPOSE_FILE" "$@" </dev/null; }
bao() { echo "$(date '+%H:%M:%S') $*"; }
dung() { bao "DỪNG: $1"; exit "${2:-2}"; }
cong() { if [ "$1" = web ]; then echo 3000; else echo 3001; fi; }
ten() { docker inspect -f '{{.Name}}' "$1" | sed 's#^/##'; }
# Container đang chạy đúng image mà nhãn của nó đang trỏ tới (chưa có bản mới nào build xong chờ lên).
dung_nhan() { [ "$(docker inspect -f '{{.Image}}' "$1")" = "$(docker image inspect -f '{{.Id}}' "$(docker inspect -f '{{.Config.Image}}' "$1")")" ]; }
dang_chay() { dc ps -q --status running "$1" 2>/dev/null || true; }
cua_da_bat() { grep -qE '^COMPOSE_PROFILES=(.*,)?cua(,.*)?$' .env; }

cho_khoe() {
  local id="$1" het s
  het=$(($(date +%s) + CHO_KHOE))
  while [ "$(date +%s)" -lt "$het" ]; do
    s="$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null || echo mat)"
    case "$s" in healthy) return 0 ;; mat) return 1 ;; esac
    [ "$(docker inspect -f '{{.RestartCount}}' "$id" 2>/dev/null || echo 9)" -lt 3 ] || return 1
    sleep 1
  done
  return 1
}

# Bản mới chạy cạnh bản cũ nên cần thêm RAM bằng đúng một container. Mức hỏi là mức dùng thường ngày cộng dự phòng, không phải mem_limit.
du_ram() {
  local can="$2" con
  [ -r "$MEMINFO" ] || return 0
  con=$(($(awk '/^MemAvailable:/{print $2}' "$MEMINFO") / 1024))
  bao "RAM trống ${con} MB, cần ${can} MB để chạy song song $1"
  [ "$con" -ge "$can" ]
}

dich_hien_tai() { docker exec "$CUA" cat "/cua-dich/$1.conf" 2>/dev/null | sed -n "s/^set \$dich_$1 \(.*\):[0-9]*;\$/\1/p"; }

# Ghi bằng tệp tạm rồi đổi tên: cửa không bao giờ đọc phải tệp viết dở.
ghi_dich() {
  docker exec -u 0 "$CUA" sh -c "echo 'set \$dich_$1 $2:$(cong "$1");' > /cua-dich/.$1.moi && mv /cua-dich/.$1.moi /cua-dich/$1.conf"
}

nap_lai() {
  local ra
  ra="$(docker exec "$CUA" "${NGINX[@]}" -t 2>&1)" || { echo "$ra"; return 1; }
  docker exec "$CUA" "${NGINX[@]}" -s reload >/dev/null 2>&1
}

# Hỏi từ trong cửa, đúng đường khách đi. Ba lần liền nhau mới tính, vì tiến trình cũ còn nhận kết nối trong chốc lát sau khi nạp lại.
hoi_qua_cua() {
  local duong=/ ok=0 _
  [ "$1" = web ] || duong=/api/health
  for _ in $(seq 1 40); do
    if docker exec "$CUA" wget -q -T 5 -O /dev/null "http://127.0.0.1:$(cong "$1")$duong" 2>/dev/null; then
      ok=$((ok + 1))
      [ "$ok" -lt 3 ] || return 0
    else
      ok=0
      sleep 0.25
    fi
  done
  return 1
}

doi_dich() {
  local cu
  cu="$(dich_hien_tai "$1")"
  ghi_dich "$1" "$2"
  if nap_lai && hoi_qua_cua "$1"; then
    bao "cửa: $1 trỏ sang $2"
    return 0
  fi
  bao "LỖI: cửa không lấy được trang từ $2, trỏ lại ${cu:-?}"
  if [ -n "$cu" ]; then
    ghi_dich "$1" "$cu"
    nap_lai || true
  fi
  return 1
}

cho_rut() {
  local het
  het=$(($(date +%s) + CHO_RUT))
  while [ "$(date +%s)" -lt "$het" ]; do
    docker exec "$CUA" ps -o args 2>/dev/null | grep -q 'worker process is shutting down' || return 0
    sleep 1
  done
  bao "CHÚ Ý: còn yêu cầu dài hơn ${CHO_RUT} giây trên bản cũ, tắt theo hạn"
}

# In id container mới; container đang chạy giữ nguyên. Image lấy theo thẻ hiện tại nên container mới là bản vừa build.
chay_them() {
  local truoc sau id
  truoc="$(dc ps -aq "$1" | sort)"
  dc up -d --no-build --no-deps --no-recreate --scale "$1=$(($(echo "$truoc" | grep -c .) + 1))" "$1" >>"$NHAT_KY" 2>&1 || true
  sau="$(dc ps -aq "$1" | sort)"
  id="$(comm -13 <(echo "$truoc") <(echo "$sau"))"
  if [ "$(echo "$id" | grep -c .)" != 1 ]; then
    { bao "LỖI: không dựng được container mới của $1"; tail -n 15 "$NHAT_KY" | sed 's/^/    /'; } >&2
    return 1
  fi
  echo "$id"
}

bo() {
  docker stop -t 30 "$1" >/dev/null 2>&1 || true
  docker rm -f "$1" >/dev/null 2>&1 || true
}

hong() {
  bao "LỖI: $2. 30 dòng cuối của bản mới:"
  docker logs --tail 30 "$1" 2>&1 | sed 's/^/    /' || true
  bo "$1"
  bao "đã bỏ bản mới, bản cũ vẫn phục vụ khách"
  exit 1
}

doi() {
  local svc="$1" cu cu_id moi id can=600
  [ "$svc" = api ] || can=450
  CUA="$(dang_chay cua)"
  [ -n "$CUA" ] || dung ".env đã bật cửa nhưng container cua không chạy. Chạy: docker compose -f $COMPOSE_FILE up -d --no-deps cua"
  cu="$(dich_hien_tai "$svc")"
  cu_id="$(docker inspect -f '{{.Id}}' "$cu" 2>/dev/null || true)"
  [ -n "$cu_id" ] || dung "cửa trỏ $svc tới '$cu' nhưng không có container đó (xem: bash tools/deploy/doi-ban.sh xem)"
  # Container thừa của lần chạy bị ngắt giữa chừng: cửa không trỏ tới nên không có khách.
  for id in $(dc ps -aq --no-trunc "$svc"); do
    [ "$id" = "$cu_id" ] || { bao "dọn $svc thừa từ lần trước: $(ten "$id")"; bo "$id"; }
  done
  du_ram "$svc" "${RAM_CAN_MB:-$can}" || dung "không đủ RAM để chạy song song. Giải phóng RAM, hoặc hạ RAM_CAN_MB nếu chấp nhận" 3
  id="$(chay_them "$svc")" || exit 1
  moi="$(ten "$id")"
  bao "$svc mới: $moi, bản cũ $cu vẫn phục vụ"
  cho_khoe "$id" || hong "$id" "$svc mới không khoẻ trong ${CHO_KHOE} giây"
  bao "$svc mới đã khoẻ"
  doi_dich "$svc" "$moi" || hong "$id" "$svc mới khoẻ nhưng không trả trang qua cửa"
  cho_rut
  bo "$cu"
  bao "$svc: xong, đã tắt $cu"
}

doi_thang() {
  bao "cửa chưa bật: thay thẳng $1, có vài giây ngắt"
  dc up -d --no-build --no-deps "$1" 2>&1 | tail -2
  cho_khoe "$(dc ps -q "$1")" || { bao "LỖI: $1 chưa khoẻ"; exit 1; }
  bao "$1 đã khoẻ"
}

BIEN_CUA='^(COMPOSE_PROFILES|API_HOST_PORT|WEB_HOST_PORT|API_INTERNAL_URL)='
# Biến toàn cục vì quay_ve chạy ở bẫy EXIT, ngoài tầm của biến local.
API_CU='' WEB_CU='' API_MOI='' WEB_MOI='' ENV_SAO=''

# Hỏng ở bất kỳ bước nào của `bat`: trả .env, bật lại đúng hai container cũ, bỏ mọi thứ vừa tạo.
quay_ve() {
  trap - EXIT
  set +e
  bao "LỖI khi bật cửa: quay về cách cũ. Cuối nhật ký:"
  { cat "$NHAT_KY"; docker logs cua-tam 2>&1; } | tail -n 20 | sed 's/^/    /'
  docker rm -f cua-tam >/dev/null 2>&1
  dc rm -sf cua >/dev/null 2>&1
  docker start "$API_CU" "$WEB_CU" >/dev/null
  cat "$ENV_SAO" > .env
  [ -z "$API_MOI" ] || bo "$API_MOI"
  [ -z "$WEB_MOI" ] || bo "$WEB_MOI"
  rm -f "$NHAT_KY"
  bao "đã quay về: $API_CU giữ cổng 14001, $WEB_CU giữ cổng 14000"
  exit 1
}

bat() {
  local t0
  ! cua_da_bat || dung "cửa đã bật rồi"
  ! grep -qE "$BIEN_CUA" .env || dung ".env đã có một trong các biến COMPOSE_PROFILES, API_HOST_PORT, WEB_HOST_PORT, API_INTERNAL_URL: xem tay trước"
  [ "$(dc ps -q api | grep -c .)" = 1 ] && [ "$(dc ps -q web | grep -c .)" = 1 ] || dung "cần đúng một api và một web đang chạy"
  API_CU="$(ten "$(dc ps -q api)")"
  WEB_CU="$(ten "$(dc ps -q web)")"
  # Container dựng theo nhãn: nhãn đã sang bản chưa lên thì `bat` sẽ lên luôn bản đó và api tự migrate mà chưa ai backup.
  { dung_nhan "$API_CU" && dung_nhan "$WEB_CU"; } || dung "nhãn image api hoặc web đã trỏ bản khác bản đang chạy: lên xong bản đó hoặc gắn lại nhãn cũ rồi mới bật cửa"
  du_ram "cả api và web" "${RAM_CAN_MB:-1100}" || dung "không đủ RAM để chạy song song cả api và web" 3
  docker compose -f "$COMPOSE_FILE" --profile cua pull -q cua </dev/null
  ENV_SAO=".env.bak.cua.$(date +%Y%m%d-%H%M%S)"
  cp -p .env "$ENV_SAO"
  trap quay_ve EXIT
  [ -z "$(tail -c1 .env)" ] || echo >> .env
  printf 'COMPOSE_PROFILES=cua\nAPI_HOST_PORT=\nWEB_HOST_PORT=\nAPI_INTERNAL_URL=http://cua:3001\n' >> .env

  # Cửa tạm không giữ cổng của máy, chỉ mang tên `cua` trong mạng để web mới gọi được API trước khi trao cổng.
  dc run --rm --no-deps -T -u 0 --entrypoint sh cua -c "echo 'set \$dich_api $API_CU:3001;' > /cua-dich/api.conf; echo 'set \$dich_web $WEB_CU:3000;' > /cua-dich/web.conf" 2>>"$NHAT_KY"
  docker rm -f cua-tam >/dev/null 2>&1 || true
  dc run -d --no-deps --use-aliases --name cua-tam cua >>"$NHAT_KY" 2>&1
  CUA=cua-tam
  hoi_qua_cua api
  API_MOI="$(chay_them api)"
  cho_khoe "$API_MOI"
  doi_dich api "$(ten "$API_MOI")"
  WEB_MOI="$(chay_them web)"
  cho_khoe "$WEB_MOI"
  doi_dich web "$(ten "$WEB_MOI")"
  dc create --no-build cua >>"$NHAT_KY" 2>&1

  bao "trao cổng: khách bị ngắt từ đây"
  t0=$SECONDS
  docker stop -t 10 "$WEB_CU" "$API_CU" >/dev/null
  dc start cua >>"$NHAT_KY" 2>&1
  # Bỏ cửa tạm trước khi hỏi: `docker compose ps cua` liệt kê cả nó.
  docker rm -f cua-tam >/dev/null
  CUA="$(dang_chay cua)"
  hoi_qua_cua api
  hoi_qua_cua web
  bao "trao cổng xong, ngắt tối đa $((SECONDS - t0)) giây"
  trap 'rm -f "$NHAT_KY"' EXIT
  docker rm -f "$WEB_CU" "$API_CU" >/dev/null
  bao "đã bật cửa. Bản .env trước đó: $ENV_SAO"
  [ -z "$(dang_chay zalo-bridge)" ] || bao "GỢI Ý: zalo-bridge còn gọi thẳng tên api; lần tạo lại kế tiếp nó tự đi qua cửa"
}

tat() {
  local s
  cua_da_bat || dung "cửa chưa bật"
  ENV_SAO=".env.bak.cua.$(date +%Y%m%d-%H%M%S)"
  cp -p .env "$ENV_SAO"
  bao "bỏ cửa: khách bị ngắt tới khi api và web mở cổng lại"
  dc rm -sf cua >/dev/null 2>&1
  # Ghi đè nội dung, không thay tệp: giữ chủ sở hữu và quyền của .env.
  grep -vE "$BIEN_CUA" "$ENV_SAO" > .env
  dc up -d --no-build --no-deps api web 2>&1 | tail -4
  for s in api web; do cho_khoe "$(dc ps -q "$s")" || { bao "LỖI: $s chưa khoẻ"; exit 1; }; done
  bao "đã về cách cũ: api giữ 14001, web giữ 14000. Bản .env trước đó: $ENV_SAO"
}

xem() {
  local s
  if cua_da_bat; then bao "cửa: bật"; else bao "cửa: chưa bật"; fi
  CUA="$(dang_chay cua)"
  [ -z "$CUA" ] || for s in api web; do echo "  $s -> $(dich_hien_tai "$s")"; done
  dc ps -a --format 'table {{.Name}}\t{{.Service}}\t{{.Status}}'
  # shellcheck disable=SC2046 # tách từ có chủ ý: mỗi id một tham số
  docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}' $(dc ps -q)
  [ ! -r "$MEMINFO" ] || grep -E '^(MemTotal|MemAvailable|SwapFree):' "$MEMINFO"
}

[ -f .env ] || dung "không thấy .env ở $(pwd)"
case "${1:-}" in
  api | web) if cua_da_bat; then doi "$1"; else doi_thang "$1"; fi ;;
  bat) bat ;;
  tat) tat ;;
  xem) xem ;;
  *) sed -n '2,10p' "$0"; exit 2 ;;
esac
