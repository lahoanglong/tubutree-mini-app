-- Hồ sơ Bộ Công Thương (câu 690, 692 tới 696): sửa chính sách đã lưu cho khớp nhau. Không đổi schema.
-- Câu 693: đơn trả bằng Ví chỉ hoàn về Ví, đúng luật đang chạy (refund-destination.ts); khách chỉ chọn nơi nhận với đơn trả bằng cách khác.
-- Chỉ thay đúng câu cũ (chuẩn hoá NFC). Câu quản trị đã viết khác thì giữ nguyên; dòng không còn câu cũ thì không ghi.

WITH RECURSIVE pairs("key", n, old_text, new_text) AS (
  VALUES
    ('legal.doi-tra', 1,
      $o$hoặc về tài khoản ngân hàng của bạn trong 1 đến 3 ngày làm việc, miễn phí.$o$,
      $n$hoặc về tài khoản ngân hàng của bạn trong 7 ngày làm việc kể từ khi nhận lại và kiểm tra hàng, miễn phí.$n$),
    ('legal.doi-tra', 2,
      $o$(chỉ với đơn bạn đã trả bằng chuyển khoản, ZaloPay, VNPAY hoặc tiền mặt khi nhận hàng): Tubu Tree chuyển khoản trong 1 đến 3 ngày làm việc kể từ khi duyệt,$o$,
      $n$(chỉ với đơn bạn đã trả bằng chuyển khoản hoặc tiền mặt khi nhận hàng): Tubu Tree chuyển khoản trong 7 ngày làm việc kể từ khi Tubu Tree duyệt yêu cầu (với đổi trả là kể từ khi nhận lại và kiểm tra sản phẩm),$n$),
    ('legal.doi-tra', 3,
      $o$được hoàn đủ số tiền đã trả. Bạn chọn nhận về Ví Tubu hoặc ngân hàng, cách xử lý như mục 7.$o$,
      $n$được hoàn đủ số tiền đã trả. Đơn chuyển khoản, bạn chọn nhận về Ví Tubu hoặc ngân hàng. Đơn trả bằng Ví Tubu hoàn về Ví Tubu. Cách xử lý như mục 7.$n$),
    ('legal.thanh-toan', 1,
      $o$- Hoàn về đâu: vào Ví Tubu hoặc tài khoản ngân hàng bạn chọn.$o$,
      $n$- Hoàn về đâu: vào Ví Tubu hoặc tài khoản ngân hàng bạn chọn; đơn đã trả bằng Ví Tubu hoàn về Ví Tubu.$n$),
    ('legal.thanh-toan', 2,
      $o$- Thời gian: 7 ngày làm việc kể từ khi Tubu Tree duyệt yêu cầu$o$,
      $n$- Thời gian: về Ví Tubu ngay khi yêu cầu được duyệt; về tài khoản ngân hàng trong 7 ngày làm việc kể từ khi Tubu Tree duyệt yêu cầu$n$),
    ('legal.khieu-nai', 1,
      $o$Yêu cầu đổi trả được phản hồi trong 1 ngày làm việc.$o$,
      $n$Yêu cầu đổi trả được phản hồi trong 24 giờ.$n$),
    ('legal.dieu-khoan', 1,
      $o$Tubu Tree vẫn là người bán, chịu trách nhiệm về sản phẩm$o$,
      $n$Tubu Tree vẫn là người bán, xuất hoá đơn, chịu trách nhiệm về sản phẩm$n$),
    ('legal.dieu-khoan', 2,
      $o$## 9. Cộng tác viên, đại lý và gian hàng$o$,
      $n$## 9. Cộng tác viên và đại lý$n$),
    ('legal.dieu-khoan', 3,
      $o$đại lý hoặc mở gian hàng trên Tubu Tree.$o$,
      $n$đại lý hoặc có trang giới thiệu riêng trên Tubu Tree. Đơn đặt qua trang đó vẫn do Tubu Tree bán.$n$),
    ('legal.dieu-khoan', 4,
      $o$đơn do link hoặc gian hàng của bạn giới thiệu$o$,
      $n$đơn đến từ link hoặc trang giới thiệu của bạn$n$),
    ('legal.dieu-khoan', 5,
      $o$Gian hàng của CTV phải được Tubu Tree duyệt trước khi hiển thị lần đầu. Chúng tôi có thể ẩn gian hàng$o$,
      $n$Trang giới thiệu của CTV phải được Tubu Tree duyệt trước khi hiển thị lần đầu. Chúng tôi có thể ẩn trang$n$),
    ('legal.dieu-khoan', 6,
      $o$Gian hàng của bạn sẽ bị ẩn.$o$,
      $n$Trang giới thiệu của bạn sẽ bị ẩn.$n$),
    ('legal.van-chuyen', 1,
      $o$nhà cung cấp tự đóng gói và bàn giao cho đơn vị vận chuyển.$o$,
      $n$kho nhà cung cấp đóng gói và bàn giao cho đơn vị vận chuyển thay Tubu Tree.$n$),
    ('legal.van-chuyen', 2,
      $o$Phí vận chuyển do nhà cung cấp đặt (nếu chưa đặt, hệ thống dùng mức mặc định hiện là 30.000đ). Nhà cung cấp có thể miễn phí khi giá trị hàng của kiện đạt mức họ quy định.$o$,
      $n$Phí của kiện này theo mức của từng kho (mặc định hiện là 30.000đ), hiện ở bước thanh toán trước khi bạn đặt. Một số kho miễn phí khi giá trị hàng đạt mức.$n$),
    ('legal.van-chuyen', 3,
      $o$nhà cung cấp cần xác nhận đơn trong vòng 24 giờ và bàn giao$o$,
      $n$Tubu Tree yêu cầu kho nhà cung cấp xác nhận đơn trong vòng 24 giờ và bàn giao$n$),
    ('legal.van-chuyen', 4,
      $o$Hoàn tiền: khi yêu cầu được chấp nhận, tiền được hoàn vào Ví Tubu hoặc tài khoản ngân hàng bạn chọn, xem$o$,
      $n$Hoàn tiền: tiền hoàn về Ví Tubu ngay khi yêu cầu được duyệt, hoặc về tài khoản ngân hàng bạn chọn trong 7 ngày làm việc kể từ khi Tubu Tree nhận lại và kiểm tra sản phẩm; đơn đã trả bằng Ví Tubu hoàn về Ví Tubu, xem$n$),
    ('legal.van-chuyen', 5,
      $o$hiển thị ở giỏ hàng, bước thanh toán trước khi bạn đặt.$o$,
      $n$hiển thị ở bước thanh toán trước khi bạn đặt.$n$),
    ('legal.gia', 1,
      $o$Phần hàng giao thẳng từ kho nhà cung cấp: phí theo mức của kho đó, hiện ở giỏ hàng.$o$,
      $n$Phần hàng giao thẳng từ kho nhà cung cấp: phí theo mức của kho đó, hiện ở bước thanh toán trước khi bạn đặt.$n$),
    ('legal.bao-mat', 1,
      $o$đại lý hoặc chủ gian hàng**$o$,
      $n$đại lý hoặc nhà cung cấp**$n$),
    ('legal.bao-mat', 2,
      $o$Thông tin gian hàng và kho gửi hàng. Với chủ gian hàng đối tác: tài khoản ngân hàng nhận tiền đối soát.$o$,
      $n$Thông tin trang giới thiệu và kho gửi hàng. Với nhà cung cấp: tài khoản ngân hàng nhận tiền hàng.$n$),
    ('legal.bao-mat', 3,
      $o$**Gian hàng đối tác**: khi bạn mua hàng do gian hàng đối tác giao, gian hàng nhận họ tên, số điện thoại, địa chỉ và nội dung đơn để giao hàng và xử lý đổi trả. Gian hàng không thấy tài khoản ngân hàng nhận hoàn tiền của bạn.$o$,
      $n$**Nhà cung cấp giao hàng thay Tubu Tree**: khi món bạn mua được giao thẳng từ kho nhà cung cấp, nhà cung cấp nhận họ tên, số điện thoại, địa chỉ và nội dung đơn để giao hàng và nhận hàng trả. Nhà cung cấp không thấy tài khoản ngân hàng nhận hoàn tiền của bạn.$n$),
    ('legal.bao-mat', 4,
      $o$Với CTV, đại lý và gian hàng đối tác,$o$,
      $n$Với CTV, đại lý và nhà cung cấp,$n$),
    ('legal.bao-mat', 5,
      $o$công nợ đại lý hay gian hàng đối tác chưa tất toán.$o$,
      $n$công nợ đại lý hay tiền hàng với nhà cung cấp chưa tất toán.$n$),
    ('legal.bao-mat', 6,
      $o$nhớ bạn đang đăng nhập, gian hàng hoặc link giới thiệu bạn vào từ đó$o$,
      $n$nhớ bạn đang đăng nhập, trang hoặc link giới thiệu bạn vào từ đó$n$)
),
patched("key", old_value, nfc_body, body, n) AS (
  SELECT c."key", c."value", normalize(c."value" #>> '{}', NFC), normalize(c."value" #>> '{}', NFC), 0
  FROM "system_configs" c
  WHERE c."key" IN (SELECT "key" FROM pairs) AND jsonb_typeof(c."value") = 'string'
  UNION ALL
  SELECT p."key", p.old_value, p.nfc_body, replace(p.body, x.old_text, x.new_text), x.n
  FROM patched p
  JOIN pairs x ON x."key" = p."key" AND x.n = p.n + 1
),
target AS (
  SELECT "key", old_value,
    to_jsonb(regexp_replace(body, '^(Hiệu lực từ ngày [0-9/]+\.)( Cập nhật ngày [0-9/]+\.)?',
      '\1 Cập nhật ngày ' || to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY') || '.')) AS new_value
  FROM (SELECT DISTINCT ON ("key") * FROM patched ORDER BY "key", n DESC) last
  WHERE body <> nfc_body
),
changed AS (
  UPDATE "system_configs" c
  SET "value" = t.new_value, "updatedAt" = now()
  FROM target t
  WHERE c."key" = t."key"
  RETURNING c."key"
)
INSERT INTO "system_config_history" ("id", "key", "oldValue", "newValue", "changedBy")
SELECT 'sch_bct2912_' || md5(t."key"), t."key", t.old_value, t.new_value, 'migration:bct_policy_wording'
FROM target t
JOIN changed ch ON ch."key" = t."key"
ON CONFLICT ("id") DO NOTHING;
