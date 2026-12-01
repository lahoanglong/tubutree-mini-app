# Cẩm nang đợt 2 (video ngắn web + Mini App) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Giao diện: đọc `.claude/skills/tubu-ui/SKILL.md` + `DESIGN.md` trước task 5–7.

**Goal:** Kho video ngắn (từ tệp gốc Shorts) lưu ở Cloudflare R2 qua `video.tubutree.com`, gắn sản phẩm, phát trên web `/cam-nang/video` và Mini App `/clips` (lướt dọc, một nút "Thêm giỏ"), "Video mẹo" thay vòng câu chuyện Trang chủ khi đủ video, video cẩm nang trong thư viện PDP, đo lượt xem → đơn.

**Architecture:** Nhánh `feat/tubu-w76-02-video` xếp chồng trên `feat/tubu-w76-01-cam-nang`. Bảng `ShortVideo` + `ContentEvent`; API tải lên R2 bằng API S3 (`@aws-sdk/client-s3` + presigner); script `apps/api/scripts/import-shorts.ts` nén bằng ffmpeg rồi tải lên. Chưa có khoá R2 thật: mọi đường R2 tắt êm khi thiếu biến môi trường (admin tải lên trả 503 có lời báo), test dùng client S3 giả, kiểm tích hợp bằng MinIO Docker.

**Tech Stack:** NestJS + Prisma, `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (bản cố định ≥ 2 tuần tuổi), ffmpeg (máy chạy script), Next.js, Zalo Mini App, vitest/jest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-30-cam-nang-bai-viet-video-design.md` (6.1 `ShortVideo`, 6.2 Video, 6.3 video web, 6.4 `/clips` + lối vào, 6.5, 6.6, 6.7 đợt 2, 9.4).

## Global Constraints

- Biến môi trường mới (đều mặc định rỗng = tắt): `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `VIDEO_PUBLIC_BASE` (vd `https://video.tubutree.com`, không `/` cuối), `R2_ENDPOINT` (tuỳ chọn, chỉ để kiểm thử với MinIO). Thêm vào `env.validation.ts` + `.env.example` + spec env.
- Khoá tệp R2: `clips/<yyyy>/<mm>/<cuid>.mp4` và `.jpg`; `Cache-Control: public, max-age=31536000, immutable`.
- Nén: H.264 High, tối đa 720×1280 (giữ tỉ lệ), CRF 26, `-preset medium`, AAC 96k, `-movflags +faststart`; ảnh bìa JPG ở giây 1 (video < 1 giây: khung đầu), rộng 720.
- Giới hạn: video ≤ 90 giây, tệp nén ≤ 25 MB, tệp tải từ admin ≤ 100 MB.
- `ShortVideo.productIds` tối đa 3; `caption` ≤ 300 ký tự; `title` ≤ 120; chú thích/tiêu đề qua bộ lọc 2 mức của đợt 1 (`articleClaimLevels`): CHẶN không đăng, CẢNH BÁO phải xác nhận.
- Chỉ ADMIN đăng (`PUBLISHED`); STAFF `MARKETING` tải lên, sửa, gửi duyệt. Đăng theo lịch: `scheduledAt` ≤ now mới hiện công khai.
- Trang web riêng cho video chỉ khi `indexable` = (`title` ≥ 20 ký tự và `caption` ≥ 80 ký tự); trang không indexable vẫn mở được nhưng `noindex` và không vào sitemap.
- Mini App: chỉ `<video>`; không YouTube; host `video.tubutree.com` thêm vào danh sách được phép (việc của chủ trên Zalo, ghi trong báo cáo).
- Gán doanh thu: chạm nội dung cuối trong 7 ngày, đóng dấu lên `Order` lúc tạo đơn (`contentSourceType` `ARTICLE|VIDEO`, `contentSourceId`).
- Thư viện PDP: video Pancake trước, video cẩm nang sau (mới nhất trước), tổng ≤ `PDP_VIDEOS_MAX` (6), trùng URL bỏ bản sau.
- Không lưu video trên VPS. Không deploy, không merge main.

## Review Focus

1. Biến R2 trống ở PROD → admin, API công khai, web, Mini đều chạy bình thường (kho rỗng/503 có lời báo), không lỗi khởi động. Test Task 2 (`VideoStorage.isConfigured()` false → `presignUpload` 503) + test env.
2. Video `scheduledAt` ở tương lai hoặc `DRAFT` không lộ ra API công khai, sitemap, Trang chủ. Test Task 3.
3. Mini rời màn `/clips` hoặc ẩn app → video dừng, không phát tiếng nền. Test Task 6.
4. Đơn của khách vãng lai (không `userId`) vẫn được đóng dấu nguồn nội dung. Test Task 8.
5. Tệp gốc hỏng/không phải video trong thư mục nhập → script ghi lỗi dòng đó, chạy tiếp, in tóm tắt. Test Task 4.

---

### Task 1: Dữ liệu video + sự kiện + nguồn đơn

**Files:** Modify `apps/api/prisma/schema.prisma`; Create `apps/api/prisma/migrations/20261201020000_tubu_w76_02_short_videos/migration.sql`.

**Interfaces — Produces:**
- `enum ShortVideoStatus { DRAFT IN_REVIEW PUBLISHED ARCHIVED }`.
- `model ShortVideo { id cuid; storageKey String @unique; mp4Url String; posterUrl String; durationSec Int; width Int; height Int; bytes Int; title String @db.VarChar(120) @default(""); caption String @db.VarChar(300) @default(""); topicId String? (ArticleTopic, SetNull); articleId String? (Article, SetNull); productIds String[] @default([]); youtubeId String? @unique @db.VarChar(20); status ShortVideoStatus @default(DRAFT); scheduledAt DateTime?; publishedAt DateTime?; reviewedById String?; warnAck String[] @default([]); createdById String?; createdAt; updatedAt; @@index([status, scheduledAt]); @@map("short_videos") }`.
- `enum ContentEventKind { ARTICLE_VIEW VIDEO_VIEW_3S VIDEO_COMPLETE PRODUCT_TAP ADD_TO_CART }`, `enum ContentType { ARTICLE VIDEO }`, `model ContentEvent { id cuid; kind ContentEventKind; contentType ContentType; contentId String; productId String?; userId String?; sessionId String @db.VarChar(64); platform String @db.VarChar(10); createdAt; @@index([contentType, contentId, createdAt]); @@index([createdAt]); @@map("content_events") }`.
- `Order` thêm `contentSourceType ContentType?`, `contentSourceId String?` + index `[contentSourceType, contentSourceId]`.
- [ ] **Step 1–4:** như Task 1 đợt 1: sửa schema, migration viết tay, áp Postgres tạm `--rm --tmpfs`, `migrate diff` rỗng, `prisma generate`, typecheck API PASS. Bảng `orders` thêm cột nullable: chạy `node scripts/ci/wave-preflight/index.mjs --only heavy-migrations-runbook` và làm theo lời nó in.
- [ ] **Step 5:** Commit `feat(tubu-w76-02): short videos, content events and order content source`.

### Task 2: Nơi lưu R2 + tải lên từ admin

**Files:** Create `apps/api/src/modules/clips/video-storage.service.ts` (+ spec); Modify `apps/api/src/config/env.validation.ts`, `.env.example` (gốc và `apps/api` nếu có), `apps/api/package.json`.

**Interfaces — Produces:**
- `VideoStorage.isConfigured(): boolean`.
- `VideoStorage.presignUpload(key: string, contentType: 'video/mp4' | 'image/jpeg', bytes: number): Promise<{ url: string; headers: Record<string, string> }>` — PUT ký trước 15 phút; 503 `Chưa cấu hình kho video` khi tắt; 400 khi `bytes` vượt giới hạn.
- `VideoStorage.putObject(key: string, body: Buffer | NodeJS.ReadableStream, contentType: string): Promise<void>` và `publicUrl(key: string): string` = `${VIDEO_PUBLIC_BASE}/${key}`.
- `newClipKey(now: Date, id: string, ext: 'mp4' | 'jpg'): string`.
- Endpoint S3 R2: `R2_ENDPOINT` nếu có, ngược lại `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`, region `auto`.
- [ ] **Step 1:** Test thất bại: tắt → `presignUpload` ném `ServiceUnavailableException`; `newClipKey(new Date('2026-12-05T00:00:00Z'), 'abc', 'mp4')` = `clips/2026/12/abc.mp4`; `publicUrl('clips/a.mp4')` không có `//` ngoài `https://`; client S3 giả nhận `CacheControl` có `immutable` khi `putObject`.
- [ ] **Step 2:** FAIL → **Step 3:** cài đặt (thêm dep cố định bản) → **Step 4:** PASS + typecheck + `env-example.spec.ts` PASS.
- [ ] **Step 5:** Commit `feat(tubu-w76-02): R2 video storage with presigned uploads`.

### Task 3: API video — admin, công khai, đăng theo lịch

**Files:** Create `apps/api/src/modules/clips/clips.service.ts`, `clips.controller.ts` (công khai `/clips`), `clips-admin.controller.ts` (`/admin/clips`), `dto/clip.dto.ts`, `clips.module.ts` (+ specs); Modify `app.module.ts`, matrix spec.

**Interfaces — Produces:**
- Công khai: `GET /clips?cursor&limit(≤20)&topic&product=<slug>` → `{ items: ClipCard[], nextCursor: string | null }` (`PUBLISHED` và (`scheduledAt` null hoặc ≤ now), mới nhất trước theo `coalesce(scheduledAt, publishedAt)`); `GET /clips/home` → `ClipCard[]` (≤ 10); `GET /clips/public-ids` → `{ id, updatedAt }[]` chỉ `indexable`; `GET /clips/:id` → `ClipCard` hoặc 404. Khai `home`, `public-ids` TRƯỚC `:id`.
- `ClipCard = { id, mp4Url, posterUrl, durationSec, title, caption, indexable, publishedAt, products: { id, slug, name, price, salePrice, image }[] }` (chỉ sản phẩm công khai).
- Admin: `POST /admin/clips/presign` (`{ bytes, contentType }` → `{ key, upload, posterKey, posterUpload }`), `POST /admin/clips` (tạo từ key đã tải + metadata), `GET /admin/clips?status`, `PATCH /admin/clips/:id`, `POST /admin/clips/:id/submit`, `POST /admin/clips/:id/publish` (ADMIN, `{ warnAck, scheduledAt? }`), `POST /admin/clips/:id/unpublish` (ADMIN), `POST /admin/clips/bulk-schedule` (ADMIN, `{ ids, startDate: 'YYYY-MM-DD', perDay: 1|2|3 }` → rải `scheduledAt` theo ngày, giờ VN theo `perDay`: 1 → 19:00; 2 → 07:00, 19:00; 3 → 07:00, 12:00, 19:00; mỗi video phải qua luật đăng, video lỗi được trả về trong `failed`).
- Luật đăng: CHẶN trong `title`/`caption` → 400; CẢNH BÁO chưa ack → 400; cần ≥ 1 sản phẩm hoặc `articleId`.
- [ ] **Step 1:** Test thất bại: `scheduledAt` tương lai không có trong `listPublic`; `DRAFT` → `getPublic` 404; `bulk-schedule` 5 id, `perDay 2`, `startDate 2026-12-10` → `scheduledAt` lần lượt 10/12 07:00, 10/12 19:00, 11/12 07:00, 11/12 19:00, 12/12 07:00 (`+07:00`); caption có `chữa` → publish 400; matrix có dòng publish `ADMIN_ONLY`.
- [ ] **Step 2–4:** FAIL → cài đặt → PASS + typecheck.
- [ ] **Step 5:** Commit `feat(tubu-w76-02): clips API with scheduled publishing`.

### Task 4: Script nhập Shorts

**Files:** Create `apps/api/scripts/import-shorts.ts`, `apps/api/src/modules/clips/import/transcode.ts`, `import/match-products.ts` (+ specs); Modify `apps/api/package.json` (script `clips:import`).

**Interfaces — Produces:**
- CLI: `pnpm --filter @tubutree/api clips:import -- --dir <thư mục> [--titles <csv youtubeId,title>] [--dry-run] [--limit N]`. Mỗi tệp `.mp4/.mov/.webm`: ffprobe → bỏ nếu > 90 giây; ffmpeg nén theo Global Constraints vào thư mục tạm; tải mp4 + jpg lên R2; tạo `ShortVideo` `DRAFT` (gợi ý `productIds` từ `suggestProducts`). `youtubeId` lấy từ tên tệp nếu chứa chuỗi khớp `[A-Za-z0-9_-]{11}` có trong csv tiêu đề; trùng `youtubeId` hoặc trùng `bytes`+`durationSec`+tên tệp → bỏ qua. In tóm tắt `đã nhập / bỏ qua / lỗi` và ghi `import-shorts-<timestamp>.log` vào thư mục đầu vào.
- `transcodeArgs(input: string, outMp4: string): string[]` và `posterArgs(input: string, outJpg: string, atSec: number): string[]` (hàm thuần, có test).
- `suggestProducts(title: string, products: readonly { id: string; name: string; brand: string | null }[]): string[]` (≤ 3, so sau khi bỏ dấu: khớp thương hiệu + ≥ 1 từ có nghĩa của tên sản phẩm).
- [ ] **Step 1:** Test thất bại: `transcodeArgs` chứa `+faststart`, `-crf`, `26`, và bộ lọc `scale` giữ tỉ lệ; `suggestProducts('Pineboo tắm bé mùa lạnh', [{id:'p1',name:'Sữa tắm bé Pineboo',brand:'Pineboo'},{id:'p2',name:'Nước rửa chén',brand:'Fuwa3e'}])` → `['p1']`; tệp rác (ffprobe lỗi) → đếm vào `lỗi`, vòng lặp chạy tiếp.
- [ ] **Step 2–4:** FAIL → cài đặt → PASS. **Kiểm tích hợp**: MinIO `docker run --rm -d -p 59000:9000 -e MINIO_ROOT_USER=minio -e MINIO_ROOT_PASSWORD=minio12345 minio/minio server /data` + Postgres tạm; tạo 2 video mẫu `ffmpeg -f lavfi -i testsrc=duration=5:size=1080x1920:rate=30 -f lavfi -i sine=duration=5 …` + 1 tệp rác; chạy script với `R2_ENDPOINT` trỏ MinIO → 2 nhập, 1 lỗi; tải tệp về thấy `moov` đứng trước `mdat`. Dừng container.
- [ ] **Step 5:** Commit `feat(tubu-w76-02): import script for original Shorts files`.

### Task 5: app-core + web — trang video, admin video, thư viện PDP

**Files:** Create `packages/app-core/src/api/clips.ts`, `queries/clips.ts` (+ contract spec), `apps/web/src/app/cam-nang/video/page.tsx`, `apps/web/src/app/cam-nang/video/[id]/page.tsx`, `apps/web/src/components/clips/*`, tab "Video" trong admin `/admin/cam-nang`; Modify `packages/app-core/src/commerce/pdp-media.ts` (+ spec), web PDP, `sitemap.ts` + `sitemap-integrity.spec.ts`, `mock-api.ts`, `route-map.json` (`/clips`→`/cam-nang/video`, `/clips/:id`→`/cam-nang/video/:id`).

**Interfaces — Produces:** `fetchClips(http, { cursor?, limit?, topic?, product? })`, `fetchClip(http, id)`, `fetchHomeClips(http)` (anonymous) + query factories `clipsQuery`, `clipQuery`, `homeClipsQuery`; `pdpMedia(images, videos, opts)` nhận thêm `opts.clips?: readonly { mp4Url: string; posterUrl: string }[]` gộp theo Global Constraints (poster của clip là `posterUrl`). Trang `/cam-nang/video/[id]`: `VideoObject` JSON-LD (`name`, `description`, `thumbnailUrl`, `uploadDate`, `duration` ISO 8601, `contentUrl`), `robots: { index: false }` khi không indexable; video bấm mới tải. Admin: kéo thả nhiều tệp → `presign` → PUT trực tiếp → `POST /admin/clips`; danh sách lọc trạng thái; sửa chú thích/sản phẩm; báo chữ CHẶN/CẢNH BÁO; Đăng / Lên lịch hàng loạt (ADMIN).
- [ ] **Step 1:** Test thất bại: `pdpMedia(['a.jpg'], [5 mp4 Pancake], { clips: [2 clip, 1 trùng URL Pancake] })` → 1 ảnh + 6 video, 5 Pancake trước, bản trùng bỏ; trang video không indexable có `noindex`; sitemap có `/cam-nang/video/<id indexable>` và không có id còn lại; contract spec 3 hàm.
- [ ] **Step 2–4:** FAIL → cài đặt → PASS + typecheck web.
- [ ] **Step 5:** Commit `feat(tubu-w76-02): web video pages, admin uploads and PDP clip merge`.

### Task 6: Mini — màn lướt video `/clips`

**Files:** Create `apps/miniapp/src/pages/clips.tsx`, `apps/miniapp/src/components/clips/clip-player.tsx`, `clip-product-bar.tsx` (+ specs); Modify `app.tsx` (`/clips`, `/clips/:id`), `nav-config.ts` (ẩn thanh đáy trên `/clips`).

**Interfaces — Produces:** Màn toàn màn hình dọc, cuộn `scroll-snap-type: y mandatory`; mỗi ô `<video playsInline muted loop preload="metadata" poster>`; `IntersectionObserver` ≥ 0.7 → `play()`, rời → `pause()`; chỉ ô kế tiếp `preload="auto"`; nút loa bật/tắt tiếng chung; `visibilitychange` hidden → `pause` tất cả; `/clips/:id` bắt đầu từ video đó (`fetchClip`, rồi nối `fetchClips`, bỏ trùng id); đáy: chú thích 2 dòng (bấm mở rộng) + `ClipProductBar` một thẻ sản phẩm (ảnh, tên, giá) + một nút "Thêm giỏ" (dùng hàm thêm giỏ sẵn có của Mini), 2–3 sản phẩm thì vuốt ngang; nút chia sẻ `share-sheet.tsx`; nút lùi. Sự kiện gửi qua Task 8.
- [ ] **Step 1:** Test thất bại: `document.visibilityState='hidden'` + sự kiện → `pause` được gọi trên video đang phát; 1 sản phẩm → 1 nút "Thêm giỏ"; 0 sản phẩm → không có thanh sản phẩm.
- [ ] **Step 2–4:** FAIL → cài đặt → PASS; tsc miniapp; build + `mini-lazy-chunks.cjs` PASS; `check-platform-parity.mjs` PASS.
- [ ] **Step 5:** Commit `feat(tubu-w76-02): Mini App vertical clips feed with add-to-cart`.

### Task 7: Trang chủ Mini "Video mẹo" + video cẩm nang trong PDP Mini

**Files:** Create `apps/miniapp/src/components/home/home-clip-reel.tsx` (+ spec); Modify `apps/miniapp/src/pages/home.tsx` (khối `stories`: `homeClipsQuery` ≥ 3 → `HomeClipReel`, ngược lại `HomeStoryReel`; không thêm khối, vẫn tối đa 9), Mini PDP truyền `clips` (từ `clipsQuery({ product: slug, limit: 6 })`) vào `pdpMedia`; web Trang chủ cùng khối nếu có (theo `ds-map`).
- [ ] **Step 1:** Test thất bại: 2 clip → `HomeStoryReel`; 3 clip → "Video mẹo", bấm vòng thứ 2 điều hướng `/clips/<id thứ 2>`.
- [ ] **Step 2–4:** FAIL → cài đặt → PASS + tsc + lazy-chunks.
- [ ] **Step 5:** Commit `feat(tubu-w76-02): home tips reel and clip videos on Mini product page`.

### Task 8: Đo lường + đóng dấu nguồn đơn + màn Hiệu quả

**Files:** Create `packages/app-core/src/content/content-touch.ts` (+ spec), `apps/api/src/modules/clips/content-events.controller.ts` (`POST /content-events`, công khai, throttle 60/phút/IP), admin "Cẩm nang › Hiệu quả"; Modify luồng tạo đơn (DTO checkout thêm `contentSource?: { type: 'ARTICLE'|'VIDEO'; id: string; at: string }`; API chỉ nhận khi `at` trong 7 ngày và nội dung tồn tại, `PUBLISHED`; sai thì bỏ qua, không làm hỏng đơn), Mini + web checkout gửi trường này, màn bài viết đợt 1 + `/clips` ghi chạm.

**Interfaces — Produces:** `recordContentTouch(storage: { get(k: string): string | null; set(k: string, v: string): void }, touch: { type: 'ARTICLE' | 'VIDEO'; id: string }, now: Date): void`, `readContentTouch(storage, now: Date): { type; id; at: string } | null` (null khi > 7 ngày); `GET /admin/content-stats?from&to` (ADMIN + MARKETING) → mỗi nội dung: lượt xem, xem hết, bấm sản phẩm, thêm giỏ, số đơn, doanh thu (từ `Order.contentSource*`, đơn không huỷ).
- [ ] **Step 1:** Test thất bại: chạm 8 ngày trước → `readContentTouch` null; tạo đơn khách vãng lai kèm `contentSource` hợp lệ → `order.create` có `contentSourceType:'VIDEO'`; `at` 8 ngày → đơn vẫn tạo, không có nguồn; `content-stats` cộng đúng 2 đơn cho 1 video.
- [ ] **Step 2–4:** FAIL → cài đặt → PASS + typecheck api/web/miniapp.
- [ ] **Step 5:** Commit `feat(tubu-w76-02): content events, order content source and performance view`.

### Task 9: Cổng kiểm + e2e + đẩy nhánh

- [ ] **Step 1:** `apps/e2e/tests/cam-nang-video.spec.ts` (web: lưới → trang video → thẻ sản phẩm) và `cam-nang-video.miniapp.spec.ts` (Mini: Trang chủ đủ 3 clip → "Video mẹo" → `/clips` → "Thêm giỏ" tăng số giỏ) → PASS.
- [ ] **Step 2:** Đủ cổng như Task 9 đợt 1 (parity, shop-copy, terminology, tests api/app-core/web/miniapp, tsc trực tiếp 4 gói, wave-preflight).
- [ ] **Step 3:** Commit; một lượt review Opus (`reviewer`), sửa lỗi thật, chạy lại cổng, commit.
- [ ] **Step 4:** `git push -u origin feat/tubu-w76-02-video`. KHÔNG merge, KHÔNG deploy.
