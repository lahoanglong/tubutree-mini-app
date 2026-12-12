# Gói pilot 10 Thực phẩm Chợ Deli + 10 Hoa La Vie Est Belle (DRY-RUN, KHÔNG bật công khai)

TRẠNG THÁI: BẢN NHÁP ĐỀ XUẤT. Tên món, giá và tồn là đề xuất của Tubu để chủ Chợ Deli / La Vie Est Belle xác nhận; ảnh là giữ chỗ `example.com`. Chưa phải dữ liệu thật.
Các tệp `*.draft.json` là mảng đúng khuôn của `storefront-pilot-seed.ts` (chỉ giá bán lẻ B2C, không giá sỉ/giá vốn).

## Chạy thử sạch (không cần DB, không ghi gì)
    cd apps/api
    npx tsx scripts/storefront-pilot-seed.ts --zone=food   --items=scripts/pilot-pack/pilot-food-10.draft.json
    npx tsx scripts/storefront-pilot-seed.ts --zone=flower --items=scripts/pilot-pack/pilot-flower-10.draft.json
    npx tsx scripts/storefront-pilot-seed.ts --zone=food --checklist      # danh sách cờ cần bật SAU khi chủ duyệt
Kết quả mong đợi: `1 gian hàng … (KHÔNG công khai), 10 sản phẩm. Chưa ghi gì (dry-run).` Spec `pilot-pack.spec.ts` khoá điều này.

## Trước khi ghi vào DB thử (chỉ khi chủ cho lệnh)
1. Chủ hai bên xác nhận tên, giá, tồn; thay ảnh thật https (script TỪ CHỐI `--apply` khi còn ảnh `example.com` hoặc chữ "sỉ").
2. Điền `zones.hcm_excluded_wards` (mã phường Bình Dương cũ/Bà Rịa-Vũng Tàu cũ) và `zones.cutoff_time`="21:00" TRƯỚC khi bật khu (cổng chặn khi thiếu).
3. `--apply --confirm-db=<nhãn DB>` ghi ở trạng thái TẮT; `--activate` chỉ chạy được khi `zones.enabled`=true và `catalog.zone_storefronts` đã có mã gian hàng (cờ công khai `zones.food_enabled`/`zones.flower_enabled` vẫn TẮT), rồi mới mở công khai bằng `verticals-launch-flags.ts` (kế hoạch này chặn nếu chưa có món đang bán). Không bao giờ chạy trên PROD khi chưa có lệnh của chủ.

## Kịch bản kiểm thử tay (sau khi có DB thử, cờ khu bật ở DB thử)
- Thực phẩm: thêm 1 món CDL- vào giỏ, địa chỉ TP.HCM cũ: thấy "Chỉ giao TP.HCM" + dòng đếm ngược "Đặt trong … để giao ngày mai · chốt 21:00"; sau 21:00 chuyển "giao ngày kia". Địa chỉ Hà Nội/Bình Dương cũ/Côn Đảo: bị chặn kèm lời mời đổi địa chỉ. Đơn đặt xong có `shippingAddress.food.date`.
- Hoa: thêm 1 món LVEB-, chọn một trong sáu khung 2 giờ (hôm nay chỉ khung bắt đầu sau ≥2 giờ), bấm một câu chúc nhanh, nhập người nhận + SĐT. Đơn ghi `shippingAddress.flower`.
- Giỏ lẫn Gia dụng + Thực phẩm + Hoa: tách 3 đơn, chỉ COD hoặc Ví (chuyển khoản/ZaloPay bị từ chối), Ví trừ từng đơn; huỷ một đơn con hoàn đúng tổng đơn đó.
- Giá hiển thị là giá bán lẻ; không có chữ "sỉ" ở bất kỳ màn nào.

Các bước bật cờ theo thứ tự, lệnh kiểm và cách quay lui: `docs/2026-12-12-zones-golive-checklist.md`.
