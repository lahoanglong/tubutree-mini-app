# Phát hành bản Mini App (ZMP): kiểm bản build trước khi đưa lên Zalo

Tài liệu này gom các bước KIỂM bản Mini App trước khi phát hành, kèm số đo thật của lần kiểm 2026-11-14 (nhánh `feat/w162-vps-prune-zmp-and-dns01-ssl`, cắt từ main `d7d821aee`, không có commit nào đổi `apps/miniapp` kể từ W155) và so với lần kiểm 2026-11-13 (W128 + W129). Phần nào chưa chạy được thì ghi rõ là chưa chạy.

Đọc cùng với:
- [DEPLOY_ZALO.md](../../DEPLOY_ZALO.md): cài `zmp`, đăng nhập, kiểm nhanh sau deploy (nhiều mục trong file này là bản chụp cũ, đọc lời cảnh báo ở đầu file).
- [deploy-rollback-runbook.md](deploy-rollback-runbook.md), mục "Ràng buộc 1" và bảng cờ `zmp deploy`: thứ tự API trước, Mini App sau.

## 1. Mini App đã đổi gì từ W128 đến W165

Danh sách này lấy từ `git diff <merge>^1 <merge> -- apps/miniapp packages/app-core` của từng lần gộp vào main (không dựa vào tên wave), nên chỉ liệt kê thứ thật sự nằm trong gói Mini. Chưa có bản ZMP nào lên Zalo sau các thay đổi này (xem "Việc của chủ còn mở" trong bộ nhớ dự án), nên mọi dòng dưới đây chưa tới người dùng.

| Wave (commit trên main) | Người dùng Mini App thấy gì | Tệp chính |
| --- | --- | --- |
| W128 (`de065a0ed`, #353) | Tên phân loại để trống (86/154 phân loại trên PROD) không còn hiện `()` hay ngoặc trống ở giỏ, chi tiết đơn, đổi/trả, mua lại, đăng ký định kỳ, chip phân loại, chi tiết sản phẩm; sản phẩm nhiều phân loại có một cái trống hiện "Mặc định" | `utils/variation-label.ts`, `components/product/variation-chip.tsx`, `pages/cart.tsx`, `pages/order-detail.tsx`, `components/orders/return-request-sheet.tsx`, `components/reorder/*` |
| W126–127, W129 (cùng #353) | Chỉ ở Admin: màn chất lượng catalog (`pages/admin-catalog-quality.tsx`) và ba tệp app-core cho bộ kiểm catalog; khung cắt ROI Story và thanh toán web không vào gói Mini | `pages/admin-catalog-quality.tsx`, `packages/app-core/src/commerce/catalog-*.ts`, `copy-claims-guard.ts` |
| W130 + W131 (`b1b9147d6`, #354) | Ô số điện thoại ở địa chỉ nhận hàng chuẩn hoá khi rời ô và khi dán cả số; ô tìm đơn chuẩn hoá chuỗi tìm; quy tắc nhãn phân loại trống áp thêm cho Giờ vàng, ưu đãi chớp nhoáng và danh sách đại lý; `variation-label` chuyển về `app-core` dùng chung với web | `components/address-form.tsx`, `pages/orders.tsx`, `components/flash-sale.tsx`, `components/offers/offers-flash.tsx`, `pages/dealer.tsx`, `packages/app-core/src/phone-input.ts`, `variation-label.ts` |
| W132–W145 (`4b20d72f4`, #355) | Đợt chỉnh giao diện lớn (111 tệp): thẻ Story hai cột gọn một màn trên chi tiết sản phẩm, giỏ và thanh toán responsive, Mini chừa viên thuốc Zalo và safe-area (W135), bản đồ xuất xứ thương hiệu bằng SVG, chữ kịch bản story viết lại, ghi rõ trạng thái đăng ký định kỳ đang tạm dừng, thiết kế token và chữ | `components/ui/product-story-showcase.tsx`, `pages/product-detail.tsx`, `pages/home.tsx`, `pages/brand-*.tsx`, `css/brand-map.css`, `css/tokens.css`, `components/subscriptions-panel.tsx`, `packages/app-core/src/commerce/story-*.ts` |
| W146B (`4d6aaca78`, `dc466d31e`, `d9b7a83eb`, `e152be99a`) | Lời chia sẻ nêu ưu đãi cho khách mới, Vườn Xanh gắn `?ref=`, khối "Mời bạn sống xanh" ở Cá nhân (không hứa Điểm Xanh khi Admin tắt thưởng); dải Reel trang chủ nâng trần từ 8 lên 15 món (`REEL_MAX_ITEMS`) | `components/share-sheet.tsx`, `pages/profile.tsx`, `pages/game.tsx`, `pages/group-buy.tsx`, `packages/app-core/src/commerce/share-offer.ts`, `invite-card.ts`, `story-reel.ts` |
| W153 (`d2fd5f409`) | Dán số điện thoại vào ô địa chỉ: bôi một PHẦN ô rồi dán chỉ thay đúng đoạn bôi, không xoá phần còn lại | `components/address-form.tsx` |
| W155 (`0efcc543d`) | Vùng chạm tối thiểu 44px: ô Số lượng (dùng ở Đổi rác), nút Chia sẻ và dòng Điểm Xanh ở chi tiết sản phẩm | `components/ui/quantity-selector.tsx`, `css/tokens.css`, `pages/product-detail.tsx` |
| W148A, W152, W154, W156, W157, W158–W160, W162 | KHÔNG có tệp nào của `apps/miniapp` hay `packages/app-core` đổi (W148A và W152 chỉ đổi dữ liệu SKU hoặc spec test; W154, W156, W157 là API/Admin; W158–W159 và W162 là `ops/`; W160 là dữ liệu SEO của 111 SKU nhà `metaTitle`/`metaDesc` và màn Admin web Duyệt SEO hàng loạt, ảnh hưởng web và Google, không ảnh hưởng gói Mini) | không có |
| W161 T2 (`2bfc0bc01`) | Không đổi giao diện: chỉ thêm bộ nháp `storyConfig` `enabled:false` vào `app-core`; chủ quyết không seed lên PROD nên Mini không thấy gì mới | `packages/app-core/src/commerce/story-presets-launch.ts` |
| W163 (`3d6f993df`, `aa68ae90d`, `1e2ad01d3`) | Gỡ rối nút Lùi: lùi THẬT một mục khi có lịch sử, mở thẳng trang con (link Zalo/QR) thì đi tới trang cha bằng replace; đổi giữa các tab gốc dùng replace nên lịch sử không chồng; nút giỏ và thẻ hội viên lùi/replace thay vì đẩy thêm; Hub Ưu đãi 3 tab (Săn mã, Mã của tôi, Kho quà) ở `/offers?tab=deals\|wallet\|rewards`, link cũ `?section=coupons` vẫn mở đúng chỗ | `lib/smart-nav.ts`, `components/back-button.tsx`, `components/bottom-nav.tsx`, `components/nav-config.ts`, `pages/offers.tsx`, `packages/app-core/src/commerce/offers-hub.ts` |
| W164 (`b3f13f005` đến `06c6c5690`, gộp ở `6f3191693`) | Vườn Xanh có sảnh 2 mini game canvas 60fps: Hứng Sương và Phân Loại Vỏ Chai (3 lượt thưởng mỗi ngày mỗi game, thêm 1 lượt mỗi khung 06:30–09:00 và 20:00–22:00, tối đa 5); Trang chủ có thẻ Chẩn đoán tổ ấm 30 giây (đọc trạng thái từ cache, không thêm request). API mới `POST /api/game/arcade-complete`, `GET /api/game/arcade/status`, `POST /api/game/home-quiz/complete` và bảng `game_arcade_scores` đã lên PROD; bản Mini CŨ không gọi các API này nên không hỏng | `components/game/*`, `pages/game.tsx`, `pages/home.tsx`, `packages/app-core/src/arcade/*`, `packages/app-core/src/api/game.ts` |
| W165 (nhánh `feat/w165-smartnav-finish`) | Hoàn tất điều hướng thông minh ở các trang con: Giỏ, Yêu thích, Giờ vàng, CTV, Đổi rác (+ Đơn hàng, Chi tiết đơn, Nhóm mua, Thương hiệu, Gian hàng, Điểm ngoài, Nhân viên, Bảng lương, Bán chạy, Tích điểm) về tab gốc qua `useSmartNavigate`: lùi thật nếu tab đó là trang ngay trước, không chồng lịch sử; Đổi rác mở Kho quà ở `/offers?tab=rewards` thay cho trang `/rewards` cũ | `pages/cart.tsx`, `pages/wishlist.tsx`, `pages/flash-sale.tsx`, `pages/affiliate.tsx`, `pages/recycle.tsx`, `pages/recycle-request.tsx`, `lib/smart-nav-sweep.spec.ts` |

Không có thay đổi Mini nào cho các việc sau trong khoảng W128–W157: đồng bộ giỏ hàng, hoàn điểm/voucher khi huỷ đơn, cảnh báo khi huỷ đơn, hiển thị sản phẩm giá 0đ. Mô tả của kế hoạch W162 gộp chúng vào "W153–W157" nhưng git không cho thấy tệp nào trong gói Mini; nếu đã làm thì chúng nằm ở API, Admin hoặc web nên KHÔNG cần bản ZMP mới. Khi gõ mô tả phiên bản `zmp deploy -m`, dùng mô tả khớp bảng này (ví dụ "W128-W157: nhãn phân loại trống, dán SĐT, chia sẻ khách mới, vùng chạm 44px, chỉnh giao diện") chứ không dùng chuỗi mẫu 0đ/huỷ đơn.

Hệ quả khi phát hành: chưa kiểm chéo bản Mini cũ với API hiện tại ngoài ca W128 (API không đổi trong wave đó). Ghi nhận ở W146B: API `/me/referral` trả `referrerRewardPoints` cho khối "Mời bạn sống xanh"; chưa kiểm bản Mini cũ có chịu được phản hồi đó hay không.

## 2. Kiểm bản build (chạy được trên máy dev, không cần đăng nhập Zalo)

Một lệnh làm cả chuỗi (và cả bước kiểm API, zmp CLI): `bash scripts/ops/publish-zmp-release.sh` (xem mục 3). Chạy tay từng bước từ gốc repo, Node 22:

```bash
export PATH=$HOME/.local/node/node-v22.23.3-darwin-arm64/bin:$PATH
pnpm --filter @tubutree/shared-types build
pnpm --filter @tubutree/miniapp typecheck
pnpm --filter @tubutree/miniapp test            # vitest của Mini App
VITE_API_BASE_URL=https://api.tubutree.com/api pnpm --filter @tubutree/miniapp build
node scripts/ci/bundle-budget.cjs apps/miniapp/www
```

`VITE_API_BASE_URL` là bắt buộc: bản build production không có địa chỉ API https thì `apps/miniapp/src/build-env.ts` chặn build. Thư mục `apps/miniapp/www` nằm trong `.gitignore`, không commit.

Kết quả lần kiểm 2026-11-14 (đã chạy thật, một chuỗi liền, thoát 0), đặt cạnh lần 2026-11-13:

| Bước | 2026-11-14 | 2026-11-13 (W128 + W129) |
| --- | --- | --- |
| `typecheck` Mini App | xanh | xanh |
| `vitest` Mini App | 501 tệp, 10756 test, xanh | chưa ghi |
| `vite build` | xanh, 3,61 giây | xanh, 6,5 giây |
| File JS lớn nhất (entry) | `assets/index.CubBH98e.module.js` 422 KB raw / 138 KB gzip (vite báo 412,72 kB / 141,08 kB gzip) | `assets/index.D-fJGZ6m.module.js` 409 KB raw / 134 KB gzip (vite báo 401,79 kB) |
| Tổng bản build | 234 tệp, 2379 KB raw / 916 KB gzip (JS 219 tệp 2056 KB, CSS 6 tệp 163 KB, ảnh và font 7 tệp 158 KB, 2 tệp loại khác) | 230 tệp, 2354 KB raw / 906 KB gzip |
| Ngưỡng cảnh báo của dự án | entry 700 KB, tổng 2560 KB: không vượt (entry 60% ngưỡng, tổng 93%) | không vượt |

So với 2026-11-13: thêm 4 tệp, tổng +25 KB raw (+1,1%) và +10 KB gzip, entry +13 KB raw (+3,2%) và +4 KB gzip. Mục tiêu entry của đợt hiệu năng là dưới 450 KB (`docs/2026-10-review/03-perf.md` A3-013): vẫn đạt.

Ngưỡng 700 KB và 2380 KB (W177 hạ từ 2500 KB xuống 2350 KB, trước đó W176 hạ từ 2560 KB; bản dựng W177 2237 KB sau khi 8 màn quản trị, đối tác, nhân sự chuyển sang cổng web tubutree.com; w3-09 nâng lên 2380 KB khi bản dựng gộp đủ đợt 3, có cả 6 game chơi ngay trong Mini App, là 2357 KB) là ngưỡng cảnh báo của dự án, KHÔNG phải giới hạn của Zalo. Giới hạn dung lượng gói hiện hành của Zalo: chưa kiểm. Từ w28-01 ngưỡng tổng mặc định là 2210 KB, đúng trần mà các lần phát hành đã chặn (bản dựng w28-01 2082 KB sau khi gom chuỗi lặp, xem `apps/miniapp/src/build-hoist-strings.ts`). Script phát hành chạy `bundle-budget.cjs` ở chế độ `BUNDLE_BUDGET_STRICT=1`: vượt ngưỡng thì dừng, trừ khi chủ chấp nhận và đặt `MINIAPP_ENTRY_WARN_KB` / `MINIAPP_TOTAL_WARN_KB` lớn hơn.

## 2b. Kiểm hồ sơ gửi duyệt (tubu-w29-03)

Chạy trước mỗi lần tải bản lên Testing hoặc gửi duyệt Live, từ gốc repo, Node 22, dưới 1 giây, không cần mạng:

```bash
pnpm check:zalo-review          # = node scripts/zalo-review/check-submission.mjs (thêm --json để lấy kết quả máy đọc)
```

Bốn nhóm mục, thoát 1 khi có mục lỗi và in đúng tệp:dòng:

| Nhóm | Kiểm gì |
| --- | --- |
| Quyền | `apps/miniapp/zalo-permissions.json` khai đúng các scope mà mã gọi thật (`getPhoneNumber` → `scope.userPhonenumber`, `getLocation` và `navigator.geolocation` → `scope.userLocation`, `getUserInfo` → `scope.userInfo`): không thiếu, không thừa; mọi API zmp-sdk khác có lý do trong `noScopeApis`; API cần quyền chỉ gọi trong `services/zmp-bridge.ts`; zmp-sdk chỉ import theo tên; `app-config.json` có appId, tiêu đề, không nạp CSS/JS từ ngoài. |
| Pháp lý | Mọi chính sách Mini App mở là slug của `packages/app-core/src/legal-core.ts`; trang Về Tubu Tree mở đủ năm chính sách đúng tên `LEGAL_PAGES`; câu đồng ý ở thanh toán có Điều khoản và Bảo mật; link điền trên console (`consoleLinks`) là `/chinh-sach/bao-mat` và `/chinh-sach/dieu-khoan` của website, trang web dựng theo `LEGAL_SLUGS`. |
| Xoá tài khoản | Cá nhân › Cài đặt › Xoá tài khoản › `POST /me/deletion-request` nối liền; API có webhook `user.revoke.consent`. |
| Thanh toán | Không có link cổng thanh toán (MoMo, VNPay, ZaloPay, PayOS, `dl.vietqr.io`...), đường dẫn mở app ngoài (`momo://`...), tên miền chưa duyệt, `window.open`, ghi `location` ngoài zmp-bridge.ts; `openWebview` gọi thẳng chỉ tới `https://zalo.me/`; màn thanh toán chỉ cho COD, chuyển khoản, Ví; cổng web không dẫn tới `/thanh-toan`, `/gio-hang`; trang web có thanh toán đơn đại lý (`BROWSER_ONLY_WEB_PATHS` = `/dai-ly`) không mở trong webview Zalo (mục `pay.portal-browser-only`, xem dưới). |

`app-config.json` của ZMP không có trường quyền (zmp-vite-plugin chỉ chép khối `app` vào bản build), nên quyền khai ở `apps/miniapp/zalo-permissions.json`. Khi gửi duyệt, chép `purpose` và `trigger` của từng scope vào ô mục đích sử dụng trên mini.zalo.me. Thêm hay bỏ một API zmp-sdk, hay thêm một tên miền mới vào mã Mini App, thì sửa tệp khai hoặc `ALLOWED_HOSTS` trong script, nếu không spec `packages/app-core/src/zalo-review-check.spec.ts` đỏ.

Kết quả lần đầu (24/11/2026, `feat/tubu-w29-03` từ `5133369e2`): 26/26 mục đạt sau khi sửa một lỗ hổng là `apps/miniapp/src/utils/web-policy.ts` tự liệt kê slug chính sách thay vì lấy từ legal-core.

**`/dealer` chỉ mở bằng trình duyệt (tubu-w33-01, PO A3, 24/11/2026).** Web `/dai-ly` cho đại lý đặt hàng sỉ và thanh toán đơn đại lý (chuyển khoản trên web). Mở trang đó trong webview Zalo từ Mini App là một lối dẫn tới trang trả tiền ngoài Mini App, lý do Zalo hay trả hồ sơ. Nên màn `/dealer` của Mini App không có nút "Mở trên website": màn hiện câu "Đăng ký đại lý, đặt hàng sỉ và thanh toán đơn sỉ trên trình duyệt (Chrome, Safari) tại tubutree.com/dai-ly. Mini App chỉ nhận đơn lẻ.", hiện link, và "Sao chép liên kết" là nút chính. Bảy màn cổng web còn lại giữ nguyên hai nút. Mục `pay.portal-browser-only` (27/27) kiểm ba lớp, đọc bằng bộ phân tích TypeScript nên chữ trong chú thích không tính:

1. Mọi màn trong `WEB_PORTAL_SCREENS` (`apps/miniapp/src/pages/web-portal-screens.ts`) trỏ tới một đường dẫn của `BROWSER_ONLY_WEB_PATHS` (kể cả trang con, có query) có `browserOnly: true`.
2. `openWebPortal` chỉ được gọi ở `apps/miniapp/src/pages/web-portal-redirect.tsx`, gọi thẳng (không truyền đi như giá trị, không re-export), và lời gọi nằm sau `if (browserOnly) return` hoặc trong nhánh `!browserOnly`; `browserOnly` phải lấy từ `WEB_PORTAL_SCREENS[...]`.
3. `openWebPortal` của `services/zmp-bridge.ts` trả `false` trước `openWebview` khi link thuộc `BROWSER_ONLY_WEB_PATHS` của chính bridge (có đủ `/dai-ly`). Bridge so đường dẫn sau khi giải mã `%xx`, gộp `//`, đổi chữ thường, bỏ `/` cuối.

Rủi ro còn mở (review w33-01, chờ PO): lớp chặn này chỉ nằm trong Mini App. Bảy màn cổng web khác vẫn mở website trong webview Zalo, và từ đó khách đi tới `/dai-ly` bằng link của chính web: ví dụ `/storefront` mở `/ctv/gian-hang`, bấm "← Cộng tác viên" sang `/ctv`, rồi bấm "Đại lý sỉ" (`apps/web/src/components/ui/ecosystem-nav-pills.tsx`); sheet "Kiếm thêm" ở Trang chủ web cũng có `/dai-ly`. Chặn hẳn cần một gói web riêng: trang `/dai-ly` nhận ra webview Zalo và hiện thẻ chép link thay cho luồng thanh toán, hoặc ẩn lối vào `/dai-ly` khi chạy trong webview Zalo.

Thêm một trang web có thanh toán mà Mini App có màn trỏ tới thì thêm đường dẫn vào `BROWSER_ONLY_WEB_PATHS` ở cả script và bridge, đặt `browserOnly: true` cho màn đó và viết câu hướng dẫn riêng trong `web-portal-redirect.tsx` (câu hiện tại viết cho kênh đại lý).

## 3. Phát hành lên Zalo: script 1 lệnh, CHƯA chạy thật, cần người có tài khoản Zalo dev

```bash
bash scripts/ops/publish-zmp-release.sh                       # chỉ kiểm, không đẩy gì lên Zalo
bash scripts/ops/publish-zmp-release.sh --testing "<mô tả>"   # kiểm rồi `zmp deploy -t -e -p -m "<mô tả>"` từ thư mục dựng tạm của apps/miniapp/www (kênh test)
```

Script dừng ở bước đầu tiên lỗi:
0. Đặt thư mục bin của Node 22 cài tay (`~/.local/node/node-v22.23.3-darwin-arm64/bin`, nơi có `zmp-cli@4.0.7`; đổi bằng `NODE22_BIN`) lên đầu `PATH` nếu có. Shell không tương tác (`bash script`, ssh, cron, agent) không nạp `~/.zshrc`, trước tubu-w70-01 chỉ thấy Node 20 và không thấy `zmp`.
1. `GET https://api.tubutree.com/api/health` phải trả 200 và có `"db":"up"` + `"redis":"up"`.
2. Node >= 22.
3. Chỉ với `--testing`: có `zmp` CLI, có `ZMP_TOKEN` + `APP_ID` (môi trường, hoặc `apps/miniapp/.env` nơi `zmp login` ghi, đã nằm trong `.gitignore`), và token CÒN SỐNG: script hỏi `GET https://zmp-api.developers.zalo.me/app/get-info?appId=<APP_ID>` với `Authorization: Bearer <token>` (đúng lời gọi zmp-cli làm trước khi tải bản lên, chỉ đọc). Zalo trả `err: -2001` ("Permission denied") hoặc HTTP 401/403 thì in lệnh `zmp login` đầy đủ (đường dẫn tuyệt đối, kèm `PATH` Node 22) và thoát 3 TRƯỚC khi build; không gọi được zmp-api thì thoát 1. zmp-cli 4.0.7 không dùng `~/.zmp`, nên `~/.zmp` không còn được tính là đã đăng nhập.
4. Cả chuỗi ở mục 2 với `VITE_API_BASE_URL=https://api.tubutree.com/api`, bundle-budget strict. Không có `--testing` thì sau build vẫn kiểm zmp + token như bước 3 (thiếu hay hết hạn: thoát 3).
5. Chỉ cờ `--testing` mới gọi `zmp deploy`; không có cờ này script không bao giờ đẩy gì lên Zalo.

Script không in giá trị `ZMP_TOKEN` hay nội dung `apps/miniapp/.env`, token không nằm trong tham số dòng lệnh của tiến trình nào (curl đọc dòng `Authorization` từ stdin), và script không bao giờ nộp bản production. Test: `node --test scripts/ops/publish-zmp-release.test.mjs` (máy chủ zmp-api giả trên 127.0.0.1, không gọi Zalo).

Trạng thái kiểm 2026-11-30 (tubu-w70-01): token trong `apps/miniapp/.env` của checkout chính (ghi 27/11) bị zmp-api trả `-2001 Permission denied`, tức đã hết hạn. Trước lần `--testing` kế tiếp phải chạy `cd /Users/longla/coding/tubutree-mini-app/apps/miniapp && PATH="$HOME/.local/node/node-v22.23.3-darwin-arm64/bin:$PATH" zmp login`.

Trạng thái kiểm 2026-11-14 trên máy dev này: không cài `zmp` CLI (`command -v zmp` rỗng) và không có `~/.zmp`, nên CHƯA có bằng chứng `zmp deploy` chạy được; script mới được chạy thử với `curl`, `pnpm`, `zmp` giả ở 16 ca (chỉ kiểm, `--testing` đủ điều kiện, thiếu `zmp`, thiếu mô tả, tham số sai, health 500, health thiếu redis, test lỗi, `--help`, và 5 ca nhận diện đăng nhập: `.env` có token, `.env` token rỗng, `.env` token bị chú thích, không có `.env`, token trong môi trường) và phần build/bundle thật ở mục 2. Đưa bản lên Zalo là thao tác ra bên ngoài nên cần người phát hành quyết định.

Trạng thái kiểm 2026-11-15 (main `d2f244a73`, đã chạy thật): `zmp-cli` 4.0.7 đã cài vào prefix npm của người dùng (`npm i -g zmp-cli@4.0.7`, không cần sudo; `command -v zmp` ra `~/.local/node/node-v22.23.3-darwin-arm64/bin/zmp`). `bash scripts/ops/publish-zmp-release.sh --testing "W160-W165 smart nav, offers hub, 2 mini-games & home quiz"` qua cổng khoá RAM: API khoẻ (200, db up, redis up), typecheck xanh, vitest Mini 512 tệp / 10965 test xanh, `vite build` xanh, `bundle-budget` strict PASS (entry 429 KB raw / 140 KB gzip, tổng 241 tệp 2431 KB raw / 936 KB gzip). Bước cuối `zmp deploy -t -e -m ...` trả `Permission denied. Please login again (Tips: Run 'zmp login')`: `apps/miniapp/.env` có `ZMP_TOKEN` nhưng đã hết hạn hoặc bị thu hồi, nên CHƯA có bản nào lên kênh test. Gói build `apps/miniapp/www` giữ nguyên trên máy. Người có tài khoản Zalo dev chạy một lần `cd /Users/longla/coding/tubutree-mini-app/apps/miniapp && zmp login` (quét QR), rồi `bash scripts/ops/publish-zmp-release.sh --testing "W160-W165 smart nav, offers hub, 2 mini-games & home quiz"`.

Thứ tự bắt buộc (theo runbook deploy):
1. API đã chạy ổn 30 đến 60 phút (màn Sức khoẻ hệ thống không đỏ).
2. Chạy `bash scripts/ops/publish-zmp-release.sh --testing "<mô tả>"` (lần đầu trên máy: `zmp login` trước).
3. Quét QR kiểm trên Zalo thật, đủ các ca ở mục 4.
4. Gửi duyệt và phát hành production làm tay trên trang quản lý Mini App của Zalo. Không có lệnh `zmp` nào làm việc này. `zmp deploy -M production` (script `pnpm --filter @tubutree/miniapp deploy`) chỉ chọn mode môi trường khi build, không phải "nộp production".

Chưa kiểm: `zmp deploy -e` có tự build lại hay chỉ đẩy thư mục `www` đã có. Script luôn build lại trước cho chắc.

## 4. Kiểm bằng mắt trên Zalo thật (chưa làm, cần máy thật)

Chưa ai xem các màn này trên Zalo thật hay trên Safari; mọi kiểm tra mới ở mức test tự động và build:
1. Giỏ hàng: sản phẩm chỉ có một phân loại và tên trống: dòng không hiện `()`.
2. Giỏ hàng: sản phẩm có từ hai phân loại, một cái tên trống: chip hiện "Mặc định" (chỗ biết số phân loại anh em).
3. Chi tiết đơn và yêu cầu đổi/trả: dòng phân loại tên trống bị ẩn, không có dấu phẩy thừa.
4. Mua lại từ đơn cũ: món có tên phân loại trống vẫn vào giỏ đúng.
5. Địa chỉ nhận hàng: dán cả số điện thoại (có khoảng trắng hoặc `+84`) rồi rời ô: số được chuẩn hoá; bôi một phần ô rồi dán: chỉ thay đúng đoạn bôi.
6. Danh sách đơn: ô tìm chuẩn hoá chuỗi tìm (dán số điện thoại có khoảng trắng vẫn tìm ra).
7. Giờ vàng và danh sách đại lý: dòng phân loại tên trống không hiện ngoặc trống.
8. Chi tiết sản phẩm: nút Chia sẻ, dòng Điểm Xanh và ô Số lượng chạm được dễ (cao tối thiểu 44px); Đổi rác: ô Số lượng cũng vậy.
9. Chia sẻ sản phẩm và Cá nhân: lời chia sẻ nêu ưu đãi cho khách mới; khối "Mời bạn sống xanh" không hứa Điểm Xanh khi Admin tắt thưởng.
10. Trang chủ: dải Reel hiện tối đa 15 món khi nguồn có đủ.
11. Mọi màn có header: nội dung không bị viên thuốc Zalo che, chừa safe-area trên máy tai thỏ.

## 5. Việc còn treo

- Đã xong ở W131: `variation-label` của web và Mini App không còn là hai bản; `apps/miniapp/src/utils/variation-label.ts` chỉ còn re-export từ `@tubutree/app-core/variation-label`.
- Hai phân loại trở lên cùng tên trống đều hiện "Mặc định" và chưa phân biệt được. Cần đếm trên dữ liệu PROD xem có sản phẩm nào như vậy trước khi quyết định đánh số.
- Màn thương nhân (`merchant/product-form.tsx`, `merchant-returns.tsx`, `settlement-table.tsx`, `dealer/price-tab.tsx`): lần kiểm 2026-11-14 không còn thấy mẫu `({variationName})` trong `apps/miniapp/src` bằng `grep`, nhưng chưa xem từng màn; coi như chưa kiểm bằng mắt.
- Mô tả mẫu trong hướng dẫn của script (`W153-W157 sync cart, cancel refund, zero-price & variation labels`) lấy nguyên văn từ kế hoạch W162 và lệch với bảng ở mục 1; đổi cho đúng khi gõ lệnh `--testing` thật.
