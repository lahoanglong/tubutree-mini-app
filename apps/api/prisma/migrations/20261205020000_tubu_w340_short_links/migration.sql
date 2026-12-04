SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "short_links" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "targetUrl" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'generic',
    "hasKey" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "clickCount" INTEGER NOT NULL DEFAULT 0,
    "lastClickAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "short_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "short_links_code_key" ON "short_links"("code");

-- CreateIndex
CREATE INDEX "short_links_expiresAt_idx" ON "short_links"("expiresAt");

-- Ràng buộc viết tay (Prisma không khai được CHECK): mã đúng bảng chữ, dài 10–16; hạn sau lúc tạo; đếm không âm.
ALTER TABLE "short_links" ADD CONSTRAINT "short_links_code_chk" CHECK ("code" ~ '^[A-HJKMNP-TV-Z2-9]{10,16}$');
ALTER TABLE "short_links" ADD CONSTRAINT "short_links_expiry_chk" CHECK ("expiresAt" > "createdAt");
ALTER TABLE "short_links" ADD CONSTRAINT "short_links_click_chk" CHECK ("clickCount" >= 0);
ALTER TABLE "short_links" ADD CONSTRAINT "short_links_keyed_len_chk" CHECK (NOT "hasKey" OR char_length("code") >= 12);
