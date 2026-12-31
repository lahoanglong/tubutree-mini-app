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

-- Chuyển khoản trễ chỉ ghi một dòng hoàn tiền, không đụng cột nào của orders: khách phải thấy lại đơn để chọn nơi nhận tiền.
CREATE FUNCTION orders_undelete_on_refund() RETURNS trigger AS $$
BEGIN
  UPDATE "orders" SET "deletedAt" = NULL, "deletedById" = NULL WHERE "id" = NEW."orderId" AND "deletedAt" IS NOT NULL;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER order_customer_refunds_undelete AFTER INSERT ON "order_customer_refunds"
  FOR EACH ROW EXECUTE FUNCTION orders_undelete_on_refund();
