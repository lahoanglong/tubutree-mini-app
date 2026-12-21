import { z } from 'zod';
import { MIN_WEBHOOK_SECRET_LENGTH, shortWebhookSecretKeys } from './webhook-secrets';
import { resolveOpsEmailConfig } from './ops-email-config';
import { dbSessionOptionsIssues } from '../prisma/db-session-options';

/** Validate biến môi trường khi app khởi động (fail-fast). */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // .int().positive(): PORT='' (set nhưng rỗng, vd interpolation lỗi trong docker-compose) khiến
  // z.coerce.number() ra 0 (Number('')===0, không phải NaN) — default() chỉ áp dụng khi input là
  // undefined nên KHÔNG cứu được trường hợp này; thêm .positive() để 0 bị chặn ở validate thay vì
  // app lặng lẽ listen ở port 0 (OS cấp ngẫu nhiên) rồi vỡ reverse-proxy/health-check.
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().url(),
  // Chỉ API nhận hạn chờ này (PrismaService nối vào URL lúc chạy); prisma CLI vẫn dùng DATABASE_URL trơn. Dạng và tên cho phép: prisma/db-session-options.ts.
  DB_SESSION_OPTIONS: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().optional()),
  // .url(): REDIS_URL='' (set nhưng rỗng, vd interpolation lỗi trong docker-compose/.env) trước
  // đây qua được z.string() thô → default() KHÔNG áp dụng (chỉ áp cho undefined) → BullMQ/ioredis
  // nhận connection string rỗng, hàng đợi webhook/notification/OA events ngừng xử lý ÂM THẦM (queue
  // module vẫn boot "thành công" nhưng job không bao giờ chạy). .url() chặn ngay ở validate (fail-fast
  // mọi env, không riêng production) — mirror DATABASE_URL.
  REDIS_URL: z.string().url().default('redis://localhost:6379'),

  // JWT
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  // Format `ms` (zeit/ms) mà jsonwebtoken.sign() dùng cho expiresIn — validate ở đây để sai định
  // dạng (vd 'abc', '15 minutes') fail ở boot thay vì throw ở request login/refresh đầu tiên.
  JWT_ACCESS_TTL: z
    .string()
    .regex(/^\d+(ms|s|m|h|d|w|y)$/, "JWT_ACCESS_TTL phải dạng số+đơn vị (vd: 15m, 1h, 30d).")
    .default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),
  // Giây một refresh token vừa xoay còn được dùng lại (nhiều tab refresh cùng lúc, gửi lại khi mất phản
  // hồi) trước khi bị coi là token bị đánh cắp. 0 = tắt ân hạn.
  JWT_REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().int().min(0).max(300).default(30),

  // Zalo Mini App / OA
  ZALO_APP_ID: z.string().default(''), // App ID của Zalo App (developers.zalo.me), không phải ID Mini App
  ZALO_MINIAPP_ID: z.string().default(''), // chỉ để go-live check so với ZALO_APP_ID; link zalo.me/s do web dựng
  ZALO_APP_SECRET: z.string().default(''),
  // "1" = khi Zalo từ chối appsecret_proof thì thử thêm đúng một lượt không proof (cứu hộ nếu Zalo đổi cách tính proof, bật lại không cần build). Mặc định "0": đóng khi lỗi.
  ZALO_PROOF_FALLBACK: z.string().default('0'),
  ZALO_OA_ACCESS_TOKEN: z.string().default(''),
  ZALO_OA_REFRESH_TOKEN: z.string().default(''), // bootstrap; sau đó token mới lưu DB (xoay vòng)
  ZALO_OA_ID: z.string().default(''),
  ZALO_OAUTH_BASE: z.string().default('https://oauth.zaloapp.com'),

  // Đăng nhập Google trên web (OAuth 2.0 + PKCE, modules/auth/web-login). Thiếu một trong hai = tắt: /auth/google/* trả 404, web ẩn nút.
  // Redirect URI khai trong Google Cloud Console: <origin web>/dang-nhap/google (mỗi origin trong CORS_ORIGINS dùng đăng nhập).
  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),
  // Cloudflare Turnstile trước khi gửi mã đăng nhập qua email (web; Mini App đăng nhập Zalo nên không đi đường này). Chỉ bật khi
  // TURNSTILE_ENABLED=true VÀ có đủ hai khoá; thiếu khoá thì tắt (không chặn đăng nhập). Xem modules/auth/web-login/turnstile.ts.
  TURNSTILE_ENABLED: z.string().default(''),
  TURNSTILE_SITE_KEY: z.string().default(''),
  TURNSTILE_SECRET_KEY: z.string().default(''),
  // Đăng nhập web bằng số điện thoại + mã OTP (W300). PHONE_OTP_ENABLED chỉ `true`/`1` mới bật; mặc định TẮT: /auth/phone-otp/* trả 404 và không gửi gì.
  // PHONE_OTP_SENDER=fake chỉ có tác dụng ngoài production (bản giả ghi log, không gửi ra ngoài); không đặt hoặc kênh chưa đủ cấu hình thì dùng ZNS nháp, không gửi tin nào.
  PHONE_OTP_ENABLED: z.string().default(''),
  PHONE_OTP_SENDER: z.string().default(''),
  // Kênh gửi mã SĐT: fake (mặc định, chỉ ngoài production) | mss (route login-otp/send của MSS qua MssClient) | zns (Zalo ZNS, cần PHONE_OTP_ZNS_TEMPLATE_ID, tham số mẫu `otp`).
  PHONE_OTP_CHANNEL: z.string().default(''),
  PHONE_OTP_ZNS_TEMPLATE_ID: z.string().default(''),
  // Gắn SĐT bằng mã (tubu-r60), chỉ kênh zns: mẫu riêng cho mã gắn số (tham số `otp`, chữ không được là "mã đăng nhập") và mẫu báo "số vừa gắn vào một tài khoản"
  // (tham số `time`). Thiếu mẫu mã gắn số thì kênh zns không mở được tính năng gắn số; thiếu mẫu báo thì gắn được nhưng không gửi tin báo.
  PHONE_OTP_ZNS_LINK_TEMPLATE_ID: z.string().default(''),
  PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID: z.string().default(''),
  // Super admin tiền lương: CSV số điện thoại (đã xác minh) được đổi đơn giá/điều chỉnh/mở lại/chốt/đánh dấu đã trả lương. Rỗng = tắt, mọi ADMIN làm như cũ. Xem common/super-admin.ts.
  STAFF_SUPER_ADMIN_PHONES: z.string().default(''),
  // CSKH quick-reply/auto-reply: token tĩnh verify webhook OA khi chưa bật chữ ký (thiếu ZALO_OA_SECRET_KEY hoặc ZALO_APP_ID);
  // bật chữ ký thì token bị bỏ qua (xem ZALO_OA_SECRET_KEY bên dưới).
  // Không bắt buộc ở production qua superRefine (tính năng optional, chưa đăng ký webhook thì
  // không set). LƯU Ý: khác PANCAKE_WEBHOOK_SECRET — không có cả token lẫn chữ ký thì ZaloOaWebhookController
  // từ chối MỌI request bằng 401 khi NODE_ENV=production (không silently no-op) — xem
  // zalo-oa-webhook.controller.ts. Chỉ để trống khi CHƯA đăng ký webhook này trên Zalo OA dashboard.
  ZALO_OA_WEBHOOK_SECRET: z.string().default(''),
  // Khoá bí mật của OA (developers.zalo.me > Official Account > Webhook): Zalo ký webhook OA bằng header x-zevent-signature = sha256(appId + thân + timestamp + khoá này). Cần cùng ZALO_APP_ID. Rỗng = chỉ còn token tĩnh ở trên.
  ZALO_OA_SECRET_KEY: z.string().default(''),
  // API Key Zalo tạo khi bấm Cập nhật ở Open APIs (mini.zalo.me/developers): ký webhook Mini App (rút đồng ý/xoá dữ liệu) trong header x-zevent-signature. Rỗng = webhook từ chối mọi request (401).
  ZALO_OPEN_API_KEY: z.string().default(''),
  // Cầu nối Zalo cá nhân (apps/zalo-bridge) cho chat CSKH. URL trống = chưa nối, mọi lệnh trả BRIDGE_NOT_CONFIGURED.
  ZALO_BRIDGE_URL: z.union([z.literal(''), z.string().url()]).default(''),
  ZALO_BRIDGE_SECRET: z.string().default(''),

  // Theo dõi lỗi (Sentry cloud hoặc GlitchTip tự host, cùng DSN). Rỗng = tắt hẳn, SDK không được khởi tạo.
  SENTRY_DSN: z.union([z.literal(''), z.string().url()]).default(''),
  SENTRY_ENVIRONMENT: z.string().default(''), // rỗng = NODE_ENV
  SENTRY_RELEASE: z.string().default(''), // image chưa mang git sha, đặt tay nếu muốn gắn bản phát hành
  // Endpoint /img đổi cỡ ảnh sản phẩm. Thư mục cache (rỗng = thư mục tạm của container), trần dung lượng (MB), host ảnh thêm ngoài
  // Pancake/Cloudinary (cách nhau bằng dấu phẩy; nguồn vẫn phải là ảnh đang có trong sản phẩm/nhãn).
  // Hộp việc admin (GET /admin/ops/inbox): cache kết quả theo phạm vi người xem, và cache riêng cho số gian hàng chờ lập phiếu (ms; 0 = tắt).
  OPS_INBOX_CACHE_TTL_MS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(0).max(600_000).default(20_000)),
  OPS_STORES_TO_SETTLE_TTL_MS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(0).max(3_600_000).default(60_000)),
  IMAGE_CACHE_DIR: z.string().default(''),
  IMAGE_CACHE_MAX_MB: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().max(10_240).default(512)),
  IMAGE_RESIZE_EXTRA_HOSTS: z.string().default(''),
  // Tên cloud Cloudinary của Tubu Tree (cùng giá trị VITE_CLOUDINARY_CLOUD_NAME của Mini App). Có thì chỉ ảnh `https://res.cloudinary.com/<cloud>/image/upload/…` của banner chiến dịch và ảnh gian hàng được đổi cỡ; trống = chỉ kiểm host.
  CLOUDINARY_CLOUD_NAME: z.string().regex(/^[A-Za-z0-9_-]*$/, 'CLOUDINARY_CLOUD_NAME chỉ gồm chữ, số, - và _').default(''),
  // Tải ảnh/video đánh giá có chữ ký theo khách (cờ reviews.upload_signed_enabled/required). Thiếu MỘT trong bốn biến (kèm CLOUDINARY_CLOUD_NAME) thì tính năng
  // tắt êm và mọi luồng giữ như cũ. API secret không bao giờ rời máy chủ; REVIEW_UPLOAD_SECRET (chuỗi ngẫu nhiên dài) băm chủ sở hữu vào public_id.
  CLOUDINARY_API_KEY: z.string().regex(/^[0-9]*$/, 'CLOUDINARY_API_KEY chỉ gồm chữ số').default(''),
  CLOUDINARY_API_SECRET: z.string().regex(/^[A-Za-z0-9_-]*$/, 'CLOUDINARY_API_SECRET chỉ gồm chữ, số, - và _').default(''),
  REVIEW_UPLOAD_SECRET: z
    .string()
    .max(256)
    .default('')
    .refine((v) => v.trim() === '' || v.trim().length >= 32, 'REVIEW_UPLOAD_SECRET phải rỗng (tắt chữ ký tải) hoặc dài ít nhất 32 ký tự (khoá băm chủ sở hữu ảnh).'),
  // Kho video ngắn trên Cloudflare R2 (API S3). Tuỳ chọn: thiếu một biến bắt buộc thì kho tắt êm (VideoStorage.isConfigured() = false,
  // admin tải lên trả 503 có lời báo), API vẫn khởi động. Không lưu video trên VPS.
  R2_ACCOUNT_ID: z.string().regex(/^[A-Za-z0-9]*$/, 'R2_ACCOUNT_ID chỉ gồm chữ và số').default(''),
  R2_ACCESS_KEY_ID: z.string().default(''),
  R2_SECRET_ACCESS_KEY: z.string().default(''),
  R2_BUCKET: z.string().regex(/^[a-z0-9.-]*$/, 'R2_BUCKET chỉ gồm chữ thường, số, - và .').default(''),
  // Gốc URL công khai của bucket (vd https://video.tubutree.com). VideoStorage tự bỏ dấu / cuối khi ghép URL.
  VIDEO_PUBLIC_BASE: z.union([z.literal(''), z.string().url()]).default(''),
  // Chỉ để kiểm thử với MinIO. Trống = https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com.
  R2_ENDPOINT: z.union([z.literal(''), z.string().url()]).default(''),
  // Tên miền được phép làm link hoá đơn VAT (dấu phẩy, `*.x` gồm tên miền con). Trống = danh sách mặc định (common/vat-invoice-url.ts); có giá trị = thay hẳn.
  ALLOWED_VAT_INVOICE_HOSTS: z.string().default(''),
  // Pancake POS
  PANCAKE_BASE_URL: z.string().default('https://pos.pages.fm/api/v1'),
  PANCAKE_API_KEY: z.string().default(''),
  PANCAKE_SHOP_ID: z.string().default(''),
  PANCAKE_WEBHOOK_SECRET: z.string().default(''),
  // PLATFORM-5: ngoài thông báo in-app cho admin, POST JSON báo động sức khoẻ vận hành (Slack/Google Chat/n8n...)
  // tới URL này. Rỗng = chỉ báo in-app.
  OPS_ALERT_WEBHOOK_URL: z.union([z.literal(''), z.string().url()]).default(''),
  // Kênh thứ hai: email qua SMTP, gửi đúng các lần webhook ở trên gửi. Bỏ trống cả bảy biến = tắt. Đã đặt một biến
  // thì phải đủ và đúng (xem config/ops-email-config.ts) — dở dang thì không boot, giống OPS_ALERT_WEBHOOK_URL sai dạng,
  // để deploy dừng ngay thay vì tưởng đã có kênh email mà không gửi được.
  OPS_ALERT_EMAIL_TO: z.string().default(''), // nhiều địa chỉ cách nhau bằng dấu phẩy hoặc chấm phẩy
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.string().default(''), // rỗng = 587 (hoặc 465 khi SMTP_SECURE=true)
  SMTP_SECURE: z.string().default(''), // true/yes/1/on = TLS ngay từ đầu (cổng 465); false/no/0/off = STARTTLS
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  SMTP_FROM: z.string().default(''), // alerts@tubutree.com hoặc Tubu Tree <alerts@tubutree.com>
  // Nhà gửi thư mã đăng nhập: rỗng/smtp = SMTP ở trên; resend = Resend (RESEND_API_KEY + EMAIL_OTP_FROM trên tên miền đã xác minh),
  // Resend lỗi thì gửi lại qua SMTP. Chọn resend mà thiếu khoá thì dùng SMTP và ghi cảnh báo. Xem web-login/email-otp.providers.ts.
  EMAIL_OTP_PROVIDER: z.string().default(''),
  RESEND_API_KEY: z.string().default(''),
  EMAIL_OTP_FROM: z.string().default(''), // Tubu Tree <ma@mail.tubutree.com>
  // Nhãn môi trường ở đầu tiêu đề email ("[Tubu Tree · staging]"); rỗng = dùng NODE_ENV. Staging chạy NODE_ENV=production
  // thì đặt nhãn này để email staging và prod không lẫn nhau.
  OPS_ALERT_ENV_LABEL: z
    .string()
    .max(24, 'OPS_ALERT_ENV_LABEL tối đa 24 ký tự.')
    .regex(/^[^\r\n[\]]*$/, 'OPS_ALERT_ENV_LABEL phải nằm trên một dòng, không chứa [ hoặc ].')
    .default(''),

  // Gomdon (vận đơn đổi hàng BestExpress — thu gom vật liệu tái chế). Tính năng optional:
  // - GOMDON_BASE_URL trống → ở production dùng https://admin.gomdon.com.vn, ở dev/test coi như CHƯA
  //   cấu hình (không bao giờ tự đặt bưu tá thật từ máy dev) — xem gomdon-config.ts.
  // - GOMDON_PHONE/GOMDON_PASSWORD: tài khoản Gomdon (ưu tiên hơn phone/password cũ trong SystemConfig).
  // - GOMDON_WEBHOOK_SECRET: token chia sẻ verify webhook (header x-webhook-token hoặc /webhooks/gomdon/<secret>).
  //   Rỗng ở production thì GomdonWebhookController từ chối MỌI request 401 (fail-closed); production
  //   đã đặt GOMDON_PHONE/GOMDON_PASSWORD mà thiếu secret → không boot (superRefine bên dưới).
  // - GOMDON_WEBHOOK_HMAC_SECRET (tuỳ chọn): webhook_secret Gomdon cấp để ký X-Gomdon-Signature. Trống thì dùng
  //   GOMDON_WEBHOOK_SECRET làm khoá ký; token đường dẫn/header vẫn chạy song song với chữ ký.
  GOMDON_BASE_URL: z.string().default(''),
  GOMDON_PHONE: z.string().default(''),
  GOMDON_PASSWORD: z.string().default(''),
  GOMDON_WEBHOOK_SECRET: z.string().default(''),
  GOMDON_WEBHOOK_HMAC_SECRET: z.string().default(''),
  // Cờ cho đường cũ ?token=<secret> trên URL (lộ qua log proxy/Referer). Mặc định BẬT để Gomdon đã đăng ký URL cũ không đứt;
  // tắt ('false') sau khi đổi URL đã đăng ký sang header x-webhook-token hoặc /webhooks/gomdon/<secret>.
  GOMDON_WEBHOOK_ALLOW_QUERY_TOKEN: z.string().default('true'),
  // Mặc định TẮT. Bật ('true') khi Gomdon đã gửi khoá bằng header (x-webhook-token / Authorization: Bearer) hoặc chữ ký:
  // khoá trên URL (đường dẫn /webhooks/gomdon/<secret> và ?token=) bị từ chối, vì URL lọt vào log truy cập máy chủ.
  GOMDON_WEBHOOK_HEADER_ONLY: z.string().default('false'),

  // ZaloPay merchant
  ZALOPAY_APP_ID: z.string().default(''),
  ZALOPAY_KEY1: z.string().default(''),
  ZALOPAY_KEY2: z.string().default(''),
  // Private Key của Checkout SDK Zalo (Mini App Console > Checkout SDK): ký mac createOrder, kiểm mac/overallMac callback, ký get-status. Rỗng = cổng tắt (503).
  ZALO_CHECKOUT_PRIVATE_KEY: z.string().default(''),
  ZALOPAY_ENDPOINT: z.string().default('https://sb-openapi.zalopay.vn/v2'),
  // Mặc định của ZALOPAY_ENDPOINT là sandbox nên quên đặt khi lên thật sẽ nhận "thanh toán" giả. Production đã cấu hình
  // ZaloPay mà vẫn trỏ sandbox thì không boot, trừ khi cố ý chạy thử (đặt 1).
  ZALOPAY_ALLOW_SANDBOX: z.string().default(''),

  // ZNS
  ZNS_BASE_URL: z.string().default('https://business.openapi.zalo.me'),

  // Accesstrade (Phase 3)
  ACCESSTRADE_BASE_URL: z.string().default('https://api.accesstrade.vn/v1'),
  ACCESSTRADE_TOKEN: z.string().default(''),
  ACCESSTRADE_PUBLISHER_ID: z.string().default(''),
  // Token bí mật chia sẻ để verify webhook postback (chống tự duyệt cashback giả).
  ACCESSTRADE_WEBHOOK_SECRET: z.string().default(''),

  // CORS allowlist (CSV các origin). Ở prod nên cấu hình rõ ràng.
  CORS_ORIGINS: z.string().default(''),
  // Cookie refresh token của web shop (xem modules/auth/refresh-cookie.ts).
  // Đặt 'none' khi web và API KHÁC site (vd tubutree.com vs api-tubu.vn) — lúc đó trình duyệt
  // chỉ gửi cookie nếu SameSite=None, và None bắt buộc đi kèm Secure (code tự bật).
  AUTH_COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  // Để trống nếu web và API cùng host. Đặt '.tubutree.com' để cookie dùng chung mọi subdomain.
  AUTH_COOKIE_DOMAIN: z.string().optional(),
  // Token nội bộ web SSR gửi qua header x-throttle-bypass để được miễn throttle (mọi SSR đi ra từ
  // cùng một IP máy chủ web). Rỗng = tắt hẳn đường miễn. Đặt thì phải đủ dài để không đoán được.
  THROTTLE_BYPASS_TOKEN: z
    .string()
    .refine((v) => v === '' || v.length >= 32, 'THROTTLE_BYPASS_TOKEN phải rỗng hoặc dài ít nhất 32 ký tự.')
    .default(''),
  // Bí mật HMAC cho mã băm SĐT (common/crypto/phone-hmac.ts). Tuỳ chọn và không bao giờ chặn khởi động: trống thì dùng khoá suy ra từ
  // JWT_ACCESS_SECRET; kiểm go-live báo WARN (env.phone_hmac) để đặt khoá riêng.
  PHONE_HMAC_SECRET: z.string().default(''),

  // AI tư vấn 24/7 (§6.14.3) — DeepSeek (chính) + Gemini (dự phòng). Trống → tính năng tự tắt graceful.
  // CẢ HAI đều gọi qua endpoint OpenAI-compatible (/chat/completions, Bearer). Gemini ở đây là
  // proxy OpenAI-compatible (base có /v1), KHÔNG phải native Google generateContent.
  DEEPSEEK_API_KEY: z.string().default(''),
  DEEPSEEK_BASE_URL: z.string().default('https://api.deepseek.com'),
  DEEPSEEK_MODEL: z.string().default('deepseek-chat'),
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_BASE_URL: z.string().default(''),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash'),
  // Gateway Antigravity (cùng cách ChoDeli; xem docs/launch/deploy-rollback-runbook.md mục AI): chỉ dùng khi AI_ADVISOR_PROVIDER=antigravity,
  // kể cả khi URL và KEY đều có. Để trống URL hoặc KEY thì không dùng được. Các số/cờ dưới đây đọc lỏng trong advisor-config.ts
  // (rỗng hoặc sai kiểu → mặc định), nên khai báo là chuỗi để .env gõ nhầm không chặn khởi động.
  ANTIGRAVITY_GATEWAY_URL: z.string().default(''),
  ANTIGRAVITY_GATEWAY_KEY: z.string().default(''),
  ANTIGRAVITY_MODEL: z.string().default(''),
  ANTIGRAVITY_GATEWAY_TIMEOUT_MS: z.string().default(''),
  // '' = tự chọn claude > gemini > deepseek theo provider đã cấu hình (không bao giờ antigravity); đặt rõ thì CHỈ dùng provider đó.
  AI_ADVISOR_PROVIDER: z.enum(['', 'antigravity', 'claude', 'deepseek', 'gemini']).default(''),
  // Model Claude cho AI tư vấn khách, AI lắp combo quà và AI soạn mô tả hàng loạt; trống = claude-sonnet-5-5. Tách khỏi CLAUDE_API_MODEL của Story Studio để hai việc đổi model độc lập.
  AI_ADVISOR_CLAUDE_MODEL: z.string().default(''),
  // Công tắc tắt khẩn cấp: 0/false/off/no tắt AI (Mini App ẩn lối vào nhờ aiAdvisorEnabled ở /config/public).
  AI_ADVISOR_ENABLED: z.string().default(''),
  AI_ADVISOR_GLOBAL_PER_MIN: z.string().default(''),
  AI_ADVISOR_MAX_CONCURRENT: z.string().default(''),
  // Claude trực tiếp: Story Studio (admin soạn kịch bản, Claude > deepseek/gemini) và AI tư vấn khách (provider `claude`, xem AI_ADVISOR_CLAUDE_MODEL).
  // Khoá chỉ đọc ở API, không bao giờ trả ra client. Để trống KEY thì cả hai bỏ bước Claude.
  ANTHROPIC_API_KEY: z.string().default(''),
  CLAUDE_API_MODEL: z.string().default(''),
}).superRefine((env, ctx) => {
  for (const message of dbSessionOptionsIssues(env.DATABASE_URL, env.DB_SESSION_OPTIONS)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['DB_SESSION_OPTIONS'], message });
  }
  const email = resolveOpsEmailConfig(env);
  if (email.state === 'misconfigured') {
    for (const issue of email.issues) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [issue.key], message: issue.message });
  }
  // Fail-closed ở production: bắt buộc khai báo webhook secret để không bị forge.
  if (env.NODE_ENV === 'production') {
    for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
      if (env[key].length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} phải dài ít nhất 32 ký tự ở production. Sinh khoá mới: openssl rand -base64 48 (đổi khoá đang chạy sẽ đăng xuất mọi người dùng, nên làm trước khi mở bán).`,
        });
      }
    }
    for (const key of shortWebhookSecretKeys(env)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [key],
        message: `${key} đã đặt thì phải dài ít nhất ${MIN_WEBHOOK_SECRET_LENGTH} ký tự ở production (route webhook không bị giới hạn tốc độ). Sinh chuỗi mới: openssl rand -hex 32, rồi dán lại đúng y hệt ở phía đối tác.`,
      });
    }
    if (env.ZALOPAY_APP_ID && /sb-openapi|sandbox/i.test(env.ZALOPAY_ENDPOINT) && env.ZALOPAY_ALLOW_SANDBOX !== '1') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ZALOPAY_ENDPOINT'],
        message:
          'ZALOPAY_ENDPOINT đang là sandbox trong khi ZALOPAY_APP_ID đã đặt: khách sẽ thanh toán giả. Đặt ZALOPAY_ENDPOINT=https://openapi.zalopay.vn/v2 (điền cả khoá thật), hoặc ZALOPAY_ALLOW_SANDBOX=1 nếu cố ý chạy thử.',
      });
    }
    if (!env.PANCAKE_WEBHOOK_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PANCAKE_WEBHOOK_SECRET'],
        message: 'PANCAKE_WEBHOOK_SECRET không được rỗng ở production.',
      });
    }
    // Thiếu khoá Pancake thì app vẫn nhận đơn nhưng không đơn nào tới kho — chặn ngay lúc boot cho lộ ra khi deploy.
    for (const key of ['PANCAKE_API_KEY', 'PANCAKE_SHOP_ID'] as const) {
      if (!env[key]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} không được rỗng ở production (đơn sẽ không bao giờ tới kho Pancake).`,
        });
      }
    }
    if (!env.ACCESSTRADE_WEBHOOK_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ACCESSTRADE_WEBHOOK_SECRET'],
        message: 'ACCESSTRADE_WEBHOOK_SECRET không được rỗng ở production.',
      });
    }
    // Tránh fallback CORS hard-code ở main.ts (chỉ allow tubutree.com + app.tubutree.com
    // — admin/staging subdomain sẽ bị chặn). Bắt buộc khai báo rõ origin allowlist.
    // Parse CSV giống hệt main.ts (split → trim → filter rỗng): check .trim().length===0 thôi
    // không đủ — CORS_ORIGINS="," (rác CSV, dấu phẩy lẻ) qua được check này nhưng vẫn parse ra
    // mảng rỗng ở main.ts, âm thầm rơi về fallback trong khi validate tưởng đã "cấu hình rõ".
    const corsOriginList = env.CORS_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter((o) => o.length > 0);
    if (corsOriginList.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CORS_ORIGINS'],
        message: 'CORS_ORIGINS không được rỗng ở production (CSV danh sách origin được phép).',
      });
    }
    // Gomdon: đã đặt tài khoản (tính năng có thể tự đặt bưu tá thật) thì BẮT BUỘC có secret webhook —
    // thiếu secret thì controller từ chối mọi webhook (401) → đơn thu gom không bao giờ tự sang
    // SHIPPING/DELIVERED mà không ai hay. Chặn ngay lúc boot cho lộ ra khi deploy.
    if (env.GOMDON_PHONE && env.GOMDON_PASSWORD && !env.GOMDON_WEBHOOK_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['GOMDON_WEBHOOK_SECRET'],
        message: 'GOMDON_WEBHOOK_SECRET không được rỗng ở production khi đã đặt GOMDON_PHONE/GOMDON_PASSWORD.',
      });
    }
    // REDIS_URL đã có .url() nên chuỗi rỗng bị chặn ở MỌI env (không tới được đây); check này là
    // phòng thủ thêm cho production (đề phòng .url() bị nới lỏng sau này) + nhất quán với các field
    // bắt buộc khác — bắt buộc khai báo rõ, không im lặng rơi về default localhost trên VM prod.
    if (!env.REDIS_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['REDIS_URL'],
        message: 'REDIS_URL không được rỗng ở production.',
      });
    }
  }
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    throw new Error(`❌ Sai cấu hình môi trường:\n${parsed.error.toString()}`);
  }
  return parsed.data;
}
