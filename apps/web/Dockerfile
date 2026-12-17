# syntax=docker/dockerfile:1
# ──────────────────────────────────────────────────────────────
# Tubu Tree Web (Next.js 15 standalone) — pnpm monorepo.
# Build context = ROOT monorepo:
#   docker build -f apps/web/Dockerfile -t tubutree-web \
#     --build-arg NEXT_PUBLIC_API_BASE_URL=https://api.<domain>/api \
#     --build-arg NEXT_PUBLIC_ZALO_APP_ID=<app id> --build-arg NEXT_PUBLIC_ZALO_MINIAPP_ID=<mini app id> .
# NEXT_PUBLIC_ZALO_APP_ID và NEXT_PUBLIC_ZALO_MINIAPP_ID bắt buộc, khác nhau, chỉ gồm chữ số: build dừng nếu rỗng, trùng hoặc không phải số (xem bước kiểm tra bên dưới).
# ──────────────────────────────────────────────────────────────
FROM node:22-alpine AS builder
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate
WORKDIR /app

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/web ./apps/web

RUN pnpm install --frozen-lockfile
RUN pnpm --filter @tubutree/shared-types build

# NEXT_PUBLIC_* phải có lúc BUILD (nhúng vào client bundle).
ARG NEXT_PUBLIC_API_BASE_URL
ARG NEXT_PUBLIC_ZALO_APP_ID
ARG NEXT_PUBLIC_ZALO_MINIAPP_ID
ARG NEXT_PUBLIC_ZALO_OA_ID
ARG NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME
ARG NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_TENANT_ROOT_DOMAIN
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_SENTRY_ENVIRONMENT
ARG NEXT_PUBLIC_REF_CROSS_HOST_COOKIE
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
ENV NEXT_PUBLIC_ZALO_APP_ID=$NEXT_PUBLIC_ZALO_APP_ID
ENV NEXT_PUBLIC_ZALO_MINIAPP_ID=$NEXT_PUBLIC_ZALO_MINIAPP_ID
ENV NEXT_PUBLIC_ZALO_OA_ID=$NEXT_PUBLIC_ZALO_OA_ID
ENV NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME=$NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME
ENV NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET=$NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL
ENV NEXT_PUBLIC_TENANT_ROOT_DOMAIN=$NEXT_PUBLIC_TENANT_ROOT_DOMAIN
ENV NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN
ENV NEXT_PUBLIC_SENTRY_ENVIRONMENT=$NEXT_PUBLIC_SENTRY_ENVIRONMENT
ENV NEXT_PUBLIC_REF_CROSS_HOST_COOKIE=$NEXT_PUBLIC_REF_CROSS_HOST_COOKIE
# Origin được nhúng /san-pham/_preview (CSP frame-ancestors, ghi vào routes-manifest lúc build). Rỗng hoặc sai dạng = không ai nhúng được.
ARG MSS_PREVIEW_FRAME_ANCESTORS
ENV MSS_PREVIEW_FRAME_ANCESTORS=$MSS_PREVIEW_FRAME_ANCESTORS
ENV NEXT_STANDALONE=1

# NEXT_PUBLIC_SITE_URL là gốc của canonical, sitemap, robots, og:url và JSON-LD (nhúng lúc build). Thiếu hoặc trỏ host app.* thì mọi trang
# khai canonical sai host mà build vẫn xanh, và công cụ tìm kiếm gom về host trùng lặp. Dừng ở đây để lỗi hiện lúc deploy.
RUN site_url="$(printf '%s' "${NEXT_PUBLIC_SITE_URL%/}" | tr '[:upper:]' '[:lower:]')"; \
    case "$site_url" in \
      "") echo "LOI: NEXT_PUBLIC_SITE_URL rong. Dat NEXT_PUBLIC_SITE_URL=https://tubutree.com trong .env roi build lai (canonical, sitemap, og:url khong duoc roi ve host app.)." >&2; exit 1;; \
      https://app.*) echo "LOI: NEXT_PUBLIC_SITE_URL tro host app. ($NEXT_PUBLIC_SITE_URL). Dat https://tubutree.com (host chinh) roi build lai." >&2; exit 1;; \
      https://*[!A-Za-z0-9.:-]*) echo "LOI: NEXT_PUBLIC_SITE_URL chi duoc la https://<host>, khong kem duong dan hay dau cach ($NEXT_PUBLIC_SITE_URL)." >&2; exit 1;; \
      https://*) ;; \
      *) echo "LOI: NEXT_PUBLIC_SITE_URL phai bat dau bang https:// ($NEXT_PUBLIC_SITE_URL)." >&2; exit 1;; \
    esac

# Thiếu App ID thì bundle bị nhúng chuỗi rỗng: build vẫn xanh nhưng mọi nút đăng nhập Zalo trên web đều hỏng. Dừng ở đây
# để lỗi hiện lúc deploy, không đợi tới khi khách không đăng nhập được. Bản thử không dùng Zalo mới đặt
# ALLOW_EMPTY_ZALO_APP_ID=1 (khi đó web hiện thông báo "chưa cấu hình" thay cho nút đăng nhập, và ẩn nút "Mở trên Zalo").
# Hai ID là hai thứ khác nhau: App ID (developers.zalo.me, OAuth) và Mini App ID (link zalo.me/s/<id>). Trùng nhau nghĩa là
# một trong hai đang sai, nên dừng luôn.
ARG ALLOW_EMPTY_ZALO_APP_ID
# Kiểm dạng số và trùng nhau chạy TRƯỚC kiểm rỗng, để ALLOW_EMPTY_ZALO_APP_ID=1 (chỉ bỏ qua việc rỗng) không che được ID sai.
RUN case "$NEXT_PUBLIC_ZALO_APP_ID" in *[!0-9]*) \
      echo "LOI: NEXT_PUBLIC_ZALO_APP_ID khong phai chuoi so. ID Zalo chi gom chu so; kiem tra ZALO_APP_ID trong .env (loi go nham, dau nhay, khoang trang)." >&2; exit 1;; \
    esac; \
    case "$NEXT_PUBLIC_ZALO_MINIAPP_ID" in *[!0-9]*) \
      echo "LOI: NEXT_PUBLIC_ZALO_MINIAPP_ID khong phai chuoi so. ID Zalo chi gom chu so; kiem tra ZALO_MINIAPP_ID trong .env (loi go nham, dau nhay, khoang trang)." >&2; exit 1;; \
    esac; \
    if [ -n "$NEXT_PUBLIC_ZALO_APP_ID" ] && [ "$NEXT_PUBLIC_ZALO_APP_ID" = "$NEXT_PUBLIC_ZALO_MINIAPP_ID" ]; then \
      echo "LOI: ZALO_APP_ID trung ZALO_MINIAPP_ID. ZALO_APP_ID phai la App ID cua ung dung tren developers.zalo.me (dang nhap web, lam moi token OA); ZALO_MINIAPP_ID la ID cua Mini App, chi dung cho link zalo.me/s/<id>. Doi mot trong hai (docs/GO-LIVE-KEYS.md muc 2, buoc B)." >&2; \
      exit 1; \
    fi; \
    if [ "$NEXT_PUBLIC_ZALO_APP_ID" = "2070857098114207963" ]; then \
      echo "LOI: NEXT_PUBLIC_ZALO_APP_ID dang la ID Mini App production (2070857098114207963). Dat ZALO_APP_ID la App ID cua ung dung tren developers.zalo.me (docs/GO-LIVE-KEYS.md muc 2, buoc B)." >&2; \
      exit 1; \
    fi; \
    if [ -z "$NEXT_PUBLIC_ZALO_APP_ID" ] || [ -z "$NEXT_PUBLIC_ZALO_MINIAPP_ID" ]; then \
      if [ "$ALLOW_EMPTY_ZALO_APP_ID" = "1" ]; then \
        echo "CANH BAO: NEXT_PUBLIC_ZALO_APP_ID hoac NEXT_PUBLIC_ZALO_MINIAPP_ID rong - web se khong dang nhap duoc bang Zalo hoac khong co nut Mo tren Zalo." >&2; \
      else \
        echo "LOI: NEXT_PUBLIC_ZALO_APP_ID hoac NEXT_PUBLIC_ZALO_MINIAPP_ID rong. Dat ZALO_APP_ID (App ID cua ung dung tren developers.zalo.me, dung cho dang nhap) va ZALO_MINIAPP_ID (ID cua Mini App, chi dung cho link zalo.me/s) trong .env (docs/GO-LIVE-KEYS.md muc 2) roi build lai; chi bo qua bang ALLOW_EMPTY_ZALO_APP_ID=1 cho ban thu khong dung Zalo." >&2; \
        exit 1; \
      fi; \
    fi
# Ba biến dưới chỉ làm mất tính năng (nút Zalo OA, tải ảnh lên Cloudinary rơi về ảnh nén), không làm hỏng đăng nhập: cảnh báo, không dừng build.
RUN for v in NEXT_PUBLIC_ZALO_OA_ID NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET; do \
      eval "val=\$$v"; \
      if [ -z "$val" ]; then echo "CANH BAO: $v rong - tinh nang tuong ung tren web se tat." >&2; fi; \
    done
# Máy 8 GB thì heap mặc định của Node khoảng 2 GB, bước kiểm kiểu của next build vượt mức đó và dừng vì hết bộ nhớ.
# Biến chỉ nằm ở stage builder: stage runner bên dưới không nhận.
ENV NODE_OPTIONS=--max-old-space-size=3584
RUN pnpm --filter @tubutree/web build

# ──────────────────────────────────────────────────────────────
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

# Standalone output (rooted ở monorepo) + static assets.
# (web hiện không có thư mục public/ — thêm COPY public nếu sau này có.)
COPY --from=builder --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=builder --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static

# Không chạy bằng root. Web ghi ra đĩa ở hai chỗ: .next/cache (Data Cache của fetch) và .next/server/app (ISR ghi lại
# trang tĩnh khi revalidate). Thư mục thuộc root thì mọi lần ghi lỗi EACCES (log đầy cảnh báo, trang nào cũng gọi API lại).
# .next/server/app đã thuộc node nhờ COPY --chown ở trên; .next/cache không nằm trong standalone nên tạo ở đây, và chỉ chown
# đúng thư mục này (chown -R lên cả .next sẽ nhân đôi layer của mọi file đã COPY).
RUN mkdir -p apps/web/.next/cache && chown node:node apps/web/.next/cache
USER node

EXPOSE 3000
CMD ["node", "apps/web/server.js"]
