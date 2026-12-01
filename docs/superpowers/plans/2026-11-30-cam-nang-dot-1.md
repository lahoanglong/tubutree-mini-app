# Cẩm nang đợt 1 (bài viết web + Mini App) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Giao diện: đọc `.claude/skills/tubu-ui/SKILL.md` + `DESIGN.md` trước task 6–8.

**Goal:** Mở rộng phần "Cẩm nang" web đã có (bảng `Article`, `/cam-nang`, `/admin/cam-nang`) thành kho bài sức khoẻ dùng chung web + Mini App: chủ đề, FAQ, nguồn, bộ lọc chữ 2 mức, AI soạn nháp, màn Mini đọc bài, khối "Cẩm nang liên quan" ở trang sản phẩm hai app.

**Architecture:** Nền là nhánh `claude/tubu-cam-nang-7fccdc` (phiên "cam-nang-web"): bảng `Article` (HTML đã làm sạch qua `sanitizeArticleHtml`), API `/articles` công khai + `/admin/articles` ADMIN, web `/cam-nang` + `/cam-nang/[slug]`, footer, sitemap. Đợt này thêm cột/bảng bằng migration mới, chuyển kiểu + hàm gọi API sang `packages/app-core/src/api/articles.ts` để Mini dùng chung, thêm màn Mini và khối PDP.

**Tech Stack:** NestJS + Prisma (Postgres), Next.js app router (ISR), Zalo Mini App (React + zmp-ui + TanStack Query), vitest/jest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-30-cam-nang-bai-viet-video-design.md` (mục 4, 6.1–6.4, 6.6 phần bài, 6.7 đợt 1, 9).

**Lệch so với spec (do phần nền đã có, đã chọn khi lập kế hoạch):**
- Thân bài giữ HTML đã làm sạch (`bodyHtml` + `parseArticleHtml`/`ArticleNode` của nền) thay cho "khối JSON" ở spec 6.1: nền đã hỗ trợ h2/h3/img/a/figure/table, đúng lý do spec chọn khối JSON. Thẻ sản phẩm giữa bài: đoạn `<p>{{product:<slug>}}</p>` (dựng thành thẻ sản phẩm ở cả hai app).
- Tên bảng chủ đề `ArticleTopic` (spec ghi `GuideTopic`), route API dưới `/articles`.
- Route Mini theo spec: `/guides`, `/guides/topic/:slug`, `/guides/:slug`.

## Global Constraints

- Chỉ ADMIN được chuyển bài sang `PUBLISHED`. STAFF quyền `MARKETING` soạn, lưu `DRAFT`, chuyển `IN_REVIEW`.
- Người duyệt = tài khoản ADMIN bấm Đăng (`reviewedById`, `reviewedAt`). Tên hiện trên bài: `bylineName` mặc định `Biên tập Tubu Tree`; `expertName?`, `expertTitle?` tuỳ chọn.
- Bộ lọc chữ bài viết 2 mức (spec mục 9.1). CHẶN không đăng được; CẢNH BÁO phải có trong `warnAck` mới đăng. Không quét dòng lưu ý cuối bài và nguồn tham khảo. Bộ lọc sản phẩm `copy-claims-guard.ts` giữ nguyên.
- Dòng lưu ý cuối mọi bài (máy hiện, không nằm trong `bodyHtml`): `Bài viết chỉ để tham khảo, không thay lời khuyên của bác sĩ.`
- Trước khi đăng bắt buộc: `coverImage`, `description`, ≥ 1 sản phẩm, `topicId`.
- `productIds` tối đa 4 (`ARTICLE_PRODUCTS_MAX` nền); FAQ 0–8 cặp, mỗi câu hỏi ≤ 200, trả lời ≤ 1000 ký tự; nguồn 0–10, nhãn ≤ 120, URL chỉ http(s).
- Mini App: không link ra ngoài (link ngoài hiện chữ thường), không iframe; màn mới lazy chunk; không kéo `shop-copy` đầy đủ vào entry.
- Chữ gian hàng thêm ở `packages/app-core/src/shop-copy.ts` + ngân sách ở `shop-copy-budget.ts`.
- Mọi route mới: một dòng `route-map.json` (Mini ↔ web). Mọi `/admin` route mới: một dòng `staff-permissions.matrix.spec.ts`. Mọi GET mới phía client: mặc định trong `apps/e2e/tests/support/mock-api.ts`.
- Comment chỉ giải thích "vì sao"; không comment kể việc vừa sửa. Commit message tiếng Anh dạng `feat(tubu-w76-01): …`, kết thúc `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Bài đăng có chữ "chữa"/"điều trị" nằm trong FAQ hoặc chú thích ảnh (không chỉ thân bài) → phải bị chặn. Test: `articleClaimReport` quét FAQ + `figcaption` + `coverAlt` (Task 2).
2. Sản phẩm gắn bài bị ẩn/ngừng bán → khối PDP và thẻ giữa bài không hiện sản phẩm đó, không lỗi trang. Test ở Task 3 (`relatedForProduct` trả `[]` khi sản phẩm không công khai) và Task 6 (thẻ `{{product:x}}` không tìm thấy thì bỏ đoạn).
3. Link ngoài / `javascript:` trong bài trên Mini → không bấm được, không mở WebView. Test Task 7 (`MiniArticleBody` dựng `a` có `href` ngoài thành `span`).
4. Bài bị gỡ về `DRAFT` sau khi đã đăng → web trả 404, sitemap bỏ, Mini hiện "không tìm thấy". Test Task 3 (`getPublished` 404 với DRAFT/IN_REVIEW) + Task 6 sitemap-integrity.
5. STAFF gửi đăng bài qua API → 403, không đổi trạng thái. Test Task 3.

---

### Task 0: Dựng nhánh trên nền phiên cam-nang-web

**Files:** không sửa code.

- [ ] **Step 1:** Khi `claude/tubu-cam-nang-7fccdc` đã có commit chứa phần nền (Article, articles module, `/cam-nang`, `article-html.ts`), tạo lại nhánh `feat/tubu-w76-01-cam-nang` từ commit đó và cherry-pick commit tài liệu `de7922b84` + commit kế hoạch này.
- [ ] **Step 2:** `cd apps/api && pnpm prisma generate` rồi `pnpm --filter @tubutree/shared-types build`.
- [ ] **Step 3:** Chạy `pnpm --filter @tubutree/api test -- modules/articles` → PASS (phần nền xanh trước khi sửa).

### Task 1: Dữ liệu — chủ đề, FAQ, nguồn, duyệt

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (enum `ArticleStatus`, model `Article`; thêm `ArticleTopic`)
- Create: `apps/api/prisma/migrations/20261201010000_tubu_w76_01_article_topics/migration.sql`

**Interfaces:**
- Produces: `ArticleStatus = DRAFT | IN_REVIEW | PUBLISHED`; model `ArticleTopic { id, slug @unique VarChar(80), name VarChar(80), intro VarChar(600), coverImage String?, sortOrder Int @default(0), isActive Boolean @default(true), createdAt, updatedAt; @@map("article_topics") }`; `Article` thêm `topicId String?` (relation `ArticleTopic`, onDelete SetNull, index), `focusKeyword String? VarChar(120)`, `faq Json @default("[]")`, `sources Json @default("[]")`, `bylineName String @default("Biên tập Tubu Tree") VarChar(80)`, `expertName String? VarChar(80)`, `expertTitle String? VarChar(120)`, `reviewedById String?`, `reviewedAt DateTime?`, `warnAck String[] @default([])`.

- [ ] **Step 1:** Sửa schema như trên. Migration viết tay: `ALTER TYPE "ArticleStatus" ADD VALUE 'IN_REVIEW' BEFORE 'PUBLISHED';`, `CREATE TABLE "article_topics"`, `ALTER TABLE "articles" ADD COLUMN …`, FK + index, rồi `INSERT` 9 chủ đề (slug/name theo spec mục 4): `an-sach-rau-cu` Ăn sạch, rau củ quả · `me-va-be` Mẹ & bé · `da-tay-rua-chen` Da tay & rửa chén · `nha-sach-tre-nho` Nhà sạch có trẻ nhỏ · `toc-da-dau` Tóc & da đầu · `an-uong-lanh-manh` Ăn uống lành mạnh · `mua-lanh` Mùa lạnh · `qua-bieu-suc-khoe` Quà biếu sức khoẻ · `song-xanh` Sống xanh; `intro` một câu ≤ 200 ký tự mỗi chủ đề (không chữ nào thuộc danh sách CHẶN Task 2), `id` dạng `'topic-<slug>'`, `"updatedAt" = CURRENT_TIMESTAMP`, `sortOrder` theo thứ tự trên. `INSERT … ON CONFLICT ("slug") DO NOTHING`.
- [ ] **Step 2:** Áp lên Postgres tạm: `docker run --rm -d --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD=pw -p 55432:5432 postgres:16` rồi `DATABASE_URL=postgresql://postgres:pw@localhost:55432/postgres pnpm --filter @tubutree/api exec prisma migrate deploy` → mọi migration áp xong, không lỗi. Sau đó `prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url <url khác>` → rỗng.
- [ ] **Step 3:** `pnpm prisma generate` (trong `apps/api`) và `pnpm --filter @tubutree/api typecheck` → PASS. Dừng container.
- [ ] **Step 4:** Commit `feat(tubu-w76-01): article topics, FAQ, sources and review fields`.

### Task 2: Bộ lọc chữ bài viết 2 mức (shared-types)

**Files:**
- Create: `packages/shared-types/src/article-claims.ts`
- Modify: `packages/shared-types/src/article-html.ts` (`articleClaimProblems` dùng mức CHẶN của bộ mới), `packages/shared-types/src/index.ts`
- Test: `packages/app-core/src/commerce/article-claims.spec.ts`

**Interfaces:**
- Produces:
  - `export const ARTICLE_BLOCK_CLAIMS: RegExp` — chữa|điều trị|trị (bệnh|mụn|nám|ho|cảm|viêm|sẹo)|khỏi hẳn|kháng khuẩn|diệt khuẩn|sát khuẩn|khử khuẩn|tiệt trùng|trị liệu|giảm đau|hạ sốt|thải độc|detox|tốt nhất|số 1|số một|hàng đầu|tuyệt đối|cam kết|gấp \d+ lần — cùng quy ước không lookbehind của `copy-claims-guard.ts`; chữ "trị" đứng riêng dùng lại `hasStandaloneTri` (xuất từ copy-claims-guard nếu chưa xuất).
  - `export function articleClaimLevels(text: string): { block: string[]; warn: string[] }` — `block`: câu dính `ARTICLE_BLOCK_CLAIMS` (cắt 120 ký tự); `warn`: từ/cụm khớp (chữ thường, không trùng lặp) của `MEDICAL_CLAIMS | PROOF_CLAIMS | NATURAL_CLAIMS` trong các câu không bị chặn.
  - `export interface ArticleClaimInput { title: string; description: string; bodyHtml: string; coverAlt?: string | null; faq?: readonly { q: string; a: string }[] }`
  - `export function articleClaimReport(a: ArticleClaimInput): { block: ArticleClaimProblem[]; warn: string[] }` (trường `field` thêm `'faq'`).
  - `articleClaimProblems(a)` = `articleClaimReport(a).block` (giữ chữ ký cũ cho phần nền).

- [ ] **Step 1: Test thất bại** — `article-claims.spec.ts`:
  - `articleClaimLevels('Nước này giúp chữa nứt da tay.').block` dài 1.
  - `articleClaimLevels('Rau củ có thể còn vi khuẩn từ đất, nên rửa kỹ.')` → `block` rỗng, `warn` chứa `'vi khuẩn'`.
  - `articleClaimLevels('Chọn nước rửa chén an toàn cho da tay.')` → `block` rỗng, `warn` chứa `'an toàn'`.
  - `articleClaimLevels('Sản phẩm tốt nhất thị trường.').block` dài 1.
  - `articleClaimLevels('Giá trị dinh dưỡng của sữa hạt.').block` rỗng.
  - `articleClaimReport({ title:'Mẹo', description:'x', bodyHtml:'<p>ok</p>', faq:[{q:'Có điều trị được không?', a:'Không.'}] }).block[0].field` = `'faq'`.
  - `articleClaimReport({ title:'Mẹo', description:'x', bodyHtml:'<figure><img src="https://a.b/c.jpg" alt="x"><figcaption>Giúp khỏi hẳn mẩn đỏ</figcaption></figure>' }).block` dài 1.
  - `articleClaimProblems({ title:'Mẹo', description:'x', bodyHtml:'<p>Rau có vi khuẩn</p>' })` → rỗng.
- [ ] **Step 2:** `pnpm --filter @tubutree/app-core test -- src/commerce/article-claims.spec.ts` → FAIL (module chưa có).
- [ ] **Step 3:** Viết `article-claims.ts`, nối `article-html.ts`, xuất ở `index.ts`; `pnpm --filter @tubutree/shared-types build`.
- [ ] **Step 4:** Chạy lại test + `pnpm --filter @tubutree/app-core test -- src/commerce/copy-claims-guard.spec.ts` + `pnpm --filter @tubutree/app-core test -- src/commerce/article-html.spec.ts` → PASS cả ba.
- [ ] **Step 5:** Commit `feat(tubu-w76-01): two-level claim filter for articles`.

### Task 3: API — chủ đề, trường mới, luật đăng, bài liên quan

**Files:**
- Modify: `apps/api/src/modules/articles/articles.service.ts`, `articles.controller.ts`, `articles-admin.controller.ts`, `dto/article.dto.ts`, `articles.module.ts`, `apps/api/src/common/staff-permissions.matrix.spec.ts`
- Create: `apps/api/src/modules/articles/article-topics.service.ts`, `article-topics-admin.controller.ts`, `dto/article-topic.dto.ts`
- Test: `apps/api/src/modules/articles/articles.service.spec.ts`, `article-topics.service.spec.ts`

**Interfaces:**
- Consumes: Task 1 schema; Task 2 `articleClaimReport`.
- Produces (JSON công khai, kiểu khai ở Task 5):
  - `GET /articles?page&limit&topic=<slug>` → `{ items: ArticleSummary[], page, limit, total }` (giữ khuôn phân trang nền); `ArticleSummary` thêm `topic: { slug, name } | null`.
  - `GET /articles/topics` → `ArticleTopicSummary[]` (`{ slug, name, intro, coverImage, articleCount }`, chỉ `isActive`, theo `sortOrder`; `articleCount` = số bài `PUBLISHED`).
  - `GET /articles/topics/:slug` → `ArticleTopicSummary` hoặc 404.
  - `GET /articles/for-product/:productSlug` → `ArticleSummary[]` (≤ 3, `PUBLISHED`, `productIds` chứa id sản phẩm, mới nhất trước; sản phẩm không công khai → `[]`).
  - `GET /articles/:slug` → `ArticleDetail` thêm `faq`, `sources`, `bylineName`, `expertName`, `expertTitle`, `topic`, `reviewedAt`. Khai `topics`, `for-product` TRƯỚC `:slug`.
  - Admin: `POST /admin/articles/:id/submit` (DRAFT→IN_REVIEW), `POST /admin/articles/:id/publish` (ADMIN, body `{ warnAck: string[] }`), `POST /admin/articles/:id/unpublish` (ADMIN, →DRAFT), `GET|POST /admin/article-topics`, `PATCH /admin/article-topics/:id`, `POST /admin/articles/claims-check` (body `ArticleClaimInput` → `{ block, warn }`).
  - Quyền: `@Roles('ADMIN') @AllowStaff('MARKETING')` cho list/get/create/update/submit/claims-check/topics; publish + unpublish chỉ ADMIN (method-level `@Roles('ADMIN')` không `@AllowStaff`, theo cách các controller khác làm — xem ví dụ trong matrix spec). `status` bỏ khỏi `CreateArticleDto`/`UpdateArticleDto` (đổi trạng thái chỉ qua submit/publish/unpublish); nếu admin UI nền đang gửi `status`, sửa UI ở Task 6.
- Publish rule (`ArticlesService.publish(id, adminId, warnAck)`): 400 nếu thiếu `coverImage`/`description`/`topicId`/≥1 sản phẩm/`bodyHtml`; 400 kèm `claimProblemsMessage` nếu `block` không rỗng; 400 `Còn chữ cần xác nhận: <từ, từ>` nếu có từ `warn` không nằm trong `warnAck`; thành công: `status=PUBLISHED`, `publishedAt ??= now`, `reviewedById=adminId`, `reviewedAt=now`, lưu `warnAck`, `contentUpdatedAt` giữ quy ước nền. `update` của bài đang `PUBLISHED`: chạy lại kiểm; `block` → 400; `warn` mới ngoài `warnAck` đã lưu → 400 `Bài đang đăng có chữ mới cần xác nhận, hãy bấm Đăng lại`.

- [ ] **Step 1: Test thất bại** (jest, mock Prisma theo `faq.service.spec.ts`):
  - `publish` thiếu `topicId` → `BadRequestException`.
  - `publish` bài có `'<p>Giúp chữa ho</p>'` → `BadRequestException` có chữ `chữa`.
  - `publish` bài có `'<p>còn vi khuẩn</p>'`, `warnAck: []` → 400; `warnAck: ['vi khuẩn']` → gọi `article.update` với `status:'PUBLISHED'`, `reviewedById:'admin-1'`.
  - `getPublished` với bản ghi `status:'IN_REVIEW'` → `NotFoundException`.
  - `listPublished(1, 12, 'me-va-be')` gọi `findMany` với `where` chứa `topic: { slug: 'me-va-be' }`.
  - `relatedForProduct('slug-an')` khi sản phẩm không công khai → `[]` và không gọi `article.findMany`.
  - Matrix spec: dòng cho mọi route admin mới (`'POST /admin/articles/:id/publish': ADMIN_ONLY`, `'POST /admin/articles/:id/submit': [MARKETING]`, …), dòng cũ `/admin/articles` đổi sang `[MARKETING]`.
- [ ] **Step 2:** `pnpm --filter @tubutree/api test -- modules/articles common/staff-permissions.matrix.spec.ts` → FAIL.
- [ ] **Step 3:** Cài đặt theo Interfaces.
- [ ] **Step 4:** Chạy lại → PASS; `pnpm --filter @tubutree/api typecheck` → PASS.
- [ ] **Step 5:** Commit `feat(tubu-w76-01): article topics API, review flow and related articles`.

### Task 4: AI soạn nháp bài

**Files:**
- Create: `apps/api/src/modules/articles/article-ai.service.ts`, `apps/api/src/modules/articles/article-draft-prompt.ts`, `packages/shared-types/src/legacy-blog-keywords.ts`
- Modify: `articles-admin.controller.ts`, `articles.module.ts` (import `AiAdvisorModule`), matrix spec, `packages/shared-types/src/index.ts`
- Test: `apps/api/src/modules/articles/article-ai.service.spec.ts`, `article-draft-prompt.spec.ts`, `packages/app-core/src/commerce/legacy-blog-keywords.spec.ts`

**Interfaces:**
- Consumes: `AnthropicClient.complete(system, user, maxTokens, timeoutMs)` + `isConfigured()` (`apps/api/src/modules/ai-advisor/anthropic.client.ts`); Task 2 `articleClaimReport`; `sanitizeArticleHtml`, `articleSlugFromTitle`.
- Produces:
  - `POST /admin/articles/ai-draft` (`@Roles('ADMIN') @AllowStaff('MARKETING')`), body `{ focusKeyword: string (≤120), topicId: string, productIds: string[] (1–2) }` → `{ title, description, bodyHtml, faq: {q,a}[], slug, claims: { block, warn }, legacyOverlap: string[] }`. Không ghi DB.
  - `buildArticleDraftMessages(input: { focusKeyword: string; topic: { name: string; intro: string }; products: { slug: string; name: string; brand: string | null; shortDesc: string | null; description: string | null; ingredients: string | null }[] }): { system: string; user: string }` — `system` chứa luật nội dung spec mục 4 (danh sách CHẶN, 1 từ khoá chính, 900–1400 chữ, chỉ thẻ h2/h3/p/ul/ol/li/strong/em, 3–5 FAQ, chèn `<p>{{product:<slug>}}</p>` sau đoạn nhắc sản phẩm, không bịa số liệu hay nguồn, không nhắc hãng khác, giọng gần gũi câu ngắn) và yêu cầu trả đúng một JSON `{title, description, bodyHtml, faq}`; dữ liệu sản phẩm bọc `<du_lieu>…</du_lieu>`.
  - `parseArticleDraftReply(text: string): { title: string; description: string; bodyHtml: string; faq: { q: string; a: string }[] } | null` — cắt `{`…`}` đầu/cuối, `JSON.parse` trong try, kiểm kiểu, `bodyHtml` qua `sanitizeArticleHtml`, cắt độ dài theo hằng nền, FAQ ≤ 8.
  - `LEGACY_BLOG_KEYWORDS: readonly string[]` — từ khoá chính các bài blog cũ còn index (lấy từ `docs/2026-11-30-seo/bao-cao.md` + `chien-luoc.md`; tối thiểu: nước rửa chén an toàn cho da tay, nước rửa chén sinh học, ngâm rửa rau củ, nước ngâm rau củ quả, rửa chén bằng máy) và `legacyKeywordOverlap(focusKeyword: string): string[]` (so sau khi bỏ dấu + chữ thường; trùng khi có ≥ 3 từ liên tiếp chung).
  - `ArticleAiService.draft(input)`: 503 `AI chưa được cấu hình` khi `!isConfigured()`; cổng `inFlight` 1 (503 `AI đang soạn bài khác, thử lại sau ít phút`); `maxTokens` 6000, `timeoutMs` 90_000; 502 `AI trả bài không đọc được` khi parse null; topic hoặc sản phẩm không có → 400.
- [ ] **Step 1: Test thất bại:** prompt chứa `'chữa'` trong danh sách cấm và chứa `'{{product:'`; `parseArticleDraftReply('rác {"title":"T","description":"D","bodyHtml":"<p>x</p><script>1</script>","faq":[]} rác')` → `bodyHtml` không còn `script`; `parseArticleDraftReply('không json')` → null; `draft` khi client chưa cấu hình → 503; hai lần `draft` đồng thời (client giả treo) → lần 2 503; `legacyKeywordOverlap('nước rửa chén an toàn')` không rỗng; `legacyKeywordOverlap('vệ sinh bình sữa')` rỗng.
- [ ] **Step 2:** Chạy `pnpm --filter @tubutree/api test -- modules/articles/article-` → FAIL.
- [ ] **Step 3:** Cài đặt.
- [ ] **Step 4:** Chạy lại → PASS; typecheck API → PASS.
- [ ] **Step 5:** Commit `feat(tubu-w76-01): AI article drafts with claim report and old-blog keyword warning`.

### Task 5: app-core — API bài viết dùng chung web + Mini

**Files:**
- Create: `packages/app-core/src/api/articles.ts`, `packages/app-core/src/queries/articles.ts`, `packages/app-core/src/api/articles.spec.ts`, `packages/app-core/src/content/article-product-tokens.ts` (+ `.spec.ts`)
- Modify: `apps/web/src/lib/articles.ts` (bỏ kiểu/hàm fetch trùng, import từ app-core), `apps/e2e/tests/support/mock-api.ts`, `packages/app-core/src/shop-copy.ts` + `shop-copy-budget.ts`

**Interfaces:**
- Produces:
  - Kiểu `ArticleSummary`, `ArticleDetail`, `ArticlePage`, `ArticleTopicSummary`, `ArticleFaq = { q: string; a: string }`, `ArticleSource = { label: string; url: string }` (chuyển từ web lib, thêm trường Task 3).
  - `fetchArticlePage(http, { page, limit, topic? })`, `fetchArticle(http, slug)`, `fetchArticleTopics(http)`, `fetchArticleTopic(http, slug)`, `fetchArticlesForProduct(http, productSlug)` — mọi lời gọi `{ anonymous: true }`, slug qua `encodeURIComponent`.
  - Query factories: `articlePageQuery`, `articleQuery`, `articleTopicsQuery`, `articleTopicQuery`, `articlesForProductQuery` (queryKey bắt đầu `['articles', …]`).
  - `splitProductTokens(nodes: readonly ArticleNode[]): ({ kind: 'nodes'; nodes: ArticleNode[] } | { kind: 'product'; slug: string })[]` — đoạn `p` chỉ chứa chữ `{{product:<slug>}}` (slug khớp `ARTICLE_SLUG_RE`) thành mục `product`; mọi thứ khác giữ nguyên thứ tự, các nút liền nhau gộp một mục `nodes`. `productTokenSlugs(nodes): string[]` (không trùng, ≤ 4).
  - Chữ `guide.disclaimer` = `Bài viết chỉ để tham khảo, không thay lời khuyên của bác sĩ.` (+ ngân sách 80) và các chữ màn Mini (tiêu đề, "Chủ đề", "Bài mới", "Câu hỏi thường gặp", "Nguồn tham khảo", "Cẩm nang liên quan", "Không tìm thấy bài viết") trong `shop-copy.ts`.
- [ ] **Step 1: Test thất bại:** contract spec theo `api/campaign.spec.ts` cho 5 hàm (đường dẫn + `anonymous:true` + mã hoá `a/b?x`); `splitProductTokens(parseArticleHtml('<p>A</p><p>{{product:nuoc-tam-be}}</p><p>B</p>'))` → 3 mục, giữa là `{kind:'product', slug:'nuoc-tam-be'}`; `<p>xem {{product:x}} nhé</p>` giữ nguyên là `nodes`.
- [ ] **Step 2:** `pnpm --filter @tubutree/app-core test -- src/api/articles.spec.ts src/content` → FAIL.
- [ ] **Step 3:** Cài đặt; mock-api thêm `api.fallback('GET', '/articles', { items: [], page: 1, limit: 12, total: 0 })`, `'/articles/topics'` → `[]`, `'/articles/for-product/*'` → `[]` (đúng cú pháp mẫu đường dẫn mà `fallback` hỗ trợ), mỗi dòng kèm comment một dòng lý do.
- [ ] **Step 4:** Test + `src/shop-copy.spec.ts` → PASS; `pnpm --filter @tubutree/web typecheck` → PASS.
- [ ] **Step 5:** Commit `feat(tubu-w76-01): shared article API and product tokens in app-core`.

### Task 6: Web — trang chủ đề, FAQ/nguồn, thẻ sản phẩm giữa bài, khối PDP, admin

**Files:**
- Create: `apps/web/src/app/cam-nang/chu-de/[slug]/page.tsx`, `apps/web/src/components/articles/article-faq.tsx`, `article-sources.tsx`, `article-product-slot.tsx`, `related-articles.tsx` (+ spec)
- Modify: `apps/web/src/app/cam-nang/page.tsx` (dải chủ đề), `apps/web/src/app/cam-nang/[slug]/page.tsx` (byline + ngày duyệt, chủ đề trong breadcrumb, FAQ, nguồn, dòng lưu ý, thẻ sản phẩm), `apps/web/src/components/articles/article-body.tsx` (dùng `splitProductTokens`), `apps/web/src/lib/articles.ts` (`articleJsonLd` thêm `author` = Organization "Tubu Tree" hoặc Person chuyên gia; FAQ qua `faqPageJsonLd` của `lib/page-seo.ts`), `apps/web/src/app/sitemap.ts` (+ vòng chủ đề từ `GET /articles/topics`), `apps/web/src/app/sitemap-integrity.spec.ts`, `apps/web/src/app/san-pham/[slug]/page.tsx` (khối dưới `PdpDescription` ~dòng 384), admin `/admin/cam-nang` (tab Chủ đề; ô chủ đề, từ khoá, FAQ, nguồn, chuyên gia; nút "AI soạn nháp"; vùng báo chữ CHẶN đỏ / CẢNH BÁO vàng với ô tích từng từ; nút Gửi duyệt (STAFF) / Đăng / Gỡ (ADMIN); cảnh báo trùng từ khoá blog cũ; bỏ gửi `status` trong form)
- Test: spec cạnh từng component (vitest) + `sitemap-integrity.spec.ts`

**Interfaces:** Consumes Task 3 endpoints, Task 5 kiểu + `splitProductTokens`. Thẻ sản phẩm dùng `ProductCard` (`apps/web/src/components/mini/product-card.tsx`) variant `line`, dữ liệu bằng `fetchProductsBySlugs` (app-core `api/catalog.ts:143`) ở máy chủ; slug không có kết quả → bỏ slot.
- [ ] **Step 1: Test thất bại:** `ArticleFaq` dựng `<details>` từng câu và trả JSON-LD `FAQPage` đủ câu; `ArticleSources` link có `rel` chứa `nofollow` và `noopener`; `ArticleBody` với token sản phẩm không có trong map → không dựng gì cho token; sitemap có `/cam-nang/chu-de/me-va-be` và trang có canonical khớp; `RelatedArticles` với `[]` → không dựng khối.
- [ ] **Step 2:** `pnpm --filter @tubutree/web test -- src/components/articles src/app/sitemap-integrity.spec.ts` → FAIL.
- [ ] **Step 3:** Cài đặt; route `/cam-nang/chu-de/[slug]` `revalidate = 300`, `generateMetadata` + `breadcrumbJsonLd` + `CollectionPage`.
- [ ] **Step 4:** Test → PASS; `pnpm --filter @tubutree/web typecheck` → PASS.
- [ ] **Step 5:** Commit `feat(tubu-w76-01): web topic pages, FAQ, sources, in-article products, PDP related, admin review`.

### Task 7: Mini App — Cẩm nang, chủ đề, đọc bài

**Files:**
- Create: `apps/miniapp/src/pages/guides.tsx`, `guide-topic.tsx`, `guide-article.tsx`, `apps/miniapp/src/components/guides/mini-article-body.tsx` (+ spec), `apps/miniapp/src/components/guides/guide-card.tsx`
- Modify: `apps/miniapp/src/components/app.tsx` (3 route lazy, `RouteShell`), `packages/app-core/src/route-map.json` (3 dòng: `/guides`→`/cam-nang`, `/guides/topic/:slug`→`/cam-nang/chu-de/:slug`, `/guides/:slug`→`/cam-nang/:slug`, `private:false`), `packages/app-core/src/home-layout.ts` (`HOME_SHORTCUTS` thêm `{ id: 'guides', label: 'Cẩm nang', ariaLabel: 'Cẩm nang sống khoẻ', tint: 'sage' }` + `HomeShortcutId`), nơi map shortcut id → đường dẫn Mini và web, `apps/web/src/components/site-footer.tsx` (bỏ `webOnly` của link Cẩm nang vì đã có Mini)

**Interfaces:**
- Consumes: Task 5 queries + `splitProductTokens`; `ProductCard` Mini (`apps/miniapp/src/components/ui/product-card.tsx`, variant `line`) + `fetchProductsBySlugs`.
- Produces: `MiniArticleBody({ nodes, products, onOpenPath }: { nodes: readonly ArticleNode[]; products: ReadonlyMap<string, ProductCardData>; onOpenPath: (miniPath: string) => void })` — dựng `ArticleNode` bằng React (không `dangerouslySetInnerHTML`); `a` có `href` bắt đầu `/` hoặc `https://tubutree.com/` → nút điều hướng nội bộ qua bảng route-map web→Mini (không khớp → chữ thường); mọi `href` khác → `span`; `img` lazy + `alt`; `table` cuộn ngang.
- [ ] **Step 1: Test thất bại** (vitest + testing-library): link `https://example.com` → không có `<a>`/nút; link `/san-pham/x` → bấm gọi `onOpenPath('/product/x')`; token sản phẩm có trong map dựng `ProductCard`; không có → không dựng.
- [ ] **Step 2:** `pnpm --filter miniapp test -- src/components/guides` → FAIL (tên filter theo `apps/miniapp/package.json`).
- [ ] **Step 3:** Cài đặt 3 màn: `guides` = chủ đề (lưới 2 cột) + bài mới (danh sách, tải thêm); `guide-topic` = intro + bài theo chủ đề; `guide-article` = ảnh bìa, tiêu đề, byline + ngày cập nhật, thân, FAQ (accordion), nguồn (chữ, không bấm), dòng lưu ý, nút chia sẻ (`share-sheet.tsx`); 404 → `EmptyState` "Không tìm thấy bài viết". Tải dùng `Skeleton`, lỗi dùng `ErrorState`. `trackEvent('article_view', { slug })`.
- [ ] **Step 4:** Test → PASS; tsc miniapp → PASS; `node scripts/check-platform-parity.mjs` → PASS.
- [ ] **Step 5:** Commit `feat(tubu-w76-01): Mini App guides, topic and article screens`.

### Task 8: PDP Mini — khối Cẩm nang liên quan

**Files:**
- Modify: `apps/miniapp/src/pages/product-detail.tsx` (dưới `PdpDescription` ~dòng 1159)
- Create: `apps/miniapp/src/components/guides/related-guides.tsx` (+ spec)

**Interfaces:** Consumes `articlesForProductQuery(coreHttp, slug)` (bật khi PDP đã có sản phẩm; `staleTime` 300_000). Rỗng/lỗi → không dựng gì. Tối đa 3 dòng (ảnh nhỏ + tiêu đề 2 dòng), bấm → `/guides/:slug`. Không thêm nút nổi.
- [ ] **Step 1:** Test thất bại: `[]` → container rỗng; 3 bài → 3 nút có tiêu đề.
- [ ] **Step 2:** Chạy → FAIL.
- [ ] **Step 3:** Cài đặt.
- [ ] **Step 4:** Chạy → PASS; `pnpm --filter miniapp build` rồi `node scripts/ci/mini-lazy-chunks.cjs apps/miniapp/www` → PASS.
- [ ] **Step 5:** Commit `feat(tubu-w76-01): related guides on Mini product page`.

### Task 9: Cổng kiểm cả nhánh + e2e + đẩy nhánh

**Files:**
- Create: `apps/e2e/tests/cam-nang.spec.ts` (web, mock API: danh sách → bài → FAQ hiện, thẻ sản phẩm hiện; trang chủ đề), `apps/e2e/tests/cam-nang.miniapp.spec.ts` (Mini: Thêm → Cẩm nang → bài; PDP có khối liên quan khi mock trả 1 bài)
- [ ] **Step 1:** Viết 2 spec, chạy theo cách các spec cùng loại đang chạy (xem `apps/e2e/playwright.config.ts` project web/miniapp) → PASS.
- [ ] **Step 2:** Chạy lần lượt, đều PASS: `pnpm lint:parity`; `pnpm --filter @tubutree/app-core test -- src/shop-copy.spec.ts src/terminology.spec.ts src/route-map-parity.spec.ts`; `pnpm --filter @tubutree/api test -- modules/articles common/staff-permissions.matrix.spec.ts`; tsc trực tiếp cho api/web/miniapp/app-core (không tin cache turbo); `node scripts/ci/wave-preflight/index.mjs`.
- [ ] **Step 3:** Commit `test(tubu-w76-01): e2e for Cam nang on web and Mini App`.
- [ ] **Step 4:** Một lượt review Opus cả nhánh (`reviewer`), sửa lỗi thật, chạy lại Step 2, commit.
- [ ] **Step 5:** `git push -u origin feat/tubu-w76-01-cam-nang`. KHÔNG merge main, KHÔNG deploy, KHÔNG đẩy ZMP.
