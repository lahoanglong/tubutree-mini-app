#!/usr/bin/env bash
# API cũ có được chạy tiếp trong lúc áp các migration đang chờ không? In lý do; thoát 0 = được, 1 = phải dừng API trước.
#   bash tools/deploy/giu-api-khi-migrate.sh [.pending-migrations]
# Được khi MỌI tên đều nằm trong IMAGE_COMPATIBLE_MIGRATIONS (image cũ chạy đúng trên schema mới) và KHÔNG tên nào trong HEAVY_MIGRATIONS
# (khoá bảng lâu). Không đọc được danh sách thì coi như không được.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
CHO="${1:-.pending-migrations}"
NGUON="${DB_CHECKS:-apps/api/src/config/go-live/db-checks.ts}"
[ -r "$CHO" ] && [ -r "$NGUON" ] || { echo "không đọc được $CHO hoặc $NGUON: dừng API cho chắc"; exit 1; }
# Tên migration trong một mảng của db-checks.ts, bỏ dòng chú thích.
ten_trong() { awk -v m="export const $1" 'index($0, m) == 1 {trong = 1; next} trong && /^\]/ {exit} trong && $0 !~ /^ *\/\//' "$NGUON" | grep -oE "'[0-9]{14}_[A-Za-z0-9_]+'" | tr -d "'" || true; }
HOP="$(ten_trong IMAGE_COMPATIBLE_MIGRATIONS)"
NANG="$(ten_trong HEAVY_MIGRATIONS)"
[ -n "$HOP" ] && [ -n "$NANG" ] || { echo "không tìm thấy danh sách migration trong $NGUON: dừng API cho chắc"; exit 1; }
while IFS= read -r ten || [ -n "$ten" ]; do
  [ -n "$ten" ] || continue
  grep -qxF "$ten" <<<"$HOP" || { echo "$ten không nằm trong danh sách image cũ chạy được: dừng API"; exit 1; }
  ! grep -qxF "$ten" <<<"$NANG" || { echo "$ten khoá bảng lâu: dừng API"; exit 1; }
done < "$CHO"
echo "mọi migration chờ áp đều chỉ thêm và nhẹ: API cũ chạy tiếp"
