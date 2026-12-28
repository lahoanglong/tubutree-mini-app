#!/usr/bin/env bash
# Kiểm ba script chép bản sao lưu sang máy thứ hai (gui-may-khac.sh, nhan-may-khac.sh, canh-may-khac.sh) bằng `ssh`, `rclone`, `curl` giả.
# ssh giả gọi thẳng nhan-may-khac.sh như lệnh cố định của sshd, nên cả đường gửi và nhận chạy mã thật. Không cần mạng, Docker hay khoá.
#   bash tools/backup/test-may-khac.sh
set -uo pipefail
export LC_ALL=C
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
FAILED=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: mong '$3', thực tế '$2'"; FAILED=1; fi; }
has() { if grep -qF -- "$3" <<<"$2"; then echo "ok   $1"; else echo "FAIL $1: thiếu '$3' trong: $2"; FAILED=1; fi; }
lacks() { if grep -qF -- "$3" <<<"$2"; then echo "FAIL $1: không được có '$3'"; FAILED=1; else echo "ok   $1"; fi; }
sha() { sha256sum < "$1" | cut -d' ' -f1; }
ngay() { date -d "@$1" "+$2" 2>/dev/null || date -r "$1" "+$2"; }
so_ban() { find "$1" -maxdepth 1 -name '*.bin' | wc -l | tr -d ' '; }
co_gui() { if [ -s "$CURL_LOG" ]; then echo gui; fi; }
NOW=$(date +%s)
ten() { echo "tubutree_$(ngay "$1" %Y%m%d_%H%M%S)_cron.sql.gz"; }

mkdir "$W/bin"
# rclone giả: "mã hoá" = tiêu đề RCLONE\0\0 + nội dung dịch một byte; `cat` làm ngược lại. RC_HONG=1: bản mã hoá không giải ra đúng.
cat > "$W/bin/rclone" <<'S'
#!/usr/bin/env bash
dich() { local x="${1#*,remote=}"; local d="${x%%,*}"; echo "$d/${x##*:}.bin"; }
case "$1" in
  listremotes) echo "kho: ${RC_LOAI:-crypt}" ;;
  copyto) { printf 'RCLONE\0\0'; tr '\000-\377' '\001-\377\000' < "$2"; [ "${RC_HONG:-0}" = 0 ] || printf x; } > "$(dich "$3")" ;;
  cat) tail -c +9 "$(dich "$2")" | tr '\001-\377\000' '\000-\377' ;;
esac
S
# ssh giả: tham số cuối là lệnh máy gửi yêu cầu. SSH_DUT=n: n lần đầu chỉ chuyển 100 byte rồi đứt.
cat > "$W/bin/ssh" <<'S'
#!/usr/bin/env bash
echo x >> "$SSH_DEM"; printf '%s\n' "$*" >> "$SSH_DEM.lenh"
export SSH_ORIGINAL_COMMAND="${!#}"
if [ "$(wc -l < "$SSH_DEM")" -le "${SSH_DUT:-0}" ]; then head -c 100 | bash "$NHAN" "$KHO"; echo "ssh: connect to host may-hai" >&2; exit 255; fi
[ "${SSH_NOI_DOI:-0}" = 0 ] || { cat >/dev/null; echo "OK 0000"; exit 0; }
exec bash "$NHAN" "$KHO"
S
cat > "$W/bin/curl" <<'S'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$CURL_LOG.argv"; cat >> "$CURL_LOG"
[ -n "${CURL_TRA:-}" ] || CURL_TRA='{"success":true}'
echo "$CURL_TRA"
S
printf '#!/bin/sh\n:\n' > "$W/bin/sleep"
chmod +x "$W"/bin/*
export PATH="$W/bin:$PATH" NHAN="$HERE/nhan-may-khac.sh" SSH_DEM="$W/ssh" CURL_LOG="$W/curl" KHO="$W/kho" GIU_TRONG_KB=0

moi() { rm -rf "$W/nguon" "$W/tam" "$KHO" "$SSH_DEM" "$SSH_DEM.lenh"; mkdir "$W/nguon" "$W/tam"; mkdir -m 700 "$KHO"; : > "$SSH_DEM"; }
tep_nguon() { head -c 5000 /dev/urandom | gzip > "$W/nguon/$(ten "$1")"; touch -t "$(ngay "$1" %Y%m%d%H%M)" "$W/nguon/$(ten "$1")"; }
cat > "$W/gui.conf" <<S
BACKUP_DIR=$W/nguon
TAM=$W/tam
CRYPT_REMOTE=kho
DICH_SSH=nhan@may-hai
CONG=2200
KHOA=$W/khoa
KNOWN_HOSTS=$W/known
S
chmod 600 "$W/gui.conf"
gui() { env MAY_KHAC_CONF="$W/gui.conf" "$@" bash "$HERE/gui-may-khac.sh" 2>&1; }
dau() { if [ -e "$W/nguon/.last-may-khac-ok" ]; then echo co-dau; fi; }
goi_ssh() { wc -l < "$SSH_DEM" | tr -d ' '; }

# --- gửi ---
moi; tep_nguon $((NOW - 90000)); tep_nguon $((NOW - 1800)); N=$(ten $((NOW - 1800)))
echo 'khong phai cron' > "$W/nguon/tubutree_$(ngay "$NOW" %Y%m%d_%H%M%S).sql.gz"
OUT=$(gui); RC=$?
check "gửi: thoát 0" "$RC" 0
check "gửi: máy nhận có đúng bản cron mới nhất" "$(cd "$KHO" && ls ./*.bin 2>/dev/null)" "./$N.bin"
check "gửi: bản nhận là bản đã mã hoá" "$(head -c 6 "$KHO/$N.bin" 2>/dev/null)" RCLONE
check "gửi: giải ra đúng bản gốc" "$(rclone cat "kho,remote=$KHO,x=y:$N" 2>/dev/null | sha256sum)" "$(sha256sum < "$W/nguon/$N")"
check "gửi: tệp .sha256 khớp" "$(cat "$KHO/$N.bin.sha256" 2>&1)" "$(sha "$KHO/$N.bin" 2>/dev/null)"
check "gửi: không để lại tệp tạm" "$(ls -A "$W/tam")" ""
has "gửi: ghi dấu thành công" "$(cat "$W/nguon/.last-may-khac-ok" 2>/dev/null)" "$N"
has "gửi: bắt buộc đúng khoá máy nhận" "$(cat "$SSH_DEM.lenh" 2>/dev/null)" "StrictHostKeyChecking=yes"

OUT=$(gui); RC=$?
check "chạy lại khi bản mới nhất đã gửi: thoát 0, không gửi nữa" "$RC/$(goi_ssh)" 0/1

moi; tep_nguon $((NOW - 1800)); OUT=$(gui SSH_DUT=2); RC=$?
check "đứt mạng hai lần: lần ba thành công" "$RC/$(so_ban "$KHO")" 0/1
check "đứt mạng: không để lại tệp dở" "$(find "$KHO" -name '.dang-nhan*' | wc -l | tr -d ' ')" 0
lacks "đứt mạng: log không lộ địa chỉ máy nhận" "$OUT" "may-hai"
moi; tep_nguon $((NOW - 1800)); OUT=$(gui SSH_DUT=9); RC=$?
check "đứt mạng mãi: thoát 3, không có bản, không ghi dấu" "$RC/$(so_ban "$KHO")/$(dau)" 3/0/
has "đứt mạng mãi: log có ERROR" "$OUT" ERROR
moi; tep_nguon $((NOW - 1800)); OUT=$(gui SSH_NOI_DOI=1); RC=$?
check "máy nhận trả mã SHA-256 khác: thoát 3, không ghi dấu" "$RC/$(dau)" 3/
moi; tep_nguon $((NOW - 1800)); OUT=$(gui RC_LOAI=drive); RC=$?
check "remote không phải crypt: thoát 1, không gọi ssh" "$RC/$(goi_ssh)" 1/0
moi; tep_nguon $((NOW - 1800)); OUT=$(gui RC_HONG=1); RC=$?
check "giải mã thử không khớp: thoát 2, không gọi ssh" "$RC/$(goi_ssh)" 2/0
moi; tep_nguon $((NOW - 90000)); OUT=$(gui); RC=$?
check "bản sao lưu mới nhất đã quá cũ: thoát 2" "$RC" 2
moi; OUT=$(gui); RC=$?; check "không có bản nào: thoát 2" "$RC" 2
moi; echo hong > "$W/nguon/$(ten $((NOW - 60)))"; OUT=$(gui); RC=$?; check "gzip hỏng: thoát 2" "$RC" 2
moi; tep_nguon $((NOW - 21600)); echo hong > "$W/nguon/$(ten $((NOW - 60)))"; OUT=$(gui); RC=$?
check "bản mới nhất hỏng: gửi bản tốt kế trước" "$RC/$(cd "$KHO" && ls ./*.bin 2>/dev/null)" "0/./$(ten $((NOW - 21600))).bin"
moi; tep_nguon $((NOW - 1800)); chmod 644 "$W/gui.conf"; OUT=$(gui); RC=$?; chmod 600 "$W/gui.conf"
check "tệp cấu hình người khác đọc được: thoát 1" "$RC" 1

# --- nhận ---
nhan() { SSH_ORIGINAL_COMMAND="$1" bash "$NHAN" "$KHO" 2>&1; }
goi() { printf 'RCLONE\0\0noi dung %s' "$1" > "$W/goi"; echo "nhan $(ten "$1").bin $(wc -c < "$W/goi" | tr -d ' ') $(sha "$W/goi")"; }
sach() { echo "$1/$(ls -A "$KHO")"; }
moi
for l in "" "ls" "cat /etc/passwd" "nhan ../../x.bin 5 $(printf '0%.0s' $(seq 64))" "xoa tat ca" "$(goi "$NOW"); id" "$(goi "$NOW")
id"; do
  OUT=$(nhan "$l" < "$W/goi"); RC=$?; check "nhận: từ chối lệnh '$(tr '\n' ' ' <<<"$l" | cut -c1-24)'" "$(sach $RC)" 1/
  has "nhận: có câu từ chối" "$OUT" "TU CHOI"
done
L=$(goi "$NOW"); OUT=$(nhan "$L" < /dev/null); RC=$?; check "nhận: thiếu byte thì từ chối" "$(sach $RC)" 1/
OUT=$(cat "$W/goi" "$W/goi" | nhan "$L"); RC=$?; check "nhận: thừa byte thì từ chối" "$(sach $RC)" 1/
tr n m < "$W/goi" > "$W/goi2"; OUT=$(nhan "$L" < "$W/goi2"); RC=$?; check "nhận: sai SHA-256 thì từ chối" "$(sach $RC)" 1/
gzip < "$W/goi" > "$W/ro"
OUT=$(nhan "nhan $(ten "$NOW").bin $(wc -c < "$W/ro" | tr -d ' ') $(sha "$W/ro")" < "$W/ro"); RC=$?; check "nhận: bản chưa mã hoá thì từ chối" "$(sach $RC)" 1/
for d in -5 5; do L=$(goi $((NOW + d * 86400))); OUT=$(nhan "$L" < "$W/goi"); RC=$?; check "nhận: tên lệch $d ngày thì từ chối" "$(sach $RC)" 1/; done
L=$(goi "$NOW"); OUT=$(GIU_TRONG_KB=99999999999 nhan "$L" < "$W/goi"); RC=$?; check "nhận: ổ sắp đầy thì từ chối" "$(sach $RC)" 1/
OUT=$(nhan "$L" < "$W/goi"); check "nhận: gói đúng" "$OUT" "OK $(sha "$W/goi")"
OUT=$(nhan "$L" < "$W/goi"); check "nhận: gửi lại đúng gói cũ vẫn OK" "$OUT/$(so_ban "$KHO")" "OK $(sha "$W/goi")/1"
printf 'RCLONE\0\0ban khac' > "$W/goi3"
OUT=$(nhan "nhan $(ten "$NOW").bin $(wc -c < "$W/goi3" | tr -d ' ') $(sha "$W/goi3")" < "$W/goi3"); RC=$?
check "nhận: không ghi đè bản đã có" "$RC/$(sha "$KHO/$(ten "$NOW").bin")" "1/$(sha "$W/goi")"
for i in 1 2; do L=$(goi $((NOW - i))); nhan "$L" < "$W/goi" > /dev/null; done
L=$(goi $((NOW - 3))); OUT=$(nhan "$L" < "$W/goi"); RC=$?; check "nhận: bản thứ tư trong 20 giờ bị từ chối" "$RC/$(so_ban "$KHO")" 1/3

moi
for i in $(seq 1 16); do
  m=$((NOW - i * 86400)); f="$KHO/$(ten $m).bin"; echo cu > "$f"; echo x > "$f.sha256"; touch -t "$(ngay $m %Y%m%d%H%M)" "$f"
done
touch "$KHO/tep-la"; L=$(goi "$NOW"); OUT=$(nhan "$L" < "$W/goi")
check "giữ 14 bản mới nhất" "$(so_ban "$KHO")/$(find "$KHO" -name '*.sha256' | wc -l | tr -d ' ')" 14/14
check "giữ 14: còn bản vừa nhận và bản 13 ngày trước" "$(ls "$KHO/$(ten "$NOW").bin" "$KHO/$(ten $((NOW - 13 * 86400))).bin" 2>/dev/null | wc -l | tr -d ' ')" 2
check "giữ 14: đã xoá bản 14 ngày trước, không đụng tệp lạ" "$(ls "$KHO/$(ten $((NOW - 14 * 86400))).bin" "$KHO/tep-la" 2>/dev/null)" "$KHO/tep-la"

# --- canh ---
printf 'A=1\nBRIDGE_SECRET=bi-mat-thu\n' > "$W/bridge.env"
cat > "$W/canh.conf" <<S
KHO=$KHO
TRANG_THAI=$W/tt
ZALO_URL=http://127.0.0.1:1/send
ZALO_ENV=$W/bridge.env
ZALO_NGUOI_NHAN=42
S
chmod 600 "$W/canh.conf"
canh() { : > "$CURL_LOG"; : > "$CURL_LOG.argv"; OUT=$(MAY_KHAC_CONF="$W/canh.conf" bash "$HERE/canh-may-khac.sh" "$@" 2>&1); RC=$?; }
dat() { moi; rm -rf "$W/tt"; local f; f="$KHO/$(ten "$1").bin"; printf 'RCLONE\0\0a' > "$f"; sha "$f" > "$f.sha256"; }
dat $((NOW - 7 * 3600)); canh; check "canh: bản 7 giờ thì im lặng" "$RC/$(co_gui)" 0/
dat $((NOW - 31 * 3600)); canh; check "canh: bản 31 giờ thì nhắn chủ" "$RC/$(co_gui)" 2/gui
DATA=$(sed -n 's/^data = //p' "$CURL_LOG" | PYTHONUTF8=1 python3 -c 'import json,sys; d=json.loads(json.loads(sys.stdin.read())); print(d["threadId"], d["isGroup"], "bản gần nhất lúc" in d["message"], len(d["idempotencyKey"]) > 8)' 2>&1)
check "canh: tin gửi là JSON đúng cho cổng Zalo" "$DATA" "42 False True True"
has "canh: có khoá trong phần gửi qua stdin" "$(cat "$CURL_LOG")" "Bearer bi-mat-thu"
lacks "canh: khoá Zalo không nằm trên dòng lệnh" "$(cat "$CURL_LOG.argv")" bi-mat-thu
lacks "canh: khoá Zalo không nằm trong log" "$OUT" bi-mat-thu
canh; check "canh: báo một lần mỗi ngày" "$RC/$(co_gui)" 2/
dat $((NOW - 31 * 3600)); export CURL_TRA='{"success":false}'; canh; check "canh: gửi Zalo hỏng thì thoát 3" "$RC" 3
unset CURL_TRA; canh; check "canh: lượt sau gửi lại" "$RC/$(co_gui)" 2/gui
dat $((NOW - 3600)); echo hong >> "$KHO/$(ten $((NOW - 3600))).bin"; canh; check "canh: tệp hỏng trên ổ thì báo" "$RC/$(co_gui)" 2/gui
moi; rm -rf "$W/tt"; canh; check "canh: chưa có bản nào thì báo" "$RC/$(co_gui)" 2/gui
moi; rm -rf "$W/tt" "$KHO"; canh; check "canh: mất cả thư mục nhận thì báo" "$RC/$(co_gui)" 2/gui
dat $((NOW - 25 * 3600)); canh; check "canh: bản 25 giờ còn trong hạn" "$RC/$(co_gui)" 0/
dat $((NOW - 27 * 3600)); canh; check "canh: bản 27 giờ thì báo" "$RC/$(co_gui)" 2/gui
dat $((NOW - 3600)); head -c 100 /dev/zero > "$KHO/$(ten $((NOW - 90000))).bin"; canh; check "canh: bản mới nhỏ hơn nửa bản trước thì báo" "$RC/$(co_gui)" 2/gui
dat $((NOW - 3600)); head -c 12 /dev/zero > "$KHO/$(ten $((NOW - 90000))).bin"; canh; check "canh: bản mới nhỏ hơn một chút thì im lặng" "$RC/$(co_gui)" 0/
dat "$NOW"; canh --thu; check "canh --thu: luôn gửi tin thử" "$RC/$(co_gui)" 0/gui

if [ "$FAILED" = 0 ]; then echo "TẤT CẢ ĐẠT"; else echo "CÓ LỖI"; fi
exit "$FAILED"
