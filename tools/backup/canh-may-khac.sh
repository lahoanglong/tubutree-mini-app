#!/usr/bin/env bash
# Chạy trên máy thứ hai, mỗi giờ ban ngày: bản sao lưu Tubu mới nhất phải dưới TUOI_TOI_DA_GIO giờ và còn nguyên SHA-256; không thì nhắn Zalo cho chủ.
# Canh ở máy nhận để vẫn báo được khi chính máy Tubu, cron hoặc đường mạng của nó hỏng. Mỗi ngày tối đa một tin; gửi hỏng thì lượt sau gửi lại.
#   canh-may-khac.sh          kiểm, chỉ nhắn khi có lỗi
#   canh-may-khac.sh --thu    gửi một tin thử
# Cấu hình ở tệp MAY_KHAC_CONF (mặc định /etc/tubutree-may-khac/canh.conf, quyền 600), không nằm trong repo:
#   KHO  thư mục nhận     ZALO_URL  cổng gửi     ZALO_ENV  tệp có dòng BRIDGE_SECRET=     ZALO_NGUOI_NHAN
#   TRANG_THAI (/var/lib/tubutree-may-khac)      TUOI_TOI_DA_GIO (26)
# Mã thoát: 0 ổn; 1 sai cấu hình; 2 có lỗi, chủ đã được báo trong ngày; 3 chưa nhắn được cho chủ.
set -euo pipefail
umask 077
export LC_ALL=C

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }
CONF="${MAY_KHAC_CONF:-/etc/tubutree-may-khac/canh.conf}"
[ -r "$CONF" ] || { log "ERROR: không đọc được tệp cấu hình" >&2; exit 1; }
# shellcheck disable=SC1090
. "$CONF"
for v in KHO ZALO_URL ZALO_ENV ZALO_NGUOI_NHAN; do [ -n "${!v:-}" ] || { log "ERROR: thiếu $v trong tệp cấu hình" >&2; exit 1; }; done
TRANG_THAI="${TRANG_THAI:-/var/lib/tubutree-may-khac}"
TUOI_TOI_DA_GIO="${TUOI_TOI_DA_GIO:-26}"
HOM_NAY="$(date +%Y%m%d)"
mkdir -p "$TRANG_THAI"

nhan_zalo() { # <nội dung> <khoá chống gửi trùng>
  local secret body reply
  secret="$(sed -n 's/^BRIDGE_SECRET=//p' "$ZALO_ENV" | head -1 | tr -d "\"'\r")"
  # Hai lớp json.dumps: lớp trong là thân tin, lớp ngoài là chuỗi có ngoặc kép cho tệp cấu hình của curl.
  body="$(PYTHONUTF8=1 python3 -c 'import json,sys; print(json.dumps(json.dumps({"threadId": sys.argv[1], "isGroup": False, "message": sys.argv[2], "idempotencyKey": sys.argv[3]})))' "$ZALO_NGUOI_NHAN" "$1" "$2")"
  # Khoá đi qua stdin của curl để không hiện trong danh sách tiến trình.
  reply="$(printf 'header = "Content-Type: application/json"\nheader = "Authorization: Bearer %s"\ndata = %s\n' "$secret" "$body" | curl -sS -m 30 -K - "$ZALO_URL" || true)"
  grep -qE '"success" *: *true' <<<"$reply"
}

if [ "${1:-}" = --thu ]; then
  nhan_zalo "TubuTree: tin thử của máy canh bản sao lưu. Không cần làm gì." "tubu-may-khac-thu-$(date +%s)" || { log "ERROR: không gửi được tin thử" >&2; exit 3; }
  log "OK: đã gửi tin thử"
  exit 0
fi

# `|| true`: thư mục nhận mất hẳn cũng phải đi tiếp tới chỗ nhắn chủ, không được dừng ở đây.
BANS="$(find "$KHO" -maxdepth 1 -type f -name 'tubutree_*_cron.sql.gz.bin' | sort | tail -2 || true)"
NEW="$(tail -1 <<<"$BANS")"; TRUOC="$(head -1 <<<"$BANS")"
LOI=""
if [ -z "$NEW" ]; then
  LOI="chưa có bản sao lưu nào ở máy thứ hai"
else
  T="$(basename "$NEW")"; T="${T#tubutree_}"; D="${T%%_*}"; H="${T#*_}"; H="${H%%_*}"
  # Tuổi tính theo giờ trong tên (lúc chụp dữ liệu), không theo lúc chép.
  MOC="$(date -d "${D:0:4}-${D:4:2}-${D:6:2} ${H:0:2}:${H:2:2}:${H:4:2}" +%s 2>/dev/null || date -j -f %Y%m%d%H%M%S "$D$H" +%s)"
  if [ $(($(date +%s) - MOC)) -gt $((TUOI_TOI_DA_GIO * 3600)) ]; then
    LOI="máy thứ hai chưa nhận bản sao lưu mới, bản gần nhất lúc ${H:0:2}:${H:2:2} ngày ${D:6:2}/${D:4:2}"
  elif [ "$(sha256sum < "$NEW" | cut -d' ' -f1)" != "$(cat "$NEW.sha256" 2>/dev/null)" ]; then
    LOI="bản sao lưu mới nhất ở máy thứ hai bị hỏng"
  elif [ $(($(wc -c < "$NEW") * 2)) -lt "$(wc -c < "$TRUOC")" ]; then
    LOI="bản sao lưu mới nhất nhỏ hơn một nửa bản trước, có thể thiếu dữ liệu"
  fi
fi

if [ -z "$LOI" ]; then log "OK: $(basename "$NEW")"; exit 0; fi
log "ERROR: $LOI" >&2
[ "$(cat "$TRANG_THAI/da-bao" 2>/dev/null || true)" != "$HOM_NAY" ] || exit 2
nhan_zalo "TubuTree: $LOI. Web vẫn chạy bình thường. Nhờ người trực máy xem lại." "tubu-may-khac-$HOM_NAY" ||
  { log "ERROR: chưa nhắn được Zalo, lượt sau gửi lại" >&2; exit 3; }
echo "$HOM_NAY" > "$TRANG_THAI/da-bao"
exit 2
