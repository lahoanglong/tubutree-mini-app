-- Câu 827: web không nhận ZaloPay, bỏ chữ còn sót trong trang Thanh toán và Bảo mật đã lưu. Không đổi schema.
-- Chỉ thay đúng câu cũ (chuẩn hoá NFC). Câu quản trị đã viết khác thì giữ nguyên; dòng không còn câu cũ thì không ghi.

WITH RECURSIVE pairs("key", n, old_text, new_text) AS (
  VALUES
    ('legal.thanh-toan', 1,
      E'\n- ZaloPay: áp dụng khi hình thức này được hiển thị ở bước thanh toán; nếu không thấy, đơn của bạn chưa thanh toán được bằng ZaloPay.', ''),
    ('legal.thanh-toan', 2,
      'chọn chuyển khoản, Ví Tubu hoặc thanh toán trực tuyến thì', 'chọn chuyển khoản hoặc Ví Tubu thì'),
    ('legal.bao-mat', 1,
      E'\n- **Cổng thanh toán ZaloPay**, chỉ khi bạn chọn thanh toán qua ZaloPay: mã đơn, số tiền và mã người dùng nội bộ của Tubu Tree.', '')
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
SELECT 'sch_zlp3012_' || md5(t."key"), t."key", t.old_value, t.new_value, 'migration:bo_zalopay_chinh_sach'
FROM target t
JOIN changed ch ON ch."key" = t."key"
ON CONFLICT ("id") DO NOTHING;
