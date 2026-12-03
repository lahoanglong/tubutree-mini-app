# Rà 375px web + Mini App (tubu-w114, 03/12/2026)

## Công cụ (chạy lại được)
Spec rà đo từng màn ở 375×812: tràn ngang, phần tử vượt mép phải, chữ bị cắt âm thầm, chữ < 11px, chữ bị cắt bằng "…", vùng chạm < 44px (bộ dò `probeTapTargets` có sẵn). Chỉ chạy khi đặt `AUDIT375_OUT`; ghi JSON + ảnh từng màn.
```
# Mini App (toàn bộ 70 màn của route-map, API mock, không cần DB)
AUDIT375_OUT=/tmp/m E2E_SCOPE=miniapp E2E_MINIAPP_PORT=3213 npx playwright test audit-375.miniapp --retries=0
# Web khách (15 trang chính; dựng DB/Redis/API tạm + next build, vài phút)
AUDIT375_OUT=/tmp/w E2E_API_PORT=3321 E2E_WEB_PORT=3322 E2E_MINIAPP_PORT=3323 GATE_PG_PORT=15532 GATE_REDIS_PORT=16479 \
  apps/e2e/scripts/web-gate.sh tests/audit-375.web.spec.ts --project="Web Customer Mobile" --retries=0
```
Mã: `apps/e2e/tests/support/audit-375.ts`, `tests/audit-375.miniapp.spec.ts`, `tests/audit-375.web.spec.ts`.

## Kết quả (`summary.json`)
| | Mini trước | Mini sau | Web trước | Web sau |
|---|---|---|---|---|
| màn đo | 70 | 70 | 14 | 15 |
| tràn ngang | 0 | 0 | 0 | 0 |
| vượt mép phải | 0 | 0 | 0 | 0 |
| chữ cắt âm thầm | 0 | 0 | 0 | 0 |
| chữ < 11px | 0 | 0 | 0 | 0 |
| vùng chạm < 44px | 3 | 0 | 0 | 0 |
| màn có chữ cắt bằng "…" | 2 | 2 | 3 | 2 |

Bề mặt đã rất sạch từ các wave trước (kiểm toán vùng chạm 360px, layout-narrow, ds-ratchet): không có tràn ngang hay chữ cắt âm thầm ở 85 màn đo. Hai việc tìm thấy và đã sửa:

1. **Mini `/refill-deals`: hai hàng câu hỏi thường gặp ("Refill là gì?", "Mua Refill tiết kiệm được bao nhiêu?") chỉ cao 39px.** `tubu-hit-44::after` bị nút kề chặn nên vùng chạm thật bằng hộp nút. Thêm lớp `.tubu-min-44` (min-height 44px, ở `tokens.css` vì bánh cóc px chỉ đếm TSX) cho hàng FAQ. Sau sửa: 0 vi phạm (ảnh `img/mini-refill-deals-*`). Ca `/recycle/r/:id/edit` từng có 1 vi phạm ở lần đo đầu không lặp lại ở lần sau (nhiễu dựng chậm, không phải lỗi bố cục).
2. **Web (và Mini cùng mã): tên thương hiệu dài bị cắt cụt ở lưới "Thương hiệu"**: "Le Plateau Coffee" hiện "Le Platea…" (ảnh `img/web-browse-before/after.png`). Nhãn nay xuống tối đa 2 dòng (`-webkit-line-clamp: 2`, canh giữa) ở cả hai app; spec đổi từ "cắt một dòng" sang "tối đa hai dòng".

Còn lại (cắt bằng "…" chủ ý, không mất thông tin quan trọng): tên sản phẩm dài trong thẻ đơn/Bộ quà tặng, địa chỉ một dòng ở Thanh toán, tên sản phẩm trong Đơn hàng. Không đổi.

## Không làm / giới hạn
- Web chỉ đo 15 trang chính (Trang chủ, Danh mục, Chi tiết sản phẩm, Giỏ, Thanh toán, Tài khoản, Đơn, Bán chạy, Bộ quà, Giờ vàng, Ưu đãi, Điểm Xanh, Yêu thích, Thương hiệu, Refill), chưa đo cả bản đồ route. Thanh toán và Tài khoản có lời gọi API chưa mock (ca e2e đỏ ở bước kiểm API, số đo vẫn ghi đủ).
- Đo bằng Chromium giả lập (iPhone 12 cho Mini, Pixel 7 cho web): phông chữ và thanh địa chỉ của Zalo thật không có; vùng an toàn dưới (thanh Home) chỉ kiểm bằng ảnh.
