# Cẩm nang Xanh: bài viết sức khoẻ + video ngắn (web + Mini App) — Thiết kế

Ngày: 30/11/2026. Trạng thái: chờ chủ duyệt.

## 1. Vì sao làm

Chủ muốn cả bốn kết quả cùng lúc:

1. **Kéo khách mới từ Google.** Blog WordPress `blog.tubutree.com` đang mang 23% lượt click Google (một bài "nước rửa chén an toàn cho da tay" có 135 click) nhưng chỉ ~40/200 bài được Google tính (132 bài chép Fuwa đã noindex). Sức SEO nằm ở tên miền phụ, không dồn về `tubutree.com`.
2. **Khách mở Mini App thường xuyên.** Mini App hiện không có gì mới để xem mỗi ngày ngoài sản phẩm và game.
3. **Bán hàng ngay trong nội dung.** Mỗi bài/video gắn sản phẩm, bấm là thêm giỏ, đo được doanh thu.
4. **Uy tín.** Bài có người viết, người duyệt, nguồn tham khảo, ảnh/video thật; CTV có nội dung để chia sẻ.

Đã chốt với chủ:
- Cách làm: **A — tự làm trong hệ thống Tubu** (không dựa WordPress, không mượn Học viện/Cộng đồng).
- Người làm nội dung: **AI soạn nháp trong admin, người duyệt sửa rồi đăng** (nhịp mục tiêu 3–5 bài/tuần).
- Video: **chủ có tệp gốc mp4** của phần lớn 1.144 Shorts kênh `@tubu_tree`.

## 2. Hiện trạng liên quan (đã rà code 30/11)

- Không có bài viết/cẩm nang/video ngắn nào trong code (không model, không route web/Mini, không admin).
- Mini App **không phát YouTube** (luật Zalo 4.1: logo YouTube dẫn ra ngoài; `packages/app-core/src/commerce/pdp-media.ts:3-8`), chỉ phát tệp video trực tiếp qua `<video>` (`apps/miniapp/src/components/product/pdp-video-slide.tsx`). Mini App không được mở link sang blog ngoài.
- Đã có sẵn để dùng lại:
  - AI soạn nháp → admin duyệt cho mô tả sản phẩm: `apps/api/src/modules/catalog/copy-draft.service.ts`, `copy-approve.service.ts`, `CopyAiService` (Anthropic).
  - Bộ lọc chữ cấm: `packages/shared-types/src/copy-claims-guard.ts` (`MEDICAL_CLAIMS`, `PROOF_CLAIMS`, `NATURAL_CLAIMS`, `claimsIn`, `sanitizeCopyText`).
  - Trình dựng rich text an toàn (không innerHTML, bỏ iframe/script): `packages/app-core/src/rich-text.ts`.
  - SEO web: `apps/web/src/app/sitemap.ts`, `apps/web/src/lib/page-seo.ts`, `apps/web/src/lib/product-seo.ts` (`breadcrumbJsonLd`, `jsonLdScript`), `apps/web/src/lib/og.ts`.
  - Tải video lên Cloudinary (preset không ký): `packages/app-core/src/cloudinary-video.ts`.
  - Ghi nguồn khách lần đầu (`src`/`utm_source`): `apps/web/src/lib/entry-source.ts`.
  - Vòng câu chuyện Trang chủ Mini: `apps/miniapp/src/components/home/home-story-reel.tsx`; bố cục Trang chủ: `packages/app-core/src/home-layout.ts` (tối đa 9 khối).
- Luật dự án phải theo: chức năng khách mới có cả màn Mini App và trang web trong cùng nhánh (`packages/app-core/src/route-map.json`, `pnpm lint:parity`); chữ gian hàng ở `shop-copy.ts`; giao diện theo `.claude/skills/tubu-ui/SKILL.md` + `DESIGN.md`; luật chống nhồi nhét màn 375px (1 CTA/hành động, không pill nổi đè danh sách).

## 3. Mục tiêu, không làm, phản mục tiêu

**Mục tiêu**
- Web `tubutree.com/cam-nang` có bài viết chuẩn SEO, trang chủ đề, trang video; vào sitemap; dữ liệu cấu trúc Article/VideoObject/Breadcrumb.
- Admin soạn bài có nút AI nháp, bộ lọc chữ cấm chặn đăng, luồng Nháp → Chờ duyệt → Đã đăng.
- Kho video ngắn tải từ tệp gốc, gắn sản phẩm, phát được trên cả Mini App lẫn web.
- Mini App: màn lướt video dọc có nút thêm giỏ; màn đọc bài; lối vào gọn, không thêm tab.
- Đo được: lượt xem, lượt bấm sản phẩm, thêm giỏ, đơn từ nội dung.

**Không làm (đợt này)**
- Không cho khách đăng bài/video (đó là Cộng đồng).
- Không bình luận/thả tim dưới bài (để sau, nếu có nhu cầu).
- Không gửi tin Zalo OA/ZNS báo bài mới (tốn phí; xét sau đợt 3).
- Không dịch tiếng Anh.

**Phản mục tiêu (làm xong mà dính những điều này là hỏng)**
- Bài có câu chữa bệnh/công dụng y tế → rủi ro pháp lý quảng cáo + Google hạ hạng bài sức khoẻ.
- Bài AI đăng thẳng không người duyệt, hoặc nội dung chép (lặp lại lỗi 137 bài Fuwa).
- Mini App bị Zalo từ chối vì dẫn ra ngoài hoặc phát YouTube.
- Trang chủ Mini/PDP rối hơn (thêm khối, thêm nút nổi).
- Hàng nghìn trang video mỏng làm Google đánh giá thấp cả web.
- Video làm chậm Trang chủ/gói đầu Mini App.

## 4. Chủ đề sức khoẻ (gắn hàng đang bán)

Định hướng: **"sống khoẻ, nhà sạch, ăn sạch hằng ngày"**, không viết về bệnh và cách chữa. Mỗi chủ đề là một trang trụ cột `/cam-nang/chu-de/<slug>` gom các bài con.

| Chủ đề | Ví dụ từ khoá bài | Sản phẩm gắn |
|---|---|---|
| Ăn sạch, rau củ quả | ngâm rau củ đúng cách, rửa trái cây, bảo quản rau | Fuwa3e ngâm rau, nước rửa chén |
| Mẹ & bé | vệ sinh bình sữa, giặt đồ sơ sinh, tắm cho bé mùa lạnh | Pineboo, Cho bé |
| Da tay & rửa chén | da tay khô khi rửa chén, chọn nước rửa chén dịu tay | Fuwa3e rửa chén, refill |
| Nhà sạch có trẻ nhỏ | lau sàn khi có bé bò, vệ sinh toilet, giặt đồ | Fuwa3e lau sàn/toilet/giặt |
| Tóc & da đầu | gội đầu thảo mộc, chăm tóc mùa hanh khô | Visante, Pơ Lang, Fuselab |
| Ăn uống lành mạnh | đường dừa thay đường cát, sữa hạt, bữa sáng granola | Sokfarm, BH.Nong |
| Mùa lạnh | môi khô nứt, ngủ ngon, đồ uống ấm | Pơ Lang, Hector, cà phê |
| Quà biếu sức khoẻ | quà Tết cho bố mẹ, giỏ quà ông bà | Bộ quà tặng, Hector, BH.Nong |
| Sống xanh | refill giảm nhựa, phân loại rác | Refill, Đổi rác |

Tránh tranh từ khoá với blog cũ (`docs/2026-11-30-seo/chien-luoc.md:118`): blog đã có nhiều bài về nước rửa chén và ngâm rửa thực phẩm. Trước đợt 3, **không viết bài mới trùng từ khoá chính của bài blog đang được Google tính**; admin cảnh báo khi `focusKeyword` trùng danh sách từ khoá blog cũ (nhập một lần từ Search Console). Video về hai chủ đề này vẫn đăng được. Sau đợt 3, bài cũ dời về thành bài trụ cột của chủ đề.

Luật nội dung (in vào prompt AI và kiểm bằng máy):
- Không: chữa, trị, bệnh (như công dụng), kháng khuẩn/diệt khuẩn x%, cam kết kết quả, so sánh hạ thấp hãng khác.
- Mỗi bài: 1 từ khoá chính, 1–2 sản phẩm, 3–5 câu hỏi thường gặp, nguồn tham khảo (Bộ Y tế, WHO, viện dinh dưỡng…) khi nêu số liệu, dòng cuối "Bài viết chỉ để tham khảo, không thay lời khuyên của bác sĩ".
- Ảnh: ảnh thật của Tubu hoặc ảnh sản phẩm; không lấy ảnh mạng.

## 5. Các cách đã cân nhắc

| Cách | Được | Mất | Kết luận |
|---|---|---|---|
| **A. Tự làm trong Tubu** | Một kho chung web+Mini, gắn sản phẩm, đo doanh thu, AI nháp + lọc chữ cấm dùng lại được, sức SEO về tên miền chính | Nhiều code nhất (3 đợt) | **Chủ chọn** |
| B. Giữ WordPress, kéo bài qua API | Ít code admin | SEO vẫn ở `blog.`; Mini gọi host ngoài dễ bị Zalo từ chối; khó gắn sản phẩm/đo; hai nơi quản trị | Loại |
| C. Mở Học viện/Cộng đồng ra công khai | Nhanh nhất | Sai mục đích (quyền CTV, bài khách), SEO kém, phải làm lại | Loại |

## 6. Thiết kế

### 6.1 Dữ liệu (API, Prisma)

Ba bảng mới; mảng id sản phẩm theo kiểu `Product.categoryIds` đang dùng.

- `GuideTopic`: `slug` (duy nhất), `name`, `intro` (đoạn mở trang trụ cột), `coverImage`, `sortOrder`, `active`.
- `GuideArticle`:
  - `slug` (duy nhất), `title`, `excerpt`, `body Json` (khối có cấu trúc, xem dưới), `coverImage`, `coverAlt`.
  - `topicId`, `productIds String[]` (tối đa 4), `focusKeyword`, `metaTitle`, `metaDesc`.
  - `faq Json` (mảng {q, a}), `sources Json` (mảng {label, url}).
  - `authorId` (tài khoản soạn), `reviewerId` (tài khoản ADMIN bấm Đăng), `bylineName` (mặc định "Biên tập Tubu Tree"), `expertName?`, `expertTitle?`.
  - `status`: `DRAFT | IN_REVIEW | PUBLISHED | ARCHIVED`; `publishedAt`, `updatedAt`, `lastReviewedAt`.
  - `legacyUrl` (URL blog cũ để 301, đợt 3), `noindex Boolean`.
  - `claimsFlags String[]` (kết quả lọc chữ cấm lần lưu gần nhất, để admin thấy).
- `ShortVideo`:
  - `mp4Url`, `posterUrl`, `cloudinaryPublicId`, `durationSec`, `width`, `height`.
  - `caption` (1–3 câu), `title`, `topicId?`, `articleId?`, `productIds String[]` (tối đa 3).
  - `youtubeId?` (để chống trùng khi nhập và dẫn kênh trên web), `status` như bài, `publishedAt`, `scheduledAt?`.
  - `indexable Boolean` (chỉ video có tiêu đề + chú thích đủ ý mới có trang riêng cho Google).
- **Thân bài dạng khối có cấu trúc** (không dùng `rich-text.ts`: bộ đó chỉ có đoạn, một cấp tiêu đề, danh sách; bỏ `a`/`img` — `packages/app-core/src/rich-text.ts:14-17`, và đang dựng mô tả sản phẩm cả hai app nên không sửa). Kiểu khối: `h2`, `h3`, `p` (inline: chữ, đậm, nghiêng, link nội bộ `{href}` chỉ tới đường dẫn `tubutree.com`), `ul`/`ol`, `image {src, alt, caption}`, `product {productId}`, `video {shortVideoId}`, `tip` (hộp mẹo), `quote`. Bộ dựng mới đặt trong `packages/app-core` dùng chung web + Mini; web dựng mục lục từ `h2`. Mini dựng link nội bộ thành điều hướng trong app, link ngoài không bấm được.
- Sự kiện đo: dùng lại bảng sự kiện/analytics sẵn có nếu đủ trường; nếu không, thêm `ContentEvent` (`kind`: `article_view | video_view_3s | video_complete | product_tap | add_to_cart`, `contentType`, `contentId`, `productId?`, `userId?`, `sessionId`, `platform`, `createdAt`).

### 6.2 Admin (web `/admin`)

- Mục mới "Cẩm nang" gồm 3 tab: Bài viết, Video, Chủ đề. Quyền: ADMIN; STAFF theo `staff-permissions.matrix.spec.ts` (thêm dòng).
- **Soạn bài**:
  - Nhập từ khoá chính + chủ đề + chọn 1–2 sản phẩm → bấm "AI soạn nháp" → nhận tiêu đề, meta, tóm tắt, thân bài (H2/H3), FAQ, gợi ý liên kết nội bộ. Khuôn: giống `CopyDraftService` (máy chủ tự gom dữ liệu sản phẩm từ DB, không tin chữ máy khách gửi).
  - Trình soạn: soạn theo khối (6.1); tải ảnh bìa/ảnh trong bài lên Cloudinary.
  - Bộ lọc chữ cấm **riêng cho bài viết** (bộ của sản phẩm `copy-claims-guard.ts` chặn cả "bác sĩ", "vi khuẩn", "dị ứng", "an toàn", "%", "viện ", "tự nhiên" — dùng nguyên thì gần như bài sức khoẻ nào cũng bị chặn). Không sửa bộ của sản phẩm. Mức chặn/cảnh báo: xem mục 9 (chờ chủ chốt). Dòng lưu ý cuối bài và khối nguồn tham khảo không bị quét. Mỗi lần lưu tô màu chữ vi phạm; **không cho chuyển sang PUBLISHED khi còn chữ mức chặn**, chữ mức cảnh báo phải được người duyệt đánh dấu "đã xem".
  - Ô bắt buộc trước khi đăng: người duyệt, ảnh bìa, meta, ít nhất 1 sản phẩm.
  - Xem trước giao diện web 375px và Mini.
- **Video**:
  - Tải nhiều tệp một lúc (kéo thả), tải thẳng lên Cloudinary bằng preset riêng cho video cẩm nang (giới hạn dung lượng/độ dài lớn hơn video đánh giá: 90 giây, 100 MB).
  - Công cụ nhập hàng loạt Shorts: **script chạy ở máy chủ/máy chủ dev đọc một thư mục tệp gốc** (chủ chép tệp về một thư mục), tải lên nơi lưu video bằng khoá có ký (không dùng preset không ký cho 1.000 tệp), ghép tiêu đề YouTube nếu có; tạo bản ghi `ShortVideo` ở trạng thái DRAFT. AI gợi ý chú thích + sản phẩm gắn từ tiêu đề; admin bấm duyệt từng dòng hoặc cả lô.
  - Lên lịch đăng (`scheduledAt`) để kho video "có cái mới mỗi ngày" thay vì đổ cả nghìn video một lúc.
- Gắn ngược: trang sửa sản phẩm hiện danh sách bài/video đang gắn sản phẩm đó.

### 6.3 Web

Route mới (Next.js, dựng ở máy chủ, có ISR/tái tạo khi đăng):

- `/cam-nang`: bài mới, các chủ đề, dải video nổi bật.
- `/cam-nang/chu-de/[slug]`: trang trụ cột chủ đề, danh sách bài + video.
- `/cam-nang/[slug]`: trang bài. Thứ tự: breadcrumb → tiêu đề → tác giả/người duyệt/ngày cập nhật → ảnh bìa → mục lục → thân bài (thẻ sản phẩm chèn giữa bài dùng thành phần thẻ sản phẩm sẵn có trong `docs/design/ds-map.json`) → video liên quan → FAQ → nguồn → dòng lưu ý → bài liên quan.
- `/cam-nang/video`: lưới video; `/cam-nang/video/[id]`: trang xem một video (chỉ khi `indexable`), có thẻ sản phẩm và nút thêm giỏ.
- PDP web: khối "Cẩm nang liên quan" (tối đa 3 bài/video gắn sản phẩm), đặt dưới mô tả — thay vì thêm nút mới.
- Footer web: link "Cẩm nang" đến `/cam-nang` (giữ link blog cũ tới hết đợt 3).
- SEO:
  - `generateMetadata` cho mọi trang; canonical; OG ảnh bìa.
  - JSON-LD: `Article` (headline, image, datePublished, dateModified, author `Person`, publisher `Organization`), `BreadcrumbList`, `FAQPage`, `VideoObject` (name, description, thumbnailUrl, uploadDate, duration, contentUrl).
  - `sitemap.ts`: thêm vòng lặp bài, chủ đề, video `indexable`; cập nhật `sitemap-integrity.spec.ts`.
  - Liên kết nội bộ: bài ↔ chủ đề ↔ sản phẩm ↔ video.
- Video trên web phát cùng tệp Cloudinary với Mini App (không phụ thuộc YouTube). Bấm mới tải video (giống `pdp-youtube-slide.tsx` chỉ hiện ảnh bìa trước).

### 6.4 Mini App

Route mới (thêm vào `app.tsx` và `route-map.json`):

| Mini | Web |
|---|---|
| `/guides` | `/cam-nang` |
| `/guides/topic/:slug` | `/cam-nang/chu-de/:slug` |
| `/guides/:slug` | `/cam-nang/:slug` |
| `/clips` | `/cam-nang/video` |
| `/clips/:id` | `/cam-nang/video/:id` |

- **Màn lướt video `/clips`** (trọng tâm Mini App):
  - Toàn màn hình dọc, vuốt lên/xuống chuyển video, tự phát không tiếng (bấm bật tiếng), tự dừng khi rời màn/ẩn app.
  - Đáy video: chú thích 2 dòng + **một** thẻ sản phẩm nhỏ (ảnh, tên, giá) với **một** nút "Thêm giỏ"; video gắn 2–3 sản phẩm thì vuốt ngang thẻ. Không nút nổi khác.
  - Nút chia sẻ dùng `share-sheet.tsx` sẵn có (link `zalo.me/s/...` qua `miniapp-link.ts`).
  - Chỉ tải trước 1 video kế tiếp; dùng bản Cloudinary đã nén (`q_auto`, tối đa 720p).
  - Mở từ một video cụ thể (`/clips/:id`) thì bắt đầu từ video đó rồi lướt tiếp.
- **Màn đọc bài `/guides/:slug`**: cùng nội dung bài web, dựng bằng `parseRichText`; thẻ sản phẩm giữa bài; không link ra ngoài (nguồn tham khảo hiện dạng chữ, không bấm được, hoặc chỉ bấm được nếu host nằm trong danh sách cho phép).
- **`/guides`**: danh sách chủ đề + bài mới + dải video.
- **Lối vào (không thêm tab, không thêm khối Trang chủ)**:
  - Trang chủ: khối "Câu chuyện" hiện tại (`home-story-reel.tsx`) đổi thành **"Video mẹo"** khi có ≥3 video đã đăng (giữ ô cũ, vẫn tối đa 9 khối); bấm vòng tròn mở `/clips/:id`. Khi chưa đủ video thì giữ vòng câu chuyện cũ.
  - Lưới lối tắt: thêm ô "Cẩm nang" vào sheet "Thêm" (`HOME_SHORTCUTS`), không vào hàng 4 ô chính.
  - PDP Mini: khối "Cẩm nang liên quan" giống web. Thư viện ảnh PDP (cả hai app) đã phát mp4 từ `Product.videos` (Pancake) với trần `PDP_VIDEOS_MAX = 6` (`packages/app-core/src/commerce/pdp-media.ts:14`). Quy tắc gộp: video Pancake trước, rồi video cẩm nang gắn sản phẩm (mới nhất trước), tổng không quá 6; trùng tệp thì bỏ bản sau.
- Gói đầu Mini App: mọi màn mới là chunk lười tải; không kéo `shop-copy` đầy đủ vào entry (`mini-lazy-chunks.cjs`).
- Thêm host video (Cloudinary `res.cloudinary.com`) vào danh sách host được phép của Mini App nếu chưa có.

### 6.5 Lưu và phát video

Chủ muốn nơi lưu miễn phí mà nhanh. Đã so (30/11):

| Nơi lưu | Kết luận |
|---|---|
| Google Drive | **Loại.** Không phải CDN; tệp chia sẻ bị giới hạn lượt phát/tải theo từng tệp, video được xem nhiều bị khoá khoảng một ngày; link chuyển hướng qua `googleusercontent`, khó xin Zalo cho phép. |
| YouTube | Miễn phí nhưng Mini App bị cấm phát. Web vẫn dẫn kênh được qua `youtubeId`. |
| Cloudinary gói miễn phí | 25 credit/tháng dùng chung cho lưu + băng thông + biến đổi: đủ thử, nhanh hết khi nhiều người xem. |
| VPS | Loại: ổ đĩa đã 80%, không có CDN. |
| **Cloudflare R2 + tên miền riêng (vd `video.tubutree.com`)** | **Chọn.** Gói miễn phí 10 GB lưu/tháng, **băng thông ra miễn phí**, phát qua CDN Cloudflare (có điểm ở Việt Nam). Điều khoản Cloudflare cho phép phát video từ R2 qua CDN. Vượt mức thì tính tiền chứ không bị khoá (lưu ~0,015 USD/GB/tháng). DNS `tubutree.com` đã ở Cloudflare. |

Cách làm với R2:
- Script nhập (6.2) **nén trước** từng tệp gốc bằng ffmpeg: H.264 720p dọc, `+faststart`, ~2–3 MB/video 30 giây; cắt ảnh bìa JPG/WebP. ~1.000 video ≈ 3 GB → nằm trong gói miễn phí.
- Tải lên R2 bằng khoá có ký (API S3) từ máy chủ/script; admin tải video lẻ thì API cấp URL ký trước (presigned) cho trình duyệt.
- Phát qua `video.tubutree.com` (bucket gắn tên miền riêng, không dùng `r2.dev` vì bị giới hạn tốc độ). Đặt cache dài (tệp không đổi tên sau khi tải).
- Thêm `video.tubutree.com` vào danh sách tên miền được phép của Mini App trên Zalo.
- Ảnh trong bài vẫn dùng Cloudinary như hiện tại.
- Lưu `mp4Url`/`posterUrl` đầy đủ trong DB nên đổi nơi lưu sau này không đổi giao diện.
- Trước khi chạy thật: kiểm lại điều khoản R2 và bảng giá bản mới nhất, đặt cảnh báo chi tiêu trong Cloudflare.

### 6.6 Đo lường

- Gắn nguồn: link từ bài/video vào sản phẩm mang `src=cam-nang&cid=<id>`; app lưu "lần chạm nội dung cuối" (id + thời điểm) ở bộ nhớ máy qua `PlatformBridge`; thêm giỏ ghi nguồn nội dung. **Khi tạo đơn, máy khách gửi lần chạm cuối (nếu trong 7 ngày) và API đóng dấu lên đơn** (cột mới trên `Order`, vd `contentSourceType` + `contentSourceId`), để cả khách vãng lai không có `userId` vẫn được tính. Không suy ngược bằng cách nối sự kiện với đơn.
- Admin "Cẩm nang › Hiệu quả": mỗi bài/video — lượt xem, xem hết (video), bấm sản phẩm, thêm giỏ, đơn, doanh thu; tổng theo tuần.
- Google: theo dõi trong Search Console nhóm URL `/cam-nang/`.
- Mục tiêu đề xuất 90 ngày sau đợt 1 (chủ chỉnh): ≥ 60 bài đăng; click Google vào `/cam-nang` ≥ số click blog cũ cùng kỳ; ≥ 20% khách mở Mini App mỗi tuần có xem ít nhất 1 video; doanh thu từ Cẩm nang có số liệu hằng tuần.

### 6.7 Chia đợt

| Đợt | Nội dung | Ghi chú |
|---|---|---|
| **1 (xong ~25–31/12/2026)** | Bảng `GuideTopic` + `GuideArticle`; admin bài + chủ đề + AI nháp + lọc chữ cấm + duyệt; web `/cam-nang`, chủ đề, bài, SEO, sitemap; PDP web khối liên quan; Mini `/guides`, `/guides/:slug`, `/guides/topic/:slug` + ô "Cẩm nang" trong sheet Thêm + khối PDP Mini | Bài cần thời gian để lên Google nên làm trước. Mini đi cùng nhánh theo luật parity; đẩy ZMP khi chủ cho phép |
| **2** | Bảng `ShortVideo`; R2 + `video.tubutree.com`; script nén + nhập Shorts + AI gợi ý gắn sản phẩm + lên lịch; admin tải video lẻ; web `/cam-nang/video`; Mini `/clips` + "Video mẹo" Trang chủ + video cẩm nang trong PDP; đo lường + màn Hiệu quả | Chủ chép tệp gốc về một thư mục, tạo bucket R2 + khoá API trong tài khoản Cloudflare đang giữ DNS |
| **3 (sau Tết 06/02/2027)** | Chuyển ~40–45 bài blog đang được Google tính về `/cam-nang` (viết lại nếu cần), 301 từ `blog.tubutree.com/<slug>`; đổi link footer; CTV lấy link bài/video trong bộ nội dung (`content-kit`) | 301 ở hai chỗ: máy chủ WordPress của blog, **và** bảng `apps/web/src/lib/legacy-wp-redirects.ts` (đang 301 `/YYYY/MM/DD/<slug>` của tubutree.com sang `blog.`): bài đã chuyển phải trỏ thẳng `/cam-nang/<slug>` để không chuyển hướng hai lần |

## 7. Để lại cho người làm

- Tên bảng/trường chính xác, chỉ mục, cách lưu FAQ/nguồn.
- Có dùng lại bảng analytics sẵn có cho sự kiện hay thêm `ContentEvent`.
- Trình soạn khối cụ thể trong admin (miễn đầu ra đúng kiểu khối ở 6.1).
- Thanh điều hướng đáy có hiện trên `/guides`, `/clips` hay không (đề xuất: hiện trên `/guides`, ẩn trên `/clips` toàn màn hình).
- Cách làm mới trang web khi đăng (ISR theo thời gian hay gọi revalidate).
- Mã chữ hiển thị đặt trong `shop-copy.ts` theo luật hiện có.
- Prompt AI cụ thể, miễn chứa luật nội dung ở mục 4.

## 8. Quyết định là của người thiết kế (chủ kiểm khi đọc)

- Tên mục "Cẩm nang Xanh", đường dẫn `/cam-nang`, route Mini `/guides`, `/clips`.
- Thay vòng "Câu chuyện" Trang chủ bằng "Video mẹo" thay vì thêm khối mới.
- Video chỉ có trang riêng cho Google khi đủ chữ (`indexable`), tránh nghìn trang mỏng.
- Video web dùng tệp Cloudinary, không nhúng YouTube.
- Gán doanh thu theo chạm cuối trong 7 ngày.
- Mục tiêu 90 ngày ở 6.6.
- Đăng video theo lịch thay vì đổ cả kho.
- Thân bài lưu dạng khối JSON, bộ dựng riêng; không đụng `rich-text.ts` của mô tả sản phẩm.
- Bộ lọc chữ cấm riêng cho bài viết; bộ của sản phẩm giữ nguyên.
- Đóng dấu nguồn nội dung lên đơn khi tạo đơn.
- Nhập Shorts bằng script đọc thư mục, không tải 1.000 tệp qua trình duyệt.
- Gộp video PDP: Pancake trước, cẩm nang sau, tổng ≤ 6.

## 9. Chủ đã chốt (30/11)

1. **Lọc chữ cấm bài viết 2 mức.**
   - CHẶN (không đăng được): lời hứa công dụng y tế/kết quả — chữa, điều trị, "trị + bệnh/triệu chứng", khỏi hẳn, kháng/diệt/sát khuẩn khi nói về sản phẩm, cam kết x%, tốt nhất, số 1, hàng đầu, tuyệt đối.
   - CẢNH BÁO (người duyệt tích "đã xem" từng chữ mới đăng): từ ngữ kiến thức sức khoẻ chung — vi khuẩn, dị ứng, bác sĩ, an toàn, tự nhiên/thiên nhiên, rụng tóc, số %, viện, chứng nhận…
   - Không quét: dòng lưu ý cuối bài, khối nguồn tham khảo.
   - Bộ lọc riêng cho bài; bộ của sản phẩm giữ nguyên. Danh sách cụ thể người làm soạn từ `copy-claims-guard.ts`, kèm test.
2. **Chỉ ADMIN được bấm Đăng.** STAFF (theo ma trận quyền) soạn, nhờ AI nháp, chuyển "Chờ duyệt". Người duyệt = tài khoản bấm Đăng (`reviewerId`, lưu vết thời điểm). Tên hiện trên bài: "Biên tập Tubu Tree"; có thể thêm tên chuyên gia sau.
3. **Đợt 1 làm đủ, xong khoảng 25–31/12/2026** (gồm cả trang chủ đề, khối PDP hai app, xem trước trong admin).
4. **Video lưu ở Cloudflare R2 + `video.tubutree.com`** (miễn phí theo gói, xem 6.5) — chủ hỏi phương án miễn phí và nhanh; đề xuất R2, chờ chủ xác nhận cùng lúc duyệt tài liệu.
