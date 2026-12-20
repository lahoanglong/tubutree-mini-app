# Kiểm toán Đợt 17/12: E2E + trần byte Mini (17/12 21:09)

**Nhánh:** `audit/tubu-dot-17-12-e2e-zmp` (gốc origin/main `0ee37327e`), worktree `/private/tmp/audit-17-12`. Chưa push, chưa deploy, cờ `event_wheel.enabled` vẫn TẮT.
**SHA:** `9d84dfce8` = main + merge `feat/tubu-day-18-12-thu` (`4f1c80021`) + cherry-pick bỏ Inter 500/700 (`4c1593d77`). 109 commit, 269 tệp so với main. 1 migration: `20261216120000_q_t67_seasonal_event_wheel`.

## Trần byte Mini: ĐẠT
| Số đo | Giá trị | Trần |
|---|---|---|
| Tổng www | **2.399.776 B** | mục tiêu 2.420.000 B, còn **20.224 B** (trần cứng 2.442.240 B, còn 42.464 B) |
| Entry | 267.322 B (+0 B so baseline) | 319.488 B, còn 52.166 B |
Giữ font (không cherry-pick) là 2.433.358 B, vượt mục tiêu 13.358 B. Nên bản này BỎ Inter 500/700.

## Gate chạy MỚI trên `9d84dfce8` (qua run-locked-gate.sh, log `audit-17-12-mini.log`)
typecheck 8/8 ĐẠT, mini-build ĐẠT, mini-bundle ĐẠT, mini-entry ĐẠT, mini-lazy ĐẠT, zalo-check 27/27 ĐẠT.

## E2E: KHÔNG chạy lại (freeze 21:45 + lệnh "không mở gate nặng mới")
Dùng kết quả đã có trên `4f1c80021` (xem `day-18-12.md`): pw-mini 1.395 đạt (88 bỏ qua), pw-mini-www 25, vitest Mini 10.949, web 20.238, app-core 7.008, pw-web 2.292 (mốc bỏ qua 1.318/1.318), jest-api 30.054, race, preflight, zones-live-audit 20/20.
Cherry-pick font chỉ đổi 2 tệp (`fonts-mini.css`, `fonts-mini.spec.ts`), nên chưa có E2E nào chạy trên đúng SHA cuối. **Chưa kiểm:** pw-mini, vitest `fonts-mini.spec.ts`.

## Việc còn lại / rủi ro
1. Chạy `vitest` Mini + `pw-mini` trên `9d84dfce8` sau khi mở freeze (~22:10).
2. Bỏ Inter 500/700 làm chữ Mini đổi: 500→400, 700→600. Chưa chụp ảnh 375px, chưa PO duyệt.
3. Tổng byte baseline trong gate ghi 2.433.358 B (bản giữ font); chưa ghi lại. Entry khớp +0 B.
4. 5 MINOR vòng quay còn mở (`day-18-12-opus-review.md`). Vòng quay tắt nên không chặn.
