#!/usr/bin/env bash
# Thay container api hoặc web mà khách không gặp trang lỗi: bản mới chạy cạnh bản cũ, khoẻ rồi cửa (service `cua`) mới đổi đích, bản cũ
# trả xong yêu cầu đang dở mới tắt. Image phải build xong trước khi gọi.
#   bash tools/deploy/doi-ban.sh api|web   thay một service (cửa chưa bật thì thay thẳng như trước nay, có vài giây ngắt)
#   bash tools/deploy/doi-ban.sh bat       bật cửa, làm MỘT lần, giờ vắng: ngắt vài giây ở lúc trao cổng 14000 và 14001
#   bash tools/deploy/doi-ban.sh tat       bỏ cửa, về cách cũ (ngắt tới khi api và web mở cổng lại); chạy lại được khi dở dang
#   bash tools/deploy/doi-ban.sh sua [api|web]   trỏ cửa về container đang chạy, sau `up -d` gõ tay hoặc sau một lượt bị ngắt (cửa chưa bật: không làm gì)
#   bash tools/deploy/doi-ban.sh kiem      cửa có lành không, không đổi gì (cửa chưa bật: coi là lành); 4 = cửa lành nhưng api hoặc web trả lỗi
#   bash tools/deploy/doi-ban.sh xem       đích hiện tại, container, RAM
# Lùi bản không ngắt: docker tag <image cũ> tubutree-web:latest && bash tools/deploy/doi-ban.sh web
# Thoát: 0 xong; 1 bản mới hỏng, bản cũ vẫn phục vụ; 3 thiếu RAM, chưa làm gì; 2 gọi sai hoặc trạng thái lạ, chưa làm gì;
# 5 bản mới hỏng mà không chắc cửa đã trỏ về bản cũ, cả hai container còn nguyên: chạy lệnh nó in.
# Mất SSH hay Ctrl-C không làm script chết nửa chừng: nó chạy tiếp tới khi xong hoặc tự lùi. Nhật ký: .doi-ban.log ở gốc repo.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.vietnix.yml}"
CHO_KHOE="${DEPLOY_HEALTH_TIMEOUT:-180}"
# Cửa giữ kết nối cũ của Apache tối thiểu 35 giây sau khi đổi đích (keepalive_min_timeout) và tối đa 60 giây (worker_shutdown_timeout).
CHO_RUT="${CHO_RUT:-75}"
KHOA_DIR="${KHOA_DIR:-/run/lock}"
MEMINFO="${MEMINFO:-/proc/meminfo}"
NGINX=(nginx -c /etc/nginx/cua/nginx.conf)
# Khớp worker_processes trong ops/cua/nginx.conf: nhiều hơn số này là còn tiến trình cũ.
SO_TIEN_TRINH=2
CUA=''

LENH="${1:-}"
MOT="${2:-}"
case "$LENH" in api | web | bat | tat | sua | kiem | xem) ;; *) sed -n '2,13p' "$0"; exit 2 ;; esac
case "$MOT" in '' | api | web) ;; *) sed -n '2,13p' "$0"; exit 2 ;; esac
[ -f .env ] || { echo "DỪNG: không thấy .env ở $(pwd)"; exit 2; }

# Chết giữa chừng để lại hai container và cửa trỏ dở dang, nên các tín hiệu này bị bỏ qua. Đầu ra đi qua vòng đọc riêng: phía nhận (SSH) mất thì
# lệnh ghi ra vẫn không lỗi.
trap '' HUP PIPE INT TERM
umask 077
exec > >(while IFS= read -r dong; do
  printf '%s\n' "$dong" 2>/dev/null || true
  printf '%s\n' "$dong" >> .doi-ban.log || true
done) 2>&1

# Đầu ra dài của docker: chỉ in khi có bước hỏng.
NHAT_KY="$(mktemp)"
trap 'rm -f "$NHAT_KY"' EXIT

dc() { docker compose -f "$COMPOSE_FILE" "$@" </dev/null; }
bao() { echo "$(date '+%H:%M:%S') $*"; }
dung() { bao "DỪNG: $1"; exit "${2:-2}"; }
cong() { if [ "$1" = web ]; then echo 3000; else echo 3001; fi; }
cong_may() { if [ "$1" = web ]; then echo 14000; else echo 14001; fi; }
ten() { docker inspect -f '{{.Name}}' "$1" | sed 's#^/##'; }
# Hỏi docker, lỗi thoáng qua thì hỏi lại. Vẫn lỗi thì trả lỗi, để nơi gọi không hiểu nhầm thành "không có gì".
hoi() {
  local ra lan
  for lan in 1 2 3; do
    if ra="$("$@" 2>/dev/null </dev/null)"; then echo "$ra"; return 0; fi
    [ "$lan" = 3 ] || sleep 1
  done
  return 1
}
dang_chay() { [ "$(hoi docker inspect -f '{{.State.Running}}' "$1")" = true ]; }
cua_da_bat() { grep -qE '^COMPOSE_PROFILES=(.*,)?cua(,.*)?$' .env; }

# Hai lượt cùng đụng một service sẽ xoá container của nhau. macOS không có flock nên bỏ qua.
khoa() {
  command -v flock >/dev/null || return 0
  case " $* " in *' api '*) exec 8> "$KHOA_DIR/tubu-doi-ban-api.lock"; flock -n 8 || dung "một lượt doi-ban.sh khác đang chạy cho api" ;; esac
  case " $* " in *' web '*) exec 9> "$KHOA_DIR/tubu-doi-ban-web.lock"; flock -n 9 || dung "một lượt doi-ban.sh khác đang chạy cho web" ;; esac
}

# Container của service, KHÔNG gồm container chạy tay của `docker compose run` (backfill, đối soát, cửa tạm): `ps` liệt kê cả chúng.
# Không hỏi được danh sách thì trả lỗi: danh sách rỗng giả làm script tưởng container đang phục vụ là container mới.
# Không hỏi được nhãn (thường vì container vừa bị xoá) thì bỏ qua nó: thà sót một bản thừa còn hơn xoá nhầm một lượt backfill.
chinh() {
  local id ds nhan
  ds="$(hoi docker compose -f "$COMPOSE_FILE" --profile cua ps -aq --no-trunc "$1")" || return 1
  for id in $ds; do
    nhan="$(hoi docker inspect -f '{{index .Config.Labels "com.docker.compose.oneoff"}}' "$id")" || continue
    [ "$nhan" = True ] || echo "$id"
  done
}
# giu_cong <service> <cổng máy>: container đang giữ cổng đó.
giu_cong() {
  local id
  for id in $(chinh "$1"); do
    [ -z "$(docker port "$id" 2>/dev/null | grep ":$2\$" || true)" ] || echo "$id"
  done
}
# Cửa thật: đang giữ cả hai cổng.
cua_that() {
  local id
  id="$(giu_cong cua 14000)"
  [ -z "$id" ] || [ "$(giu_cong cua 14001)" != "$id" ] || echo "$id"
}
moi_nhat() {
  local id
  for id in $(chinh "$1"); do
    ! dang_chay "$id" || echo "$(docker inspect -f '{{.Created}}' "$id") $id"
  done | sort | tail -n 1 | cut -d' ' -f2
}
# Container đang chạy đúng image mà nhãn của nó đang trỏ tới (chưa có bản mới nào build xong chờ lên).
dung_nhan() { [ "$(docker inspect -f '{{.Image}}' "$1")" = "$(docker image inspect -f '{{.Id}}' "$(docker inspect -f '{{.Config.Image}}' "$1")")" ]; }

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

# Đích ghi trong tệp; nginx có thể còn dùng đích trước đó tới khi nạp lại. Rỗng: chưa có tệp hoặc không đọc được.
dich_tep() { hoi docker exec "$CUA" cat "/cua-dich/$1.conf" | sed -n "s/^set \$dich_$1 \(.*\):[0-9]*;\$/\1/p" || true; }

# Ghi bằng tệp tạm rồi đổi tên: cửa không bao giờ đọc phải tệp viết dở.
ghi_dich() {
  docker exec -u 0 "$CUA" sh -c "echo 'set \$dich_$1 $2:$(cong "$1");' > /cua-dich/.$1.moi && mv /cua-dich/.$1.moi /cua-dich/$1.conf"
}

nap_lai() {
  local ra
  ra="$(docker exec "$CUA" "${NGINX[@]}" -t 2>&1)" || { echo "$ra"; return 1; }
  docker exec "$CUA" "${NGINX[@]}" -s reload >/dev/null 2>&1
}

# Đích mà nginx đang chạy tự khai có phải $2 không.
khai_dung() {
  case "$(docker exec "$CUA" wget -q -T 3 -O - http://127.0.0.1:3009/dich 2>/dev/null || true)" in *"$1=$2:$(cong "$1");"*) return 0 ;; esac
  return 1
}
# Tiến trình cũ còn trả lời trong chốc lát sau khi nạp lại nên phải hỏi nhiều lần.
cho_khai() {
  local _
  for _ in $(seq 1 40); do
    if khai_dung "$1" "$2"; then return 0; fi
    sleep 0.25
  done
  return 1
}
co_trang() {
  local duong=/
  [ "$1" = web ] || duong=/api/health
  docker exec "$CUA" wget -q -T 5 -O /dev/null "http://127.0.0.1:$(cong "$1")$duong" 2>/dev/null
}

# nginx đang chạy phải TỰ khai đích là $2 và trả được trang. Ba lần liền nhau mới tính, vì tiến trình cũ còn nhận kết nối trong chốc lát
# sau khi nạp lại và nó vẫn trả trang của bản cũ.
xac_nhan() {
  local ok=0 _
  for _ in $(seq 1 40); do
    if khai_dung "$1" "$2" && co_trang "$1"; then
      ok=$((ok + 1))
      [ "$ok" -lt 3 ] || return 0
      continue
    fi
    ok=0
    sleep 0.25
  done
  return 1
}

# Trả 1: cửa đang ở bản cũ. Trả 2: không chắc cửa đang trỏ đâu, không được xoá bản nào.
doi_dich() {
  local cu _
  cu="$(dich_tep "$1")"
  [ -n "$cu" ] || { bao "LỖI: không đọc được đích hiện tại của cửa, chưa đổi gì"; return 1; }
  if ghi_dich "$1" "$2" && nap_lai && xac_nhan "$1" "$2"; then
    bao "cửa: $1 trỏ sang $2"
    return 0
  fi
  bao "LỖI: cửa không lấy được trang từ $2, trỏ lại $cu"
  for _ in 1 2 3; do
    if ghi_dich "$1" "$cu" && nap_lai && cho_khai "$1" "$cu"; then return 1; fi
    sleep 1
  done
  return 2
}

# Trỏ cửa về container đang chạy của service: giữ đích hiện tại nếu nó còn chạy, không thì lấy container mới nhất.
sua_dich() {
  local cu id
  cu="$(dich_tep "$1")"
  if [ -n "$cu" ] && dang_chay "$cu"; then id="$cu"; else id="$(moi_nhat "$1")"; fi
  [ -n "$id" ] || { bao "không có container $1 nào đang chạy"; return 1; }
  cho_khoe "$id" || { bao "$1: $(ten "$id") không khoẻ"; return 1; }
  id="$(ten "$id")"
  if [ "$id" != "$cu" ]; then
    bao "cửa: $1 đang trỏ '${cu:-trống}' không còn chạy, trỏ về $id"
    ghi_dich "$1" "$id" || return 1
  fi
  nap_lai && xac_nhan "$1" "$id"
}

# Đưa nginx về đúng một container CÓ THẬT trước khi thay, không đòi container đó khoẻ: bản đang chạy hỏng chính là lúc cần thay nhất.
# Không đọc được đích thì dừng: đoán theo container mới nhất có thể trúng bản hỏng còn sót, rồi bản lành bị dọn như bản thừa.
giu_dich() {
  local cu id
  cu="$(dich_tep "$1")"
  [ -n "$cu" ] || return 1
  id="$cu"
  if ! dang_chay "$cu"; then
    id="$(moi_nhat "$1")"
    # Không còn bản nào chạy: giữ đích cũ nếu container đó còn, để bản mới lên thay.
    if [ -n "$id" ]; then id="$(ten "$id")"; elif docker inspect -f '{{.Id}}' "$cu" >/dev/null 2>&1; then id="$cu"; fi
  fi
  [ -n "$id" ] || return 1
  if [ "$id" != "$cu" ]; then
    bao "cửa: $1 đang trỏ '$cu' không còn chạy, trỏ về $id"
    ghi_dich "$1" "$id" || return 1
  fi
  nap_lai && cho_khai "$1" "$id"
}

cho_rut() {
  local het n
  bao "đang chờ kết nối cũ đóng, tối đa ${CHO_RUT} giây, đừng ngắt"
  het=$(($(date +%s) + CHO_RUT))
  while [ "$(date +%s)" -lt "$het" ]; do
    n="$(docker exec "$CUA" ps -o args 2>/dev/null | grep -c 'worker process' || true)"
    # Không đọc được (0) thì chưa biết gì: chờ tới hạn, không coi là đã rút hết.
    if [ "${n:-0}" -ge 1 ] && [ "$n" -le "$SO_TIEN_TRINH" ]; then return 0; fi
    sleep 1
  done
  bao "CHÚ Ý: còn yêu cầu dài hơn ${CHO_RUT} giây trên bản cũ, tắt theo hạn"
}

bo() {
  docker stop -t 30 "$1" >/dev/null 2>&1 || true
  docker rm -f "$1" >/dev/null 2>&1 || true
}

# In id container mới; container đang chạy giữ nguyên. Image lấy theo thẻ hiện tại nên container mới là bản vừa build.
chay_them() {
  local truoc sau them id dang
  truoc="$(chinh "$1" | sort)" || return 1
  # Container cửa đang trỏ phải có trong danh sách, nếu không nó sẽ bị coi là container mới rồi bị xoá.
  dang="$(docker inspect -f '{{.Id}}' "$(dich_tep "$1")")" || return 1
  grep -qxF "$dang" <<<"$truoc" || { bao "LỖI: danh sách container $1 thiếu bản đang phục vụ, chưa làm gì" >&2; return 1; }
  dc up -d --no-build --no-deps --no-recreate --scale "$1=$(($(echo "$truoc" | grep -c . || true) + 1))" "$1" >>"$NHAT_KY" 2>&1 || true
  sau="$(chinh "$1" | sort)" || { bao "LỖI: không đọc được danh sách container $1; bản thừa nếu có sẽ được dọn ở lần sau" >&2; return 1; }
  them="$(comm -13 <(echo "$truoc") <(echo "$sau"))"
  if [ "$(echo "$them" | grep -c . || true)" != 1 ] || ! dang_chay "$them"; then
    { bao "LỖI: không dựng được container mới của $1"; tail -n 15 "$NHAT_KY" | sed 's/^/    /'; } >&2
    for id in $them; do bo "$id"; done
    return 1
  fi
  echo "$them"
}

hong() {
  bao "LỖI: $2. 30 dòng cuối của bản mới:"
  docker logs --tail 30 "$1" 2>&1 | sed 's/^/    /' || true
  bo "$1"
  bao "đã bỏ bản mới, bản cũ vẫn phục vụ khách"
  exit 1
}

doi() {
  local svc="$1" cu cu_id moi id thua='' can=600 ma=0
  [ "$svc" = api ] || can=450
  CUA="$(cua_that)"
  [ -n "$CUA" ] || dung ".env đã bật cửa nhưng không có container cua nào giữ cổng 14000 và 14001. Chạy: bash tools/deploy/doi-ban.sh sua (không được thì: ... tat)"
  # Lượt trước có thể bị giết giữa lúc ghi đích và nạp lại: đưa nginx về đúng tệp, có trang rồi mới dọn.
  giu_dich "$svc" || dung "không còn container $svc nào để cửa trỏ tới, hoặc cửa không nạp lại được. Dựng lại rồi trỏ cửa: docker compose -f $COMPOSE_FILE up -d --no-build --no-deps $svc && bash tools/deploy/doi-ban.sh sua"
  cu="$(dich_tep "$svc")"
  cu_id="$(docker inspect -f '{{.Id}}' "$cu")"
  for id in $(chinh "$svc"); do [ "$id" = "$cu_id" ] || thua="$thua $id"; done
  if ! co_trang "$svc"; then
    # Sau mã 5 cửa có thể còn trỏ bản mới hỏng, và "bản thừa" chính là bản cũ còn lành.
    for id in $thua; do
      [ "$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null || true)" != healthy ] \
        || dung "$cu đang trả lỗi mà $(ten "$id") còn khoẻ. Trỏ cửa về nó trước: docker stop $cu && bash tools/deploy/doi-ban.sh sua $svc"
    done
    bao "CHÚ Ý: $cu đang trả lỗi, vẫn dựng bản mới để thay nó"
  fi
  if [ -n "$thua" ]; then
    cho_rut
    for id in $thua; do bao "dọn $svc thừa từ lần trước: $(ten "$id")"; bo "$id"; done
  fi
  du_ram "$svc" "${RAM_CAN_MB:-$can}" || dung "không đủ RAM để chạy song song. Giải phóng RAM, hoặc hạ RAM_CAN_MB nếu chấp nhận" 3
  id="$(chay_them "$svc")" || exit 1
  moi="$(ten "$id")"
  bao "$svc mới: $moi, bản cũ $cu vẫn phục vụ"
  cho_khoe "$id" || hong "$id" "$svc mới không khoẻ trong ${CHO_KHOE} giây"
  bao "$svc mới đã khoẻ"
  doi_dich "$svc" "$moi" || ma=$?
  [ "$ma" != 2 ] || dung "$svc mới không trả trang và không chắc cửa đã trỏ về $cu, giữ cả hai. Chạy: docker stop $moi && bash tools/deploy/doi-ban.sh sua $svc" 5
  [ "$ma" = 0 ] || hong "$id" "$svc mới khoẻ nhưng không trả trang qua cửa"
  cho_rut
  bo "$cu"
  bao "$svc: xong, đã tắt $cu"
}

# Cửa chưa bật: bỏ phần thừa của một lượt `bat` bị giết giữa chừng, chỉ giữ container đang giữ cổng của máy.
don_do_dang() {
  local s id giu
  docker rm -f cua-tam >/dev/null 2>&1 || true
  for id in $(chinh cua); do bo "$id"; done
  for s in api web; do
    giu="$(giu_cong "$s" "$(cong_may "$s")")"
    [ -n "$giu" ] || continue
    for id in $(chinh "$s"); do
      [ "$id" = "$giu" ] || { bao "dọn $s thừa từ lần bật cửa dở dang: $(ten "$id")"; bo "$id"; }
    done
  done
}

doi_thang() {
  bao "cửa chưa bật: thay thẳng $1, có vài giây ngắt"
  don_do_dang
  dc up -d --no-build --no-deps "$1" 2>&1 | tail -n 2
  cho_khoe "$(moi_nhat "$1")" || { bao "LỖI: $1 chưa khoẻ"; exit 1; }
  bao "$1 đã khoẻ"
}

BIEN_CUA='^(COMPOSE_PROFILES|API_HOST_PORT|WEB_HOST_PORT|API_INTERNAL_URL)='
# Biến toàn cục vì quay_ve chạy ở bẫy EXIT, ngoài tầm của biến local.
API_CU='' WEB_CU='' ENV_SAO=''

# .env giữ mọi khoá bí mật: viết ra tệp bên cạnh rồi đổi tên, chết lúc nào cũng còn một tệp nguyên vẹn. `cp -p` giữ chủ sở hữu và quyền.
thay_env() {
  cp -p .env .env.bak.moi
  cat > .env.bak.moi
  mv .env.bak.moi .env
}
sao_env() {
  ENV_SAO=".env.bak.cua.$(date +%Y%m%d-%H%M%S)"
  cp -p .env "$ENV_SAO"
}

# Hỏng ở bất kỳ bước nào của `bat`: trả .env, bật lại đúng hai container cũ, bỏ mọi thứ vừa tạo.
quay_ve() {
  local s id
  trap - EXIT
  set +e
  bao "LỖI khi bật cửa: quay về cách cũ. Cuối nhật ký:"
  { cat "$NHAT_KY"; docker logs cua-tam 2>&1; } | tail -n 20 | sed 's/^/    /'
  docker rm -f cua-tam >/dev/null 2>&1
  for id in $(chinh cua); do bo "$id"; done
  docker start "$API_CU" "$WEB_CU" >/dev/null
  thay_env < "$ENV_SAO"
  for s in api web; do
    for id in $(chinh "$s"); do
      case "$(ten "$id")" in "$API_CU" | "$WEB_CU") ;; *) bo "$id" ;; esac
    done
  done
  rm -f "$NHAT_KY"
  bao "đã quay về: $API_CU giữ cổng 14001, $WEB_CU giữ cổng 14000"
  exit 1
}

bat() {
  local t0 id
  ! cua_da_bat || dung "cửa đã bật rồi. Kiểm: ... kiem; hỏng thì: ... sua, hoặc ... tat rồi bật lại"
  ! grep -qE "$BIEN_CUA" .env || dung ".env đã có một trong các biến COMPOSE_PROFILES, API_HOST_PORT, WEB_HOST_PORT, API_INTERNAL_URL: xem tay trước"
  API_CU="$(giu_cong api 14001)"
  WEB_CU="$(giu_cong web 14000)"
  [ -n "$API_CU" ] && [ -n "$WEB_CU" ] || dung "cần api đang giữ cổng 14001 và web đang giữ cổng 14000"
  API_CU="$(ten "$API_CU")"
  WEB_CU="$(ten "$WEB_CU")"
  # Container dựng theo nhãn: nhãn đã sang bản chưa lên thì `bat` sẽ lên luôn bản đó và api tự migrate mà chưa ai backup.
  { dung_nhan "$API_CU" && dung_nhan "$WEB_CU"; } || dung "nhãn image api hoặc web đã trỏ bản khác bản đang chạy: lên xong bản đó hoặc gắn lại nhãn cũ rồi mới bật cửa"
  don_do_dang
  du_ram "cả api và web" "${RAM_CAN_MB:-1100}" || dung "không đủ RAM để chạy song song cả api và web" 3
  # Biến môi trường thắng .env. Tệp .env chỉ đổi ngay trước lúc trao cổng: bị giết trước đó thì mọi lệnh sau vẫn chạy theo cách cũ.
  export COMPOSE_PROFILES=cua API_HOST_PORT='' WEB_HOST_PORT='' API_INTERNAL_URL=http://cua:3001
  dc pull -q cua
  sao_env
  trap quay_ve EXIT

  # Cửa tạm không giữ cổng của máy, chỉ mang tên `cua` trong mạng để web mới gọi được API trước khi trao cổng.
  dc run --rm --no-deps -T -u 0 --entrypoint sh cua -c "echo 'set \$dich_api $API_CU:3001;' > /cua-dich/api.conf; echo 'set \$dich_web $WEB_CU:3000;' > /cua-dich/web.conf" >>"$NHAT_KY" 2>&1
  dc run -d --no-deps --use-aliases --name cua-tam cua >>"$NHAT_KY" 2>&1
  CUA=cua-tam
  xac_nhan api "$API_CU"
  id="$(chay_them api)"
  cho_khoe "$id"
  doi_dich api "$(ten "$id")"
  id="$(chay_them web)"
  cho_khoe "$id"
  doi_dich web "$(ten "$id")"
  dc create --no-build cua >>"$NHAT_KY" 2>&1
  id="$(chinh cua)"

  bao "trao cổng: khách bị ngắt từ đây"
  { cat "$ENV_SAO"; [ -z "$(tail -c1 "$ENV_SAO")" ] || echo; printf 'COMPOSE_PROFILES=cua\nAPI_HOST_PORT=\nWEB_HOST_PORT=\nAPI_INTERNAL_URL=http://cua:3001\n'; } | thay_env
  t0=$SECONDS
  docker stop -t 10 "$WEB_CU" "$API_CU" >/dev/null
  docker start "$id" >>"$NHAT_KY" 2>&1
  CUA="$(cua_that)"
  xac_nhan api "$(dich_tep api)"
  xac_nhan web "$(dich_tep web)"
  bao "trao cổng xong, ngắt tối đa $((SECONDS - t0)) giây"
  trap 'rm -f "$NHAT_KY"' EXIT
  docker rm -f cua-tam "$WEB_CU" "$API_CU" >/dev/null
  bao "đã bật cửa. Bản .env trước đó: $ENV_SAO"
  bao "VIỆC TIẾP: chạy bash tools/deploy/doi-ban.sh api một lần, để container api nhận .env mới (không ngắt)"
  [ -z "$(dc ps -q --status running zalo-bridge 2>/dev/null || true)" ] || bao "GỢI Ý: zalo-bridge còn gọi thẳng tên api; lần tạo lại kế tiếp nó tự đi qua cửa"
}

tat() {
  local s id
  # `up` dựng container theo nhãn, như lý do ở `bat`.
  for s in api web; do
    id="$(moi_nhat "$s")"
    [ -z "$id" ] || dung_nhan "$id" || dung "nhãn image $s trỏ bản khác bản đang chạy: gắn lại nhãn cũ (docker tag $(docker inspect -f '{{.Image}}' "$id") $(docker inspect -f '{{.Config.Image}}' "$id")) rồi chạy lại"
  done
  trap 'bao "LỖI khi bỏ cửa. Chạy lại: bash tools/deploy/doi-ban.sh tat"; rm -f "$NHAT_KY"' EXIT
  bao "bỏ cửa: khách bị ngắt tới khi api và web mở cổng lại"
  if grep -qE "$BIEN_CUA" .env; then
    sao_env
    grep -vE "$BIEN_CUA" "$ENV_SAO" | thay_env
  fi
  docker rm -f cua-tam >/dev/null 2>&1 || true
  for id in $(chinh cua); do docker rm -f "$id" >/dev/null; done
  dc up -d --no-build --no-deps api web 2>&1 | tail -n 4
  for s in api web; do cho_khoe "$(moi_nhat "$s")" || { bao "$s chưa khoẻ"; exit 1; }; done
  trap 'rm -f "$NHAT_KY"' EXIT
  bao "đã về cách cũ: api giữ 14001, web giữ 14000.${ENV_SAO:+ Bản .env trước đó: $ENV_SAO}"
}

sua() {
  local s
  cua_da_bat || { bao "cửa chưa bật: không có gì để sửa"; return 0; }
  CUA="$(cua_that)"
  if [ -z "$CUA" ]; then
    bao "cửa không chạy, bật lại"
    dc up -d --no-build --no-deps cua 2>&1 | tail -n 3 || true
    CUA="$(cua_that)"
    [ -n "$CUA" ] || dung "không bật được cửa (thường vì container cũ còn giữ cổng). Về cách cũ: bash tools/deploy/doi-ban.sh tat"
    docker rm -f cua-tam >/dev/null 2>&1 || true
  fi
  for s in ${MOT:-api web}; do
    sua_dich "$s" || { bao "LỖI: cửa chưa lấy được trang $s"; exit 1; }
    bao "cửa: $s -> $(dich_tep "$s")"
  done
  # Tiến trình cũ còn nhận yêu cầu trên kết nối Apache giữ sẵn (keepalive_min_timeout) và gửi về đích cũ đã mất: chưa rút hết thì khách còn thấy 502.
  cho_rut
}

kiem() {
  local s ma=0
  cua_da_bat || { bao "cửa chưa bật"; return 0; }
  CUA="$(cua_that)"
  [ -n "$CUA" ] || dung ".env đã bật cửa nhưng không có container cua nào giữ cổng 14000 và 14001. Chạy: bash tools/deploy/doi-ban.sh sua (không được thì: ... tat)"
  for s in api web; do
    { khai_dung "$s" "$(dich_tep "$s")" && docker inspect -f '{{.Id}}' "$(dich_tep "$s")" >/dev/null 2>&1; } \
      || dung "cửa trỏ $s tới '$(dich_tep "$s")', không còn container đó hoặc nginx chưa nạp. Chạy: bash tools/deploy/doi-ban.sh sua"
    co_trang "$s" || { bao "CHÚ Ý: cửa lành nhưng $s ($(dich_tep "$s")) đang trả lỗi: thay hoặc lùi bản bằng doi-ban.sh $s"; ma=4; }
  done
  bao "cửa: api -> $(dich_tep api), web -> $(dich_tep web)"
  return "$ma"
}

xem() {
  local s
  if cua_da_bat; then bao "cửa: bật"; else bao "cửa: chưa bật"; fi
  CUA="$(cua_that)"
  [ -z "$CUA" ] || for s in api web; do echo "  $s -> $(dich_tep "$s")"; done
  dc ps -a --format 'table {{.Name}}\t{{.Service}}\t{{.Status}}'
  # shellcheck disable=SC2046 # tách từ có chủ ý: mỗi id một tham số
  docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}' $(dc ps -q)
  [ ! -r "$MEMINFO" ] || grep -E '^(MemTotal|MemAvailable|SwapFree):' "$MEMINFO"
}

case "$LENH" in
  api | web) khoa "$LENH"; if cua_da_bat; then doi "$LENH"; else doi_thang "$LENH"; fi ;;
  bat | tat | sua) khoa api web; "$LENH" ;;
  kiem | xem) "$LENH" ;;
esac
