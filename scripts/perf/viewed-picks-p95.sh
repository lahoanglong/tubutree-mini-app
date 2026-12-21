#!/usr/bin/env bash
# Đo p95 của GET /products/viewed-picks với cờ home.personal_feed_enabled BẬT trên Postgres + Redis TẠM (tmpfs, xoá khi xong), không đụng DB dùng chung.
# Dữ liệu: seed.ts + khu Thực phẩm/Hoa cỡ PROD (seedZonesOn, E2E_ZONES_BULK=1: 793 + 637 món) + 30.000 món đo (viewed-picks-seed.ts), khu Hoa đóng.
# Dùng: OUT=<thư mục kết quả> scripts/perf/viewed-picks-p95.sh   (máy dev: qua /Users/longla/coding/waves/bin/run-locked-gate.sh)
# Kết quả: $OUT/bench.json (p50/p95/p99 cold, warm, 8 luồng), $OUT/explain.txt (kế hoạch câu ứng viên), $OUT/api.log.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT="${OUT:-/tmp/viewed-picks-p95-$$}"
mkdir -p "$OUT"
# shellcheck source=../release/colima-forward.sh
source "$ROOT/scripts/release/colima-forward.sh"
SUF="$$-$(date +%s)"
PG="tubu-pf-perf-pg-$SUF"
RD="tubu-pf-perf-redis-$SUF"
API_PID=""
port_busy() { lsof -ti "tcp:$1" -sTCP:LISTEN >/dev/null 2>&1; }
free_port() { local p=$1; shift; while port_busy "$p" || [[ " $* " == *" $p "* ]]; do p=$((p + 1)); done; echo "$p"; }
cleanup() {
  if [[ -n "$API_PID" ]]; then kill "$API_PID" >/dev/null 2>&1 || true; fi
  colima_forward_cleanup
  docker rm -f -v "$PG" "$RD" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

PG_PORT=$(free_port 15532); REDIS_PORT=$(free_port 16479 "$PG_PORT"); API_PORT=$(free_port 3291 "$PG_PORT" "$REDIS_PORT")
docker run -d --rm --tmpfs /var/lib/postgresql/data --name "$PG" -e POSTGRES_USER=tubu -e POSTGRES_PASSWORD=tubu -e POSTGRES_DB=tubutree \
  -p "127.0.0.1:$PG_PORT:5432" postgres:16-alpine -c shared_buffers=256MB >/dev/null
docker run -d --rm --tmpfs /data --name "$RD" -p "127.0.0.1:$REDIS_PORT:6379" redis:7-alpine >/dev/null
for _ in $(seq 1 60); do docker exec "$PG" pg_isready -h 127.0.0.1 -U tubu -d tubutree >/dev/null 2>&1 && break; sleep 1; done
docker exec "$PG" pg_isready -h 127.0.0.1 -U tubu -d tubutree >/dev/null
for _ in $(seq 1 30); do [[ "$(docker exec "$RD" redis-cli ping 2>/dev/null)" == "PONG" ]] && break; sleep 1; done
colima_forward_ports "$PG_PORT" "$REDIS_PORT" || exit 1

export DATABASE_URL="postgresql://tubu:tubu@127.0.0.1:$PG_PORT/tubutree"
export REDIS_URL="redis://127.0.0.1:$REDIS_PORT"
export JWT_ACCESS_SECRET="pf-perf-access-$(openssl rand -hex 16)" JWT_REFRESH_SECRET="pf-perf-refresh-$(openssl rand -hex 16)"
export THROTTLE_BYPASS_TOKEN="pf-perf-$(openssl rand -hex 24)"
# Biến đã export (kể cả rỗng) không bị apps/api/.env ghi đè: không chạm dịch vụ ngoài.
export PANCAKE_API_KEY= PANCAKE_SHOP_ID= PANCAKE_WEBHOOK_SECRET= GOMDON_PHONE= GOMDON_PASSWORD= GOMDON_WEBHOOK_SECRET=
export ZALO_OA_ACCESS_TOKEN= ZALO_OA_REFRESH_TOKEN= ZALO_OA_WEBHOOK_SECRET= ZALO_APP_SECRET= ZALO_APP_ID= ZALO_OA_ID=
export ZALOPAY_APP_ID= ZALOPAY_KEY1= ZALOPAY_KEY2= ACCESSTRADE_TOKEN= ACCESSTRADE_PUBLISHER_ID= ACCESSTRADE_WEBHOOK_SECRET=
export OPS_ALERT_WEBHOOK_URL= OPS_ALERT_EMAIL_TO= SMTP_HOST= SMTP_USER= SMTP_PASS=
export DEEPSEEK_API_KEY= GEMINI_API_KEY= ANTIGRAVITY_GATEWAY_URL= ANTIGRAVITY_GATEWAY_KEY= ANTHROPIC_API_KEY=
export NODE_ENV=test PORT="$API_PORT" CORS_ORIGINS=http://localhost:1

(
  cd "$ROOT/apps/api"
  npx prisma migrate deploy >/dev/null
  npx tsx prisma/seed.ts >/dev/null
  E2E_ZONES_BULK=1 npx tsx -e "require('../e2e/tests/support/zones-db').seedZonesOn().then((ok) => { if (!ok) process.exit(1); })"
  npx tsx -e "require('../e2e/tests/support/personal-feed-db').seedPersonalFeedOn().then((ok) => { if (!ok) process.exit(1); })"
  PF_PERF_PG_PORT="$PG_PORT" PF_SLUGS_OUT="$OUT/slugs.json" npx tsx "$ROOT/scripts/perf/viewed-picks-seed.ts"
  npx nest build >/dev/null
)
(cd "$ROOT/apps/api" && exec node dist/main.js) > "$OUT/api.log" 2>&1 &
API_PID=$!
BASE="http://127.0.0.1:$API_PORT/api"
deadline=$((SECONDS + 120))
until curl -fsS --max-time 3 -o /dev/null "$BASE/health" 2>/dev/null; do
  kill -0 "$API_PID" 2>/dev/null || { echo "API thoát, xem $OUT/api.log" >&2; tail -20 "$OUT/api.log" >&2; exit 1; }
  ((SECONDS < deadline)) || { echo "API không lên sau 120 giây" >&2; exit 1; }
  sleep 1
done
curl -fsS "$BASE/config/public" | grep -q '"homePersonalFeedEnabled":true' || { echo "Cờ home.personal_feed_enabled chưa bật trong DB tạm" >&2; exit 1; }

BYPASS="$THROTTLE_BYPASS_TOKEN" node "$ROOT/scripts/perf/viewed-picks-bench.mjs" "$BASE" "$OUT/slugs.json" "$OUT/bench.json"

# Kế hoạch câu ứng viên (dạng Prisma sinh cho `categoryIds hasSome` + `variations some`) trên danh mục to nhất, có điều kiện khu đóng.
docker exec -i "$PG" psql -U tubu -d tubutree -v ON_ERROR_STOP=1 > "$OUT/explain.txt" <<'SQL'
SELECT count(*) AS products, count(*) FILTER (WHERE 'pfc-0' = ANY("categoryIds")) AS in_big_category FROM products;
EXPLAIN (ANALYZE, BUFFERS)
SELECT p.id, p.slug, p."categoryIds", p."storefrontId", p."soldExternal", p."soldApp"
FROM products p
LEFT JOIN storefronts s ON s.id = p."storefrontId"
WHERE p."isActive" AND p."approvalStatus" = 'APPROVED'
  AND p."categoryIds" && ARRAY['pfc-0','pfc-1']::text[]
  AND p.id <> ALL (ARRAY['pf-perf-p-1','pf-perf-p-2']::text[])
  AND (p."storefrontId" IS NULL OR (p."storefrontId" NOT IN (SELECT id FROM storefronts WHERE slug = 'la-vie-est-belle') AND s.slug <> 'la-vie-est-belle'))
  AND p.id IN (SELECT v."productId" FROM variations v WHERE v."isActive" AND v."retailPrice" > 1000 AND v.stock > 0)
ORDER BY p."soldApp30d" DESC, p.id ASC
LIMIT 120;
SQL
echo "Xong: $OUT/bench.json, $OUT/explain.txt"
