-- Trang đổi trả: thay mục "Tóm tắt nhanh" trong bản đã lưu bằng bản tóm tắt giữ đủ điều kiện của bản đầy đủ. Không đổi schema.
-- Chỉ thay tiêu đề mục và các gạch đầu dòng ngay dưới nó; đoạn văn đứng sau (đơn vị áp dụng) giữ nguyên. Dòng không còn mục này thì không ghi.

WITH source AS (
  SELECT c."key", c."value" AS old_value, normalize(c."value" #>> '{}', NFC) AS nfc_body
  FROM "system_configs" c
  WHERE c."key" = 'legal.doi-tra' AND jsonb_typeof(c."value") = 'string'
),
patched AS (
  SELECT "key", old_value, nfc_body,
    regexp_replace(nfc_body,
      '(^|\n)(## (?:[0-9]+\. )?)Tóm tắt nhanh[[:space:]]*\n(?:- [^\n]*(?:\n|$))+',
      '\1\2' || $new$Đổi trả trong 7 ngày kể từ khi nhận hàng

- Nhận khi: hàng lỗi, bể vỡ, giao sai, hết hạn, không đúng mô tả. Lý do khác: Tubu Tree xem từng trường hợp.
- Không nhận khi: quá 7 ngày, hỏng do dùng hoặc bảo quản sai, đã mở nắp hoặc đã dùng mà không do lỗi sản xuất hay vận chuyển, mất tem, nhãn hoặc bao bì đến mức không xác định được là hàng của Tubu Tree, quà tặng kèm hoặc hàng ghi rõ "không đổi trả" từ trước khi bạn mua. Đơn đại lý trả cả đơn.
- Cách gửi: mở đơn đã giao, bấm "Yêu cầu đổi/trả", chọn món và lý do, kèm ảnh. Tubu Tree trả lời trong 24 giờ.
- Phí gửi trả: lỗi của Tubu Tree, nhà sản xuất hoặc vận chuyển thì Tubu Tree trả. Trường hợp khác bạn được báo chi phí trước khi gửi. Trả một phần đơn vì lý do khác thì phí giao đã trả không được hoàn.
- Hoàn tiền: hoàn số bạn thực trả cho phần hàng được trả. Về Ví Tubu ngay khi duyệt, hoặc về tài khoản ngân hàng trong 7 ngày làm việc kể từ khi nhận lại và kiểm hàng, miễn phí. Đơn trả bằng Ví chỉ hoàn về Ví.
- Điểm Xanh: điểm đã dùng cho hàng trả được hoàn, điểm đã tích từ hàng trả bị thu lại (tối đa bằng số điểm bạn đang có).
$new$) AS body
  FROM source
),
target AS (
  SELECT "key", old_value,
    to_jsonb(regexp_replace(body, '^(Hiệu lực từ ngày [0-9/]+\.)( Cập nhật ngày [0-9/]+\.)?',
      '\1 Cập nhật ngày ' || to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY') || '.')) AS new_value
  FROM patched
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
SELECT 'sch_tomtat0101_' || md5(t."key"), t."key", t.old_value, t.new_value, 'migration:doi_tra_tom_tat'
FROM target t
JOIN changed ch ON ch."key" = t."key"
ON CONFLICT ("id") DO NOTHING;
