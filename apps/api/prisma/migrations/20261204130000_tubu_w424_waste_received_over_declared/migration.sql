-- W424: khách tự mang rác tới điểm thì kho cộng theo số thực nhận (cờ waste.received_credit_enabled).
-- Số nhận được phép lớn hơn số khai; món khách không khai thành dòng declaredQty = 0 và chỉ tồn tại khi có số nhận.
-- Trần "nhận không quá khai" của đường gửi/thu tận nơi vẫn do mã kiểm (validateConfirmLines).
ALTER TABLE "waste_request_lines" DROP CONSTRAINT IF EXISTS "waste_request_lines_received_chk";
ALTER TABLE "waste_request_lines" ADD CONSTRAINT "waste_request_lines_received_chk" CHECK ("receivedQty" IS NULL OR "receivedQty" >= 0);
ALTER TABLE "waste_request_lines" DROP CONSTRAINT IF EXISTS "waste_request_lines_declared_chk";
ALTER TABLE "waste_request_lines" ADD CONSTRAINT "waste_request_lines_declared_chk" CHECK ("declaredQty" >= 1 OR ("declaredQty" = 0 AND "receivedQty" IS NOT NULL AND "receivedQty" >= 1));
