#!/usr/bin/env bash
# Kiểm và (khi được yêu cầu rõ) đưa bản Mini App (ZMP) lên kênh TEST của Zalo. Không bao giờ nộp bản production: việc đó làm tay trên trang quản lý Mini App của Zalo.
#
#   bash scripts/ops/publish-zmp-release.sh                      # chỉ kiểm: API khoẻ, build production, ngân sách bundle, zmp CLI + đăng nhập. KHÔNG đẩy gì lên Zalo.
#   bash scripts/ops/publish-zmp-release.sh --testing "<mô tả>"  # như trên, rồi `zmp deploy -t -e -p -m "<mô tả>"` từ thư mục dựng tạm (kênh test). Chỉ cờ --testing mới gọi zmp deploy.
#   bash scripts/ops/publish-zmp-release.sh --help
#
# Các bước, dừng ở bước đầu tiên lỗi:
#   0. PATH: thư mục bin của Node 22 cài tay (NODE22_BIN, mặc định ~/.local/node/node-v22.23.3-darwin-arm64/bin, nơi có zmp-cli@4.0.7) được đặt lên ĐẦU
#      PATH nếu có. Chạy từ shell không tương tác (`bash script`, ssh, cron, agent) thì ~/.zshrc không được nạp: PATH chỉ có Node 20 và không thấy `zmp`.
#   1. GET https://api.tubutree.com/api/health phải trả 200 và có "db":"up" + "redis":"up" (thứ tự bắt buộc: API ổn trước, Mini App sau; docs/launch/deploy-rollback-runbook.md).
#   2. Node >= 22.
#   3. (chỉ với --testing) có zmp CLI, có ZMP_TOKEN + APP_ID (môi trường, hoặc dòng ZMP_TOKEN=/APP_ID= ở apps/miniapp/.env nơi `zmp login` ghi), và token
#      CÒN SỐNG: hỏi máy chủ Zalo `GET <ZMP_API_DOMAIN>app/get-info?appId=<APP_ID>` kèm `Authorization: Bearer <token>`, đúng lời gọi zmp-cli 4.0.7 làm
#      trước khi tải bản lên (chỉ đọc). Token hết hạn hay bị thu hồi (Zalo trả err -2001 "Permission denied" hoặc HTTP 401/403): in lệnh `zmp login`
#      đầy đủ rồi thoát 3, TRƯỚC khi build, thay vì build vài phút rồi mới vỡ ở bước deploy. Chưa biết (mạng, mã lỗi khác): thoát 1.
#   4. pnpm --filter @tubutree/shared-types build; typecheck; test; VITE_API_BASE_URL=https://api.tubutree.com/api ... build; bundle-budget.cjs ở chế độ strict
#      (vượt ngưỡng cảnh báo của dự án thì dừng; đặt MINIAPP_ENTRY_WARN_KB / MINIAPP_TOTAL_WARN_KB nếu chủ chấp nhận bản lớn hơn). apps/miniapp/www nằm trong .gitignore, không commit.
#      Không có --testing: sau build vẫn kiểm zmp + phiên như bước 3; thiếu zmp, chưa đăng nhập hay token hết hạn thì in hướng dẫn rồi thoát 3 (bản build đã kiểm xong).
#   5. (chỉ với --testing) dựng thư mục tạm (mktemp -d, xoá khi thoát) gồm www/, package.json, zmp-cli.json và www/app-config.json chép ra gốc,
#      rồi `zmp deploy -t -e -p -m "<mô tả>"` ở đó. `zmp deploy -e` đọc app-config.json ở thư mục đang chạy trước www/app-config.json; bản nguồn
#      apps/miniapp/app-config.json có listSyncJS rỗng (plugin zmp chỉ điền danh sách vào bản trong www lúc build) nên chạy thẳng ở apps/miniapp
#      báo "No asset defined". apps/miniapp không bị sửa. ZMP_TOKEN (và APP_ID) lấy từ môi trường, thiếu thì đọc từ apps/miniapp/.env, chỉ
#      truyền qua biến môi trường của tiến trình zmp (không qua tham số dòng lệnh, không ghi ra đĩa).
# Giá trị ZMP_TOKEN KHÔNG BAO GIỜ được in và không nằm trong tham số dòng lệnh của tiến trình nào (curl đọc dòng Authorization từ stdin).
# zmp-cli 4.0.7 chỉ đọc ZMP_TOKEN/APP_ID từ môi trường hoặc .env ở thư mục nó chạy; nó không dùng ~/.zmp, nên ~/.zmp không được tính là "đã đăng nhập".
# Mã thoát: 0 mọi thứ xong (kiểm xong; hoặc đã đẩy lên test nếu có --testing), 1 một bước kiểm lỗi (kể cả không kiểm được token với --testing),
# 2 sai tham số, 3 thiếu zmp CLI, chưa đăng nhập, token hết hạn, hoặc (chỉ khi không có --testing) chưa kiểm được token vì mạng.
#
# Biến môi trường, chủ yếu để diễn tập/kiểm thử: API_HEALTH_URL (https://api.tubutree.com/api/health), CURL_TIMEOUT (15),
# NODE22_BIN (~/.local/node/node-v22.23.3-darwin-arm64/bin), ZMP_API_DOMAIN (https://zmp-api.developers.zalo.me/).
# PUBLISH_ZMP_LIB_ONLY=1 khi `source` script: chỉ nạp các hàm, không chạy bước nào (scripts/ops/publish-zmp-release.test.mjs).
set -u

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SELF_DIR/../.." && pwd)"
API_BASE_URL="https://api.tubutree.com/api"
WEB_BASE_URL="https://tubutree.com"
API_HEALTH_URL="${API_HEALTH_URL:-$API_BASE_URL/health}"
ZMP_ENV_FILE="$REPO_ROOT/apps/miniapp/.env"
ZMP_API_DOMAIN="${ZMP_API_DOMAIN:-https://zmp-api.developers.zalo.me/}"
CURL_TIMEOUT="${CURL_TIMEOUT:-15}"

# ── 0. Node 22 + zmp-cli lên đầu PATH (luôn đặt lên đầu, kể cả khi đã có ở giữa PATH sau Node 20) ──
NODE22_BIN="${NODE22_BIN:-${HOME:-/root}/.local/node/node-v22.23.3-darwin-arm64/bin}"
if [ -d "$NODE22_BIN" ]; then
  PATH="$NODE22_BIN:$PATH"
  export PATH
fi

usage() { sed -n '2,/^set -u/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//'; }

TESTING=0
MESSAGE=""
while [ $# -gt 0 ]; do
  case "$1" in
    -h | --help) usage; exit 0 ;;
    --testing)
      TESTING=1
      if [ $# -lt 2 ] || [ -z "$2" ] || [ "${2#--}" != "$2" ]; then
        echo "--testing cần mô tả phiên bản đi sau, ví dụ: --testing \"W153-W157 sync cart, cancel refund, zero-price & variation labels\"" >&2
        exit 2
      fi
      MESSAGE="$2"
      shift
      ;;
    *) echo "Tham số lạ: $1 (xem --help)" >&2; exit 2 ;;
  esac
  shift
done
case "$CURL_TIMEOUT" in '' | *[!0-9]*) echo "CURL_TIMEOUT phải là số nguyên không âm" >&2; exit 2 ;; esac

TOTAL=$((5 + TESTING))
STEP=0
say() { printf '== %s\n' "$*"; }
fail() { printf 'DỪNG: %s\n' "$*" >&2; exit 1; }

# ── 1. API phải khoẻ ──
check_api_health() {
  local body_file code body
  body_file="$(mktemp)"
  code="$(curl -s -o "$body_file" -w '%{http_code}' --max-time "$CURL_TIMEOUT" "$API_HEALTH_URL" 2>/dev/null || true)"
  body="$(cat "$body_file" 2>/dev/null)"
  rm -f "$body_file"
  [ "$code" = 200 ] || fail "$API_HEALTH_URL trả '${code:-không kết nối được}' (cần 200). Đừng phát hành Mini App khi API chưa ổn."
  case "$body" in *'"db":"up"'*) ;; *) fail "health trả 200 nhưng thiếu \"db\":\"up\": $(printf '%s' "$body" | cut -c1-200)" ;; esac
  case "$body" in *'"redis":"up"'*) ;; *) fail "health trả 200 nhưng thiếu \"redis\":\"up\": $(printf '%s' "$body" | cut -c1-200)" ;; esac
  say "API khoẻ: $API_HEALTH_URL → 200, db up, redis up"
}

# ── zmp CLI + đăng nhập: đặt ZMP_CMD và ZMP_REASON (gọi trực tiếp, không qua $(...), để biến còn ở shell này). Không bao giờ in giá trị token. ──
ZMP_CMD=()
ZMP_REASON=""
zmp_status() { # trả 0 khi đủ CLI và phiên đăng nhập
  ZMP_CMD=()
  ZMP_REASON=""
  # Đường dẫn tuyệt đối: lệnh deploy chạy ở thư mục dựng tạm, nơi `npx --no-install` không thấy node_modules của apps/miniapp.
  if command -v zmp >/dev/null 2>&1; then
    ZMP_CMD=(zmp)
  elif [ -x "$REPO_ROOT/apps/miniapp/node_modules/.bin/zmp" ]; then
    ZMP_CMD=("$REPO_ROOT/apps/miniapp/node_modules/.bin/zmp")
  else
    ZMP_REASON="chưa cài zmp CLI"
    return 1
  fi
  # zmp đọc ZMP_TOKEN từ môi trường hoặc từ .env ở thư mục nó chạy (apps/miniapp, nơi `zmp login` ghi). Chỉ gán biến, không bao giờ in giá trị.
  if [ -n "${ZMP_TOKEN:-}" ] || [ -n "$(env_file_value "$ZMP_ENV_FILE" ZMP_TOKEN)" ]; then return 0; fi
  ZMP_REASON="chưa đăng nhập zmp (không có ZMP_TOKEN trong môi trường hay trong $ZMP_ENV_FILE)"
  return 1
}

# Token còn sống không: GET <ZMP_API_DOMAIN>app/get-info?appId=<APP_ID> với `Authorization: Bearer <token>` (cùng lời gọi zmp-cli 4.0.7 làm trước khi tải
# bản lên; chỉ đọc). Dòng Authorization đi qua stdin của curl (`-H @-`, printf là lệnh dựng sẵn của bash) nên token không hiện trong `ps`.
# Trả 0: hợp lệ. 1: thiếu token/APP_ID, hoặc token hết hạn/bị thu hồi (err -2001, HTTP 401/403): cần `zmp login` lại. 2: chưa biết (mạng, HTTP khác,
# thân lạ, mã lỗi âm khác -2001).
# Đặt ZMP_REASON; không bao giờ in token.
zmp_session_check() {
  local token app body_file code verdict
  token="${ZMP_TOKEN:-}"
  [ -n "$token" ] || token="$(env_file_value "$ZMP_ENV_FILE" ZMP_TOKEN)"
  app="${APP_ID:-}"
  [ -n "$app" ] || app="$(env_file_value "$ZMP_ENV_FILE" APP_ID)"
  if [ -z "$token" ]; then
    ZMP_REASON="chưa đăng nhập zmp (không có ZMP_TOKEN trong môi trường hay trong $ZMP_ENV_FILE)"
    return 1
  fi
  case "$app" in
    '' | *[!0-9]*)
      ZMP_REASON="thiếu APP_ID dạng số (môi trường hoặc dòng APP_ID= trong $ZMP_ENV_FILE; \`zmp login\` ghi cả hai)"
      return 1
      ;;
  esac
  body_file="$(mktemp)"
  code="$(printf 'Authorization: Bearer %s\n' "$token" |
    curl -s -o "$body_file" -w '%{http_code}' --max-time "$CURL_TIMEOUT" -H @- -H 'cache-control: no-cache' "${ZMP_API_DOMAIN}app/get-info?appId=$app" 2>/dev/null)" || code="${code:-000}"
  # Thân JSON {err, msg, data}: err >= 0 là hợp lệ, -2001 là "Permission denied. Please login again." của zmp-cli. Chỉ in err + msg, không in data.
  verdict="$(node -e '
    let j = null;
    try { j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); } catch {}
    const err = j && typeof j.err === "number" ? j.err : null;
    const msg = j ? String(j.msg ?? j.message ?? "").replace(/\s+/g, " ").slice(0, 160) : "";
    process.stdout.write(err === null ? "bad" : `${err} ${msg}`.trim());
  ' "$body_file" 2>/dev/null || echo bad)"
  rm -f "$body_file"
  case "$code" in
    401 | 403)
      ZMP_REASON="token zmp hết hạn hoặc bị thu hồi (zmp-api trả HTTP $code)"
      return 1
      ;;
    200) ;;
    000 | '')
      ZMP_REASON="không gọi được ${ZMP_API_DOMAIN} để kiểm token (mạng?)"
      return 2
      ;;
    *)
      ZMP_REASON="zmp-api trả HTTP $code khi kiểm token, chưa biết token còn sống không"
      return 2
      ;;
  esac
  case "$verdict" in
    bad)
      ZMP_REASON="zmp-api trả 200 nhưng thân không phải JSON {err, msg}, chưa biết token còn sống không"
      return 2
      ;;
    -2001 | -2001\ *)
      ZMP_REASON="token zmp hết hạn hoặc bị thu hồi (zmp-api: ${verdict})"
      return 1
      ;;
    -*)
      # Mã âm khác (vd. -2003 hết giờ chờ phía Zalo, APP_ID không tồn tại): không chắc lỗi do token, không bảo đăng nhập lại.
      ZMP_REASON="zmp-api trả lỗi khi kiểm token với APP_ID $app (${verdict}), chưa biết token còn sống không"
      return 2
      ;;
  esac
  return 0
}

print_zmp_help() { # $1 = dòng mở đầu (build đã xong hay chưa chạy)
  local path_prefix="" desc="${MESSAGE:-<mô tả phiên bản>}"
  # Mô tả nằm trong nháy kép của lệnh in ra để chép dán: thoát \ " $ ` cho lệnh vẫn đúng.
  desc="$(printf '%s' "$desc" | sed 's/[\\"$`]/\\&/g')"
  [ -d "$NODE22_BIN" ] && path_prefix="PATH=\"$NODE22_BIN:\$PATH\" "
  echo "$1 CHƯA thể đưa lên Zalo: $ZMP_REASON" >&2
  echo "  1) Đăng nhập lại (quét QR bằng Zalo của tài khoản dev; token ghi vào $ZMP_ENV_FILE, đã nằm trong .gitignore):" >&2
  echo "       cd \"$(dirname "$ZMP_ENV_FILE")\" && ${path_prefix}zmp login" >&2
  echo "     (chưa có zmp CLI: ${path_prefix}npm i -g zmp-cli@4.0.7)" >&2
  echo "  2) Rồi chạy lại:" >&2
  echo "       bash \"$REPO_ROOT/scripts/ops/publish-zmp-release.sh\" --testing \"$desc\"" >&2
}

# Kiểm CLI + token trước khi đụng tới Zalo; thiếu hay hết hạn thì in hướng dẫn và thoát 3. Chưa biết (mạng…): với --testing thoát 1 trước khi build;
# chế độ chỉ kiểm (bản build đã xong) thì báo và thoát 3, không biến một lần kiểm build xanh thành lỗi chỉ vì mạng tới Zalo.
require_zmp_session() { # $1 = dòng mở đầu cho hướng dẫn
  local rc
  if ! zmp_status; then
    print_zmp_help "$1"
    exit 3
  fi
  zmp_session_check
  rc=$?
  case "$rc" in
    0) say "zmp sẵn sàng: $(command -v "${ZMP_CMD[0]}" 2>/dev/null || echo "${ZMP_CMD[0]}"), Node $(node -v 2>/dev/null), token còn hiệu lực với APP_ID đã khai" ;;
    1) print_zmp_help "$1"; exit 3 ;;
    *)
      [ "$TESTING" = 1 ] || {
        echo "$1 CHƯA xác nhận được phiên zmp: $ZMP_REASON. Kiểm mạng rồi chạy lại trước khi dùng --testing." >&2
        exit 3
      }
      fail "chưa kiểm được phiên zmp: $ZMP_REASON. Kiểm mạng rồi chạy lại."
      ;;
  esac
}

# ── 3. build + ngân sách bundle ──
run_step() { # nhãn lệnh...
  local label="$1"
  shift
  STEP=$((STEP + 1))
  say "[$STEP/$TOTAL] $label"
  (cd "$REPO_ROOT" && "$@") || fail "bước '$label' lỗi (mã $?)"
}

node_ok() { node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' >/dev/null 2>&1; }

# ── 5. dựng thư mục tạm cho zmp deploy ──
# Giá trị một khoá trong tệp .env (dòng cuối thắng; nhận tiền tố `export `, bỏ nháy bao ngoài, chú thích ` # …` sau giá trị không nháy và \r).
# Chỉ dùng để gán biến, không bao giờ in.
env_file_value() { # $1 = tệp, $2 = khoá
  [ -f "$1" ] || return 0
  local line v
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?$2[[:space:]]*=" "$1" | tail -n 1 | tr -d '\r')" || true
  [ -n "$line" ] || return 0
  v="${line#*=}"
  v="${v#"${v%%[![:space:]]*}"}"
  case "$v" in
    \"*) v="${v#\"}"; v="${v%%\"*}" ;;
    \'*) v="${v#\'}"; v="${v%%\'*}" ;;
    *) v="${v%%[[:space:]]#*}"; v="${v%"${v##*[![:space:]]}"}" ;;
  esac
  printf '%s' "$v"
}

# Chép bản build vào thư mục tạm $2: www/, package.json, zmp-cli.json và www/app-config.json ra gốc (bản zmp đọc trước). Dừng nếu bản trong www
# không khai file JS nào ở listSyncJS (build hỏng hoặc chưa build): deploy kiểu đó luôn bị Zalo từ chối "No asset defined".
stage_zmp_bundle() { # $1 = apps/miniapp, $2 = thư mục tạm rỗng
  local src="$1" dst="$2" f
  [ -f "$src/www/app-config.json" ] || { echo "thiếu $src/www/app-config.json (chưa build Mini App?)" >&2; return 1; }
  node -e 'const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.exit(Array.isArray(c.listSyncJS) && c.listSyncJS.length > 0 ? 0 : 1)' \
    "$src/www/app-config.json" 2>/dev/null || { echo "$src/www/app-config.json không có file nào trong listSyncJS (build hỏng?)" >&2; return 1; }
  cp -R "$src/www" "$dst/www" || return 1
  for f in package.json zmp-cli.json; do
    [ -f "$src/$f" ] || { echo "thiếu $src/$f" >&2; return 1; }
    cp "$src/$f" "$dst/$f" || return 1
  done
  cp "$src/www/app-config.json" "$dst/app-config.json"
}

# ── 6. zmp deploy ở thư mục tạm ──
deploy_staged() { # $1 = apps/miniapp, $2 = mô tả phiên bản
  local src="$1" desc="$2"
  STAGE="$(mktemp -d "${TMPDIR:-/tmp}/zmp-stage.XXXXXX")" || fail "không tạo được thư mục tạm"
  trap 'rm -rf "$STAGE"' EXIT
  stage_zmp_bundle "$src" "$STAGE" || fail "không dựng được thư mục deploy từ $src"
  (
    # Biến chỉ sống trong subshell này: zmp đọc ZMP_TOKEN/APP_ID từ môi trường trước .env ở thư mục chạy.
    [ -n "${ZMP_TOKEN:-}" ] || ZMP_TOKEN="$(env_file_value "$ZMP_ENV_FILE" ZMP_TOKEN)"
    [ -n "${APP_ID:-}" ] || APP_ID="$(env_file_value "$ZMP_ENV_FILE" APP_ID)"
    [ -z "$ZMP_TOKEN" ] || export ZMP_TOKEN
    [ -z "$APP_ID" ] || export APP_ID
    cd "$STAGE" && "${ZMP_CMD[@]}" deploy -t -e -p -m "$desc"
  ) || fail "zmp deploy lỗi (mã $?). Thấy 'Permission denied. Please login again' thì token vừa hết hạn: cd \"$(dirname "$ZMP_ENV_FILE")\" && zmp login, rồi chạy lại."
}

if [ "${PUBLISH_ZMP_LIB_ONLY:-0}" = 1 ]; then return 0 2>/dev/null || exit 0; fi

check_api_health

node_ok || fail "cần Node >= 22 (đang $(node -v 2>/dev/null || echo 'không có node')). Cài Node 22 vào $NODE22_BIN hoặc đặt NODE22_BIN=<thư mục bin của Node 22>."

if [ "$TESTING" = 1 ]; then require_zmp_session "Chưa build gì (kiểm zmp và token trước để khỏi mất thời gian)."; fi
run_step "shared-types build" pnpm --filter @tubutree/shared-types build
run_step "miniapp typecheck" pnpm --filter @tubutree/miniapp typecheck
run_step "miniapp test" pnpm --filter @tubutree/miniapp test
# Biến môi trường thắng apps/miniapp/.env.production, nên tệp cũ trên máy không đổi được tên miền trong gói.
run_step "miniapp build (VITE_API_BASE_URL=$API_BASE_URL)" env VITE_API_BASE_URL="$API_BASE_URL" VITE_WEB_BASE_URL="$WEB_BASE_URL" pnpm --filter @tubutree/miniapp build
run_step "bundle-budget (strict)" env BUNDLE_BUDGET_STRICT=1 node scripts/ci/bundle-budget.cjs apps/miniapp/www

if [ "$TESTING" != 1 ]; then
  say "Kiểm xong, KHÔNG đẩy gì lên Zalo (không có --testing)."
  require_zmp_session "Bản build đã kiểm xong nhưng"
  echo "Để đẩy lên kênh test: bash scripts/ops/publish-zmp-release.sh --testing \"<mô tả phiên bản>\""
  exit 0
fi

say "[$TOTAL/$TOTAL] zmp deploy -t -e -p -m \"$MESSAGE\" (kênh TEST, từ thư mục dựng tạm của apps/miniapp/www)"
deploy_staged "$REPO_ROOT/apps/miniapp" "$MESSAGE"
say "Đã đẩy lên kênh test. Việc còn lại là của người: quét QR kiểm trên Zalo thật (docs/launch/zmp-miniapp-release.md mục 4), rồi gửi duyệt/phát hành production TAY trên trang quản lý Mini App."
