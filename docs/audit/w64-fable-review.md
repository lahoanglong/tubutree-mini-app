# W64 — Rà sâu điều hướng, UI/UX và bundle (Mini App + Web)

Mốc mã: `origin/main` = `407a0ebb2` (PROD sau w52-02). Ngày rà: 29/11/2026. Nhánh: `feat/tubu-w64-01`. Wave này chỉ đọc và đo, không sửa mã: w63-02 khoá toàn bộ `apps/web/src/{app,components}` và `apps/miniapp/src/{pages,components}`, w63-01 khoá 7 tệp điều hướng.

## 1. Cách đo và giới hạn

| Việc | Cách làm | Kết quả |
| --- | --- | --- |
| Đọc mã điều hướng | 7 tệp nav của hai nền tảng, `layout-shell.tsx`, mọi `router.push`/`navigate(` phía khách | xong |
| Quét Playwright Mini App | 64 biến thể route khách (57 route + 7 bản Noel) ở 375×812, thêm đo tràn ngang ở 360 và 320; Vite dev + API giả (`mock-api.ts`, `tour-world.ts`), chạy qua `/tmp/run-locked-gate.sh` | 64/64 route có số liệu |
| Thử vòng lịch sử Mini App | 4 kịch bản, đọc `history.state.idx` sau từng bước | xong |
| Bundle Mini App | `pnpm --filter @tubutree/miniapp build` rồi `scripts/ci/bundle-budget.cjs`, `scripts/ci/mini-lazy-chunks.cjs` | xong |
| Ảnh 375px | 64 ảnh đỉnh trang + 64 ảnh sau khi cuộn 420px | xem 15 ảnh chính |

**Chưa kiểm:**

- Web chưa chạy trên trình duyệt trong wave này. Mọi phát hiện phía web là đọc mã (có `file:line`), trừ hai ảnh web 375px của w62-01.
- Khổ 1280px chưa dựng, chưa chụp.
- Chưa đọc PROD, chưa thử trên máy thật, chưa đo CWV/LCP trực tiếp.
- Bài quét che khuất đo tại hai vị trí cuộn (0 và 420px). Nó không phân biệt "bị che tạm lúc cuộn ngang qua" với "không bao giờ bấm được"; mục 3.2 ghi rõ cách đọc.
- Bài quét dùng dữ liệu giả: ảnh sản phẩm, tên bài viết, cờ tính năng mặc định của fixture không phải của PROD.
- 8 ca Playwright báo đỏ ở bước dọn vì lời gọi API chưa mock; số liệu của các ca đó vẫn được ghi trước khi đỏ. Bài quét là công cụ đo tạm, không phải spec đạt/không đạt, và không được commit.

Bằng chứng (JSON từng route, 4 nhật ký lịch sử, ảnh, spec quét): `/tmp/waves/tubu/tubu-w64-01-evidence/`.

## 2. Điều hướng

### 2.1 Điều đang đúng (đừng sửa lại)

- Bấm 4 tab gốc liên tiếp từ Trang chủ: `idx` giữ 0 suốt (`_nav-root-tabs.txt`). Mini `bottom-nav.tsx:46` và web `bottom-nav.tsx:73` đều thay mục hiện tại.
- Bấm lại tab đang mở cuộn về đầu, có tôn trọng giảm chuyển động (Mini `bottom-nav.tsx:17-22`, web `bottom-nav.tsx:17-20`).
- Đổi tab trong trang và bộ lọc đã dùng replace: web `segmented-tabs.tsx:84`, `use-browse-state.ts:63-64`, `best-sellers-view.tsx:110`, `uu-dai/page.tsx:84`, `cong-dong/feed-view.tsx:97`; Mini `use-search-state.ts:54`, `offers.tsx:99`, `best-sellers.tsx:68`. Lối duy nhất đẩy lịch sử ở Danh mục là mở mới từ hub (`browse-view.tsx:278-281`), có chủ đích.
- Giỏ → Thanh toán → "Về giỏ" lùi thật: web `pushOrBack` (`nav-depth.ts:45-48`), Mini `smartNavigate` (`smart-nav.ts:76-79`).

### 2.2 P0-1 — Vòng Vườn Xanh ↔ ván game

Nút "Xong" của màn kết quả và nút "Về Vườn Xanh" đẩy thêm một bản Vườn Xanh lên trên ván:

- Web: `apps/web/src/components/game/mini/mini-round-shell.tsx:391` — `const back = () => router.push(GAME_PATH);` (dùng ở dòng 415, 465, 482).
- Mini: `apps/miniapp/src/components/game/mini/mini-round-shell.tsx:142` — `const back = () => navigate(GAME_PATH);`.

Lịch sử thành `Vườn → Ván → Vườn`. Ở Vườn Xanh nút lùi nổi vẫn hiện (trang khám phá), bấm nó thì về lại ván vừa chơi xong, bấm tiếp mới về Vườn. Đây đúng là kiểu `A → B → A → B` PO báo. Phần này đọc từ mã, chưa chạy lại trên trình duyệt.

Cách sửa: web dùng `pushOrBack(router, GAME_PATH)`; Mini dùng `useSmartNavigate()` như `pages/game-play.tsx:24` đã làm. Cả hai tệp nằm trong khoá của w63-02.

### 2.3 P0-2 — Tab gốc nằm trên một mục lịch sử cũ: Back không làm gì

Đo trên Mini App, 3/3 kịch bản:

```
start 0 /offers
pushed 1 /game nav=1 back=1
tab Ưu đãi -> 1 /offers
hardware back -> 0 /offers
```

Hai kịch bản còn lại (`/` qua `/game`, `/profile` qua `/feed`) cho cùng kết quả. Bước "pushed" do bài quét gọi thẳng History API thay cho một lần `navigate('/game')`, không phải bấm trên giao diện.

Nguyên nhân: thanh đáy chỉ thay mục trên cùng. Khi khách đang ở độ sâu 1 trở lên mà thanh đáy vẫn hiện, bấm tab gốc để lại mục cũ bên dưới. Kết quả là một lần Back không đổi màn (trùng trang), hoặc Back từ một tab gốc rơi vào trang con cũ. Các lối dẫn tới trạng thái đó:

- Trang khám phá hiện cả thanh đáy lẫn nút lùi: `NAV_DISCOVERY_PATHS` ở `packages/app-core/src/home-layout.ts:365-368` (`/feed`, `/recycle`, `/game`; web `/cong-dong`, `/doi-rac`, `/vuon-xanh`).
- `/points/scan` mở bằng push từ trang sản phẩm (`nav-config.ts:42-45`, `points-earn-sheet.tsx:47`).
- Mọi lối đẩy một tab gốc từ trang con, xem 2.4.

Web có cùng cấu trúc (`bottom-nav.tsx:73` `replace`, `showsWebBottomNav` ở `web-nav.ts:31-32`) nhưng chưa chạy thử.

Cách sửa đề xuất cho w63-01: bấm tab gốc là **đặt lại ngăn xếp**, không chỉ thay mục trên cùng. Cả hai nền tảng đã có bộ đếm độ sâu (`historyDepth()` ở `nav-depth.ts:16-19`, `historyIdx()` ở `smart-nav.ts:21-25`):

1. Độ sâu 0: `replace(tab)` như hiện nay.
2. Độ sâu `n > 0`: `history.go(-n)`, chờ `popstate`, rồi `replace(tab)`.

Sau đó tab gốc luôn ở độ sâu 0, Back từ tab gốc luôn rời app (Mini) hoặc rời site (web), không còn mục trùng. Cần PO chốt: cách này bỏ luôn đường lùi về trang con trước đó, đúng nghĩa "2 lớp" trong đề bài w63-01.

### 2.4 P0-3 — Các lối đẩy tab gốc không qua luật thay mục

Mini App gọi `navigate()` trần tới tab gốc, bỏ qua `smartNavigate`:

- `apps/miniapp/src/pages/home.tsx:186`
- `apps/miniapp/src/components/home/suggest-feed.tsx:105`
- `apps/miniapp/src/components/home/home-header.tsx:76` (`/browse?focus=search`)
- `apps/miniapp/src/components/home/new-customer-gift.tsx:186`
- `apps/miniapp/src/components/game/home-quiz-sheet.tsx:118`
- `apps/miniapp/src/pages/game.tsx:229`, `:325`, `:330`, `:342`

Web đẩy tab gốc từ một tab gốc hoặc trang khám phá:

- `apps/web/src/app/quet-ma/claim-form.tsx:110` (`/quet-ma` → `/`)
- `apps/web/src/components/home/home-view-client.tsx:190`, `:192`
- `apps/web/src/components/home/suggest-feed.tsx:139`
- `apps/web/src/components/game/home-quiz-sheet.tsx:171`
- `apps/web/src/lib/use-coupon-use.ts:100` (`/uu-dai` → `/san-pham`)
- `apps/web/src/components/coupon-claim-gate-ui.tsx:122`
- `apps/web/src/app/vuon-xanh/garden-page.tsx:399`
- `apps/web/src/components/home/shortcut-grid.tsx:53`, `earn-sheet.tsx:33` (đích lấy từ dữ liệu, có thể là tab gốc)

Chỉ `apps/web/src/app/uu-dai/page.tsx:75-78` tự kiểm `isWebRootPath` trước khi đi. Đề xuất: web thêm một hàm `go(router, to)` dùng chung làm đúng việc đó, Mini chuyển các lời gọi trên sang `useSmartNavigate()`. Lối mở Danh mục kèm bộ lọc từ Trang chủ (chạm ô danh mục) nên giữ push để Back về Trang chủ; với luật 2.3 thì giữ push không còn gây mục trùng.

### 2.5 P1 — Thanh sau nút lùi

- Web `apps/web/src/components/mini/back-button.tsx:66-84`, Mini `apps/miniapp/src/components/back-button.tsx:18-32`: cuộn quá 8px thì một dải đặc cao 56px, rộng hết màn, `pointer-events: auto` hiện ra, bên trong chỉ có nút lùi tròn.
- Bài quét ghi 13 nút nằm dưới dải này sau khi cuộn 420px, trên 7 route: `/about` (3 chip), `/best-sellers` (2 tim), `/brand-story`, `/checkout`, `/flash-sale` (2), `/group-buy`, `/product/:slug` (3: xuất xứ, yêu thích, chia sẻ). Đây là che tạm khi nội dung cuộn ngang qua, không phải nút chết: kéo trang là bấm được. Bài quét không thấy nút nào bị chính nút lùi tròn che ở đỉnh trang.
- Vấn đề thật là dải 56px trống: trang sản phẩm mất tên, giá, giỏ, chia sẻ khi cuộn (ảnh `product_slug.375.scrolled.png`). Đề xuất: dải mang tên trang rút gọn và nút giỏ ở trang sản phẩm.
- z-index viết tay, lệch token: web 39/40 (bằng `z-40` của thanh đáy `bottom-nav.tsx:52` và `site-header.tsx:29`), Mini 199/201; token `--z-back: 110`, `--z-nav: 100` ở `packages/design-tokens/src/tokens.css:274-275` không được dùng.
- Trang khám phá hiện đồng thời nút lùi nổi và thanh đáy (`feed#noel.375.png`, `game#noel.375.png`). Mở thẳng thì nút lùi về Trang chủ, trùng việc với tab Trang chủ. PO chốt: ẩn nút lùi ở trang khám phá khi độ sâu 0.

### 2.6 P1 — Tab trong trang mất khi lùi về

Tab giữ bằng state cục bộ, trang bị dựng lại khi quay về nên rơi về tab đầu:

- Mini: `pages/orders.tsx:55`, `pages/affiliate.tsx:357`, `pages/rewards.tsx:329` và `:458`, `pages/brand-view.tsx:64`, `pages/storefront-view.tsx:86`.
- Web: `components/rewards/rewards-view.tsx:371` và `:482`, `components/shop-page/storefront-body.tsx:52`, `brand-body.tsx:57`, `app/tai-khoan/orders-section.tsx:63`.

Lệch nền tảng: web Đơn hàng giữ tab qua `useTabParam` (`tai-khoan/don-hang/page.tsx:50`), Mini Đơn hàng thì không. Khách đang ở "Đang giao", mở một đơn, lùi về thì thấy "Tất cả". Chưa chạy lại trên trình duyệt; suy từ mã. Cách sửa: ghi tab vào `?tab=` bằng replace như web.

### 2.7 P1 — Màn cụt

- Sổ tay Xanh khi tắt: chỉ một dòng chữ, không nút nào ngoài nút lùi (`game_album.375.png`). Mini `components/game-album/album-screen.tsx:172`, web `components/game-album/album-screen.tsx:130` (`EmptyState` không `ctaLabel`).
- Game tạm nghỉ: chữ thường canh trái sát mép và một nút, không dùng `EmptyState` như các màn khác (`game_play_game.375.png`); nút đó đi qua lối đẩy ở 2.2.
- Tab giữa "Quét mã" khi cờ tắt: nút to nhất của thanh đáy dẫn tới "Chưa mở" (`points_scan.375.png`). Đây là mặc định của fixture; cờ PROD chưa đọc trong wave này.

## 3. UI/UX theo màn (Mini App 375px; web mobile dùng chung giao diện)

### 3.1 Số liệu quét

- Tràn ngang ở 360px và 320px: 0 trên 64 biến thể route (đo trong ba chiều cao màn đầu).
- Vùng chạm dưới 44px: 1 trên 64. Công tắc ở Thanh toán `input.tubu-switch` 40×24 (`apps/miniapp/src/css/tokens.css:1417`).
- Route chuyển hướng: `/cashback` → `/profile` (`app.tsx:278`, cờ `CASHBACK_ENABLED` tắt), `/rewards` → `/offers?tab=rewards`, `/vouchers` → `/offers?tab=deals&codes=all`, `/refill` → `/recycle`, `/feed/leaderboard` → `/feed`, `/recycle/points` → `/recycle/new`.

### 3.2 Cách đọc danh sách "bị che"

Bài quét ghi 46 dòng trên 17 biến thể route. Phần lớn là nội dung nằm dưới thanh đáy, thanh mua dính hoặc dải nút lùi ở đúng vị trí cuộn được đo. Không dòng nào được chứng minh là không bấm được sau khi cuộn. Không có dòng nào do nút tuyết ❄️ hay nút lùi tròn gây ra. w63-01 nên viết phép kiểm chặt hơn: cuộn từng nút về giữa màn rồi mới `elementFromPoint`.

### 3.3 P1

1. **Nút ❄️ nổi và bông tuyết đè nội dung.** `packages/design-tokens/src/seasonal-christmas.css:235-251`: nút 44px `position: fixed` góc phải dưới, hiện ở 10 nhóm route Mini và 12 nhóm route web (`packages/app-core/src/seasonal/seasonal-theme.ts:23-29`). Ảnh: đè cuối thanh tiến độ thẻ Nhiệm vụ (`game#noel.375.png`), đè dòng Kho quà (`recycle#noel`, ảnh w62-01). Bông tuyết bay qua chữ nút "Rung cây nhận quà" và ô ngày 18 (`#noel.375.png`), qua "tối đa" của phiếu mã (`offers#noel.375.png`). Trái luật "cấm pill nổi đè list" của dự án. Đề xuất: chuyển công tắc tuyết vào đầu trang hoặc Cài đặt, và giới hạn tuyết ở vùng không có chữ hay nút.
2. **Vườn Xanh có hai nút chính ngang hàng.** "Tưới cây" (dải lam–lục) và "Điểm danh" (dải cam–nâu) cùng cỡ, cùng độ đậm, màu ngoài bảng lục chủ đạo (`game#noel.375.png`). Chọn một nút chính; nút kia thành nút phụ.
3. **Câu của Giờ vàng hiện ở trang sản phẩm thường.** "Giỏ đã có 2: Mua ngay thanh toán cả 3 sản phẩm." (`packages/app-core/src/shop-copy-boot.ts:34`, khoá `flash.sheetBuyMerge`; chỗ dùng `apps/miniapp/src/pages/product-detail.tsx:1046`, `apps/web/src/components/add-to-cart.tsx:545`). Khách đọc không hiểu ai tính gì. Gợi ý: "Mua ngay sẽ thanh toán cả 2 sản phẩm đang trong giỏ."
4. **Tim và chia sẻ ở trang sản phẩm lơ lửng** giữa dòng thương hiệu và dòng xuất xứ, không cùng hàng với dòng nào (`product_slug.375.png`).
5. **Chân trang web điện thoại dài** dưới trang game: 7 liên kết mỗi dòng cao khoảng 60px (ảnh w62-01 `web375-vuon-xanh.full.png`).

### 3.4 P2

- Giỏ: nhãn "Tạm tính" dính sát số tiền, không có khe (`cart.375.png`).
- Cùng một mã: Giỏ ghi "giảm đến 19k", Thanh toán ghi "giảm đến 19.000đ"; ở Thanh toán số tiền rớt xuống dòng riêng (`checkout.375.png`).
- Gạch ngang dài trong chữ giao diện: "Số dư chưa đủ — cần thêm 228.000đ" (Thanh toán).
- Tiêu đề khối lẫn hai kiểu chữ: "Đơn của tôi" dùng Fraunces, "Danh mục", "Nhận mã", "Bán chạy nhất" dùng Inter (`tokens.css:316-317`).
- Tiêu đề "Cộng đồng Vườn Tubu" xuống hai dòng ở 375px, nút tìm lệch giữa hai dòng (`apps/miniapp/src/i18n/vi-community.ts:4`).
- Huy hiệu số đơn ở tab Cá nhân che gần hết biểu tượng người (mọi ảnh có thanh đáy).
- Trang chủ: "Xem tất cả" của "Bán chạy nhất" nằm giữa tiêu đề và dòng phụ, không cùng đường chân chữ nào.
- Lịch quà 12 ngày: ô thứ 7 bị cắt ngang, không có dải mờ báo còn cuộn được (`#noel.375.png`).
- Thẻ sản phẩm ở kệ có hai nút tròn nổi trên ảnh (tim và ＋).

## 4. Bundle và tốc độ

Đo trên bản dựng của `407a0ebb2`:

| Chỉ số | Số đo | Ngưỡng | Còn lại |
| --- | --- | --- | --- |
| Entry `index.*.module.js` | 299.551 B | 319.488 B (312 KiB) | 19.937 B |
| Tổng `www` | 2.284.418 B | 2.263.040 B (2210 KiB, mặc định) | **vượt 21.378 B** |
| Tổng `www` so với mức nới 2232 KiB của w52-02 | 2.284.418 B | 2.285.568 B | 1.150 B |
| Chunk `mini-*` (13 tệp) | 48.527 B | 50.000 B | 1.473 B |

- `mini-lazy-chunks.cjs`: đạt, 13 chunk lười đều riêng; `christmas-home` 7.156 B, `christmas-garden` 7.863 B, `snowfall` 4.750 B, `shop-copy` 47.005 B đều ngoài đường nạp đầu.
- **P0-4:** tổng `www` đã vượt trần mặc định và chỉ còn 1.150 B dưới mức nới tạm. w63-01 và w63-02 gần như không còn chỗ thêm byte vào Mini App; game mini còn 1.473 B. Mọi thay đổi phải bù bằng cắt bớt, hoặc PO chốt trần mới trước khi làm.
- Chunk lớn ngoài entry: `product-detail` 100 KiB, `game` 81 KiB, `affiliate` 56 KiB, `order-detail` 55 KiB, `checkout` 55 KiB.
- Web: trần JS tải đầu (gzip) trong `scripts/ci/web-budget.json` là 365.699 B cho `/`, 395.605 B cho `/san-pham/[slug]`, 293.221 B cho `/san-pham`. Mức này nặng với máy Android tầm trung. Wave này không dựng web và không đo LCP/INP.

## 5. Danh sách việc cho w63-01 và w63-02

### P0

| # | Việc | Tệp | Wave |
| --- | --- | --- | --- |
| P0-1 | Nút "Xong"/"Về Vườn Xanh" lùi thật thay vì đẩy | web `components/game/mini/mini-round-shell.tsx:391`, Mini `components/game/mini/mini-round-shell.tsx:142` | w63-02 (tệp trong khoá của nó) |
| P0-2 | Bấm tab gốc đặt lại ngăn xếp: `go(-độ sâu)` rồi `replace` | web `bottom-nav.tsx`, `nav-depth.ts`; Mini `bottom-nav.tsx`, `smart-nav.ts` | w63-01 |
| P0-3 | Các lối đẩy tab gốc ở 2.4 đi qua một hàm chung | 9 chỗ Mini, 10 chỗ web | w63-01 viết hàm, w63-02 đổi chỗ gọi |
| P0-4 | Chốt trần tổng `www` trước khi thêm mã vào Mini | `scripts/ci/bundle-budget.cjs` | PO, rồi cả hai wave |

Spec cần có cho P0-2 (`navigation-deadtap`): từ mỗi tab gốc, vào một trang khám phá, bấm lại tab gốc, rồi kiểm độ sâu bằng 0 và một lần Back không dừng ở cùng đường dẫn.

### P1

| # | Việc | Tệp |
| --- | --- | --- |
| P1-1 | Dải nút lùi mang tên trang và giỏ ở trang sản phẩm; z-index dùng token | hai tệp `back-button.tsx`, `tokens.css:272-280` |
| P1-2 | Ẩn nút lùi ở trang khám phá khi độ sâu 0 (PO chốt) | hai tệp `back-button.tsx` |
| P1-3 | Tab trong trang ghi vào `?tab=` bằng replace | 6 chỗ Mini, 5 chỗ web ở 2.6 |
| P1-4 | Màn cụt có nút về Vườn Xanh; game tạm nghỉ dùng `EmptyState` | hai tệp `album-screen.tsx`, hai tệp `mini-round-shell.tsx` |
| P1-5 | Bỏ nút ❄️ nổi, giới hạn vùng tuyết | `seasonal-christmas.css:235-251`, hai tệp `snowfall.tsx` |
| P1-6 | Vườn Xanh còn một nút chính | `pages/game.tsx`, `vuon-xanh/garden-page.tsx` |
| P1-7 | Viết lại câu `flash.sheetBuyMerge` | `shop-copy-boot.ts:34` |
| P1-8 | Xếp lại tim và chia sẻ ở trang sản phẩm | `pages/product-detail.tsx`, web `san-pham/[slug]` |
| P1-9 | Rút chân trang web điện thoại ở trang có thanh đáy | chân trang web |

### P2

Chín mục ở 3.4, cộng công tắc 40×24 ở Thanh toán (`tokens.css:1417`).

## 6. Việc cần PO quyết

1. Luật 2.3 bỏ đường lùi về trang con sau khi bấm tab gốc. Đồng ý không?
2. Trang khám phá: giữ cả nút lùi và thanh đáy, hay ẩn nút lùi khi mở thẳng?
3. Trần tổng `www` của Mini App: giữ 2210 KiB và cắt bớt, hay nâng chính thức?
4. Tuyết Noel: bỏ nút ❄️ nổi, đưa công tắc vào đâu?
