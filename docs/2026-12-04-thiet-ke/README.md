# Thiết kế 3 tính năng cần migration (tubu-w124, 04/12/2026)

Chỉ THIẾT KẾ: không mã, không migration. Mỗi tài liệu đủ để chủ duyệt các quyết định ở mục "Cần chủ quyết", rồi một wave làm được theo mục "Kế hoạch wave". Đọc từ mã trên `origin/main` `60593174b`; chưa đọc PROD.

| # | Tính năng | Hiện trạng (đã có) | Việc thật sự còn thiếu | Migration | Cờ mặc định |
|---|---|---|---|---|---|
| 1 | [Đặt hàng định kỳ: hộp nhiều món](01-dat-hang-dinh-ky.md) | Gói định kỳ MỘT phân loại: tạo, sửa số lượng/chu kỳ/địa chỉ/thanh toán, tạm dừng, bỏ kỳ, dời ngày, chạy ngay, gợi ý chu kỳ, nhắc hôm trước, cron 03:00 | Mỗi gói chỉ một món, mỗi món một đơn (mất freeship/phí ship chung); chưa có "hộp" nhiều món cùng một đơn | Có (bảng `subscription_items` + sao chép dữ liệu cũ) | tắt |
| 2 | [Hỏi đáp sản phẩm (Q&A)](02-hoi-dap-san-pham.md) | FAQ tĩnh của CSKH, chat với shop, đánh giá có duyệt | Khách hỏi công khai trên trang sản phẩm, nhân viên trả lời, hiện câu đã trả lời, dữ liệu cấu trúc | Có (2 bảng mới) | tắt |
| 3 | [Giá lúc lưu yêu thích](03-gia-luc-luu-yeu-thich.md) | Báo giảm giá khi đồng bộ Pancake đổi giá (ngưỡng 5%, nghỉ 7 ngày), chip "Đang giảm" | "Giảm X% từ khi bạn lưu" cần giá lúc lưu | Có (một cột null) | tắt |

## Thứ tự làm đề nghị
1. **Giá lúc lưu** (nhẹ nhất: một cột null, không backfill, hiển thị + một câu thông báo; 1 wave nhỏ).
2. **Hỏi đáp** (giá trị SEO + niềm tin; cần quy tắc kiểm duyệt và người trả lời: quyết định của chủ; 1 wave vừa).
3. **Hộp định kỳ** (giá trị doanh thu cao nhất nhưng đụng tiền, kho, cron đơn: 1 wave lớn, cần Opus reviewer và chạy thử trên DB tạm với dữ liệu cũ).

## Quy ước chung cho cả ba
- Migration kiểu mở rộng rồi thu hẹp (thêm trước, không xoá cột cũ trong cùng wave), có `IF NOT EXISTS`, không khoá bảng lớn (các bảng này nhỏ). Bảng `wishlists`, `subscriptions` không nằm trong `HEAVY_MIGRATIONS`; thêm cột null là tức thì.
- Cờ `SystemConfig` mặc định TẮT, đăng ký đủ ba chỗ như `campaign.tet_*` (luật ghi trong `SystemConfigService.JSON_RULES`, dòng nạp mặc định trong `EXTRA_CONFIGS`, danh sách duyệt trong spec nạp). Bật là quyết định của chủ sau khi xem báo cáo wave.
- Web và Mini cùng làm trong một nhánh, dùng chung `packages/app-core`; chữ mới chỉ khai ở file chữ riêng của tính năng (không vào gói đầu Mini); chạy `wave-preflight`, `lint:parity`, đo gói Mini (`pnpm perf:mini`).
- Opus reviewer bắt buộc cho phần đụng tiền (định kỳ), tin gửi khách và dữ liệu người dùng viết (Q&A).
