-- Nhãn ngắn trên ô vòng quay (tuỳ chọn). Chỉ thêm cột nullable: không đụng dữ liệu, không khoá bảng lâu.
ALTER TABLE "seasonal_event_prizes" ADD COLUMN "shortLabel" TEXT;
