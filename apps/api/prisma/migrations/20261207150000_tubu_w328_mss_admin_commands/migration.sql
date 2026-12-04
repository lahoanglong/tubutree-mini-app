-- tubu-w328 (TB-50): bảng khoá idempotency cho lệnh quản trị từ MSS (hợp đồng orders-console v1, mục 8) và cờ mss.admin_commands_enabled (mặc định TẮT).
-- Chỉ thêm bảng mới và một dòng cấu hình khi chưa có; không đổi bảng nào đang có.
-- CreateTable
CREATE TABLE "mss_admin_command" (
    "id" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "command" TEXT NOT NULL,
    "orderCode" TEXT NOT NULL,
    "bodySha256" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "httpStatus" INTEGER,
    "resultJson" JSONB,
    "actorMssUserId" TEXT NOT NULL,
    "actorTubuUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mss_admin_command_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "mss_admin_command_idempotencyKey_key" ON "mss_admin_command"("idempotencyKey");

-- CreateIndex
CREATE INDEX "mss_admin_command_orderCode_createdAt_idx" ON "mss_admin_command"("orderCode", "createdAt");


ALTER TABLE "mss_admin_command" ADD CONSTRAINT "mss_admin_command_state_check" CHECK ("state" IN ('PENDING', 'DONE'));

INSERT INTO "system_configs" ("key", "value", "description", "category", "updatedAt") VALUES
  ('mss.admin_commands_enabled', 'false'::jsonb, 'Nhận lệnh quản trị từ MSS (POST /api/integrations/mss/admin-command/order.status và order.staff_note, hợp đồng orders-console v1): đổi trạng thái đơn sang Đã xác nhận, Đã đóng gói, Đang giao, Đã giao và lưu ghi chú nội bộ, bằng tài khoản nhân viên Tubu đã ánh xạ, qua đúng hàm nghiệp vụ và quyền của admin Tubu. và xác nhận ĐÃ NHẬN TIỀN đơn chuyển khoản (order.confirm_payment, số tiền phải bằng tổng đơn, cần KE_TOAN hoặc ADMIN). Huỷ/trả hàng không nhận qua đường này. Chỉ tài khoản có trong mss.admin_command_actors mới được MSS hành động thay (rỗng = từ chối hết); chỉ thêm tài khoản cá nhân 1-1, không thêm tài khoản ADMIN dùng chung. Tắt thì mọi lệnh bị từ chối 403.', 'mss', NOW())
ON CONFLICT ("key") DO NOTHING;
