# syntax=docker/dockerfile:1
# ──────────────────────────────────────────────────────────────
# Tubu Tree API (NestJS) — multi-stage build cho pnpm monorepo.
# Build context = ROOT của monorepo (d:/tubutree-mini-app).
#   docker build -f apps/api/Dockerfile -t tubutree-api .
# ──────────────────────────────────────────────────────────────
FROM node:22-alpine AS builder
RUN apk add --no-cache openssl
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate
WORKDIR /app

# Manifests trước để tận dụng cache layer khi cài deps.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api

RUN pnpm install --frozen-lockfile
# shared-types (api phụ thuộc) → prisma client → build nest
RUN pnpm --filter @tubutree/shared-types build
RUN pnpm --filter @tubutree/api exec prisma generate
RUN pnpm --filter @tubutree/api build
# scripts/blog-source.ts (blog:import-articles, blog:inventory) đọc bảng chuyển hướng của web; thiếu ba tệp này thì hai lệnh đó chết khi docker exec.
COPY apps/web/src/lib/legacy-wp-redirects.ts apps/web/src/lib/legacy-wp-product-map.json apps/web/src/lib/blog-migrated-posts.json ./apps/web/src/lib/
COPY docs/2026-12-27-an-149-mon-cho-deli/danh-sach.json ./docs/2026-12-27-an-149-mon-cho-deli/
# scripts/review-loc.ts nạp bộ đọc tệp của sàn.
COPY scripts/ops/shopee-doc-tep/doc-bang.mjs ./scripts/ops/shopee-doc-tep/

# ──────────────────────────────────────────────────────────────
FROM node:22-alpine AS runner
RUN apk add --no-cache openssl tzdata
# Mặc định corepack cất pnpm trong ~/.cache của người chạy lệnh prepare (root): user node không thấy, sẽ tải lại pnpm từ
# npm mỗi lần `pnpm exec prisma migrate deploy` / seed (hỏng khi mất mạng). Đặt kho chung và chown lúc build.
ENV COREPACK_HOME=/opt/corepack
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate && chown -R node:node /opt/corepack
WORKDIR /app
ENV NODE_ENV=production
# Mốc "đầu ngày" của Date local và cron không có timeZone theo giờ VN (cần tzdata trên alpine).
ENV TZ=Asia/Ho_Chi_Minh

# Copy nguyên cây đã build (node_modules pnpm symlink giữ nguyên trong /app).
COPY --from=builder /app ./

WORKDIR /app/apps/api
# API chỉ ghi file vào cache ảnh đổi cỡ (IMAGE_CACHE_DIR, mặc định /tmp/tubu-img-cache). Compose PROD gắn volume bền vào đúng thư mục này:
# volume mới lấy chủ sở hữu từ thư mục có sẵn trong image, nên phải tạo và chown cho node ở đây (thiếu thì Docker tạo điểm gắn của root,
# node không ghi được, mọi lần /img phải đổi cỡ lại, chỉ còn log cảnh báo). Ảnh upload đi thẳng Cloudinary, log ra stdout, Prisma engine nằm sẵn trong node_modules, nên
# cây /app để root sở hữu, chỉ đọc được với node. Thêm đường ghi file khác thì chown thư mục đó ở đây, đừng chạy root.
RUN mkdir -p /tmp/tubu-img-cache && chown node:node /tmp/tubu-img-cache
# sharp (đổi cỡ ảnh): `pnpm install --frozen-lockfile` ở stage builder (alpine) lấy @img/sharp-linuxmusl-x64 và libvips-linuxmusl-x64 có sẵn
# trong pnpm-lock.yaml; cả cây /app (kèm node_modules) được chép sang đây nên không cần cài thêm gói hệ thống.
USER node
EXPOSE 3001

# Áp migration (idempotent) rồi khởi động API. Deploy chuẩn (tools/deploy/deploy.sh) đã migrate
# bằng image mới trước khi thay container, nên ở đây thường là "No pending migrations"; giữ lại làm
# lưới an toàn khi container được dựng theo đường khác (restore DB cũ, chạy tay `up -d`).
CMD ["sh", "-c", "pnpm exec prisma migrate deploy && node dist/main.js"]
