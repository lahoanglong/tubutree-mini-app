#!/usr/bin/env bash
# Chạy các spec e2e web nhóm b (apps/e2e/skip-rules.json: "thiếu môi trường") với ĐÚNG môi trường của chúng, để pw-web không còn che ca bị bỏ qua:
#   1. cam-nang + clips      : API giả scripts/cam-nang-fixture-api.mjs (Next đọc API giả, không đọc API thật của web-gate.sh)
#   2. mss-catalog-preview   : API giả scripts/mss-preview-fixture-api.mjs, web dựng bản build + MSS_PREVIEW_FRAME_ANCESTORS
#   3. spec đọc cờ/DB tạm    : web-gate.sh với E2E_*_ON=1 (cờ W176, khu, hộp, W208) và Cloudinary giả lúc `next build`, một worker
#   4. vòng quay             : web-gate.sh với E2E_WHEEL_ON=1, DB tạm riêng, một worker
#   5. flower-occasion       : API giả scripts/flower-occasion-fixture-api.mjs
#   6. cart-share            : API giả scripts/cart-share-fixture-api.mjs
# Báo cáo JSON ghi vào $WEB_ENV_OUT (mặc định /tmp/web-env-<pid>): fixture.json, mss.json, flower.json, flags.json, wheel.json. Thoát khác 0 khi lượt nào đỏ.
# Dùng: apps/e2e/scripts/web-env-gate.sh   (máy dev: qua /Users/longla/coding/waves/bin/run-locked-gate.sh)
set -uo pipefail

E2E_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="$(cd "$E2E_DIR/../.." && pwd)"
OUT="${WEB_ENV_OUT:-/tmp/web-env-$$}"
mkdir -p "$OUT"
RC=0
PIDS=()
cleanup() { for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" >/dev/null 2>&1 || true; done; }
trap cleanup EXIT INT TERM

port_busy() { lsof -ti "tcp:$1" -sTCP:LISTEN >/dev/null 2>&1; }
free_port() { local p=$1; shift; while port_busy "$p" || [[ " $* " == *" $p "* ]]; do p=$((p + 1)); done; echo "$p"; }
wait_api() { for _ in $(seq 1 30); do curl -fsS --max-time 2 -o /dev/null "http://localhost:$1/api/health" && return 0; sleep 1; done; echo "API giả cổng $1 không lên" >&2; return 1; }

PROJECTS=(--project="Web Customer" --project="Web Customer Mobile")

fixture_run() { # <tên> <script API giả> <cổng API> <cổng web> <spec...>
  local name=$1 script=$2 api=$3 web=$4; shift 4
  PORT=$api node "$E2E_DIR/scripts/$script" & local pid=$!; PIDS+=("$pid")
  wait_api "$api" || { RC=1; return; }
  ( cd "$E2E_DIR" && PLAYWRIGHT_JSON_OUTPUT_NAME="$OUT/$name.json" E2E_SCOPE=web E2E_API_PORT=$api E2E_WEB_PORT=$web \
      npx playwright test "$@" "${PROJECTS[@]}" --workers=2 --retries=0 --reporter=line,json ) || RC=1
  kill "$pid" >/dev/null 2>&1 || true
}

P1=$(free_port 3181); P2=$(free_port $((P1 + 1)) "$P1"); P3=$(free_port $((P2 + 1)) "$P1" "$P2"); P4=$(free_port $((P3 + 1)) "$P1" "$P2" "$P3")
fixture_run fixture cam-nang-fixture-api.mjs "$P1" "$P2" tests/cam-nang.web.spec.ts tests/clips.web.spec.ts
MSS_PREVIEW_FRAME_ANCESTORS=https://mss.e2e.test E2E_WEB_PROD=1 fixture_run mss mss-preview-fixture-api.mjs "$P3" "$P4" tests/mss-catalog-preview.web.spec.ts
HA=$(free_port 3301); HW=$(free_port $((HA + 1)) "$HA")
fixture_run flower flower-occasion-fixture-api.mjs "$HA" "$HW" tests/flower-occasion.web.spec.ts
GA=$(free_port 3311); GW=$(free_port $((GA + 1)) "$GA")
fixture_run cart-share cart-share-fixture-api.mjs "$GA" "$GW" tests/cart-share.web.spec.ts

FA=$(free_port 3201); FW=$(free_port $((FA + 1)) "$FA"); FM=$(free_port $((FW + 1)) "$FA" "$FW")
E2E_API_PORT=$FA E2E_WEB_PORT=$FW E2E_MINIAPP_PORT=$FM \
  E2E_W176_FLAGS_ON=1 E2E_ZONES_ON=1 E2E_MUAHO_ON=1 E2E_BOX_ON=1 E2E_W208_FLAGS_ON=1 \
  NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME=e2e NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET=e2e \
  PLAYWRIGHT_JSON_OUTPUT_NAME="$OUT/flags.json" \
  bash "$E2E_DIR/scripts/web-gate.sh" tests/w176-flags-on.web.spec.ts tests/w213-migrated-features.web.spec.ts tests/zones-real-api.web.spec.ts tests/zones-geofence-129.web.spec.ts tests/guest-flower-checkout.web.spec.ts tests/muaho-zone.web.spec.ts tests/box-real-api.web.spec.ts \
    tests/review-feedback-api.web.spec.ts tests/review-upload-signed.web.spec.ts tests/review-video-submit.web.spec.ts tests/meta-pixel-events.web.spec.ts \
    tests/web-guest-checkout.web.spec.ts tests/pre-submit-order-code.web.spec.ts tests/mobile-flow-audit-360-393.web.spec.ts "${PROJECTS[@]}" --workers=1 --retries=0 --reporter=line,json || RC=1

# Vòng quay Giáng Sinh trên API thật: lượt riêng để cờ event_wheel.enabled và dữ liệu gieo (khách, đơn, tồn quà) không lẫn vào DB của lượt cờ trên.
# Spec thuộc project 'Web Customer Wheel DB' (nối sau chuỗi DB của lượt web thường); E2E_SPLIT=db bỏ dependencies để chỉ chạy đúng spec này.
WA=$(free_port 3241); WW=$(free_port $((WA + 1)) "$WA"); WM=$(free_port $((WW + 1)) "$WA" "$WW")
E2E_API_PORT=$WA E2E_WEB_PORT=$WW E2E_MINIAPP_PORT=$WM E2E_WHEEL_ON=1 E2E_SPLIT=db \
  PLAYWRIGHT_JSON_OUTPUT_NAME="$OUT/wheel.json" \
  bash "$E2E_DIR/scripts/web-gate.sh" tests/event-wheel-real-api.web.spec.ts --project="Web Customer Wheel DB" --workers=1 --retries=0 --reporter=line,json || RC=1

# Gợi ý theo món vừa xem (cờ home.personal_feed_enabled BẬT): lượt riêng vì cờ bật đổi lưới Gợi ý Trang chủ của mọi spec khác; khu Hoa bị đóng trong lượt này.
PA=$(free_port 3261); PW=$(free_port $((PA + 1)) "$PA"); PM=$(free_port $((PW + 1)) "$PA" "$PW")
# Kèm bản Mini App (E2E_GATE_SCOPE=all) để so 360px với web; chỉ truyền đúng hai tệp nên các spec khác không chạy với cờ bật.
E2E_API_PORT=$PA E2E_WEB_PORT=$PW E2E_MINIAPP_PORT=$PM E2E_ZONES_ON=1 E2E_PERSONAL_FEED_ON=1 E2E_GATE_SCOPE=all \
  PLAYWRIGHT_JSON_OUTPUT_NAME="$OUT/personal-feed.json" \
  bash "$E2E_DIR/scripts/web-gate.sh" tests/personal-feed-real-api.web.spec.ts tests/personal-feed-real-api.miniapp.spec.ts \
    --project="Web Customer" --project="Zalo Mini App" --workers=1 --retries=0 --reporter=line,json || RC=1

# Soát khu Thực phẩm (793 món) + Hoa (637 mẫu) cỡ thật trên DB tạm có danh mục đúng số PROD; spec này bị ẩn khỏi lượt web thường (playwright.config.ts) nên phải chạy ở đây.
BA=$(free_port 3221); BW=$(free_port $((BA + 1)) "$BA"); BM=$(free_port $((BW + 1)) "$BA" "$BW")
E2E_API_PORT=$BA E2E_WEB_PORT=$BW E2E_MINIAPP_PORT=$BM E2E_ZONES_ON=1 E2E_ZONES_BULK=1 \
  PLAYWRIGHT_JSON_OUTPUT_NAME="$OUT/bulk.json" \
  bash "$E2E_DIR/scripts/web-gate.sh" tests/zones-live-audit.web.spec.ts "${PROJECTS[@]}" --workers=1 --retries=0 --reporter=line,json || RC=1

echo "web-env-gate: báo cáo ở $OUT (fixture.json, mss.json, flower.json, flags.json, wheel.json, bulk.json), rc=$RC"
exit $RC
