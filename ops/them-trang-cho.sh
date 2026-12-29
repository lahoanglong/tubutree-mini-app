#!/usr/bin/env bash
# Chép khối TRANG CHỜ từ ops/vietnix-vhost-apex.conf.cutover vào vhost tubutree.com đang chạy. Chạy TRÊN VPS, quyền root, một lần, TRƯỚC khi thay web.
#
#   bash ops/them-trang-cho.sh            # chỉ xem phần sẽ đổi
#   bash ops/them-trang-cho.sh --apply    # sao lưu, chèn, configtest, graceful; hỏng bước nào thì đặt lại tệp cũ
#
# Không chép đè cả tệp: vhost đang chạy có luật riêng mà mẫu trong repo không có. Chạy lại thì thay khối cũ, không nhân đôi.
# Mã thoát: 0 xong, 1 hỏng (đã đặt lại tệp cũ), 2 chưa đủ điều kiện (chưa đổi gì).
set -uo pipefail

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APACHECTL="${APACHECTL:-/www/server/apache/bin/apachectl}"
VHOST="${VHOST:-/www/server/panel/vhost/apache/tubutree.com.conf}"
SRC="${SRC:-$SELF_DIR/vietnix-vhost-apex.conf.cutover}"
# Ngoài thư mục vhost: Apache nạp mọi tệp *.conf ở đó.
BACKUP_DIR="${BACKUP_DIR:-/opt/backups/tubutree-vhost}"
CHECK_URL="${CHECK_URL:-https://tubutree.com/}"
CHECK_RESOLVE="${CHECK_RESOLVE:-tubutree.com:443:127.0.0.1}"

NEW="$(mktemp)"
BLOCK="$(mktemp)"
trap 'rm -f "$NEW" "$BLOCK"' EXIT
stop() { echo "[FAIL] $1. Chưa đổi gì."; exit 2; }

[ -f "$SRC" ] || stop "thiếu mẫu $SRC"
[ -f "$VHOST" ] || stop "thiếu vhost $VHOST"
sed -n '/# >>> TRANG CHỜ/,/# <<< TRANG CHỜ/p' "$SRC" > "$BLOCK"
[ "$(grep -c 'ErrorDocument' "$BLOCK")" = 3 ] || stop "mẫu không có đủ khối TRANG CHỜ"
[ "$(grep -cE '^[[:space:]]*ProxyPass / ' "$VHOST")" = 1 ] || stop "vhost phải có đúng một dòng 'ProxyPass / '"
[ "$(grep -c '# >>> TRANG CHỜ' "$VHOST")" = "$(grep -c '# <<< TRANG CHỜ' "$VHOST")" ] || stop "khối TRANG CHỜ trong vhost bị cụt"

awk -v block="$BLOCK" '
  /# >>> TRANG CHỜ/ { skip = 1 }
  !skip && /^[[:space:]]*ProxyPass \/ / { while ((getline line < block) > 0) print line }
  !skip { print }
  /# <<< TRANG CHỜ/ { skip = 0 }
' "$VHOST" > "$NEW" || stop "không dựng được vhost mới"
# Ngoài khối TRANG CHỜ, vhost mới phải giống hệt vhost đang chạy (đĩa đầy giữa chừng thì tệp bị cụt mà configtest vẫn qua).
outside() { sed '/# >>> TRANG CHỜ/,/# <<< TRANG CHỜ/d' "$1"; }
[ "$(outside "$NEW")" = "$(outside "$VHOST")" ] && [ "$(grep -c '^ *ErrorDocument' "$NEW")" -ge 3 ] || stop "vhost mới bị thiếu nội dung"

if cmp -s "$VHOST" "$NEW"; then echo "[PASS] vhost đã có trang chờ, không cần đổi"; exit 0; fi
diff "$VHOST" "$NEW" | cut -c1-140
if [ "${1:-}" != --apply ]; then echo "Chưa đổi gì (chạy lại với --apply để cài)."; exit 0; fi

"$APACHECTL" -t >/dev/null 2>&1 || stop "configtest hỏng TRƯỚC khi chèn"
mkdir -p "$BACKUP_DIR" || stop "không tạo được $BACKUP_DIR"
SAVED="$BACKUP_DIR/$(basename "$VHOST").$(date +%Y%m%d-%H%M%S)"
cp -p "$VHOST" "$SAVED" || stop "không sao lưu được vhost"

undo() {
  if cat "$SAVED" > "$VHOST" && "$APACHECTL" -t >/dev/null 2>&1 && "$APACHECTL" -k graceful >/dev/null 2>&1; then
    echo "[FAIL] $1. Đã đặt lại tệp cũ từ $SAVED"
  else
    echo "[FAIL] $1. KHÔNG tự đặt lại được, phải làm tay: cat $SAVED > $VHOST && $APACHECTL -t && $APACHECTL -k graceful"
  fi
  exit 1
}
cat "$NEW" > "$VHOST" || undo "không ghi được vhost"
"$APACHECTL" -t || undo "configtest hỏng với khối mới"
"$APACHECTL" -k graceful || undo "graceful lỗi"
sleep 1
code="$(curl -sk --max-time 20 -o /dev/null -w '%{http_code}' --resolve "$CHECK_RESOLVE" "$CHECK_URL")"
[ "$code" = 200 ] || undo "$CHECK_URL trả $code sau graceful"
echo "[PASS] đã chèn trang chờ; bản cũ ở $SAVED"
