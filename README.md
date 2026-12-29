# Monorepo

## Yêu cầu

Node ≥ 22.22, pnpm 9, Docker.

## Cài đặt

```bash
pnpm install
cp apps/api/.env.example apps/api/.env
pnpm dev:infra     # Postgres và Redis bằng Docker
pnpm db:generate
pnpm db:migrate
pnpm db:seed
pnpm dev
```

## Kiểm tra

```bash
pnpm lint
pnpm typecheck
pnpm test:ci       # test đơn vị
pnpm test:ops      # test cho scripts/
pnpm --filter @tubutree/e2e test   # Playwright
```
