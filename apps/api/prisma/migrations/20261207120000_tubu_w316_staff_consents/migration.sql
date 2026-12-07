-- Chỉ thêm bảng mới. Khoá ngắn trên `users` lúc thêm khoá ngoại: lock_timeout 5 giây để migration hỏng sớm (chạy lại được) thay vì xếp hàng làm treo đăng nhập.
SET LOCAL lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "StaffConsentKind" AS ENUM ('LOCATION');

-- CreateTable
CREATE TABLE "staff_consents" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "StaffConsentKind" NOT NULL,
    "textVersion" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" TEXT NOT NULL,

    CONSTRAINT "staff_consents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_consents_userId_kind_textVersion_key" ON "staff_consents"("userId", "kind", "textVersion");

-- AddForeignKey
ALTER TABLE "staff_consents" ADD CONSTRAINT "staff_consents_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
