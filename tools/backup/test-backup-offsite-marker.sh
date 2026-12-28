#!/usr/bin/env bash
# Kiểm dấu .last-offsite-ok của backup-db.sh: chỉ ghi khi đẩy xong VÀ thấy tệp ở remote; bản local và việc dọn không đổi khi đẩy hỏng.
# Không cần Docker, rclone hay mạng: `docker` và `rclone` giả trên PATH, remote là thư mục tạm.
#   bash tools/backup/test-backup-offsite-marker.sh [đường-dẫn-backup-db.sh]
set -uo pipefail

SCRIPT="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/backup-db.sh}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAILED=0
pass() { echo "ok   $1"; }
fail() { echo "FAIL $1"; FAILED=1; }
check() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1: mong '$3', thực tế '$2'"; fi; }
contains() { if grep -qF -- "$3" <<<"$2"; then pass "$1"; else fail "$1: thiếu '$3'"; fi; }
lacks() { if grep -qF -- "$3" <<<"$2"; then fail "$1: không được có '$3'"; else pass "$1"; fi; }
mode_of() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }

mkdir "$WORK/bin"
cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
if [ "${FAKE_DOCKER_FAIL:-0}" = 1 ]; then exit 1; fi
echo "-- fake pg_dump"
STUB
# FAKE_COPY_FAIL=1: copy lỗi. FAKE_LOSE=1: copy báo xong nhưng tệp không tới. FAKE_LSF_FAIL=1: không liệt kê được remote.
cat > "$WORK/bin/rclone" <<'STUB'
#!/usr/bin/env bash
echo "rclone $*" >> "$RCLONE_LOG"
case "$1" in
  listremotes) echo "tubucrypt:  ${FAKE_TYPE:-crypt}" ;;
  copy)
    [ "${FAKE_COPY_FAIL:-0}" = 1 ] && exit 1
    [ "${FAKE_LOSE:-0}" = 1 ] || cp "$2" "$REMOTE_DIR/"
    ;;
  lsf)
    [ "${FAKE_LSF_FAIL:-0}" = 1 ] && exit 1
    inc=""
    while [ $# -gt 0 ]; do [ "$1" = --include ] && inc="$2"; shift; done
    ls "$REMOTE_DIR" | grep -Fx -- "$inc" || true
    ;;
esac
exit 0
STUB
chmod +x "$WORK/bin/"*
: > "$WORK/compose.yml"
OLD_STAMP=202001010000
OLD_MARK="2020-01-01T00:00:00Z tubutree_old_cron.sql.gz"

setup() { D="$WORK/$1"; mkdir -p "$D/remote" "$D/backups"; chmod 700 "$D/backups"; : > "$D/rclone.log"; M="$D/backups/.last-offsite-ok"; }
seed_old_marker() { echo "$OLD_MARK" > "$M"; touch -t $OLD_STAMP "$M"; }
seed_local() { local h; for h in 1 2 3; do echo x > "$D/backups/tubutree_20260101_0${h}0000_cron.sql.gz"; done; }
run_db() {
  OUT="$( (umask 000; env PATH="$WORK/bin:$PATH" COMPOSE_FILE="$WORK/compose.yml" BACKUP_DIR="$D/backups" BACKUP_LABEL=cron \
    HEALTHCHECK_OPTIONAL=1 RCLONE_LOG="$D/rclone.log" REMOTE_DIR="$D/remote" "$@" bash "$SCRIPT") 2>&1)"
  RC=$?
}
count_local() { ls "$D/backups"/tubutree_*_cron.sql.gz 2>/dev/null | wc -l | tr -d ' '; }
no_marker() { if [ -e "$M" ]; then fail "$1"; else pass "$1"; fi; }
old_marker_kept() {
  check "$1: dấu cũ nguyên văn" "$(cat "$M" 2>/dev/null)" "$OLD_MARK"
  if [ -n "$(find "$M" -mtime +30 2>/dev/null)" ]; then pass "$1: giờ của dấu không đổi"; else fail "$1: dấu bị làm mới"; fi
}

echo "--- 1. đẩy xong và thấy tệp: ghi dấu, thoát 0"
setup t1; seed_old_marker
run_db RCLONE_REMOTE=tubucrypt:
check "thoát 0" "$RC" 0
NAME="$(basename "$(ls "$D/backups"/tubutree_*_cron.sql.gz | head -1)")"
contains "dấu ghi tên tệp vừa đẩy" "$(cat "$M" 2>/dev/null)" "$NAME"
check "dấu mode 600" "$(mode_of "$M" 2>/dev/null)" 600
if [ -n "$(find "$M" -mmin -5 2>/dev/null)" ]; then pass "dấu mới"; else fail "dấu không được làm mới"; fi
check "không sót tệp tạm của dấu" "$(ls -A "$D/backups" | grep -c 'last-offsite-ok\.')" 0
contains "vẫn dọn remote theo REMOTE_KEEP_DAYS" "$(cat "$D/rclone.log")" "rclone delete tubucrypt: --min-age 90d --include tubutree_*.sql.gz"

echo "--- 2. đẩy hỏng: thoát 3, KHÔNG ghi dấu, bản local giữ, vẫn dọn local theo số bản"
setup t2; seed_local
run_db RCLONE_REMOTE=tubucrypt: FAKE_COPY_FAIL=1 BACKUP_KEEP_COUNT=2
check "thoát 3" "$RC" 3
no_marker "không ghi dấu khi đẩy hỏng"
check "local còn 2 bản" "$(count_local)" 2
lacks "không dọn remote" "$(cat "$D/rclone.log")" "rclone delete"
setup t2b; seed_old_marker
run_db RCLONE_REMOTE=tubucrypt: FAKE_COPY_FAIL=1
old_marker_kept "đẩy hỏng"

echo "--- 3. rclone báo xong nhưng không thấy tệp, hoặc không liệt kê được remote: như đẩy hỏng"
for kv in FAKE_LOSE=1 FAKE_LSF_FAIL=1; do
  setup "t3$kv"; seed_old_marker; seed_local
  run_db RCLONE_REMOTE=tubucrypt: "$kv" BACKUP_KEEP_COUNT=2
  check "$kv thoát 3" "$RC" 3
  old_marker_kept "$kv"
  check "$kv local còn 2 bản" "$(count_local)" 2
  lacks "$kv không dọn remote" "$(cat "$D/rclone.log")" "rclone delete"
  contains "$kv log nói không thấy tệp" "$OUT" "không thấy tubutree_"
done

echo "--- 4. remote không phải crypt, hoặc không đặt RCLONE_REMOTE: không ghi dấu"
setup t4
run_db RCLONE_REMOTE=tubucrypt: FAKE_TYPE=drive
check "không phải crypt: thoát 3" "$RC" 3
no_marker "không phải crypt: không dấu"
setup t4b
run_db RCLONE_REMOTE=
check "không remote: thoát 0" "$RC" 0
no_marker "không remote: không dấu"

echo "--- 5. pg_dump lỗi: thoát 2, dấu cũ giữ nguyên, không gọi rclone"
setup t5; seed_old_marker
run_db RCLONE_REMOTE=tubucrypt: FAKE_DOCKER_FAIL=1
check "thoát 2" "$RC" 2
old_marker_kept "dump lỗi"
check "không gọi rclone" "$(wc -l < "$D/rclone.log" | tr -d ' ')" 0

exit "$FAILED"
