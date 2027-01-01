-- Khách đặt hàng không đăng nhập được mời bạn (cờ referral.guest_invite_enabled, mặc định TẮT). Chỉ thêm: hai bảng mới rỗng và một dòng cấu
-- hình. Image cũ không đọc, không ghi ba thứ này. Không khoá ngoại nên không khoá bảng users hay orders.
SET LOCAL lock_timeout = '5s';

CREATE TABLE "guest_referral_invites" (
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guest_referral_invites_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "referral_reward_holds" (
    "orderId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "triedAt" TIMESTAMP(3),

    CONSTRAINT "referral_reward_holds_pkey" PRIMARY KEY ("orderId")
);

INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('referral.guest_invite_enabled', 'false'::jsonb, 'Khách đặt hàng không đăng nhập trên web thấy thẻ mời bạn ở màn đặt hàng xong và khi đơn đã giao (cần bật kèm growth.referral_viral_enabled). Thưởng chỉ cộng khi đơn của bạn giao xong và người mời đã đăng nhập, xác nhận số điện thoại. Không đổi mức thưởng.', 'referral', NOW())
ON CONFLICT ("key") DO NOTHING;
