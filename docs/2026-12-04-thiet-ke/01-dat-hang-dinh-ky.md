# Thiết kế: đặt hàng định kỳ, "hộp" nhiều món cùng một đơn

## Mục tiêu
Khách đặt định kỳ nhiều món tiêu dùng (nước giặt, nước rửa chén, refill) thành MỘT hộp giao cùng ngày, một đơn, chung phí ship/freeship. Hôm nay mỗi món là một gói riêng và mỗi kỳ ra một đơn riêng.

## Hiện trạng (đã có, KHÔNG làm lại)
Đọc từ `apps/api/src/modules/subscriptions` và `model Subscription`:
- Mỗi gói = MỘT phân loại (`variationId`) + `quantity`, `intervalWeeks` ∈ {4, 6, 8, 10}, địa chỉ, `paymentMethod` ∈ {COD, WALLET, BANK_TRANSFER}, `status` ACTIVE/PAUSED/CANCELLED, `pausedReason` (khách hay hệ thống: món ngừng bán, địa chỉ lỗi, hàng đối tác, thiếu số dư Ví, vượt hạn mức COD 5 triệu), `nextRunAt`, `retryCount`.
- API: danh sách, gợi ý chu kỳ thông minh (`/suggestions`), tạo, sửa (`PATCH`: số lượng, chu kỳ, địa chỉ, thanh toán, dời ngày giao tới 90 ngày), đổi trạng thái, bỏ qua kỳ (`/skip`), chạy ngay (`/run-now`).
- Cron `processDue` 03:00 giờ VN tạo ĐƠN KỲ từ từng gói đến hạn (giữ kho, tính giá, tích điểm, đẩy Pancake); nhắc hôm trước (`SUBSCRIPTION_UPCOMING`), báo tạm dừng/đơn lỗi/chờ chuyển khoản.
- Ưu đãi: thang bậc theo SỐ GÓI ACTIVE thật (`subscribe.discount_tiers`, trần 15%, cơ bản `subscribe.discount_pct` 12%): nhiều gói thì % cao hơn. Giá đơn kỳ = giá niêm yết − % bậc; phí ship tính theo tạm tính của TỪNG đơn kỳ (`pricing.calcShippingFee`), nên mỗi gói nhỏ trả ship riêng, khó đạt freeship.
- Web và Mini: nút Đặt định kỳ ở trang sản phẩm (`SubscribeSheet`), tab Đặt định kỳ trong Đơn hàng, thẻ "Kỳ tới".
- Ràng buộc: partial unique (userId, variationId, addressId) cho gói ACTIVE/PAUSED (migration `20261010030000`).

## Khoảng trống thật
1. Không gom nhiều món vào một đơn kỳ: phí ship nhân lên, khách thấy nhiều đơn lẻ mỗi kỳ.
2. Khách nghĩ theo "hộp của tôi", không theo từng món: đổi ngày/địa chỉ/thanh toán phải sửa từng gói.

## Hai phương án
**A. Bảng món `subscription_items`** (một Subscription có nhiều món): sạch về mô hình, nhưng mọi nơi đọc `sub.variationId/quantity` đều phải đổi (danh sách, sửa, nhắc, gợi ý chu kỳ, thang bậc, cron, thông báo, Mini + web). Chạm rộng, rủi ro hồi quy cao.
**B. Nhóm gói `boxId`** (đề xuất): giữ MỖI món là một `Subscription` như hôm nay, thêm cột `boxId` (null = gói lẻ, hành vi cũ không đổi) để gom các gói cùng lịch thành một hộp; cron gom các gói trong cùng hộp đến hạn cùng ngày thành MỘT đơn nhiều dòng. Không đổi ràng buộc duy nhất, không đổi dữ liệu cũ, tháo hộp (đặt `boxId = null`) trả về như cũ. Đề xuất B.

## Thiết kế theo phương án B
### Dữ liệu (migration, mở rộng không phá)
```sql
CREATE TABLE IF NOT EXISTS "subscription_boxes" (
  "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT now());
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "boxId" TEXT REFERENCES "subscription_boxes"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "subscriptions_boxId_idx" ON "subscriptions"("boxId") WHERE "boxId" IS NOT NULL;
```
Không backfill (mọi gói cũ `boxId = NULL`). Bảng nhỏ, thêm cột null tức thì.

### Luật hộp (kiểm ở dịch vụ, có test)
- Các gói cùng hộp PHẢI cùng `userId`, `addressId`, `intervalWeeks`, `paymentMethod` và `nextRunAt` (cùng ngày VN). Sửa một trong các trường này ở hộp áp cho cả hộp trong MỘT giao dịch.
- Tối đa 8 món/hộp. Thêm món vào hộp: tạo Subscription mới `boxId` = hộp, `nextRunAt` = của hộp. Mọi gói trong hộp đều là gói ACTIVE/PAUSED thật nên vẫn đếm vào thang bậc ưu đãi như hôm nay.
- Tạm dừng/bật lại/bỏ kỳ/chạy ngay thao tác trên cả hộp (và vẫn cho thao tác từng món: bỏ một món khỏi hộp = huỷ gói đó hoặc tách hộp).

### Cron: một đơn cho cả hộp
`processDue` hiện duyệt từng gói đến hạn. Thêm bước: gói có `boxId` đến hạn cùng ngày được NHÓM, rồi tạo một đơn (một mã đơn, nhiều `OrderItem`), giữ kho từng phân loại, tính ưu đãi theo % bậc của từng dòng như cũ, tính MỘT phí ship trên tạm tính cả hộp (đạt freeship dễ hơn), tích điểm theo tiền hàng. Gói lẻ không đổi.
- Món hết hàng/ngừng bán/đối tác trong hộp: chủ quyết (đề xuất: GIAO PHẦN CÒN LẠI, món thiếu bị tạm dừng kèm thông báo; không giữ cả hộp vì khách chờ lâu). Bắt buộc có test cả hai nhánh.
- Thanh toán hộp: Ví trừ MỘT lần cho cả đơn (thiếu số dư thì cả hộp tạm dừng với lý do `insufficient_wallet`); COD kiểm hạn mức 5 triệu trên TỔNG đơn; chuyển khoản theo đơn kỳ như cũ.
- `retryCount` giữ theo từng gói; lỗi tạm thời làm cả nhóm thử lại cùng lúc.
- Idempotent: chạy lại cron trong ngày không tạo đơn thứ hai (khoá theo `boxId` + kỳ, giống cách `subscription-cycle.race.spec` đang chặn trùng).

### API
`POST /subscriptions/boxes` (tạo hộp từ danh sách món + lịch), `PATCH /subscriptions/boxes/:id` (đổi lịch/địa chỉ/thanh toán cả hộp), `POST /subscriptions/boxes/:id/items` / `DELETE .../items/:subId`, `POST .../status|skip|run-now`. Danh sách hiện hộp như một mục gồm các món. Mọi tuyến cũ giữ nguyên.

### Giao diện (web + Mini)
Tab Đặt định kỳ: gói lẻ như cũ; hộp là một thẻ gồm các món, số tiền tạm tính một kỳ và phí ship dự kiến (một lần), nút "Thêm món vào hộp" ở trang sản phẩm (cạnh Đặt định kỳ khi khách đã có hộp cùng địa chỉ). Chữ mới ở file chữ riêng (không vào gói đầu Mini).

## Cần chủ quyết
1. Hộp có thêm ưu đãi riêng (ví dụ +1% hoặc miễn phí ship) ngoài thang bậc? Đề xuất: KHÔNG, vì phí ship chung đã là lợi ích thật; thang bậc theo số gói giữ nguyên.
2. Món thiếu hàng: giao phần còn lại (đề xuất) hay giữ cả hộp.
3. Số món tối đa/hộp (đề xuất 8) và có cho trộn hàng đối tác (không: hàng đối tác tự giao nên không gom được; đề xuất loại, như hôm nay đang tạm dừng gói hàng đối tác).
4. Cờ `subscriptions.box_enabled` mặc định tắt; bật sau khi chạy thử một chu kỳ với tài khoản thử.

## Rủi ro
- Đụng tiền và kho: cron là phần nhạy nhất. Bắt buộc Opus reviewer, test đua (hai lần cron cùng lúc, sửa hộp lúc cron chạy), test hồi quy toàn bộ `subscriptions.*.spec` (gói lẻ không đổi hành vi).
- Chạy thử trên Postgres tạm đã migrate đủ, dữ liệu gói cũ: bảo đảm gói `boxId = NULL` ra đơn y như trước.
- Thang bậc ưu đãi: bảo đảm một hộp 3 món không bị tính khác so với 3 gói lẻ (cùng % bậc).

## Kế hoạch wave (1 wave lớn, chia bước)
1. Migration + Prisma + cờ; luật hộp thuần (hàm kiểm tính hợp lệ) + test.
2. Dịch vụ hộp (tạo/sửa/thêm/bớt/trạng thái) + API + test.
3. Cron: nhóm theo hộp, một đơn nhiều dòng, thanh toán, thiếu hàng; test đua + hồi quy.
4. Web + Mini giao diện hộp; đo gói Mini; spec e2e Mini/web (mock).
5. Opus reviewer, chạy thử DB tạm, báo cáo kèm lệnh bật cờ.

## Tiêu chí nghiệm thu
- Hộp 3 món, một lịch: một đơn kỳ có 3 dòng và MỘT phí ship, đúng % bậc từng dòng, đúng điểm; chạy lại cron không tạo đơn hai; thiếu hàng một món → giao phần còn lại, món thiếu tạm dừng và báo; gói lẻ cũ ra đơn không đổi; cờ tắt thì không thấy gì mới.
