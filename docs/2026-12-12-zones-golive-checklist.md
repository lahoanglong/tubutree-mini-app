# Checklist mở công khai khu Thực phẩm và khu Hoa

Ngày 12/12/2026 · Wave R43 · Chỉ là tài liệu. Tài liệu này KHÔNG bật cờ nào và KHÔNG đụng PROD. Mọi lệnh ghi bên dưới chỉ chạy khi chủ ra lệnh rõ cho đúng bước đó.

Quy tắc chung:
- Phạm vi giao: chỉ TP.HCM cũ và TP. Thủ Đức. Phường Bình Dương cũ và Bà Rịa-Vũng Tàu cũ (mang mã tỉnh 79) bị chặn nhờ danh sách `zones.hcm_excluded_wards`.
- Lệnh ghi đều đi qua `db-target-guard`: phải có `--apply --confirm-db=<nhãn DB>`. Không có `--apply` thì chỉ chạy thử (dry-run), không ghi gì.
- Bật từng bước, kiểm sau mỗi bước. Kiểm lỗi thì dừng và quay lui (mục 3).
- Thứ tự bật cờ trong `verticals-launch-flags.ts` đã cố định, một giao dịch, có kế hoạch khôi phục in kèm. Đừng bật tay từng khoá trừ khi quay lui.

## 0. Việc phải xong trước khi bắt đầu (cổng chặn)

Kiểm ngày 12/12/2026 bằng dry-run trên `apps/api/scripts/pilot-pack/pilot-food-10.draft.json` và `pilot-flower-10.draft.json`:

| Hạng mục | Tình trạng | Người làm |
|---|---|---|
| 10 món Thực phẩm: tên, giá lẻ B2C, mô tả, tồn | Đủ 10/10 trong bản nháp. Giá, tồn là số giả định, chưa duyệt | Chủ Chợ Deli xác nhận |
| 10 món Hoa: tên, giá lẻ B2C, mô tả, tồn | Đủ 10/10 trong bản nháp. Giá, tồn là số giả định, chưa duyệt | Chủ La Vie Est Belle xác nhận |
| Ảnh thật | THIẾU cả 20/20 món: còn ảnh giữ chỗ `example.com`. Script từ chối `--apply` cho tới khi thay | Hai chủ gửi ảnh, ops tải lên https |
| Chữ "sỉ" trong tên/mô tả | Không còn | Ops |
| `zones.hcm_excluded_wards` | Chưa nạp trên PROD (cổng chặn bật khu khi rỗng) | Ops suy danh sách bằng `hcm-wards-derive.ts` (chỉ đọc Pancake, cần khoá Pancake) hoặc chủ đưa mã 84_VN79…; nạp bằng `hcm-excluded-wards.ts` kèm `--catalog` (mục 1, bước 1) |
| `zones.cutoff_time` (Thực phẩm) | ĐÃ CHỐT 21:00 (chủ chốt 13/12). Nạp bằng `--cutoff=21:00` ở bước B | Ops |
| Chữ pháp lý, điều khoản hàng tươi | Chủ duyệt chữ trước khi mở | Chủ |

Chỉ đi tiếp khi ảnh thật và danh sách phường đều xong (giờ chốt 21:00 đã chốt).

## 1. Chạy thử trên DB THỬ (không phải PROD)

Chạy từ `apps/api`:

1. Nạp phường loại. Có khoá Pancake thì suy danh sách trước (chỉ đọc Pancake, không đụng DB; có blocker thì không ghi `phuong-loai.json`, xem `bao-cao.txt`): `npx tsx scripts/hcm-wards-derive.ts --out-dir=/tmp/hcm-wards`. Rồi nạp: `npx tsx scripts/hcm-excluded-wards.ts --file=/tmp/hcm-wards/phuong-loai.json --catalog=/tmp/hcm-wards/danh-muc.json --out=/tmp/wards.json` (dry-run; vẫn ĐỌC cấu hình trong DB nên cần `DATABASE_URL` của DB thử), rồi thêm `--apply --confirm-db=<nhãn>`. Thiếu `--catalog` thì `--apply` bị từ chối (mã phải đối chiếu được với danh mục phường). Chủ tự đưa danh sách thì dùng tệp của chủ ở `--file=` và xuất danh mục từ Pancake cho `--catalog=`.
2. Tạo gian hàng và món (món TẮT, gian hàng chưa công khai): `npx tsx scripts/storefront-pilot-seed.ts --zone=food --items=<tệp 10 món>` (dry-run), rồi `--apply --confirm-db=<nhãn>`. Làm tương tự với `--zone=flower`.
3. Khai `zones.enabled` = true và `catalog.zone_storefronts` = `{"food":"<id>","flower":"<id>"}`. Cờ công khai `zones.food_enabled` và `zones.flower_enabled` vẫn TẮT. Rồi kích hoạt món: `--apply --activate --confirm-db=<nhãn>`. Lệnh này từ chối nếu hai khoá trên chưa khai.
4. Bật "Chế độ thử nghiệm nội bộ" (`zones.internal_preview_enabled`) ở Admin: chỉ tài khoản trong `zones.internal_preview_user_ids` thấy khu. Đặt thử một đơn Thực phẩm, một đơn Hoa, một giỏ trộn theo kịch bản trong `apps/api/scripts/pilot-pack/README.md`.

## 2. Bật công khai trên PROD, theo thứ tự

Người duyệt: chủ (PO). Người chạy: ops. Từng bước, kiểm xong mới sang bước kế.

### Bước A. Kiểm thẻ "Sẵn sàng mở bán"
- Mở Admin, thẻ "Sẵn sàng mở bán Thực phẩm/Hoa": đủ 4 đèn xanh (phường loại, gian hàng, đủ 10 SKU đang bán mỗi khu, thanh toán/giao hàng) và `ready` = true.
- Dry-run bật cờ (chỉ đọc DB): `npx tsx scripts/verticals-launch-flags.ts --scope=both --cutoff=21:00 --out=/tmp/launch.json`. Không được có dòng blockers.
- Có đèn đỏ hoặc blocker: dừng.

### Bước B. Khu Thực phẩm
- Duyệt: chủ.
- Lệnh: `npx tsx scripts/verticals-launch-flags.ts --scope=food --cutoff=21:00 --apply --confirm-db=<nhãn PROD> --out=/tmp/launch-food.json`
- Một giao dịch ghi theo thứ tự: `zones.enabled`, `catalog.zone_storefronts`, nhận diện Chợ Deli, `zones.food_enabled`, `zones.cutoff_time`, rồi `isPublished` của `cho-deli`.
- Kiểm (360px và máy tính):
  1. `/thuc-pham` hiện, nhãn "Giao bởi Chợ Deli", giờ chốt đúng, thẻ món có "Chỉ giao TP.HCM".
  2. Trang chủ hiện kệ Thực phẩm.
  3. Địa chỉ Hà Nội, Bình Dương cũ, Côn Đảo bị chặn kèm lời mời đổi địa chỉ; TP.HCM cũ và Thủ Đức qua được.
  4. Đặt một đơn Thực phẩm thật giá nhỏ: `shippingAddress.food.date` là ngày mai (trước giờ chốt) hoặc ngày kia (sau giờ chốt).
  5. Giỏ trộn: đơn con Gia dụng không mang ngày giao Thực phẩm.

### Bước C. Khu Hoa
- Duyệt: chủ. PO đã chốt mở cả hai khu, nên làm ngay sau khi bước B xanh.
- Lệnh: `npx tsx scripts/verticals-launch-flags.ts --scope=flower --apply --confirm-db=<nhãn PROD> --out=/tmp/launch-flower.json`
- Ghi: `zones.flower_enabled`, `isPublished` của `la-vie-est-belle`.
- Kiểm:
  1. `/hoa-tuoi` hiện, thẻ món có "Chỉ giao TP.HCM".
  2. Giỏ có hoa: có ô lời chúc, tên và SĐT người nhận, chọn ngày và khung giờ.
  3. Ngoài giờ hoả tốc (sau 20:00, trước 08:00): hiện "Khung giờ này đã qua hoặc không đủ thời gian chuẩn bị. Chọn khung muộn hơn hoặc ngày khác."; ngày mai vẫn đặt được.
  4. Đặt một đơn hoa thật giá nhỏ tới địa chỉ TP.HCM.

### Bước D. Kiểm tổng và dọn
- Giỏ trộn Gia dụng + Thực phẩm + Hoa: mỗi nhánh tách đúng đơn con. Đơn con Thực phẩm và Hoa chỉ trả COD hoặc Ví (xem mục "Thanh toán và nơi xử lý đơn"); đơn con Gia dụng theo luật hiện hành.
- Huỷ thử đơn con Thực phẩm và đơn con Hoa: hoàn đúng tiền của đơn đó một lần, trả kho đúng món.
- Tắt `zones.internal_preview_enabled` khi không còn dùng.
- Thẻ "Sẵn sàng mở bán" vẫn xanh, cờ hiện đúng khu đã bật.

## 3. Quay lui một bước

Người duyệt: ops trực hoặc chủ. Một lệnh, không cần deploy:

- Đảo toàn bộ một lần bật bằng tệp khôi phục: `npx tsx scripts/verticals-launch-flags.ts --rollback-file=/tmp/launch-<khu>.json --apply --confirm-db=<nhãn PROD>`
- Tắt nhanh bằng Admin, sửa cấu hình: `zones.food_enabled` = false (Thực phẩm) hoặc `zones.flower_enabled` = false (Hoa). Khu tắt thì `/thuc-pham`, `/hoa-tuoi` và nhãn khu biến mất. Đơn đã đặt vẫn xử lý bình thường trên cổng /merchant.
- Tắt cả hai khu cùng lúc: `zones.enabled` = false.
- Khu còn đơn chờ giao: chỉ tắt cờ, không xoá món hay gian hàng. Đơn con huỷ qua luồng huỷ thường.

## 4. Không làm

- Không bật `zones.*` ngoài các lệnh trên; không sửa cờ trực tiếp trong DB.
- Không chạy script seed trên PROD khi chưa có lệnh rõ của chủ.
- Không nới phạm vi giao ra ngoài TP.HCM cũ và Thủ Đức.
- Không dùng ảnh giữ chỗ hoặc chữ "sỉ" cho gian hàng bán lẻ B2C.

## Thanh toán và nơi xử lý đơn (khu Thực phẩm và Hoa)

Sự thật trong mã, để khỏi hiểu nhầm khi mở khu:
- **Thanh toán:** đơn của gian hàng đối tác (Chợ Deli, La Vie Est Belle) chỉ nhận COD và Ví (`MERCHANT_METHODS` trong `checkout-split.ts`). Chuyển khoản, ZaloPay, VNPay không dùng được cho đơn con của khu; giỏ trộn tách đơn con, đơn con Gia dụng vẫn theo luật hiện hành.
- **Nơi xử lý:** đơn con của khu là đơn đối tác tự giao (`fulfilment = MERCHANT`). Đối tác nhận và xử lý ở cổng /merchant của gian hàng mình. Admin Tubu thấy đơn nhưng không đóng gói hộ.
- **MSS:** MSS CHƯA nhận đơn của hai khu này. Đừng chờ tin MSS cho đơn thực phẩm hoặc hoa, và đừng coi cờ MSS là điều kiện mở khu. Khuôn gửi MSS cho đơn hoa (`fulfillmentPartner = LAVIEESTBELLE`) có sẵn trong mã nhưng chưa bật cho tới khi MSS công bố nhận.
- **Nhãn admin:** nhãn cũ kiểu "MSS đã sẵn sàng nhận đơn hoa" không đúng; không có dòng này trong thẻ "Sẵn sàng mở bán" ở bản hiện tại (kiểm 13/12), nếu thấy ở nơi khác thì đổi thành "MSS chưa nhận đơn hoa; đơn đi cổng /merchant".

## Chọn món cho mở khu (13/12)
- Thực phẩm: lấy từ thực đơn Chợ Deli bằng `chodeli:sync` (xem /tmp/waves/tubu/q-t10-dong-bo.md), món có ảnh thật và giá Daily; thay bộ nháp `example.com`.
- Hoa: `npx tsx scripts/import-lveb-flowers.ts --propose=15 --proposal-out=<tệp>` in 10-20 món đề xuất (dry-run); chủ duyệt, rồi thêm `--plan-file=<kế hoạch> --apply --confirm-db=<nhãn>` để tạo món ở trạng thái CHỜ DUYỆT và TẮT.
