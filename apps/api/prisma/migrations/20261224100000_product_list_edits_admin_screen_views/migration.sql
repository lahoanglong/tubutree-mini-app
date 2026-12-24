-- Chỉ thêm ba bảng mới, không đụng bảng có sẵn: image cũ không đọc, không ghi các bảng này.
-- product_list_edits + product_list_edit_lines: sổ các lượt "Dán danh sách sửa món" (giá trị cũ và mới từng dòng, đủ để hoàn tác cả lượt).
-- admin_screen_daily: số lượt mở mỗi màn quản trị theo ngày và vai. Không có cột người.

CREATE TABLE "product_list_edits" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "planned" INTEGER NOT NULL,
    "applied" INTEGER NOT NULL DEFAULT 0,
    "conflicts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "undoneAt" TIMESTAMP(3),
    "undoneById" TEXT,

    CONSTRAINT "product_list_edits_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "product_list_edits_createdAt_idx" ON "product_list_edits"("createdAt");

CREATE TABLE "product_list_edit_lines" (
    "editId" TEXT NOT NULL,
    "line" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "state" TEXT NOT NULL,
    "reason" TEXT,

    CONSTRAINT "product_list_edit_lines_pkey" PRIMARY KEY ("editId", "line"),
    CONSTRAINT "product_list_edit_lines_editId_fkey" FOREIGN KEY ("editId") REFERENCES "product_list_edits"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "product_list_edit_lines_productId_idx" ON "product_list_edit_lines"("productId");

CREATE TABLE "admin_screen_daily" (
    "day" TEXT NOT NULL,
    "screen" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "admin_screen_daily_pkey" PRIMARY KEY ("day", "screen", "role")
);
