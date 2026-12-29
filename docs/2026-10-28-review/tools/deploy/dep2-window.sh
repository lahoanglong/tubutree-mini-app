#!/usr/bin/env bash
# Runbook mục 5, bước 5–9: backup, migrate, seed:reference, thay API rồi mới thay web.
# Dùng: ssh ... 'bash -s' -- <SHA đầy đủ> <số migration chờ áp> < dep2-window.sh
# Số migration = 0: API cũ phục vụ khách suốt lúc backup và seed, chỉ ngừng ở lúc thay container (bước 8).
#   Lỗi trước bước 8: API cũ và web cũ vẫn chạy, không phải làm gì. Lỗi ở bước 8: web còn bản cũ, chạy nguyên khối 7.2.
# Số migration > 0: dừng API trước khi backup và migrate, như trước nay.
#   Lỗi trước bước migrate: bật lại đúng container API cũ ($DC start, không tạo lại nên vẫn là image cũ).
#   Lỗi ở bước migrate hoặc seed: API để tắt, làm runbook mục 7.1. Lỗi lúc thay API: bảng 7.0. Lỗi lúc thay web: 7.4.
# Khi cửa đã bật (.env có COMPOSE_PROFILES=cua, xem tools/deploy/doi-ban.sh): bước 8 và 9 chạy bản mới cạnh bản cũ rồi mới chuyển nên khách
# không bị ngắt, và chuyến chỉ có migration nhẹ, chỉ thêm (tools/deploy/giu-api-khi-migrate.sh) cũng không dừng API.
# Hai API cùng nhặt việc trong hàng đợi khoảng một phút. Chuyến đổi định dạng việc trong hàng đợi thì chạy với DUNG_API_TRUOC=1
# (ssh ... 'DUNG_API_TRUOC=1 bash -s' -- <SHA> <số> < dep2-window.sh): dừng API cũ rồi mới bật API mới, khách bị ngắt như trước nay.
set -euo pipefail
SHA="${1:?thiếu SHA}"; EXPECT="${2:?thiếu số migration chờ áp}"
case "$EXPECT" in *[!0-9]*) echo "DỪNG: số migration phải là số, đang là '$EXPECT'"; exit 1;; esac
cd "${TUBU_DIR:-/opt/tubutree}"
DC="docker compose -f docker-compose.vietnix.yml"
PGUSER=$(grep -E '^POSTGRES_USER=' .env | cut -d= -f2- || true); PGUSER=${PGUSER:-tubu}
PGDB=$(grep -E '^POSTGRES_DB=' .env | cut -d= -f2- || true); PGDB=${PGDB:-tubutree}
psqlq() { $DC exec -T postgres psql -U "$PGUSER" -d "$PGDB" "$@"; }
[ "$(git rev-parse HEAD)" = "$SHA" ] || { echo "DỪNG: HEAD khác SHA, chạy dep1 trước"; exit 1; }
[ "$(wc -l < .pending-migrations)" -eq "$EXPECT" ] || { echo "DỪNG: .pending-migrations khác $EXPECT"; exit 1; }

CUA=0; grep -qE '^COMPOSE_PROFILES=(.*,)?cua(,.*)?$' .env && CUA=1
GIU_API=0
if [ "$EXPECT" -eq 0 ]; then GIU_API=1
elif [ "$CUA" = 1 ] && [ "${DUNG_API_TRUOC:-0}" != 1 ] && bash tools/deploy/giu-api-khi-migrate.sh </dev/null; then GIU_API=1; fi
SONG_SONG=0; [ "$CUA" = 1 ] && [ "$GIU_API" = 1 ] && [ "${DUNG_API_TRUOC:-0}" != 1 ] && SONG_SONG=1
# Cửa hỏng mà vẫn đi tiếp thì dừng API là 14001 chết hẳn: hỏi trước khi đụng bất cứ gì.
# Mã 4 là cửa lành còn api hoặc web đang lỗi: vẫn đi tiếp, vì chuyến này có thể chính là bản vá.
KIEM=0; [ "$CUA" = 0 ] || bash tools/deploy/doi-ban.sh kiem </dev/null || KIEM=$?
case "$KIEM" in 0|4) ;; *) echo "DỪNG: cửa không lành, chưa làm gì"; exit 1;; esac

STAGE=pre
on_err() {
  if [ "$SONG_SONG" = 1 ]; then
    case "$STAGE" in
      pre|seed) echo "LỖI ở bước $STAGE: API cũ và web cũ vẫn phục vụ khách, chưa thay container nào";;
      migrate) echo "LỖI ở bước migrate: API cũ và web cũ vẫn phục vụ khách. ĐỪNG khởi động lại API trước khi làm runbook 7.1 điểm 1 tới 4 (container API tự chạy migrate lúc khởi động)";;
      up) echo "LỖI lúc thay API, web vẫn là bản cũ. Bản API nào đang phục vụ: xem bằng 'doi-ban.sh xem'. Đọc nhật ký ở trên; muốn bỏ chuyến thì làm runbook 7.5";;
      web) echo "LỖI lúc thay web: API mới đang chạy, web cũ vẫn phục vụ khách. Sửa rồi chạy lại doi-ban.sh web, hoặc lùi API theo runbook 7.5";;
    esac
    return
  fi
  if [ "$EXPECT" -eq 0 ]; then
    case "$STAGE" in
      pre|seed) echo "LỖI ở bước $STAGE: chưa thay container nào, API cũ và web cũ vẫn phục vụ";;
      up) echo "LỖI lúc thay API: web vẫn là bản cũ, DB không đổi schema. Chạy NGUYÊN khối 7.2 của runbook (quay cả api và web, web dừng vài giây); đừng quay riêng api";;
      web) echo "LỖI lúc thay web: API mới đang chạy, DB không đổi schema. Quay image web theo runbook 7.4";;
    esac
  elif [ "$STAGE" = pre ]; then echo "LỖI trước migrate: bật lại API cũ"; $DC start api </dev/null
  elif [ "$STAGE" = web ]; then echo "LỖI lúc thay web: API mới đang chạy, làm runbook 7.4"
  elif [ "$STAGE" = up ]; then echo "LỖI lúc thay API: migration đã áp, container API đã là bản mới. Chọn đường ở bảng runbook 7.0 (không dùng 7.1)"
  else echo "LỖI ở bước $STAGE: API để tắt, làm runbook 7.1"; fi
}
trap on_err ERR

count_done() { psqlq -tAc "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL" </dev/null; }
count_open() { psqlq -tAc "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL" </dev/null; }

if [ "$EXPECT" -eq 0 ]; then
  # Hỏi lại bằng image mới: lệnh thoát khác 0 khi còn migration chờ. Container API mới tự migrate lúc khởi động, nên một migration
  # lọt danh sách sẽ được áp mà không ai backup với API đã dừng.
  echo "== $(date '+%H:%M:%S') bước 5: không có migration, API cũ vẫn chạy"
  $DC run --rm --no-deps -T api pnpm exec prisma migrate status </dev/null >/tmp/.migrate-status.txt 2>&1 \
    || { tail -15 /tmp/.migrate-status.txt; echo "DỪNG: DB còn migration chờ (hoặc không hỏi được), chạy lại dep1"; false; }
else
  if [ "$GIU_API" = 1 ]; then echo "== $(date '+%H:%M:%S') bước 5: migration chỉ thêm, API cũ vẫn chạy"
  else
    T0=$(date +%s)
    echo "== $(date '+%H:%M:%S') bước 5: dừng API"
    $DC stop api </dev/null
  fi
fi
$DC ps --format '{{.Service}} {{.State}}' </dev/null

echo "== $(date '+%H:%M:%S') bước 6: backup"
COMPOSE_FILE=docker-compose.vietnix.yml POSTGRES_USER=$PGUSER POSTGRES_DB=$PGDB bash tools/backup/backup-db.sh </dev/null 2>&1 | tail -4
DUMP=$(ls -t /var/backups/tubutree/tubutree_*.sql.gz | sed -n 1p)
echo "$DUMP" | tee .rollback-dump
ls -lh "$DUMP"; gunzip -t "$DUMP"; echo "gunzip OK"
BEFORE=$(count_done)
psqlq -tAc "SELECT 'orders='||(SELECT count(*) FROM orders)||' users='||(SELECT count(*) FROM users)||' reviews='||(SELECT count(*) FROM reviews)||' migrations=$BEFORE'" </dev/null

if [ "$EXPECT" -gt 0 ]; then
  STAGE=migrate
  echo "== $(date '+%H:%M:%S') bước 7: migrate"
  time $DC run --rm --no-deps -T api pnpm exec prisma migrate deploy </dev/null 2>&1 | grep -E 'Applying|applied|Error|error' || true
fi
AFTER=$(count_done); DANGDO=$(count_open)
echo "migration: $BEFORE -> $AFTER, dang_do=$DANGDO"
[ "$AFTER" -eq $((BEFORE + EXPECT)) ] && [ "$DANGDO" -eq 0 ] || { echo "DỪNG: số migration sai"; false; }
psqlq -c "SELECT migration_name FROM _prisma_migrations ORDER BY migration_name DESC LIMIT $EXPECT" </dev/null

STAGE=seed
echo "== $(date '+%H:%M:%S') bước 7b: seed:reference"
$DC run --rm --no-deps -T api pnpm run prisma:seed:reference --with-business-defaults </dev/null 2>&1 | grep -E 'seed-reference|Error|error'

STAGE=up
# Web chỉ được thay khi API mới đã khoẻ: container web mới chưa có trang nào trong bộ nhớ, trang món nào cũng phải hỏi API.
echo "== $(date '+%H:%M:%S') bước 8: thay API"
[ "$GIU_API" = 0 ] || T0=$(date +%s)
if [ "$CUA" = 1 ]; then
  if [ "$SONG_SONG" = 1 ]; then bash tools/deploy/doi-ban.sh api </dev/null
  else
    # API cũ phải tắt trước (migration không tương thích, hoặc DUNG_API_TRUOC=1): thay thẳng rồi trỏ cửa về đúng container.
    $DC stop api </dev/null
    $DC up -d --no-build --no-deps api </dev/null 2>&1 | tail -2
    # Chỉ api: web cũ đang hỏng mà bị hỏi tới ở đây thì chuyến dừng trước khi thay chính nó.
    bash tools/deploy/doi-ban.sh sua api </dev/null
  fi
else $DC up -d --no-build --no-deps api </dev/null 2>&1 | tail -2; fi
ok=0; HET=$(( $(date +%s) + 180 ))
while [ "$(date +%s)" -lt "$HET" ]; do
  curl -fs -m 3 http://127.0.0.1:14001/api/health 2>/dev/null | grep -q '"status":"ok"' && { ok=1; break; }; sleep 0.5
done
echo "$(date '+%H:%M:%S') API trả lời=$ok"
if [ "$SONG_SONG" = 1 ]; then echo "đổi API mất $(( $(date +%s) - T0 )) giây, khách không bị ngắt"; else echo "API ngừng $(( $(date +%s) - T0 )) giây"; fi
[ "$ok" = 1 ] || { echo "DỪNG: API mới không trả lời"; false; }
s=unknown
for i in $(seq 1 60); do
  s=$(docker inspect -f '{{.State.Health.Status}}' "$($DC ps -q api </dev/null)" 2>/dev/null || echo unknown)
  [ "$s" = healthy ] && break; sleep 1
done
echo "$(date '+%H:%M:%S') api=$s"
curl -s http://127.0.0.1:14001/api/health; echo
[ "$s" = healthy ] || { echo "DỪNG: API chưa healthy"; false; }

STAGE=web
echo "== $(date '+%H:%M:%S') bước 9: thay web"
if [ "$CUA" = 1 ]; then bash tools/deploy/doi-ban.sh web </dev/null; else $DC up -d --no-build --no-deps web </dev/null 2>&1 | tail -2; fi
w=unknown
for i in $(seq 1 120); do
  w=$(docker inspect -f '{{.State.Health.Status}}' "$($DC ps -q web </dev/null)" 2>/dev/null || echo unknown)
  [ "$w" = healthy ] && break; sleep 1
done
echo "$(date '+%H:%M:%S') web=$w"
echo "$SHA" > .last-deployed-sha
# Id image api và web vừa chạy (một dòng, cách nhau dấu cách), ghi SAU dòng SHA: dep1 lần sau so với cặp đang chạy để biết SHA trên còn đúng
# không (quay lại bản cũ không cập nhật hai file này). Chết giữa hai dòng thì cặp cũ lệch cặp đang chạy, dep1 rơi vào nhánh an toàn.
# Xem tools/deploy/tag-prev-images.sh.
printf '%s %s\n' "$(docker inspect -f '{{.Image}}' "$($DC ps -q api </dev/null)")" "$(docker inspect -f '{{.Image}}' "$($DC ps -q web </dev/null)")" > .last-deployed-image 2>/dev/null || rm -f .last-deployed-image
trap - ERR
echo "== $(date '+%H:%M:%S') xong bước 5–9"
