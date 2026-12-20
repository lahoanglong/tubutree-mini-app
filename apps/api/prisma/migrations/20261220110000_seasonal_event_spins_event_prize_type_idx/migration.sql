-- Vòng quay: tổng Điểm Xanh đã phát của một sự kiện (event-wheel-budget.ts pointsGranted) lọc theo eventId + prizeType.
-- Bảng chỉ có index userId nên mỗi lần cộng quét cả bảng lượt quay. Chỉ thêm index, không đổi cột: image cũ chạy đúng.
-- Không CONCURRENTLY vì migration chạy trong transaction; bảng còn nhỏ trước khi mở sự kiện, khoá ghi ngắn. lock_timeout 5s.
SET LOCAL lock_timeout = '5s';
CREATE INDEX IF NOT EXISTS "seasonal_event_spins_eventId_prizeType_idx" ON "seasonal_event_spins" ("eventId", "prizeType");
