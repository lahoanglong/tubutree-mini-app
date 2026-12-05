# 02. Dữ liệu (Prisma diff + migration), đã kiểm thật

Phần này CHỈ áp dụng cho Phương án 2 (G1). Chưa duyệt, chưa vào `schema.prisma` hay thư mục `migrations`. Hai tệp đi kèm trong thư mục này:
- `schema-additions.prisma`: phần thêm vào `schema.prisma` (2 enum, 3 model).
- `migration.sql`: SQL migration = đầu ra `prisma migrate diff --script` + 5 ràng buộc CHECK viết tay.

## Kết quả kiểm (Postgres 16 thật, container tạm, đã xoá)
- `prisma validate` bản schema mới: hợp lệ.
- Áp `migrate deploy` đủ **360** migration hiện có, rồi áp `migration.sql`: sạch.
- `prisma migrate diff --from-url <DB> --to-schema-datamodel <schema mới> --exit-code`: **"No difference detected"**.
- Thử vi phạm trên DB thật, cả 8 đều bị chặn đúng:

| Thử | Kết quả |
|---|---|
| số dư âm | CHECK `gift_cards_balance_chk` |
| số dư > mệnh giá | CHECK `gift_cards_balance_chk` |
| mệnh giá > 5.000.000đ | CHECK `gift_cards_initial_amount_chk` |
| trạng thái ACTIVE thiếu ngày phát hành/hết hạn | CHECK `gift_cards_active_has_dates_chk` |
| trùng mã băm | unique `gift_cards_codeHash_key` |
| ghi sổ trùng (cùng phiếu, loại, tham chiếu) | unique `gift_card_transactions_cardId_type_refId_key` |
| dòng sổ có `delta` = 0 | CHECK `gift_card_transactions_delta_chk` |
| hoàn lại phiếu nhiều hơn số đã trừ | CHECK `order_gift_card_uses_amount_chk` |

Đường hợp lệ (ACTIVE, có ngày, số dư 150.000) chạy qua. Chưa kiểm: hành vi dưới tải song song (đó là việc của spec race ở wave A).

## Mô hình

```
gift_cards                     1 ─── n  gift_card_transactions   (sổ: ISSUE, REDEEM, REFUND, EXPIRE, VOID, ADJUST)
  id, codeHash (unique),                id, cardId, delta, balanceAfter, type, refType, refId, reason
  codeLast4, initialAmount,             unique (cardId, type, refId)
  balance, status, purchaserId,
  purchaseRef (unique), recipientId,    n ─── 1  order_gift_card_uses   (đơn nào đã trả bao nhiêu bằng phiếu nào)
  recipientName, message,                       orderId, cardId, amount, refundedAmount
  issuedAt, expiresAt                           unique (orderId, cardId)
```

Quyết định và lý do:

1. **Sổ riêng, không dùng `wallet_transactions`.** Phiếu không phải Ví: không vào `users.walletBalance`, không có đường rút. Tách bảng để không bao giờ lẫn trong báo cáo Ví và đối soát Ví (`wallet-reconcile.ts`).
2. **`balance` = SUM(`delta`) của sổ** (bất biến), cùng mẫu Ví: mọi biến động đi qua một service trong cùng transaction. Cron đối soát hằng ngày so hai số, lệch thì báo OPS.
3. **Mã chỉ lưu băm** (`codeHash` SHA-256 của mã đã chuẩn hoá, có muối cố định của hệ thống) + 4 ký tự cuối. Mã gốc hiện đúng một lần lúc phát hành. Hệ quả: mất mã thì admin huỷ và cấp lại, không "xem lại mã". Đổi lại: lộ DB không lộ mã dùng được.
4. **`purchaseRef` unique**: một lần thanh toán chỉ phát hành một phiếu (chống xác nhận tiền hai lần).
5. **Không khoá ngoại tới `users` và `orders`** cho `purchaserId`, `recipientId`, `orderId`: giữ nguyên sổ khi tài khoản bị ẩn danh theo yêu cầu xoá dữ liệu (chứng từ kế toán phải giữ), và tránh khoá chéo với bảng đơn lớn. Đánh đổi: không có toàn vẹn tham chiếu do DB bảo đảm; service và cron đối soát kiểm. Chủ/kỹ sư có thể chọn thêm khoá ngoại cho `orderId` nếu muốn chặt hơn.
6. **`order_gift_card_uses`** để hoàn đúng phiếu khi đơn huỷ/trả (một đơn có thể dùng nhiều phiếu; `refundedAmount` chống hoàn quá).
7. **Trần 5.000.000đ mỗi phiếu là CHECK ở DB**, không chỉ ở mã. Trần mỗi người mua mỗi ngày nằm ở service (cấu hình), vì cần đếm theo ngày.
8. **Không thêm cột vào `orders`** ở bước đầu: số đã trả bằng phiếu lấy từ `order_gift_card_uses` (tổng theo đơn). Nếu báo cáo cần nhanh có thể thêm `orders.giftCardPaid` sau.
9. **Không thêm giá trị vào `PaymentMethod`.** Phiếu là một *nguồn trả tiền* áp trước phương thức (như điểm), phần còn lại mới theo COD/chuyển khoản. Thêm giá trị enum sẽ đụng mọi `switch` trên phương thức thanh toán, đối soát, hoá đơn, hoàn tiền.

## Bất biến cần test (wave A)
- `balance` ∈ [0, `initialAmount`] và = SUM(delta); mọi dòng sổ có `balanceAfter` = số dư ngay sau dòng đó.
- Dùng song song cùng một phiếu cho hai đơn: tổng đã trừ ≤ số dư (khoá advisory theo `cardId`, cùng mẫu `CouponClaimService`/Ví).
- `REDEEM` cùng (phiếu, đơn) chạy hai lần: một dòng (unique `cardId,type,refId`).
- `REFUND` ≤ phần đã `REDEEM` của đơn đó, kể cả khi hoàn nhiều lần/từng phần.
- Phiếu hết hạn không `REDEEM` được; hết hạn giữa lúc đang đặt đơn thì đơn bị từ chối rõ ràng.
- Phiếu `PENDING_PAYMENT`/`VOID`/`EXPIRED` không dùng được.
- Đối soát: cố tình sửa tay `balance` thì cron báo lệch.

## Cách áp (khi được duyệt)
1. Chép `schema-additions.prisma` vào cuối `schema.prisma` (không chạy `prisma format` toàn cục: nó định dạng lại cả tệp).
2. Tạo thư mục migration có tên `<mốc giờ>_tubu_giftcard_foundation` chứa `migration.sql`.
3. Chạy lại bước kiểm ở trên (áp sau 360 migration + `migrate diff --exit-code`) trước khi gộp.
4. Danh mục khoá cấu hình: thêm các cờ ở `05` vào `EXCLUDED_CONFIG_KEYS` kèm lý do (spec `reference-config-selection` bắt buộc).
