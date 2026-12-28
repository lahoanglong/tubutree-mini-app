#!/usr/bin/env bash
# Mỗi ngày một lần, sau cron sao lưu: mã hoá bản tubutree_*_cron.sql.gz mới nhất rồi gửi sang máy chủ thứ hai (nhan-may-khac.sh nhận).
# Mã hoá bằng remote rclone crypt đã có trên máy, nên giải mã bằng đúng hai mật khẩu của bản trên Google Drive. Bản chưa mã hoá không rời máy.
# Cấu hình ở tệp MAY_KHAC_CONF (mặc định /etc/tubutree-may-khac/gui.conf, quyền 600), không nằm trong repo:
#   CRYPT_REMOTE  tên remote crypt, không có dấu hai chấm     DICH_SSH  tài khoản@máy nhận     CONG  cổng ssh
#   KHOA          khoá riêng chỉ dùng cho việc này            KNOWN_HOSTS  tệp chứa khoá máy nhận
#   BACKUP_DIR (/var/backups/tubutree)   TAM (/var/tmp)   TUOI_TOI_DA_GIO (8)
# Mã thoát: 0 máy nhận đã giữ đúng bản; 1 sai cấu hình; 2 không có bản tốt để gửi; 3 không gửi được.
# Script này chỉ ghi log. Không có bản mới sang thì máy nhận tự báo Zalo (canh-may-khac.sh), nên máy Tubu không phải giữ khoá Zalo.
set -euo pipefail
umask 077
export LC_ALL=C

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }
die() { log "ERROR: $2" >&2; exit "$1"; }

CONF="${MAY_KHAC_CONF:-/etc/tubutree-may-khac/gui.conf}"
[ -r "$CONF" ] || die 1 "không đọc được tệp cấu hình"
MODE="$(stat -c %a "$CONF" 2>/dev/null || stat -f %Lp "$CONF")"
case "$MODE" in *00) ;; *) die 1 "tệp cấu hình phải có quyền 600" ;; esac
# shellcheck disable=SC1090
. "$CONF"
for v in CRYPT_REMOTE DICH_SSH CONG KHOA KNOWN_HOSTS; do [ -n "${!v:-}" ] || die 1 "thiếu $v trong tệp cấu hình"; done
BACKUP_DIR="${BACKUP_DIR:-/var/backups/tubutree}"
TUOI_TOI_DA_GIO="${TUOI_TOI_DA_GIO:-8}"
[ "$(rclone listremotes --long | awk -v n="$CRYPT_REMOTE:" '$1 == n { print $2 }')" = crypt ] ||
  die 1 "remote không phải loại crypt, không gửi"

# Bản mới nhất có thể đang ghi dở hoặc hỏng: lùi về bản tốt kế trước trong hạn.
SRC=""
while IFS= read -r f; do
  if [ -n "$f" ] && gzip -t "$f" 2>/dev/null; then SRC="$f"; break; fi
  [ -z "$f" ] || log "WARN: bỏ qua $(basename "$f"), gzip -t không đạt" >&2
done <<<"$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'tubutree_*_cron.sql.gz' -size +0c -mmin "-$((TUOI_TOI_DA_GIO * 60))" | sort -r)"
[ -n "$SRC" ] || die 2 "không có bản sao lưu cron nào còn tốt trong $TUOI_TOI_DA_GIO giờ qua, xem log của backup-db.sh"
NAME="$(basename "$SRC")"
# Mỗi lần mã hoá ra tệp khác nhau, nên gửi lại một bản đã có thì máy nhận sẽ từ chối.
if [ "$(cut -d' ' -f2 "$BACKUP_DIR/.last-may-khac-ok" 2>/dev/null || true)" = "$NAME" ]; then log "OK: $NAME đã gửi từ trước"; exit 0; fi

S="$(mktemp -d "${TAM:-/var/tmp}/may-khac.XXXXXX")"
trap 'rm -rf "$S"' EXIT
# filename_encryption=off chỉ đổi cách đặt tên (thêm .bin); nội dung vẫn mã hoá bằng khoá của remote.
KHO_TAM="$CRYPT_REMOTE,remote=$S,filename_encryption=off:$NAME"
OUT="$S/$NAME.bin"
rclone copyto "$SRC" "$KHO_TAM" --retries 1 || die 2 "mã hoá $NAME lỗi"
[ -s "$OUT" ] && [ "$(head -c 6 "$OUT")" = RCLONE ] || die 2 "bản tạm của $NAME không phải bản đã mã hoá"
[ "$(rclone cat "$KHO_TAM" | sha256sum)" = "$(sha256sum < "$SRC")" ] || die 2 "giải mã thử $NAME không ra đúng bản gốc"

SIZE="$(wc -c < "$OUT" | tr -d ' ')"
SHA="$(sha256sum < "$OUT" | cut -d' ' -f1)"
for i in 1 2 3; do
  # Máy nhận tự tính SHA-256 trên tệp đã ghi rồi trả về; chỉ khớp mới coi là xong.
  TRA_LOI="$(ssh -T -p "$CONG" -i "$KHOA" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$KNOWN_HOSTS" \
    -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "$DICH_SSH" "nhan $NAME.bin $SIZE $SHA" < "$OUT" 2>"$S/loi" || true)"
  if [ "$TRA_LOI" = "OK $SHA" ]; then
    printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$NAME" > "$BACKUP_DIR/.last-may-khac-ok"
    log "OK: máy thứ hai đã giữ $NAME ($SIZE byte), SHA-256 khớp"
    exit 0
  fi
  # Chỉ ghi câu trả lời của nhan-may-khac.sh: lỗi của ssh có thể chứa địa chỉ máy.
  log "WARN: lần $i chưa được: $(grep -m1 '^TU CHOI' "$S/loi" || echo 'lỗi kết nối hoặc máy nhận không xác nhận')" >&2
  [ "$i" = 3 ] || sleep 60
done
die 3 "không gửi được $NAME sang máy thứ hai"
