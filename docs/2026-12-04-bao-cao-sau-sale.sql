-- Bộ truy vấn CHỈ ĐỌC cho báo cáo sau sale 12.12 Tubu.
-- Chạy:  PGOPTIONS='-c default_transaction_read_only=on' psql -v ON_ERROR_STOP=1 -v day=2026-12-12 -f bao-cao-sau-sale.sql
-- Không có biến day thì dùng 2026-12-12. Chỉ có SELECT: không ghi, không tạo bảng.
-- Giờ trong DB là UTC (timestamp không múi giờ). Mọi truy vấn dưới đây đã đổi sang GIỜ VIỆT NAM (UTC+7):
-- cửa sổ = 00:00 ngày :day (giờ VN) đến 00:00 ngày kế.
-- "Đơn hợp lệ" = không huỷ, không trả hàng, không còn chờ thanh toán, thanh toán không lỗi và chưa hoàn tiền (gần cách đếm trang Theo dõi 12.12; đơn chờ trả tiền hiện riêng ở cột cho_tra_tien).
-- Đơn thử COD của người trực (đã huỷ) tự bị loại vì trạng thái huỷ.
-- Doanh thu = tổng `total` đơn hợp lệ (đã trừ mã giảm, điểm, Ví; đã gồm phí giao), đơn COD chưa giao vẫn tính vì khách đã đặt.

-- LƯU Ý ĐỌC SỐ:
--  * "Doanh thu" ở đây là GIÁ TRỊ ĐƠN đã đặt và hợp lệ, KHÔNG phải "Doanh thu" của admin (tiền đã thu thật: đơn đã thanh toán hoặc COD đã giao).
--    Đơn chờ thanh toán không tính; trang Theo dõi 12.12 thì vẫn đếm chúng. Hoàn một phần của đổi/trả được in riêng ở mục 1b, không trừ vào mục 1.
--  * Đơn thử Giờ G đã dọn (ghi ở sổ admin_audit_logs GOLIVE_PILOT_CLEANUP) bị loại, giống admin.
--  * Lỗi thanh toán cổng: máy chủ không ghi FAILED khi cổng hỏng; đơn kẹt UNPAID rồi bị huỷ. Nên "lỗi" = FAILED hoặc (đã huỷ mà còn UNPAID), chỉ tính đơn ZALOPAY/VNPAY.
--  * Số suất Giờ vàng (soldCount) có thể gồm suất đang giữ bởi đơn chờ thanh toán và giảm lại khi đơn bị huỷ, nên có thể lệch mục 6b.

-- An toàn khi chạy: tự đặt phiên chỉ đọc, giới hạn thời gian (không phụ thuộc PGOPTIONS).
set session characteristics as transaction read only;
set statement_timeout = '60s';
set lock_timeout = '2s';

-- Đơn thử đã dọn (dùng ở mọi truy vấn có bảng orders bí danh o).
\set nopilot 'o.code not in (select t.code from admin_audit_logs a cross join lateral unnest(a."targetIds") as t(code) where a.action = ''GOLIVE_PILOT_CLEANUP'' and t.code is not null)'

\if :{?day}
\else
\set day 2026-12-12
\endif
\pset null '-'
\pset footer off

\echo
\echo '== 1. Tổng quan ngày' :day '(giờ VN)'
with p as (select (:'day'::timestamp - interval '7 hours') as a, (:'day'::timestamp + interval '17 hours') as b),
o as (select o.* from orders o, p where o."createdAt" >= p.a and o."createdAt" < p.b and :nopilot),
v as (select * from o where status not in ('CANCELLED','RETURNED','PENDING_PAYMENT') and "paymentStatus" not in ('FAILED','REFUNDED'))
select (select count(*) from o) as dat,
       (select count(*) from v) as hop_le,
       (select coalesce(sum(total),0) from v) as doanh_thu,
       (select coalesce(round(avg(total)),0) from v) as gia_tri_tb,
       (select count(*) from o where status = 'CANCELLED') as huy,
       (select count(*) from o where status = 'RETURNED') as tra_hang,
       (select count(*) from o where status = 'PENDING_PAYMENT') as cho_tra_tien,
       (select count(*) from o where "paymentMethod" in ('ZALOPAY','VNPAY') and ("paymentStatus" = 'FAILED' or (status = 'CANCELLED' and "paymentStatus" = 'UNPAID'))) as loi_cong_tt,
       (select count(*) from v where "couponCode" is not null) as don_co_ma,
       (select coalesce(sum("couponDiscount"),0) from v) as tien_giam_ma;

\echo
\echo '== 1b. Hoàn một phần từ đổi/trả đã duyệt trong ngày (theo giờ duyệt; không trừ vào mục 1)'
with p as (select (:'day'::timestamp - interval '7 hours') as a, (:'day'::timestamp + interval '17 hours') as b)
select count(*) as yeu_cau_duyet, coalesce(sum(r."refundAmount"), 0) as tien_hang_hoan, coalesce(sum(r."shippingRefund"), 0) as phi_ship_hoan
from return_requests r, p
where r.status = 'APPROVED' and r."reviewedAt" >= p.a and r."reviewedAt" < p.b;

\echo
\echo '== 2. Đơn và doanh thu theo giờ VN (đơn hợp lệ)'
with p as (select (:'day'::timestamp - interval '7 hours') as a, (:'day'::timestamp + interval '17 hours') as b)
select to_char(o."createdAt" + interval '7 hours', 'HH24') || 'h' as gio_vn,
       count(*) as don, sum(o.total) as doanh_thu
from orders o, p
where o."createdAt" >= p.a and o."createdAt" < p.b
  and o.status not in ('CANCELLED','RETURNED','PENDING_PAYMENT') and o."paymentStatus" not in ('FAILED','REFUNDED') and :nopilot
group by 1 order by 1;

\echo
\echo '== 3. Món bán nhiều (top 20, đơn hợp lệ, bỏ quà 0đ; gia_tri_dong_hang = sau giảm điểm nếu có, chưa gồm ship nên không bằng mục 1)'
with p as (select (:'day'::timestamp - interval '7 hours') as a, (:'day'::timestamp + interval '17 hours') as b)
select i."productName" as mon, i."variationName" as loai,
       sum(i.quantity) as so_luong, count(distinct i."orderId") as so_don, sum(coalesce(i."paidTotal", i.total)) as gia_tri_dong_hang
from order_items i
join orders o on o.id = i."orderId", p
where o."createdAt" >= p.a and o."createdAt" < p.b
  and o.status not in ('CANCELLED','RETURNED','PENDING_PAYMENT') and o."paymentStatus" not in ('FAILED','REFUNDED') and :nopilot
  and not i."isGift"
group by 1, 2 order by so_luong desc, gia_tri_dong_hang desc limit 20;

\echo
\echo '== 4a. Thanh toán theo phương thức: tỉ lệ lỗi (chỉ ZALOPAY/VNPAY có số lỗi; phương thức khác để trống)'
with p as (select (:'day'::timestamp - interval '7 hours') as a, (:'day'::timestamp + interval '17 hours') as b)
select o."paymentMethod" as phuong_thuc,
       count(*) as dat,
       count(*) filter (where o."paymentStatus" = 'PAID') as da_tra,
       count(*) filter (where o."paymentMethod" in ('ZALOPAY','VNPAY') and (o."paymentStatus" = 'FAILED' or (o.status = 'CANCELLED' and o."paymentStatus" = 'UNPAID'))) as loi_cong,
       count(*) filter (where o.status = 'PENDING_PAYMENT') as cho_tra,
       round(100.0 * count(*) filter (where o."paymentMethod" in ('ZALOPAY','VNPAY') and (o."paymentStatus" = 'FAILED' or (o.status = 'CANCELLED' and o."paymentStatus" = 'UNPAID'))) / nullif(count(*) filter (where o."paymentMethod" in ('ZALOPAY','VNPAY')), 0), 1) as ty_le_loi_pct
from orders o, p
where o."createdAt" >= p.a and o."createdAt" < p.b and :nopilot
group by 1 order by dat desc;

\echo
\echo '== 4b. Lệnh thanh toán cổng (ZaloPay, VNPay): tạo, thành công, chưa xong'
with p as (select (:'day'::timestamp - interval '7 hours') as a, (:'day'::timestamp + interval '17 hours') as b)
select a.provider,
       count(*) as lenh_tao,
       count(*) filter (where a."succeededAt" is not null) as thanh_cong,
       count(*) filter (where a."succeededAt" is null and a."resolvedAt" is not null) as that_bai,
       count(*) filter (where a."succeededAt" is null and a."resolvedAt" is null) as chua_xong
from payment_attempts a join orders o on o.id = a."orderId", p
where a."createdAt" >= p.a and a."createdAt" < p.b and :nopilot
group by 1 order by 2 desc;

\echo
\echo '== 5a. Huỷ theo giờ VN'
with p as (select (:'day'::timestamp - interval '7 hours') as a, (:'day'::timestamp + interval '17 hours') as b)
select to_char(o."createdAt" + interval '7 hours', 'HH24') || 'h' as gio_vn_dat_don, count(*) as huy
from orders o, p
where o."createdAt" >= p.a and o."createdAt" < p.b and o.status = 'CANCELLED' and :nopilot
group by 1 order by 1;

\echo
\echo '== 5b. Huỷ theo phương thức, kèm số đã trả trước phải hoàn'
with p as (select (:'day'::timestamp - interval '7 hours') as a, (:'day'::timestamp + interval '17 hours') as b)
select o."paymentMethod" as phuong_thuc, count(*) as huy,
       count(*) filter (where o."paymentStatus" in ('PAID','REFUNDED')) as da_tra_truoc,
       count(*) filter (where o."paymentStatus" = 'PAID') as chua_ghi_hoan,
       coalesce(sum(o.total) filter (where o."paymentStatus" = 'PAID'), 0) as tien_chua_ghi_hoan
from orders o, p
where o."createdAt" >= p.a and o."createdAt" < p.b and o.status = 'CANCELLED' and :nopilot
group by 1 order by 2 desc;

\echo
\echo '== 6a. Giờ vàng: suất đã bán (đợt bắt đầu trong ngày, giờ VN)'
with p as (select (:'day'::timestamp - interval '7 hours') as a, (:'day'::timestamp + interval '17 hours') as b)
select s.title as dot,
       to_char(s."startAt" + interval '7 hours', 'DD/MM HH24:MI') as bat_dau_vn,
       to_char(s."endAt" + interval '7 hours', 'DD/MM HH24:MI') as ket_thuc_vn,
       pr.name as mon, var.name as loai, fi."flashPrice" as gia_gio_vang,
       fi.quota as suat, fi."soldCount" as da_ban,
       round(100.0 * fi."soldCount" / nullif(fi.quota, 0), 0) as pct,
       case when fi."soldCount" >= fi.quota then 'HẾT SUẤT' else '' end as ghi_chu
from flash_sales s
join flash_sale_items fi on fi."flashSaleId" = s.id
join variations var on var.id = fi."variationId"
join products pr on pr.id = var."productId", p
where s."startAt" >= p.a and s."startAt" < p.b
order by s."startAt", pr.name;

\echo
\echo '== 6b. Giờ vàng: dòng đơn mua giá Giờ vàng (đơn hợp lệ)'
with p as (select (:'day'::timestamp - interval '7 hours') as a, (:'day'::timestamp + interval '17 hours') as b)
select count(distinct i."orderId") as so_don, coalesce(sum(i.quantity), 0) as so_luong, coalesce(sum(i.total), 0) as doanh_thu
from order_items i
join orders o on o.id = i."orderId", p
where i."flashSaleItemId" is not null
  and o."createdAt" >= p.a and o."createdAt" < p.b
  and o.status not in ('CANCELLED','RETURNED','PENDING_PAYMENT') and o."paymentStatus" not in ('FAILED','REFUNDED') and :nopilot;

\echo
\echo '== 6c. Lỗi lúc đặt hàng theo giờ VN (PRICE_CHANGED gồm cả hết suất Giờ vàng và hết giờ)'
with p as (select (:'day'::timestamp - interval '7 hours') as a, (:'day'::timestamp + interval '17 hours') as b)
select to_char(e."occurredAt" + interval '7 hours', 'HH24') || 'h' as gio_vn,
       count(*) filter (where e.props->>'errorCode' = 'PRICE_CHANGED') as price_changed,
       count(*) filter (where e.props->>'errorCode' = 'OUT_OF_STOCK') as het_ton,
       count(*) filter (where e.props->>'errorCode' not in ('PRICE_CHANGED','OUT_OF_STOCK')) as khac,
       count(*) as tong
from analytics_events e, p
where e."eventName" = 'order_place_failed' and e."occurredAt" >= p.a and e."occurredAt" < p.b
group by 1 order by 1;

\echo
\echo '== 6d. Lỗi đặt hàng theo bước (quote = lúc xem giá/giỏ, place = lúc bấm Đặt hàng)'
with p as (select (:'day'::timestamp - interval '7 hours') as a, (:'day'::timestamp + interval '17 hours') as b)
select e.props->>'step' as buoc, e.props->>'errorCode' as ma_loi, count(*) as so_lan
from analytics_events e, p
where e."eventName" = 'order_place_failed' and e."occurredAt" >= p.a and e."occurredAt" < p.b
group by 1, 2 order by 3 desc;

\echo
\echo '== 7a. Mã giảm giá: dùng trong ngày (đơn hợp lệ; tiền giảm cộng cả các đơn cùng nhóm thanh toán khi tách đơn)'
with p as (select (:'day'::timestamp - interval '7 hours') as a, (:'day'::timestamp + interval '17 hours') as b)
select o."couponCode" as ma, count(*) as don,
       sum(coalesce((select sum(x."couponDiscount") from orders x where x."checkoutGroup" = o."checkoutGroup"), o."couponDiscount")) as tien_giam_ca_nhom_don,
       sum(o.total) as gia_tri_don_co_ma
from orders o, p
where o."createdAt" >= p.a and o."createdAt" < p.b and o."couponCode" is not null
  and o.status not in ('CANCELLED','RETURNED','PENDING_PAYMENT') and o."paymentStatus" not in ('FAILED','REFUNDED') and :nopilot
group by 1 order by 2 desc;

\echo
\echo '== 7b. Mã giảm giá công khai: lượt đã dùng (đếm coupon_redemptions, toàn thời gian; mã không giới hạn lượt vẫn đếm được; mã cá nhân/lô thẻ không liệt kê)'
select c.code as ma, c.type as loai, c.value as muc, c."minOrder" as don_toi_thieu, c."maxDiscount" as giam_toi_da,
       to_char(c."startAt" + interval '7 hours', 'DD/MM/YYYY HH24:MI') as tu_vn,
       to_char(c."endAt" + interval '7 hours', 'DD/MM/YYYY HH24:MI:SS') as den_vn,
       c."usageLimit" as gioi_han,
       (select count(*) from coupon_redemptions r where r."couponId" = c.id) as da_dung,
       round(100.0 * (select count(*) from coupon_redemptions r where r."couponId" = c.id) / nullif(c."usageLimit", 0), 0) as pct_luot,
       case when c."usageLimit" is not null and c."usedCount" >= c."usageLimit" then 'HẾT LƯỢT' else '' end as ghi_chu
from coupons c
where c.code in ('TUBU1212', 'XANH1212')
   or (c.batch is null and c.scope = 'PUBLIC'
       and (c."startAt" + interval '7 hours')::date <= :'day'::date
       and (c."endAt" + interval '7 hours')::date >= :'day'::date)
order by c.code;

\echo
\echo '== 7c. Lượt ghi nhận dùng mã trong ngày (coupon_redemptions)'
with p as (select (:'day'::timestamp - interval '7 hours') as a, (:'day'::timestamp + interval '17 hours') as b)
select c.code as ma, count(*) as luot
from coupon_redemptions r join coupons c on c.id = r."couponId", p
where r."redeemedAt" >= p.a and r."redeemedAt" < p.b
group by 1 order by 2 desc;
