-- Ai từng được cấp vé mở MSS, để thu hồi khi mất quyền quản trị: 1 bảng mới, rỗng, không khoá ngoại (không khoá bảng users). Không đụng bảng cũ.

-- CreateTable
CREATE TABLE "mss_staff_signins" (
    "userId" TEXT NOT NULL,
    "lastIssuedAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokeAttempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "lastError" TEXT,

    CONSTRAINT "mss_staff_signins_pkey" PRIMARY KEY ("userId")
);

-- PROD không chạy seed: thiếu dòng này thì màn quản trị không có chỗ bật cờ.
INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('mss.staff_signin_enabled', 'false'::jsonb, 'Nút Mở MSS ở thanh đầu trang quản trị: quản trị viên vào MSS bằng vé dùng một lần, không gõ mật khẩu (POST /staff-signin). Cần MSS bật PARTNER_STAFF_SIGNIN_ENABLED. Tắt thì ẩn nút; người bị gỡ quyền vẫn được thu hồi ở MSS.', 'mss', NOW())
ON CONFLICT ("key") DO NOTHING;
