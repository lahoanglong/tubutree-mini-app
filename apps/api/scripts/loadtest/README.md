# Đo tải cục bộ (W212)

Chỉ chạy trên máy cục bộ với DB tạm. Không trỏ vào PROD/staging.

1. Postgres 16 + Redis tạm (Docker, cổng riêng), `prisma migrate deploy`.
2. (Seed một lần mỗi DB: chạy lại sẽ đụng khóa duy nhất.) `DATABASE_URL=... LT_OUT=/tmp/w212-fixture.json pnpm tsx scripts/loadtest/seed.ts 8000 300` (seed từ chối DB không phải localhost; ghi token JWT từng khách vào `LT_OUT`).
3. Build API, chạy: `THROTTLE_BYPASS_TOKEN=<≥32 ký tự> node -r ./scripts/loadtest/nothrottle.cjs dist/main.js` (cổng 3901 theo `PORT`).
4. `npx autocannon` phải có sẵn (`npm i autocannon` ngoài repo). `THROTTLE_BYPASS_TOKEN=... node scripts/loadtest/run.mjs <pdp|related|flash|list|cartAdd|cartGet|coupon|quote|previews|place> [kết nối] [giây]`.
5. `node scripts/loadtest/hot.mjs`: mọi khách đặt cùng MỘT món Giờ vàng (tranh khoá dòng kho).

Giới hạn: máy chủ Node một tiến trình + Docker trên máy chia sẻ, nên số tuyệt đối chỉ để so sánh giữa các lần đo.

## Hai tiến trình (W239)
Chạy hai `node ... dist/main.js` khác `PORT`, cùng DB và Redis. `BASES=http://localhost:3911,http://localhost:3912 node scripts/loadtest/hot.mjs` chia đơn xen kẽ; `node scripts/loadtest/xproc.mjs` kiểm Idempotency-Key trùng, mã `usageLimit=1` và suất Giờ vàng giữa hai tiến trình (cần mã `LT1USE` và `quota` nhỏ đặt trước, xem đầu tệp).
