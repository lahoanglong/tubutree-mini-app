#!/usr/bin/env bash
# Lệnh cố định (command="...",restrict trong authorized_keys) của tài khoản nhận bản sao lưu Tubu trên máy thứ hai.
# Người gửi chỉ làm được một việc: thêm một tệp ĐÃ MÃ HOÁ, tên đúng mẫu, vào thư mục nhận. Không đọc, liệt kê, xoá hay ghi đè được.
# Gọi: nhan-may-khac.sh <thư mục>, yêu cầu ở SSH_ORIGINAL_COMMAND: "nhan <tên>.bin <số byte> <sha256>", nội dung ở stdin.
# Phải chạy trong flock (xem README): giới hạn số bản mỗi ngày chỉ đúng khi mỗi lúc có một lượt nhận.
set -euo pipefail
umask 077
export LC_ALL=C

GIU=14
MOI_NGAY=3                               # khoá gửi bị lộ cũng không đẩy hết bản cũ ra trong một đêm
TOI_DA_BYTE=$((2 * 1024 * 1024 * 1024))
GIU_TRONG_KB="${GIU_TRONG_KB:-5242880}"  # chừa 5 GB cho các dịch vụ khác của máy này

tu_choi() { echo "TU CHOI: $1" >&2; exit 1; }
ngay() { date -d "@$1" +%Y%m%d 2>/dev/null || date -r "$1" +%Y%m%d; }

cd -- "${1:?thiếu thư mục nhận}"
RE='^nhan (tubutree_([0-9]{8})_[0-9]{6}_cron\.sql\.gz\.bin) ([1-9][0-9]{0,9}) ([0-9a-f]{64})$'
[[ "${SSH_ORIGINAL_COMMAND:-}" =~ $RE ]] || tu_choi "lenh khong hop le"
NAME="${BASH_REMATCH[1]}" DAY="${BASH_REMATCH[2]}" SIZE="${BASH_REMATCH[3]}" SHA="${BASH_REMATCH[4]}"

NOW="$(date +%s)"
case "$DAY" in
  "$(ngay $((NOW - 86400)))" | "$(ngay "$NOW")" | "$(ngay $((NOW + 86400)))") ;;
  *) tu_choi "ngay trong ten lech qua mot ngay" ;;
esac
[ "$SIZE" -le "$TOI_DA_BYTE" ] || tu_choi "tep qua lon"
if [ -e "$NAME" ]; then
  [ "$(sha256sum < "$NAME" | cut -d' ' -f1)" = "$SHA" ] || tu_choi "da co ban khac cung ten"
  echo "OK $SHA"
  exit 0
fi
[ "$(find . -maxdepth 1 -name 'tubutree_*.bin' -mmin -1200 | wc -l)" -lt "$MOI_NGAY" ] || tu_choi "du so ban trong ngay"
[ "$(df -Pk . | awk 'NR == 2 { print $4 }')" -ge $((GIU_TRONG_KB + SIZE / 1024)) ] || tu_choi "o dia sap day"

find . -maxdepth 1 -name '.dang-nhan.*' -mmin +60 -delete
PART="$(mktemp ./.dang-nhan.XXXXXX)"
trap 'rm -f "$PART"' EXIT
head -c $((SIZE + 1)) > "$PART"
[ "$(wc -c < "$PART" | tr -d ' ')" = "$SIZE" ] || tu_choi "thieu hoac thua byte"
[ "$(head -c 6 "$PART")" = RCLONE ] || tu_choi "tep chua ma hoa"
[ "$(sha256sum < "$PART" | cut -d' ' -f1)" = "$SHA" ] || tu_choi "sai SHA-256"
echo "$SHA" > "$NAME.sha256"
ln "$PART" "$NAME" || tu_choi "khong ghi duoc tep"
sync

# Dọn sau khi bản mới đã nằm yên. Tên có ngày giờ nên xếp theo tên là xếp theo thời gian.
find . -maxdepth 1 -type f -name 'tubutree_*_cron.sql.gz.bin' | sort -r | tail -n +$((GIU + 1)) |
  while IFS= read -r old; do rm -f -- "$old" "$old.sha256"; done
echo "OK $(sha256sum < "$NAME" | cut -d' ' -f1)"
