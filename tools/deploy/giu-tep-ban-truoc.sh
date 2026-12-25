#!/usr/bin/env bash
# Ghép tệp /_next/static có mã băm của 3 bản web trước vào ảnh web VỪA BUILD, để khách còn mở trang cũ không gặp 404 khi tải mã.
# Chạy sau `docker compose build web`, trước khi thay container (dep1-prepare.sh bước 3, deploy.sh bước 1).
#
#   bash tools/deploy/giu-tep-ban-truoc.sh </dev/null || echo "bỏ qua"
#
#   WEB_KEEP_RELEASES  số bản trước được giữ, mặc định 3; 0 = tắt. Đọc từ biến môi trường, rồi .env.
#   WEB_KEEP_MAX_MB    trần dung lượng cho mọi ảnh web còn trên máy cộng lại, mặc định 300.
#
# An toàn: ảnh ghép được làm ở thẻ tạm và chỉ thành :latest ở lệnh cuối. Lỗi hay quá giờ ở bất kỳ bước nào thì :latest vẫn là ảnh vừa build,
# lượt lên bản đi tiếp như chưa có script này. Không chạm container đang chạy, không dùng bộ nhớ đệm build.
# Dùng create + cp + commit thay vì một Dockerfile: ảnh giữ nguyên cấu hình chạy, và không phụ thuộc trình dựng của máy chủ.
set -euo pipefail

if [ -z "${GIU_TEP_CON:-}" ] && command -v timeout >/dev/null 2>&1; then
  GIU_TEP_CON=1 exec timeout -k 20 180 bash "$0" "$@"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="${REPO_DIR:-$(cd "$SCRIPT_DIR/../.." && pwd)}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.vietnix.yml}"
NEXT_DIR=/app/apps/web/.next
LABEL=tubu.web.goc
cd "$REPO_DIR"

say() { echo "[giữ tệp cũ] $*"; }
setting() {
  local v="${!1:-}"
  [ -n "$v" ] || v="$(grep -E "^$1=[\"']?[0-9]+" .env 2>/dev/null | tail -n1 | sed -E "s/^[^=]*=[\"']?([0-9]+).*/\1/" || true)"
  case "$v" in '' | *[!0-9]*) v="$2" ;; esac
  echo "$v"
}
KEEP="$(setting WEB_KEEP_RELEASES 3)"
MAX_MB="$(setting WEB_KEEP_MAX_MB 300)"
if [ "$KEEP" -eq 0 ]; then say "đang tắt (WEB_KEEP_RELEASES=0)"; exit 0; fi

WORK=""
# Mọi container tạm dùng chung một tên cố định, nên lần bị cắt ngang có để lại thì lần sau vẫn dọn được. Không nhận ra bằng nhãn:
# docker commit chép nhãn của container vào ảnh ghép, container web thật sẽ mang nhãn đó và bị dọn nhầm.
CTR=tubu-giu-tep
TMP_TAG=""
DONE=0
drop_ctr() { docker rm -f "$CTR" >/dev/null 2>&1 || true; }
cleanup() {
  drop_ctr
  [ -z "$TMP_TAG" ] || docker rmi "$TMP_TAG" >/dev/null 2>&1 || true
  [ -z "$WORK" ] || rm -rf "$WORK"
  [ "$DONE" = 1 ] || say "KHÔNG ghép được, ảnh web vừa build giữ nguyên"
}
trap cleanup EXIT
trap 'exit 1' TERM INT HUP

image_id() { docker image inspect -f '{{.Id}}' "$1" 2>/dev/null; }
image_label() { docker image inspect -f "{{index .Config.Labels \"$LABEL\"}}" "$1" 2>/dev/null || true; }
image_layers() { docker image inspect -f '{{range .RootFS.Layers}}{{.}} {{end}}' "$1"; }
image_config() { docker image inspect -f '{{json .Config.Cmd}} {{json .Config.Entrypoint}} {{json .Config.Env}} {{.Config.User}} {{.Config.WorkingDir}}' "$1"; }

web_ctr="$(docker compose -f "$COMPOSE_FILE" ps -q web)"
IMAGE=tubutree-web
RUNNING=""
if [ -n "$web_ctr" ]; then
  RUNNING="$(docker inspect -f '{{.Image}}' "$web_ctr")"
  IMAGE="$(docker inspect -f '{{.Config.Image}}' "$web_ctr")"
  IMAGE="${IMAGE%%:*}"
fi
NEW="$(image_id "$IMAGE:latest")"
if [ -n "$(image_label "$NEW")" ]; then DONE=1; say "$IMAGE:latest đã ghép rồi"; exit 0; fi
# Dấu vân tay của ảnh gốc (các lớp và cấu hình chạy), ghi vào nhãn ảnh ghép. Không dùng id: kho ảnh containerd đổi id ở mỗi lần build.
NEW_PRINT="$({ image_layers "$NEW"; image_config "$NEW"; } | git hash-object --stdin)"
if [ -n "$web_ctr" ] && [ "$(docker inspect -f "{{index .Config.Labels \"$LABEL\"}}" "$web_ctr")" = "$NEW_PRINT" ] && docker tag "$RUNNING" "$IMAGE:latest" 2>/dev/null; then
  DONE=1
  say "web không đổi so với bản đang chạy, dùng lại ảnh đang chạy"
  exit 0
fi

free_mb() { df -Pm "$1" | awk 'NR==2 {print $4}'; }
if [ "$(free_mb /)" -lt 2048 ]; then say "đĩa còn dưới 2 GB"; exit 1; fi
if [ "$(free_mb "${TMPDIR:-/tmp}")" -lt 500 ]; then say "thư mục tạm ${TMPDIR:-/tmp} còn dưới 500 MB"; exit 1; fi
drop_ctr

WORK="$(mktemp -d "${TMPDIR:-/tmp}/giu-tep.XXXXXX")"
chmod 755 "$WORK"
# take_ctr <container> <thư mục>: lấy BUILD_ID, static và danh sách bản (nếu có) ra khỏi container.
take_ctr() {
  mkdir -p "$2"
  docker cp "$1:$NEXT_DIR/BUILD_ID" "$2/BUILD_ID" >/dev/null 2>&1 && docker cp "$1:$NEXT_DIR/static" "$2/static" >/dev/null 2>&1 || return 1
  docker cp "$1:$NEXT_DIR/static-cac-ban.json" "$2/static-cac-ban.json" >/dev/null 2>&1 || true
}
# take <ảnh> <thư mục>: như trên, qua một container tạm chỉ được tạo, không chạy.
take() {
  local ok=0
  docker create --name "$CTR" "$1" >/dev/null || return 1
  take_ctr "$CTR" "$2" || ok=1
  drop_ctr
  return "$ok"
}

take "$NEW" "$WORK/moi" || { say "không đọc được ảnh vừa build"; exit 1; }

# Nguồn: container đang chạy (mang sẵn danh sách 3 bản trước nó), rồi các thẻ :prev-* theo giờ commit, mới nhất trước.
# Đọc từ container chứ không từ ảnh của nó: kho ảnh containerd bỏ ảnh đó ngay khi build chuyển thẻ :latest đi mà không còn thẻ nào khác.
prev_tags="$(docker images --format '{{.Repository}}:{{.Tag}}' | { grep -E "^$IMAGE:prev-[0-9a-f]{8}$" || true; } | while read -r t; do
  echo "$(git show -s --format=%ct "${t##*:prev-}^{commit}" 2>/dev/null || echo 0) $t"
done | sort -rn | awk '{print $2}')"
seen=" $NEW $RUNNING "
n=0
if [ -n "$web_ctr" ]; then
  if take_ctr "$web_ctr" "$WORK/cu/0"; then n=1; else say "không đọc được container web đang chạy"; rm -rf "$WORK/cu/0"; fi
fi
for ref in $prev_tags; do
  id="$(image_id "$ref")" || continue
  case "$seen" in *" $id "*) continue ;; esac
  seen="$seen$id "
  [ "$n" -le 3 ] || break
  if take "$id" "$WORK/cu/$n"; then n=$((n + 1)); else say "bỏ qua ảnh cũ ${id:0:19}, không đọc được"; rm -rf "$WORK/cu/$n"; fi
done

cp "$SCRIPT_DIR/gop-tep-ban-truoc.mjs" "$WORK/gop.mjs"
docker run --rm --name "$CTR" --network none --user "$(id -u):$(id -g)" --entrypoint node -e "WEB_KEEP_RELEASES=$KEEP" -e "WEB_KEEP_MAX_MB=$MAX_MB" \
  -v "$WORK:/viec" "$NEW" /viec/gop.mjs /viec
chmod -R u=rwX,go=rX "$WORK/them"

docker create --name "$CTR" "$NEW" >/dev/null
docker cp "$WORK/them/static/." "$CTR:$NEXT_DIR/static/" >/dev/null 2>&1
docker cp "$WORK/them/static-cac-ban.json" "$CTR:$NEXT_DIR/static-cac-ban.json" >/dev/null 2>&1
TMP_TAG="$IMAGE:giu-tep-tam"
docker commit --change "LABEL $LABEL=$NEW_PRINT" "$CTR" "$TMP_TAG" >/dev/null
drop_ctr

[ "$(image_config "$TMP_TAG")" = "$(image_config "$NEW")" ] || { say "cấu hình ảnh ghép khác ảnh vừa build"; exit 1; }
docker run --rm --name "$CTR" --network none --entrypoint node "$TMP_TAG" -e "
  const fs = require('fs'), d = '$NEXT_DIR/';
  const bans = JSON.parse(fs.readFileSync(d + 'static-cac-ban.json', 'utf8'));
  if (bans[0].id !== fs.readFileSync(d + 'BUILD_ID', 'utf8').trim()) throw new Error('sai bản');
  for (const b of bans) for (const f of b.files) fs.accessSync(d + 'static/' + f, fs.constants.R_OK);
"

docker tag "$TMP_TAG" "$IMAGE:latest"
DONE=1
# Ảnh gốc hết thẻ thì gỡ, để mỗi lần lên bản không để lại một ảnh mồ côi. Còn thẻ khác hoặc còn container dùng thì để nguyên.
if [ "$(docker image inspect -f '{{len .RepoTags}}' "$NEW" 2>/dev/null || echo 1)" = 0 ]; then docker rmi "$NEW" >/dev/null 2>&1 || true; fi
# Ảnh ghép của lần chạy trước cùng bản (dep1 chạy lại) đã mất thẻ. Không dùng -f: Docker tự từ chối ảnh còn container dùng.
for id in $(docker images -q --no-trunc --filter dangling=true --filter "label=$LABEL" 2>/dev/null || true); do docker rmi "$id" >/dev/null 2>&1 || true; done
say "xong: $IMAGE:latest phục vụ thêm tệp của các bản trước"
