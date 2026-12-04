# G0: kho có cộng điểm cho phần nhận vượt số khai, hoặc món không khai, không?

Khảo sát chỉ đọc, không sửa mã. Đọc trên `origin/main` `c859ff0f6`, thư mục `apps/api/src/modules/waste-exchange/` (viết tắt `we/`). Mọi số dòng là của commit này. Không chạy test, không chạy gì trên DB; kết luận dựa trên đọc mã.

## Trả lời ba câu

| # | Câu hỏi | Trả lời | Bằng chứng |
|---|---|---|---|
| 1 | Kho có cộng điểm khi nhận NHIỀU HƠN số khách khai không? | **KHÔNG.** Số nhận lớn hơn số khai bị từ chối (400), không có đường cộng phần vượt. | `we/receiving/waste-confirm-lines.ts:49` (`received > s.declaredQty` thì `BadRequestException`), thông báo ở `:26` ("Số thực nhận phải là số nguyên từ 0 tới số khai"). DTO còn cho nhập tới 100000 (`we/receiving/waste-receiving.dto.ts:21`) nhưng dịch vụ chặn ở `:49`. Điểm của dòng chỉ tính trên số nhận đã bị kẹp ≤ khai: `we/receiving/waste-confirm-lines.ts:58` gọi `linePoints(received, s)`, công thức `Math.floor(qty / unitsPerPoint) * pointsPerGroup` ở `we/waste-points.ts:8-10`. Chốt chặn thứ hai: tổng điểm tính ra không được vượt điểm ước tính đã giữ, vượt thì lỗi 500 và không cộng: `we/receiving/waste-confirm.service.ts:150-156`. |
| 2 | Kho có cộng điểm cho món khách KHÔNG khai không? | **KHÔNG.** Không có đường thêm món lúc xác nhận; thân xác nhận phải khớp đúng bộ dòng đã lưu. | `we/receiving/waste-confirm-lines.ts:35` (số dòng thân ≠ số dòng đã lưu: 409 "Khách vừa sửa yêu cầu, bạn tra lại mã", chuỗi ở `:25`), `:38` (trùng `itemId`: 409), `:41-44` (mỗi dòng đã lưu phải có đúng `itemId` và đúng `declaredQty` trong thân, không thì 409). `receivedQty` chỉ có MỘT nơi ghi: `we/receiving/waste-confirm.service.ts:194`, nên không có đường khác ghi `receivedQty` cho món mới. Màn bàn nhận chỉ đọc dòng đã lưu: `we/receiving/waste-desk.service.ts:155-166`. |
| 3 | Trần tháng liên quan thế nào đến phần vượt/không khai? | Trần tháng và trần ngày chỉ kiểm lúc TẠO hoặc SỬA yêu cầu, trên SỐ KHAI; lúc kho xác nhận không kiểm trần tháng của khách lại. Vì nhận ≤ khai (câu 1) nên xác nhận không làm vượt trần đã qua lúc khai. | Kiểm trần theo số khai: `we/core/waste-caps.ts:29` (`u + line.declaredQty > limit`, trần món ngày/tháng), `:34-35` (điểm ước tính so với phần trần điểm tháng còn lại), gọi từ `we/core/waste-hold.service.ts:274-281`. Điểm ước tính tính từ số khai: `we/core/waste-hold.service.ts:190-191`. Mức dùng trần dùng `COALESCE(receivedQty, declaredQty)` và `COALESCE(pointsAwarded, estimatedPoints)`: `we/core/waste-hold.service.ts:111-112`, `:119` (yêu cầu đã nhận thì dùng số thực nhận, nên khai quá mà nhận ít thì phần chưa nhận được trả lại cho trần). Trong `we/receiving/waste-confirm.service.ts` không có chỗ kiểm trần tháng của khách (chỉ có trần điểm xác nhận trong ngày của nhân viên kho: `:160`). |

## Tác động lên waste-alerts và khoá gửi kho

- **Chỉ số "nhận đúng như khai"** của waste-alerts: `isFullMatch` = mọi dòng `receivedQty === declaredQty` (`we/catalog/waste-alerts.ts:35`); cảnh báo `FULL_MATCH` / `FULL_MATCH_CONFIRMER` bật khi tỉ lệ ≥ `fullMatchPct` (mặc định 95) trên ít nhất `fullMatchMinSample` lượt (mặc định 10): `we/catalog/waste-alerts.ts:126-135`, mặc định ở `we/waste-config.keys.ts:166-167`. Vì nhận không thể vượt khai (câu 1), mọi lệch chỉ có dạng "nhận thiếu". Đổi số khai mặc định làm lệch ý nghĩa chỉ số: khai THẤP hơn thực tế thì kho nhận đúng số khai và tỉ lệ khớp tăng; khai CAO thì tỉ lệ khớp giảm.
- **Nút "Cộng điểm một chạm"** chỉ chạy khi số nhận bằng số khai (`we/receiving/waste-confirm.service.ts:80-83`, gọi ở `:143`), nên cũng bị ảnh hưởng nếu số khai mặc định đổi.
- **Khoá gửi kho / thu kèm đơn:** một phiếu là "hụt" khi kho từ chối, thu hồi, hết hạn không giao, hoặc `pointsAwarded * 100 < estimatedPoints * (100 - shortfallPct)`: `we/core/waste-ship-lock.service.ts:26-29`; `shortfallPct` mặc định 50, chuỗi hụt mặc định 2: `we/waste-config.keys.ts:116-130`. Khai CAO làm điểm ước tính cao; nhận thấp hơn một nửa thì phiếu bị tính hụt, hai phiếu hụt liền nhau thì khoá đường gửi kho và thu kèm đơn.
- **Tối thiểu điểm theo đường giao:** gửi kho 15.000, thu kèm đơn 3.000 (`we/waste-config.keys.ts:44-58`), kiểm trên điểm ước tính của số khai: `we/core/waste-hold.service.ts:294-295`. Trần điểm tháng của khách mặc định 60.000 (`we/waste-config.keys.ts:60-67`).

## Có sửa số khai sau khi đã nhận không?

- Khách tự sửa số khai chỉ khi yêu cầu còn `OPEN`, chưa gắn đơn, chưa có mã vận đơn, và không phải `HOME_PICKUP`: `we/customer/waste-requests.service.ts:242` (kiểm lại ở `:276`), đi qua `validateAndHold` với `path: 'EDIT'` (`:246`).
- Quản trị "mở lại" chỉ cho yêu cầu `EXPIRED` (không phải `DROP_OFF`; `PICKUP` phải có đơn; không phải `FEE_UNPAID`): `we/receiving/waste-admin-requests.service.ts:143-149`. Không có đường mở lại yêu cầu đã `RECEIVED` hoặc `COMPLETED` để cộng thêm. (Chưa kiểm đường đảo/hoàn điểm `REVERSED`; không liên quan câu hỏi này.)

## Hệ quả với mặc định thận trọng của "chọn sơ sơ"

Mặc định thận trọng (khoảng 1 đơn vị mỗi nhóm, ≈ 5.000 điểm theo spec G4), theo mã hiện tại:

1. **Khách MẤT điểm nếu thực tế mang nhiều hơn số khai.** Kho không cộng phần vượt (câu 1) và không cộng món không khai (câu 2). Điểm là tiền, nên khai thấp = bỏ tiền; không có đường bù sau khi kho đã xác nhận. Chỉ sửa được TRƯỚC khi nhận, và với gửi kho chỉ trước khi có mã vận đơn.
2. **Gửi kho bị chặn từ đầu.** ≈ 5.000 điểm thấp hơn tối thiểu 15.000 của gửi kho (`we/core/waste-hold.service.ts:294-295`), nên khách chọn gửi kho với mặc định đó bị từ chối lúc tạo, không phải lúc nhận. Thu kèm đơn tối thiểu 3.000 thì qua được.
3. **Mặc định cao thì chuyển rủi ro sang đường hụt.** Khai quá thực tế làm điểm nhận dưới 50% điểm ước tính là một lần hụt, hai lần liên tiếp thì khoá gửi kho và thu kèm đơn. Không có số mặc định "an toàn cho cả hai phía": thấp thì mất điểm, cao thì dễ bị tính hụt.

Kết luận cho G4/G5: dùng mặc định thận trọng nghĩa là chủ ý để khách chịu mất phần vượt. Muốn tránh phải có quyết định nghiệp vụ mới (cho kho cộng phần vượt, hoặc cho nhân viên kho sửa số khai trước khi xác nhận): đó là đổi công thức điểm và luật nhận, ngoài phạm vi "chọn sơ sơ", cần chủ duyệt. Theo spec, G4/G5 chưa nên merge khi chưa có quyết định này.

## Chưa kiểm
- Quy trình thật ở kho (nhân viên có từ chối phần vượt hay trả lại khách) chỉ biết qua mã, chưa xác nhận với chủ.
- Không chạy test hay dữ liệu PROD. Đường `REVERSED` và các cron hết hạn không được đọc kỹ.
