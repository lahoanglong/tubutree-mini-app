-- Xoá mềm đơn đã huỷ (đơn thử) trong trang quản trị. Chỉ thêm cột.
ALTER TABLE "orders"
  ADD COLUMN "deletedAt" TIMESTAMP(3),
  ADD COLUMN "deletedById" TEXT,
  ADD COLUMN "pancakeDeleteStatus" TEXT,
  ADD COLUMN "pancakeDeleteError" TEXT;

-- Đơn đã xoá mà có biến động tiền hay trạng thái thì phải hiện lại, dù ghi từ đường nào.
CREATE FUNCTION orders_undelete_on_activity() RETURNS trigger AS $$
BEGIN
  IF NEW."deletedAt" IS NOT NULL AND (
    NEW."status" IS DISTINCT FROM OLD."status"
    OR NEW."paymentStatus" IS DISTINCT FROM OLD."paymentStatus"
    OR NEW."pancakePaidReported" IS DISTINCT FROM OLD."pancakePaidReported"
    OR (OLD."paymentUnlinkedAt" IS NULL AND NEW."paymentUnlinkedAt" IS NOT NULL)
    OR (OLD."pancakeAttentionAt" IS NULL AND NEW."pancakeAttentionAt" IS NOT NULL)
    OR (OLD."shippingCode" IS NULL AND NEW."shippingCode" IS NOT NULL)
  ) THEN
    NEW."deletedAt" := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER orders_undelete_on_activity
  BEFORE UPDATE ON "orders"
  FOR EACH ROW
  WHEN (OLD."deletedAt" IS NOT NULL)
  EXECUTE FUNCTION orders_undelete_on_activity();
