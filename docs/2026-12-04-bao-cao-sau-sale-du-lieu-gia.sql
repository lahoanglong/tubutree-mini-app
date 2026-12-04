-- Dữ liệu GIẢ để thử bộ SQL báo cáo sau 12.12. Không có dữ liệu khách thật. Chỉ chạy trên Postgres tạm.
-- Giờ trong cột createdAt là UTC; giờ VN = UTC + 7. Ngày báo cáo thử: 2026-12-12 (VN) = 2026-12-11 17:00 → 2026-12-12 17:00 UTC.
insert into users (id, "referralCode", "updatedAt") select 'u'||g, 'REF'||g, now() from generate_series(1,6) g;
insert into products (id, brand, slug, name, description, "basePrice", "updatedAt") values
 ('p1','Fuwa','nuoc-rua-chen','Nước rửa chén Fuwa','mô tả',100000,now()),
 ('p2','Fuwa','nuoc-giat','Nước giặt Fuwa','mô tả',200000,now()),
 ('p3','Pineboo','tui-giay','Túi giấy Pineboo','mô tả',50000,now()),
 ('p4','Tubu','combo-an-khang','Combo An Khang','mô tả',300000,now());
insert into variations (id, "productId", sku, name, attributes, "retailPrice") values
 ('v1','p1','SKU1','1L','{}',100000),('v2','p2','SKU2','2L','{}',200000),('v3','p3','SKU3','Set 5','{}',50000),('v4','p4','SKU4','Bộ','{}',300000);
-- Giờ vàng: 1 đợt tối 12/12 (20:00–22:00 VN = 13:00–15:00 UTC), 2 suất
insert into flash_sales (id, title, "startAt", "endAt", "createdBy", "updatedAt") values ('fs1','12.12 buổi tối','2026-12-12 13:00','2026-12-12 15:00','admin',now());
insert into flash_sale_items (id, "flashSaleId", "variationId", "flashPrice", quota, "soldCount", "perUserLimit") values
 ('fi1','fs1','v1',70000,10,10,2),('fi2','fs1','v2',150000,20,5,2);
insert into coupons (id, code, type, value, "minOrder", "maxDiscount", "startAt", "endAt", "usageLimit", "usedCount", scope) values
 ('c1','TUBU1212','AMOUNT',50000,499000,null,'2026-12-09 17:00','2026-12-12 16:59:59',300,4,'PUBLIC'),
 ('c2','XANH1212','PERCENT',12,299000,60000,'2026-12-09 17:00','2026-12-12 16:59:59',5,5,'PUBLIC');
-- Đơn: (code, createdAt UTC, status, method, payStatus, total, couponCode, couponDiscount, userId)
create temp table o (code text, at timestamp, st text, pm text, ps text, total int, cc text, cd int, u text);
insert into o values
 ('TT_OUT_BEFORE','2026-12-11 16:30','DELIVERED','COD','PAID',100000,null,0,'u1'),      -- 23:30 VN 11/12: ngoài cửa sổ
 ('TT01','2026-12-11 17:10','CONFIRMED','COD','UNPAID',200000,null,0,'u1'),            -- 00:10 VN 12/12: trong
 ('TT02','2026-12-11 17:40','CONFIRMED','WALLET','PAID',100000,null,0,'u2'),
 ('TT03','2026-12-12 02:05','CONFIRMED','ZALOPAY','PAID',549000,'TUBU1212',50000,'u3'),
 ('TT04','2026-12-12 02:20','CANCELLED','ZALOPAY','REFUNDED',100000,null,0,'u3'),
 ('TT05','2026-12-12 03:00','PENDING_PAYMENT','BANK_TRANSFER','UNPAID',300000,null,0,'u4'),
 ('TT06','2026-12-12 03:30','CONFIRMED','ZALOPAY','FAILED',200000,null,0,'u4'),
 ('TT07','2026-12-12 05:15','PACKED','COD','UNPAID',350000,null,0,'u5'),
 ('TT08','2026-12-12 05:45','CONFIRMED','VNPAY','PAID',320000,'XANH1212',48000,'u5'),
 ('TT09','2026-12-12 06:10','CANCELLED','COD','UNPAID',100000,null,0,'u6'),
 ('TT10','2026-12-12 13:05','CONFIRMED','ZALOPAY','PAID',70000,null,0,'u1'),           -- Giờ vàng (20:05 VN)
 ('TT11','2026-12-12 13:07','CONFIRMED','WALLET','PAID',140000,null,0,'u2'),           -- Giờ vàng
 ('TT12','2026-12-12 13:20','CONFIRMED','COD','UNPAID',150000,null,0,'u6'),            -- Giờ vàng
 ('TT13','2026-12-12 16:50','CONFIRMED','COD','UNPAID',50000,null,0,'u2'),             -- 23:50 VN: trong
 ('TT_OUT_AFTER','2026-12-12 17:05','CONFIRMED','COD','UNPAID',90000,null,0,'u1');     -- 00:05 VN 13/12: ngoài
insert into orders (id, code, "userId", type, status, subtotal, "couponDiscount", discount, total, "paymentMethod", "paymentStatus", "shippingAddress", "createdAt", "updatedAt", "couponCode")
select 'o_'||code, code, u, 'RETAIL', st::"OrderStatus", total+cd, cd, cd, total, pm::"PaymentMethod", ps::"PaymentStatus", '{}', at, at, cc from o;
insert into order_items (id, "orderId", "variationId", "productName", "variationName", "unitPrice", quantity, total, "flashSaleItemId", "isGift") values
 ('i1','o_TT01','v2','Nước giặt Fuwa','2L',200000,1,200000,null,false),
 ('i2','o_TT02','v1','Nước rửa chén Fuwa','1L',100000,1,100000,null,false),
 ('i3','o_TT03','v4','Combo An Khang','Bộ',300000,1,300000,null,false),
 ('i4','o_TT03','v2','Nước giặt Fuwa','2L',200000,1,200000,null,false),
 ('i5','o_TT03','v3','Túi giấy Pineboo','Set 5',50000,1,50000,null,false),
 ('i6','o_TT04','v1','Nước rửa chén Fuwa','1L',100000,1,100000,null,false),
 ('i7','o_TT05','v4','Combo An Khang','Bộ',300000,1,300000,null,false),
 ('i8','o_TT06','v2','Nước giặt Fuwa','2L',200000,1,200000,null,false),
 ('i9','o_TT07','v4','Combo An Khang','Bộ',300000,1,300000,null,false),
 ('i10','o_TT07','v3','Túi giấy Pineboo','Set 5',50000,1,50000,null,false),
 ('i11','o_TT08','v4','Combo An Khang','Bộ',300000,1,300000,null,false),
 ('i12','o_TT08','v3','Túi giấy Pineboo','Set 5',50000,1,50000,null,false),
 ('i13','o_TT09','v1','Nước rửa chén Fuwa','1L',100000,1,100000,null,false),
 ('i14','o_TT10','v1','Nước rửa chén Fuwa','1L',70000,1,70000,'fi1',false),
 ('i15','o_TT11','v1','Nước rửa chén Fuwa','1L',70000,2,140000,'fi1',false),
 ('i16','o_TT12','v2','Nước giặt Fuwa','2L',150000,1,150000,'fi2',false),
 ('i17','o_TT13','v3','Túi giấy Pineboo','Set 5',50000,1,50000,null,false),
 ('i18','o_TT13','v3','Quà tặng 0đ','Set 5',0,1,0,null,true),
 ('i19','o_TT_OUT_BEFORE','v1','Nước rửa chén Fuwa','1L',100000,1,100000,null,false),
 ('i20','o_TT_OUT_AFTER','v3','Túi giấy Pineboo','Set 5',50000,1,50000,null,false);
insert into payment_attempts (id, "orderId", provider, "appTransId", amount, "createdAt", "succeededAt", "resolvedAt") values
 ('pa1','o_TT03','ZALOPAY','a1',549000,'2026-12-12 02:05','2026-12-12 02:06','2026-12-12 02:06'),
 ('pa2','o_TT04','ZALOPAY','a2',100000,'2026-12-12 02:20','2026-12-12 02:21','2026-12-12 02:21'),
 ('pa3','o_TT06','ZALOPAY','a3',200000,'2026-12-12 03:30',null,'2026-12-12 03:45'),
 ('pa4','o_TT08','VNPAY','a4',320000,'2026-12-12 05:45','2026-12-12 05:46','2026-12-12 05:46'),
 ('pa5','o_TT10','ZALOPAY','a5',70000,'2026-12-12 13:05','2026-12-12 13:06','2026-12-12 13:06'),
 ('pa6','o_TT10','ZALOPAY','a6',70000,'2026-12-12 13:04',null,null);
insert into coupon_redemptions (id, "couponId", "userId", "orderId", "redeemedAt") values
 ('r1','c1','u3','o_TT03','2026-12-12 02:05'),('r2','c2','u5','o_TT08','2026-12-12 05:45');
-- Lỗi đặt hàng: 3 PRICE_CHANGED (2 trong đợt Giờ vàng, 1 sáng), 1 OUT_OF_STOCK, 1 ngoài cửa sổ
insert into analytics_events (id, "eventId", "eventName", "occurredAt", platform, props) values
 ('e1','e1','order_place_failed','2026-12-12 13:06','web','{"step":"place","errorCode":"PRICE_CHANGED"}'),
 ('e2','e2','order_place_failed','2026-12-12 13:08','web','{"step":"place","errorCode":"PRICE_CHANGED"}'),
 ('e3','e3','order_place_failed','2026-12-12 04:00','miniapp','{"step":"quote","errorCode":"PRICE_CHANGED"}'),
 ('e4','e4','order_place_failed','2026-12-12 13:10','web','{"step":"place","errorCode":"OUT_OF_STOCK"}'),
 ('e5','e5','order_place_failed','2026-12-11 16:00','web','{"step":"place","errorCode":"PRICE_CHANGED"}');
-- Bổ sung sau review: đơn ZaloPay bị huỷ khi còn UNPAID (cổng hỏng thật), đơn thử đã dọn, mã lô thẻ, mã không giới hạn lượt, nhóm tách đơn
insert into orders (id, code, "userId", type, status, subtotal, total, "paymentMethod", "paymentStatus", "shippingAddress", "createdAt", "updatedAt") values
 ('o_TT14','TT14','u4','RETAIL','CANCELLED',120000,120000,'ZALOPAY','UNPAID','{}','2026-12-12 07:00',now()),
 ('o_TT15','TT15','u5','RETAIL','CONFIRMED',999000,999000,'COD','UNPAID','{}','2026-12-12 08:00',now());   -- đơn thử đã dọn: phải bị loại
insert into admin_audit_logs (id, "actorId", action, "targetType", payload, "targetIds") values ('al1','admin','GOLIVE_PILOT_CLEANUP','orders','{}','{TT15}');
insert into coupons (id, code, type, value, "startAt", "endAt", scope, batch) values
 ('c3','THE-LO-001','AMOUNT',20000,'2026-12-01','2026-12-31','PUBLIC','LO1'),                 -- mã lô thẻ: không liệt kê ở 7b
 ('c4','KHONGGIOIHAN','AMOUNT',10000,'2026-12-01','2026-12-31','PUBLIC',null);               -- không giới hạn lượt: usedCount luôn 0, phải đếm coupon_redemptions
insert into coupon_redemptions (id, "couponId", "userId", "orderId") values ('r3','c4','u1',null),('r4','c4','u2',null);
-- Tách đơn: TT03 và TT16 cùng nhóm thanh toán G1, mã chỉ ghi ở đơn chính TT03
update orders set "checkoutGroup" = 'G1' where code = 'TT03';
insert into orders (id, code, "userId", type, status, subtotal, total, "couponDiscount", "paymentMethod", "paymentStatus", "shippingAddress", "createdAt", "updatedAt", "checkoutGroup") values
 ('o_TT16','TT16','u3','RETAIL','CONFIRMED',100000,70000,30000,'ZALOPAY','PAID','{}','2026-12-12 02:05',now(),'G1');
insert into return_requests (id, "orderId", "userId", reason, status, "refundAmount", "shippingRefund", "reviewedAt") values ('rr1','o_TT02','u2','hỏng','APPROVED',40000,15000,'2026-12-12 09:00');
