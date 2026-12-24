SET LOCAL lock_timeout = '5s';
-- Hẹn giờ đăng bài Cẩm nang: thêm MỘT cột NULL và một chỉ mục thường trên "articles" (bảng nhỏ, vài trăm dòng). Dòng cũ giữ NULL = hiện ngay như trước.
-- Image cũ không đọc cột này: lùi image khi còn bài hẹn giờ chưa tới thì bài đó hiện sớm. Trước khi lùi, đưa bài hẹn giờ về nháp:
--   UPDATE "articles" SET "status" = 'DRAFT', "publishedAt" = NULL, "scheduledAt" = NULL WHERE "scheduledAt" > (now() AT TIME ZONE 'UTC');
-- Rollback cột: DROP INDEX "articles_status_scheduledAt_idx"; ALTER TABLE "articles" DROP COLUMN "scheduledAt";
ALTER TABLE "articles" ADD COLUMN "scheduledAt" TIMESTAMP(3);
CREATE INDEX "articles_status_scheduledAt_idx" ON "articles"("status", "scheduledAt");
