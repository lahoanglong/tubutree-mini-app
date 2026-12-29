# Hướng dẫn cho agent

Cài đặt và chạy test: xem [README.md](README.md).

Nếu máy có thư mục `tubutree-tai-lieu-noi-bo` cạnh bản checkout chính, đọc `AGENTS.md` trong đó trước khi sửa mã.

## Trước khi đẩy nhánh

Chạy `pnpm lint:parity` và `node scripts/ci/wave-preflight/index.mjs`.

## Giao diện

Trước khi sửa màn hình, đọc `.claude/skills/tubu-ui/SKILL.md` và `DESIGN.md`. Chữ hiển thị thêm vào `packages/app-core/src/shop-copy.ts`.
