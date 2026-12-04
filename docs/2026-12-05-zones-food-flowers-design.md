# Khu Thực phẩm và Hoa & quà qua gian hàng đối tác: so sánh phương án và việc cần chốt

Ngày 05/12/2026 · Wave W368 (TB-85) · Chỉ là tài liệu: không đổi mã, không migration, không cờ mới. Nhánh `docs/tubu-w368-zones-design` từ origin/main `c859ff0f6`.

## 0. Cách đọc

Mỗi khẳng định kèm nguồn `file:dòng`. Ký hiệu nguồn:
- **[T]** = Tubu origin/main `c859ff0f6` (đường dẫn gốc là thư mục repo).
- **[C]** = Chodeli `origin/main` `b03c1feb4` (đọc bằng `git show`, KHÔNG phải cây làm việc của Chodeli: cây đó đang lệch, xem mục 11).
- **[W315] [W352] [W360]** = nhánh Tubu CHƯA gộp, ghi dưới dạng nhánh + file:dòng. Số dòng có thể đổi khi gộp.

Mục nào không có nguồn là ý kiến/đề xuất (ghi rõ) hoặc nằm ở mục 11 "Chưa kiểm".

## 1. Tóm tắt

- Khuyến nghị: dựng 2 khu là **hai gian hàng đối tác** (Thực phẩm = Chodeli, Hoa và quà = nhà cung cấp hoa), đơn xử lý trên **cổng /merchant của Tubu** (phương án A). Không thêm bảng, không migration.
- Ba chỗ **không khớp với hàng tươi**, mã hiện có không tự giải quyết, chủ phải chốt trước khi đăng gian hàng:
  1. Đơn hàng đối tác **tự giao** chỉ thanh toán được **COD hoặc Ví Tubu**, không chuyển khoản/QR (mục 4).
  2. Tubu **không có giờ chốt hay khung giờ giao**; hạn xác nhận/giao của đối tác mặc định 24 giờ / 48 giờ / 7 ngày (đổi được qua cấu hình chung, mục 7), quá dài cho hàng giao hôm sau (mục 7).
  3. **Hàng đối tác không vào được combo nào** (đã kiểm, mục 8): không thêm được vào bộ sưu tập COMBO, nên "combo món gia đình" kèm nút "Thêm cả combo" không làm được nếu không đổi mã.
4. **`isPublished=false` không chặn bán** (mục 10, câu 3): van chặn thật là chưa duyệt, tồn 0, hoặc Tạm nghỉ.
- Tồn kho: Chodeli không xuất tồn; mặc định đặt 0 (không bán được) tới khi chủ đặt trần (mục 5).
- Code đã viết (W315, W352, W360) nằm sau cờ tắt, chưa gộp; PROD chưa có gì của khu.

## 2. Hiện trạng đã kiểm

### 2.1 Mô hình dữ liệu Tubu dùng được ngay (không migration)

| Khẳng định | Nguồn |
|---|---|
| Hàng hiển thị công khai khi `isActive` VÀ `approvalStatus = APPROVED`; hàng `PENDING_REVIEW` tự ẩn khỏi mọi truy vấn công khai | [T] `apps/api/src/modules/catalog/public-product.ts:11-14` |
| Product có `fulfilment` (TUBU/MERCHANT), `storefrontId`, `approvalStatus` | [T] `apps/api/prisma/schema.prisma:503, 551, 553` |
| Variation: `sku` duy nhất toàn DB, `retailPrice` Int, `stock` Int; mang được quy cách và khoá ngoài (sku `CDL-<id>`) | [T] `schema.prisma:963, 966, 971` |
| Số lượng giỏ/đơn và tiền là **số nguyên**: `CartItem.quantity` Int, `OrderItem.unitPrice/quantity/total` Int | [T] `schema.prisma:1130, 1509-1511` |
| Gian hàng đối tác: `type`, `isPartner`, `shippingFee`, `freeShipFrom`, `commissionPct`, `ordersPausedAt`, `isPublished` (mặc định false) | [T] `schema.prisma:851, 855, 879, 881, 883, 889, 890` |
| Bộ sưu tập gian hàng có `kind` (NORMAL/COMBO) và `comboDiscountPct` | [T] `schema.prisma:930, 933` |
| Đơn tách theo nơi giao: `fulfiller`, `fulfillerStorefrontId`, `checkoutGroup`, `merchantAcceptedAt` | [T] `schema.prisma:1228, 1229, 1234, 1236` |
| Bảng Order (dòng 1179-1409) KHÔNG có cột khung giờ/ngày giao | [T] `schema.prisma:1179-1409` (quét theo slot/deliveryDate/timeSlot/schedule/cutoff, không có; chỉ có `deliveredAt` là mốc đã giao) |
| Hàng đối tác chỉ bán giá lẻ niêm yết + mã giảm giá: không giá đại lý, không định kỳ, không combo, không mua chung, không Điểm Xanh | [T] `apps/api/src/modules/cart/partner-goods.ts:5-8, 10-12, 24-31` |
| Slug `chodeli` nằm trong danh sách định danh bị giữ chỗ | [T] `apps/api/src/modules/storefront/identifier-validation.ts:18` |
| Ảnh qua dịch vụ đổi cỡ chỉ cho host tin cậy: Pancake, Cloudinary, host media MSS; thêm host qua `IMAGE_RESIZE_EXTRA_HOSTS` | [T] `apps/api/src/modules/catalog/image-resize.ts:13-14`; `apps/api/src/common/uploaded-image.ts:8` |
| Mini App có trang `/s/:slug` cho gian hàng; thanh tab gốc dùng chung `NAV_TAB_SPECS` | [T] `apps/miniapp/src/components/app.tsx:298`; `packages/app-core/src/home-layout.ts:368` |

### 2.2 Chodeli (nguồn thực phẩm)

| Khẳng định | Nguồn |
|---|---|
| `GET /api/public/storefront-menu` đã công khai, lấy bảng giá DAILY; loại hàng giá ≤ 0, hàng ngừng bán, nguyên liệu thô | [C] `src/app/api/public/storefront-menu/route.ts:18`; `src/lib/pricing/public-storefront-menu.ts:67` |
| Menu trả `delivery { cutoff, maxAdvanceDays, slots }` và `shipping { freeThreshold, fee }`, không có tồn kho | [C] `public-storefront-menu.ts:38, 159-163` |
| Ảnh = `/api/products/image/<imagePassKey>` công khai | [C] `public-storefront-menu.ts:145` (hàm dựng URL ở `:121-123`) |
| Tồn Chodeli là Float (`stockQuantity`) | [C] `prisma/schema.prisma:644` |
| Cổng đơn lẻ `web-orders` là **cổng của quán/nhà hàng**: bắt buộc `restaurantName`, `deliveryAddress`, `deliveryDate`, `deliverySlot`; hoá đơn VAT tuỳ chọn; số lượng thập phân | [C] `src/lib/web-orders/schema.ts:15, 23, 26-29` |
| Khung giờ giao ở origin/main: 04:30-07:00, 07:00-09:00, 09:00-11:00, 11:00-14:00 (+ khung cũ 05:00-07:00 vẫn nhận) | [C] `src/lib/web-orders/slots.ts:5, 13` |
| Mua hộ chạy theo kỳ gom (khoá kỳ ở giờ chốt, huỷ đơn quá hạn thanh toán); đối tượng là quán (suy từ model `MhMerchantConfig`/`MhMerchantSlot`) | [C] `src/lib/mua-ho/cutoff.ts:19` |

### 2.3 Code Tubu đã viết cho khu (chưa gộp, cờ tắt)

| Việc | Nguồn |
|---|---|
| W315: bộ lập kế hoạch thuần ánh xạ menu → Product/Variation. Giá không nguyên hoặc ≤ 1.000đ bị từ chối, không làm tròn; chặn nhảy giá > 5 lần; chặn tắt hàng loạt; xoá `salePrice` cũ | [W315] `apps/api/src/modules/integrations/chodeli/chodeli-plan.ts:21, 84, 241, 248, 257-258` |
| W352: dịch vụ + CLI đồng bộ, mặc định chạy thử (không ghi); `--apply` bị từ chối nếu `food.sync.enabled` không phải boolean `true`; hàng mới vào `PENDING_REVIEW`; ghim chi nhánh; khoá `pg_advisory_xact_lock` theo gian hàng + kiểm lại chi nhánh trong giao dịch | [W352 cbe4574b6] `apps/api/src/modules/integrations/chodeli/chodeli-sync.service.ts:36-37, 70-72, 157-162, 184`; `chodeli-flags.ts:5-7, 25` |
| W360: (chỉ sửa `catalog.service.ts`) cờ `zones.enabled` + cấu hình `catalog.zone_storefronts` ẩn hàng gian hàng khu khỏi danh sách chung, tìm kiếm, Bán chạy, kệ trang chủ, facet, đếm danh mục/thương hiệu, "Dành cho bạn"; cờ tắt thì truy vấn y cũ | [W360] `apps/api/src/modules/catalog/catalog.service.ts:768-790, 1441`; `zone-storefronts.ts:8, 12` |

## 3. So sánh phương án đường đơn

Câu hỏi: khách đặt hàng thực phẩm trên Tubu thì đơn đi đâu?

| | **A. Cổng /merchant của Tubu** (khuyến nghị) | **B. Tubu đẩy đơn sang `web-orders` của Chodeli** | **C. Tubu giao hộ qua kho + Pancake** | **D. Dẫn khách sang chodeli.com** |
|---|---|---|---|---|
| Cách chạy | Gian hàng MERCHANT; checkout tách đơn con, chủ gian hàng Chodeli xác nhận/giao trên `/merchant` | Máy chủ Tubu gọi POST sang Chodeli | Hàng nhập kho Tubu, đơn vào Pancake | Không có đơn trên Tubu |
| Dùng được ngay | Có phần lớn: tách đơn, SLA, đối soát, tạm nghỉ đã có ([T] `checkout-split.ts:52`, `merchant-config.ts:13-17`, `merchant.service.ts:604`); vướng: cổng chỉ một tài khoản chủ gian hàng (vai trò DEALER/AFFILIATE/ADMIN) và bước "Đang giao" đòi hãng vận chuyển + mã vận đơn (mục 4b) | Không: cổng đòi `restaurantName`, VAT, khung giờ ([C] `schema.ts:23, 27-29`); phải viết đường đẩy mới | Không hợp: hàng tươi Chodeli không nằm kho Tubu, và cần mã Pancake (Chodeli không có) — nếu có, kiện tính là kiện Tubu nên chuyển khoản/QR dùng được ([T] `checkout-split.ts:75-77, 383`) | Có sẵn |
| Dữ liệu khách | Chodeli (pháp nhân khác) vẫn nhận tên, SĐT, địa chỉ, ghi chú khách trong cổng đối tác ([T] `merchant-fulfilment.service.ts:80-101`): câu căn cứ pháp lý áp cho cả A | Dữ liệu cá nhân khách lẻ sang hệ thống khác (NĐ 13/2023); cần căn cứ pháp lý (ý kiến, chưa kiểm với luật sư) | — | Không chuyển |
| Thanh toán | **Chỉ COD hoặc Ví** (mục 4) | Do Chodeli quyết | Chuyển khoản/QR dùng được (chỉ khi có mã Pancake) | Do Chodeli |
| Giờ chốt/khung giờ | Không có trong Tubu (mục 7) | Có sẵn bên Chodeli | — | Có sẵn |
| Tồn kho | Phải tự đặt (mục 5) | Chodeli tự kiểm | — | Chodeli tự kiểm |
| Rủi ro chính | Hàng tươi đụng SLA 24/48 giờ và chỉ-COD | Pháp lý dữ liệu + việc mới lớn | Sai bản chất | Không đạt mục tiêu "khu trong Tubu" |

Khuyến nghị: **A** cho pha thí điểm. B chỉ cân nhắc sau khi chủ chốt căn cứ dữ liệu cá nhân và Chodeli có cổng B2C (cổng hiện tại là của quán). Mua hộ (gom kỳ) bị loại vì không hợp đơn lẻ ([C] `src/lib/mua-ho/cutoff.ts:19`).

## 4. Thanh toán và phí giao (hạn chế lớn của phương án A)

- Đơn có hàng đối tác **tự giao** chỉ trả được COD hoặc Ví Tubu: [T] `apps/api/src/modules/checkout/checkout-split.ts:383-385`; cổng duy nhất `paymentMethodBlockReason` (`:393-397`), gọi lúc báo giá và lúc đặt (`checkout.service.ts:430, 633`); không có cờ cấu hình nào mở chuyển khoản. Giỏ có nhiều nơi giao cũng chỉ COD/Ví: `checkout-split.ts:380-382`.
- COD tối đa 5.000.000đ mỗi đơn con: [T] `checkout-split.ts:352, 362-370`.
- Hệ quả: khách mua rau/thịt không trả được bằng QR chuyển khoản trên Tubu. COD hợp với hàng tươi giao sáng sớm, nhưng Chodeli phải thu tiền mặt; quy trình thu tiền là việc của Chodeli, mã chưa có gì về việc đó (chưa kiểm).
- Phí giao của kiện đối tác: phí gian hàng tự đặt (trống thì `merchant.default_shipping_fee`), miễn khi tiền hàng đạt `freeShipFrom`; mã freeship của Tubu chỉ miễn kiện Tubu: [T] `apps/api/src/modules/checkout/checkout.service.ts:1936-1941`; `docs/2026-10-14-merchant-fulfilment-design.md:81`. Đề xuất: lấy phí/ngưỡng miễn phí web hiện tại của Chodeli ([C] `public-storefront-menu.ts:159`) rồi nhập tay vào gian hàng (W352 không đồng bộ phí giao). Phí web của Chodeli đổi theo ngày giao ([C] `public-storefront-menu.ts:129-133`) nên một con số nhập tay chỉ là xấp xỉ.
- Hàng đối tác không dùng Điểm Xanh/giá đại lý/định kỳ: [T] `partner-goods.ts:5-8`.

### 4b. Vận hành trên cổng /merchant

- Cổng chỉ cho **một tài khoản chủ gian hàng** (`merchantStore` tìm theo `ownerUserId`); không có tài khoản nhân viên, nhiều người dùng chung một đăng nhập. Chủ phải có vai trò DEALER, AFFILIATE hoặc ADMIN: [T] `merchant/merchant-fulfilment.service.ts:407-416, 474-481`; `merchant-config.ts:21`.
- Chuyển đơn sang "Đang giao" đòi nhập hãng vận chuyển và mã vận đơn: `merchant-fulfilment.service.ts:527-533`. Chodeli tự giao hàng tươi không có mã vận đơn: cần quy ước điền (chủ chốt).
- Đối tác thấy `shippingAddress` và `note` của khách (`merchant-fulfilment.service.ts:80-101`); khách có thể ghi giờ mong muốn vào ghi chú.
- Đồng bộ W352 và sửa tay trên cổng giẫm nhau: tồn KHÔNG bị `--apply` ghi đè (nhánh cập nhật không có trường tồn: [W352] `chodeli-plan.ts:79-88`, `chodeli-sync.service.ts:194, 201-222`); nhưng giá thì có (cổng ghi `retailPrice/salePrice` tại `merchant.service.ts:826-829`, lần đồng bộ sau đặt lại giá và xoá `salePrice`: `chodeli-plan.ts:246-248`) và tên được ghi thẳng lên hàng đã duyệt, không qua duyệt lại (`chodeli-sync.service.ts:204`).

## 5. Tồn kho

Hiện trạng:
- Chodeli không xuất tồn ([C] `public-storefront-menu.ts:38, 159-162`: không có trường tồn); `Variation.stock` là Int bắt buộc ([T] `schema.prisma:971`).
- Giữ chỗ khi đặt: câu `UPDATE ... WHERE stock >= quantity` nguyên tử, hết hàng thì đơn bị từ chối: [T] `apps/api/src/modules/catalog/variation-stock.ts:68-83`; gọi trong checkout ở `checkout.service.ts:711`.
- Đối tác tự sửa tồn hàng mình ở cổng người bán: [T] `apps/api/src/modules/merchant/merchant.service.ts:672, 728, 830`.
- W352 đặt `stock` của hàng mới = cấu hình `food.chodeli.default_stock` (mặc định 0): [W352] `chodeli-flags.ts:7, 27`.

| Phương án tồn | Ưu | Nhược |
|---|---|---|
| **1. Trần cố định/SKU** (`food.chodeli.default_stock`), đề xuất cho thí điểm | Không cần Chodeli đổi gì; có chặn bán quá | Số tĩnh: ngày hết sớm vẫn bán tiếp tới trần, ngày còn hàng vẫn dừng ở trần. Chưa thấy mã tự đặt lại trần mỗi ngày, nên trần là tổng chứ chưa chắc "mỗi ngày" (chưa kiểm) |
| 2. Nhân viên Chodeli sửa tồn tay trên `/merchant` | Chính xác theo thực tế | Tốn công mỗi ngày; `--apply` KHÔNG ghi đè tồn đã sửa tay (xem 4b; đọc mã, chưa chạy DB thật) |
| 3. Chodeli xuất tồn trong menu, Tubu đồng bộ | Tự động, đúng nhất | Việc mới bên Chodeli (Float sang Int, hàng nhận trong ngày); chưa ai làm |

Đề xuất: 1 cho thí điểm, 3 là đích. Nút **Tạm nghỉ** của gian hàng ([T] `merchant.service.ts:604`; kiểm ở `checkout-split.ts:52`) là van dừng nhanh khi hết hàng.

## 6. Quy cách (kg/g/bó) và số lượng

- Số lượng chỉ là số nguyên ở giỏ, đơn, tiền ([T] `schema.prisma:1130, 1509-1511`); Chodeli có số lượng thập phân ([C] `src/lib/web-orders/schema.ts:15`). Bán 0,5 kg bằng số thập phân phải sửa giỏ, hoàn tiền, đối soát: không làm trong thí điểm.
- Cách đã chốt: mỗi SKU Chodeli là **một biến thể đúng đơn vị gốc** (tên `1 <đơn vị>`, giá theo đơn vị), số lượng nguyên, sku `CDL-<id>` ([W315] `chodeli-plan.ts`, tên biến thể và sku trong phần tạo mới).
- Quy cách phụ (500 g, 250 g) **chưa làm**. Nếu chủ muốn: mỗi quy cách là biến thể riêng, giá do chủ đặt (không tự chia vì giá theo kg có thể không chia hết ra đồng). Chưa kiểm cách Chodeli xử lý đơn "2 × 500 g" khi Chodeli đặt hàng theo kg (chưa có ánh xạ ngược).

## 7. Giờ chốt và khung giờ giao

- Tubu **không có** giờ chốt/khung giờ trong luồng đơn: bảng Order không có cột ([T] `schema.prisma:1179-1409`). Đơn con đối tác chỉ có hạn theo giờ/ngày; đây là **mặc định của khoá cấu hình chung** `merchant.confirm_sla_hours`, `merchant.ship_sla_hours`, `merchant.deliver_sla_days` ([T] `merchant-config.ts:1-3`, `merchant-fulfilment.service.ts:398-405`, `prisma/seed.ts:191-193`):
  - Xác nhận trong **24 giờ**: [T] `apps/api/src/modules/merchant/merchant-config.ts:13`.
  - Giao cho vận chuyển trong **48 giờ**: `merchant-config.ts:15`.
  - Đang giao quá **7 ngày** thì admin hỏi: `merchant-config.ts:17`.
- Chodeli có `cutoff` + khung giờ + số ngày đặt trước tối đa trong menu: [C] `public-storefront-menu.ts:38, 161-162`; khung giờ ở `slots.ts:5, 13`; `slots` ở `public-storefront-menu.ts:163`.
- Khoảng cách: "đặt trước X giờ, giao sáng mai" không diễn đạt được bằng SLA 24/48 giờ. Đơn đặt 22:00 chỉ bị coi quá hạn xác nhận sau 24 giờ dù giao đúng giờ; nhân viên chờ 20 giờ mới xác nhận vẫn "đúng SLA" nhưng hỏng hẹn giao (suy luận từ hằng số trên).
- Phương án (đề xuất, chưa làm gì):
  1. **Đợt đầu**: chỉ hiện dòng chữ "Đặt trước HH:00, giao hôm sau" lấy từ `delivery.cutoff` của menu; không chọn khung giờ; khách ghi chú nếu cần. Không đổi mã giỏ/đơn.
  2. Chọn khung giờ + ngày giao ở checkout = thêm trường đơn (migration) + giao diện + hiển thị cho đối tác + SLA theo khung giờ. Việc lớn, cần chủ quyết, không thuộc thí điểm.
  3. Hạ SLA bằng cấu hình chung (không đổi mã) nhưng áp cho MỌI gian hàng đối tác, không riêng từng gian hàng. Giá trị đang đặt trên PROD chưa kiểm.
- Không thấy mã chặn đặt sau giờ chốt: giờ chốt chỉ là chữ hiển thị, khách vẫn đặt được lúc 23:30 cho "giao sáng mai" (chưa kiểm; không thấy mã chặn trong `checkout.service.ts`).

## 8. Combo món gia đình

- Combo của gian hàng (`kind = COMBO`, `comboDiscountPct`) chỉ tính cho sản phẩm **không** phải hàng đối tác: [T] `apps/api/src/modules/storefront/combo.service.ts:248-250` (lọc `!isPartnerOwnedProduct`).
- Hàng đối tác **không thêm được** vào bộ sưu tập COMBO: bị từ chối 400 tại [T] `storefront/storefront.service.ts:649`; trang gian hàng cũng lọc hàng đối tác khỏi khối COMBO (`storefront.service.ts:369-377`).
- Nút "Thêm cả combo" chỉ vẽ khi khối là combo, có % giảm và ≥ 2 sản phẩm khác nhau ([T] `apps/miniapp/src/components/ui/shop-section.tsx:117`); bộ sưu tập NORMAL không có nút này.
- Bundle toàn sàn cũng chặn hàng đối tác: [T] `bundles/bundle-admin-rules.ts:108`, `bundles/bundles.service.ts:137`; combo quà AI lọc `storefrontId: null` (`gift-ai-combo.service.ts:234`).
- Kết luận đã kiểm: **hàng Chodeli không nằm trong combo nào**, kể cả không giảm giá. "Combo món gia đình" với nút thêm cả bộ là không làm được nếu không đổi luật hàng đối tác (chủ quyết + Opus vì chạm tiền). Thay thế không đổi mã: bộ sưu tập NORMAL trình bày "Món cho cả nhà" như kệ, khách thêm từng món.

## 9. Hoa và quà

- Chưa có nhà cung cấp, gian hàng hay nguồn ảnh được phép. Phương án đã chốt: nhà cung cấp hoa tự đăng sản phẩm qua cổng /merchant có duyệt ([T] tạo sản phẩm đối tác: `merchant/merchant.service.ts:672`; duyệt: `merchant/merchant-product-review.ts`).
- Không cào ảnh trang bên thứ ba; trách nhiệm quyền ảnh thuộc người đăng. Chưa kiểm điều khoản đối tác (`merchant/merchant-terms-history.ts`) có cam kết quyền ảnh không.
- Hoa chịu cùng các hạn chế ở mục 4 và 7 (chỉ COD/Ví; không khung giờ giao; SLA 24/48 giờ), nặng hơn vì giao đúng ngày lễ (ý kiến).

## 10. Việc của chủ (kèm mặc định; không làm gì tới khi chốt)

1. **Id gian hàng thực phẩm và Hoa và quà** (cần tạo gian hàng đối tác + chủ gian hàng). Mặc định: trống, không ẩn gì, không đồng bộ gì.
2. **Tài khoản chủ gian hàng Chodeli** trên `/merchant` (một tài khoản dùng chung, vai trò DEALER/AFFILIATE/ADMIN) và quy ước điền hãng vận chuyển/mã vận đơn. Mặc định: chưa có.
3. **Ai là người bán trên đơn**, giấy phép ATTP, hoá đơn VAT (menu Chodeli có `vatRate` từng món: [C] `public-storefront-menu.ts:22`), giá đã gồm VAT chưa. Mặc định: chưa cho bán. **Lưu ý:** `isPublished=false` KHÔNG chặn bán: điều kiện hiện công khai chỉ là `isActive` + `APPROVED` ([T] `public-product.ts:11-14`) và trang sản phẩm, giỏ, checkout không đọc `storefront.isPublished` (`catalog.service.ts:981-990`, `cart.service.ts:47-50`, `checkout-split.ts:60-79`). Van chặn thật: chưa duyệt, tồn 0, hoặc Tạm nghỉ (`ordersPausedAt`).
4. **Chỉ COD/Ví** (mục 4): chấp nhận cho thực phẩm tươi? Mặc định: coi là chặn, chưa đăng.
5. **Tồn trần/SKU** (`food.chodeli.default_stock`). Mặc định 0 (không bán được). Đề xuất 20 (ý kiến, không có nguồn trong mã).
6. **Giờ chốt**: đợt đầu chỉ hiện chữ (mục 7, phương án 1)? Chọn khung giờ làm sau? Mặc định: chỉ chữ.
7. **SLA xác nhận/giao**: giữ 24/48 giờ hay đổi (đổi áp cho mọi gian hàng đối tác)? Mặc định: giữ.
8. **Phí sàn** (`commissionPct`) và phí giao khách lẻ. Mặc định: để trống.
9. **Quy cách phụ** (500 g...)? Mặc định: không.
10. **Combo cho hàng đối tác** (phải đổi luật hàng đối tác nếu muốn). Mặc định: không có combo; dùng kệ NORMAL.
11. **Ảnh Chodeli đủ đẹp bán lẻ?** (cần thêm host Chodeli vào `IMAGE_RESIZE_EXTRA_HOSTS` để qua dịch vụ đổi cỡ). Mặc định: dùng ảnh hiện có; hàng không ảnh không đưa duyệt.
12. **Mô tả Chodeli có câu ráp từ trang cào bên thứ ba**: chỉ dùng câu đã viết lại. Mặc định: chủ xem từng hàng trước khi duyệt. Lưu ý: đồng bộ sau này ghi tên mới thẳng lên hàng đã duyệt, không qua duyệt lại (mục 4b).
13. **Hoa**: nhà cung cấp nào, quyền ảnh. Mặc định: chỉ khung, không có nội dung.
14. **Zalo Mini App**: ngành hàng thực phẩm tươi/hoa có cần khai báo lại không. Mặc định: cờ khu tắt trên bản phát hành.
15. **Thứ tự bật** (đề xuất, sửa theo review): tạo gian hàng → `--apply` đồng bộ (hàng vào chờ duyệt, tồn 0) → **đặt `catalog.zone_storefronts` + bật `zones.enabled` TRƯỚC khi duyệt hàng đầu tiên** (nếu không, hàng đã duyệt hiện ngay trong danh mục chung/tìm kiếm/Bán chạy) → duyệt từng hàng → đặt tồn trần → bỏ Tạm nghỉ. Mọi bước ghi PROD là của chủ.

## 11. Chưa kiểm

- Không chạy gì trên Postgres thật cho W315/W352/W360 (chỉ test với mock Prisma): giao dịch đồng bộ, khoá, ghi JSON `attributes`, câu truy vấn ẩn khu. Khoá `pg_advisory_xact_lock` và kiểm lại chi nhánh có ở W352 commit `cbe4574b6` (`chodeli-sync.service.ts:157-162`), nhưng chưa chạy thật trên Postgres.
- Chưa gọi feed Chodeli thật: định dạng id (chữ hoa, `_`), id có dùng chung giữa các chi nhánh không, URL ảnh thật.
- Cây làm việc `main` của repo Chodeli **lệch** origin/main: `src/lib/web-orders/slots.ts` ở cây đó chỉ có 3 khung (05:00-07:00, 07:00-09:00, 09:00-11:00), origin/main có 4 + khung cũ. Tài liệu theo origin/main; cây đó còn thay đổi chưa commit không thuộc wave này. Chưa rõ bản nào đang chạy trên chodeli.com.
- Không kiểm: hàng đối tác có trong sitemap/danh mục web hay không; phương thức thanh toán ngoài COD/Ví ở mức giao diện (chỉ đọc luật `checkout-split.ts`); SLA có cấu hình theo từng gian hàng không; cách Chodeli thu COD của đơn Tubu.
- Chưa kiểm: phí giao nhập tay có khớp phí web của Chodeli ([C] `public-storefront-menu.ts:159`) không; thuế VAT đã gồm trong giá DAILY chưa.
- Chưa kiểm: có mã nào tự đặt lại trần tồn theo ngày (mục 5).
- W360 chưa ẩn khu ở mọi đường hiện sản phẩm: trợ lý AI (`ai-advisor.service.ts:188`), ghim kệ (`merch-shelf-reader.ts`), gợi ý freeship (`freeship-upsell.service.ts`), danh sách tên cho tìm kiếm (`search-match.service.ts:119`) vẫn dùng `PUBLIC_PRODUCT_WHERE` không ẩn khu.
- Chưa kiểm: giá trị `merchant.*_sla_*` đang đặt trên PROD; chính sách đổi/trả và giữ tiền đối soát 7 ngày ([T] `merchant-config.ts:9`) với hàng tươi.
- Chưa kiểm: nguồn hoa `lavieestbelle.vn` có cùng chủ với Tubu không (không mở lại; không nhập gì từ trang đó).
- Chưa làm/chưa kiểm giao diện: thẻ khu trong Danh mục/Trang chủ và trang gian hàng cho khu (TB-83/84, wave khác).
- Số dòng của các nhánh W315/W352/W360 chỉ đúng tại thời điểm viết; chưa Opus review lại bản đã sửa vòng hai của W315/W352 (theo báo cáo của chúng).
