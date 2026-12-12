-- R55 (sửa chữ tin khách theo review): không ghi 'Tubu Tree đã giao/đóng gói' (gian hàng cũng gửi mẫu này), 'Tubu' thành 'Tubu Tree', bỏ emoji ở tin giao dịch, ORDER_PAYMENT_EXPIRED không hứa 'hoàn tiền'.
-- Chỉ đổi khi nội dung còn đúng bản mặc định cũ (không đè bản admin đã sửa). Idempotent. Lời mới trùng từng chữ với prisma/seed.ts.

UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn {{order_code}} đã được gửi đi và đang trên đường tới bạn.'
WHERE "code" = 'ORDER_SHIPPING'
  AND "bodyTemplate" = 'Tubu Tree đã giao đơn {{order_code}} cho đơn vị vận chuyển. Đơn đang trên đường tới bạn.';

UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn {{order_code}} đã đóng gói, sắp gửi đi.'
WHERE "code" = 'ORDER_PACKED'
  AND "bodyTemplate" = 'Tubu Tree đã đóng gói đơn {{order_code}} và sắp giao cho bạn.';

UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn {{order_code}} đã tự huỷ vì quá hạn thanh toán. Nếu bạn đã chuyển khoản, Tubu Tree sẽ báo bạn cách nhận lại tiền. Bạn có thể đặt lại trong mục Đơn hàng.'
WHERE "code" = 'ORDER_PAYMENT_EXPIRED'
  AND "bodyTemplate" = 'Đơn {{order_code}} đã tự huỷ vì quá hạn thanh toán. Nếu bạn đã chuyển khoản, Tubu Tree sẽ hoàn tiền và báo bạn. Bạn có thể đặt lại trong mục Đơn hàng.';

UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã nhận đơn {{order_code}}.{{payment_note}} Cảm ơn bạn đã mua sắm.'
WHERE "code" = 'ORDER_CONFIRMED'
  AND "bodyTemplate" = 'Tubu Tree đã nhận đơn {{order_code}}.{{payment_note}} Cảm ơn bạn đã mua sắm cùng Tubu Tree.';

UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn {{order_code}} đã huỷ.{{refund_note}}'
WHERE "code" = 'ORDER_CANCELLED'
  AND "bodyTemplate" = 'Đơn {{order_code}} đã được huỷ.{{refund_note}}';

UPDATE "notification_templates" SET "bodyTemplate" = 'Mã giảm giá {{code}} của bạn dùng được đến hết {{expires}}.'
WHERE "code" = 'VOUCHER_EXPIRING'
  AND "bodyTemplate" = 'Mã giảm giá {{code}} của bạn sẽ hết hạn vào {{expires}}. Bạn nhớ dùng trước thời gian này.';

UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn định kỳ {{order_code}} đã được tạo. Bạn chuyển khoản {{amount}}đ trong {{hours}} giờ để Tubu Tree giao hàng nhé. Quá hạn đơn kỳ này sẽ tự huỷ, lịch vẫn giữ cho kỳ sau.'
WHERE "code" = 'SUBSCRIPTION_ORDER_AWAITING_PAYMENT'
  AND "bodyTemplate" = 'Đơn định kỳ {{order_code}} đã được tạo. Bạn chuyển khoản {{amount}}đ trong {{hours}} giờ để Tubu giao hàng nhé. Quá hạn đơn kỳ này sẽ tự huỷ, lịch vẫn giữ cho kỳ sau 🌿';

UPDATE "notification_templates" SET "bodyTemplate" = 'Hạng {{tier}} của bạn được giữ đến {{date}}. {{need}} trước ngày đó để giữ hạng nhé.'
WHERE "code" = 'TIER_DROP_NOTICE'
  AND "bodyTemplate" = '⚠️ Hạng {{tier}} của bạn được giữ đến {{date}}. {{need}} trước ngày đó để giữ hạng nhé 🌿';

UPDATE "notification_templates" SET "bodyTemplate" = 'Ngày mai ({{date}}) Tubu Tree sẽ tự đặt đơn định kỳ {{product}}. Muốn đổi số lượng, dời ngày hay bỏ qua kỳ này, bạn sửa gói trước 3 giờ sáng mai nhé 🌿'
WHERE "code" = 'SUBSCRIPTION_UPCOMING'
  AND "bodyTemplate" = 'Ngày mai ({{date}}) Tubu sẽ tự đặt đơn định kỳ {{product}}. Muốn đổi số lượng, dời ngày hay bỏ qua kỳ này, bạn sửa gói trước 3 giờ sáng mai nhé 🌿';

UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn {{order_code}} do {{store}} giao đang chậm {{step}}. Tubu Tree đã nhắc gian hàng. Nếu không muốn chờ, bạn huỷ được đơn trong mục Đơn hàng khi hàng chưa gửi đi, tiền đã trả được hoàn đủ.'
WHERE "code" = 'ORDER_MERCHANT_DELAYED'
  AND "bodyTemplate" = 'Đơn {{order_code}} do {{store}} giao đang chậm {{step}}. Tubu đã nhắc gian hàng. Nếu không muốn chờ, bạn huỷ được đơn trong mục Đơn hàng khi hàng chưa gửi đi, tiền đã trả được hoàn đủ.';

UPDATE "notification_templates" SET "bodyTemplate" = 'Chuyên gia Tubu Tree vừa trả lời câu hỏi "{{title}}" của bạn.'
WHERE "code" = 'COMMUNITY_EXPERT_REPLIED'
  AND "bodyTemplate" = 'Chuyên gia Tubu vừa trả lời câu hỏi "{{title}}" của bạn.';

UPDATE "notification_templates" SET "bodyTemplate" = 'Bài viết "{{title}}" của bạn đã được ẩn khỏi cộng đồng vì {{reason}}. Cần hỗ trợ, bạn nhắn Tubu Tree nhé.'
WHERE "code" = 'COMMUNITY_POST_HIDDEN'
  AND "bodyTemplate" = 'Bài viết "{{title}}" của bạn đã được ẩn khỏi cộng đồng vì {{reason}}. Cần hỗ trợ, bạn nhắn Zalo OA Tubu Tree nhé.';

UPDATE "notification_templates" SET "bodyTemplate" = 'Kho Tubu Tree đã nhận kiện của yêu cầu {{code}}. Tubu Tree sẽ đếm và báo bạn kết quả cộng Điểm Xanh.'
WHERE "code" = 'WASTE_PARCEL_RECEIVED'
  AND "bodyTemplate" = 'Kho Tubu đã nhận kiện của yêu cầu {{code}}. Tubu sẽ đếm và báo bạn kết quả cộng Điểm Xanh.';

UPDATE "notification_templates" SET "bodyTemplate" = 'Đơn mua của bạn đã giao. Nếu bưu tá đã nhận túi rác của yêu cầu {{code}}, túi sẽ về kho Tubu Tree. Tubu Tree chờ túi tới khoảng ngày {{until}}.'
WHERE "code" = 'WASTE_PICKUP_STARTED'
  AND "bodyTemplate" = 'Đơn mua của bạn đã giao. Nếu bưu tá đã nhận túi rác của yêu cầu {{code}}, túi sẽ về kho Tubu. Tubu chờ túi tới khoảng ngày {{until}}.';

UPDATE "notification_templates" SET "bodyTemplate" = 'Tubu Tree đã thu hồi {{points}} Điểm Xanh của yêu cầu {{code}}. Lý do: {{reason}}.'
WHERE "code" = 'WASTE_POINTS_REVERSED'
  AND "bodyTemplate" = 'Tubu đã thu hồi {{points}} Điểm Xanh của yêu cầu {{code}}. Lý do: {{reason}}.';
