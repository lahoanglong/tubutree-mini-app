-- Đồng bộ định kỳ danh mục đối tác (Chợ Deli B2C, Hoa La Vie Est Belle): mỗi lượt xem thử hay ghi là một dòng, giữ số đã xem trước khi ghi.
-- Bảng mới, không đụng bảng cũ, không backfill. Cờ catalog.partner_sync.enabled tắt mặc định: image cũ không đọc/ghi bảng này.
SET LOCAL lock_timeout = '5s';

CREATE TABLE "partner_catalog_sync_runs" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "actorId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "report" JSONB,
    "confirmSkus" JSONB,
    "error" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "partner_catalog_sync_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "partner_catalog_sync_runs_source_startedAt_idx" ON "partner_catalog_sync_runs"("source", "startedAt");

-- Một lượt đang chạy cho mỗi nguồn, kể cả khi API chạy nhiều tiến trình. Chỉ mục một phần: Prisma 5 không khai được trong schema.prisma.
CREATE UNIQUE INDEX "partner_catalog_sync_runs_one_running" ON "partner_catalog_sync_runs"("source") WHERE "status" = 'RUNNING';
