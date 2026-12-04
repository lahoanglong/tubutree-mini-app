/* global process, setTimeout, console */
// W245: tái hiện cạn pool khi nhiều khách đặt MỘT món hot (mọi giao dịch xếp hàng chờ khoá một dòng kho).
// Chạy: DATABASE_URL=postgresql://...?connection_limit=20&pool_timeout=30 node scripts/loadtest/pool-exhaust.mjs [khách=300] [giữ_khoá_ms=60] [maxWait] [timeout]
// Cần bảng tạm `w245_stock(id int primary key, n int)`; script tự tạo/xoá. Không chạm bảng nghiệp vụ.
import { PrismaClient } from '@prisma/client';

const [clients = '300', holdMs = '60', maxWait = '5000', timeout = '5000'] = process.argv.slice(2);
const N = Number(clients), HOLD = Number(holdMs);
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '')) {
  console.error('DỪNG: chỉ chạy trên DB local (localhost/127.0.0.1). Script mở 300 giao dịch và tạo/xoá bảng w245_stock.');
  process.exit(2);
}
const prisma = new PrismaClient();
await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS w245_stock(id int primary key, n int not null)');
await prisma.$executeRawUnsafe('INSERT INTO w245_stock VALUES (1, 1000000) ON CONFLICT (id) DO UPDATE SET n = 1000000');

const buy = async () => {
  const t0 = Date.now();
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe('SELECT n FROM w245_stock WHERE id = 1 FOR UPDATE');
      await new Promise((r) => setTimeout(r, HOLD));
      await tx.$executeRawUnsafe('UPDATE w245_stock SET n = n - 1 WHERE id = 1');
    }, { maxWait: Number(maxWait), timeout: Number(timeout) });
    return { ok: true, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, code: e?.code ?? 'ERR', ms: Date.now() - t0 };
  }
};

const t0 = Date.now();
const res = await Promise.all(Array.from({ length: N }, buy));
const ok = res.filter((r) => r.ok).map((r) => r.ms).sort((a, b) => a - b);
const fail = res.filter((r) => !r.ok);
const byCode = {};
for (const f of fail) byCode[f.code] = (byCode[f.code] ?? 0) + 1;
const p = (q) => ok[Math.min(ok.length - 1, Math.floor(ok.length * q))] ?? null;
console.log(JSON.stringify({ clients: N, holdMs: HOLD, maxWait: Number(maxWait), timeout: Number(timeout), ok: ok.length, failed: fail.length, byCode, p50: p(0.5), p95: p(0.95), max: ok.at(-1) ?? null, wallMs: Date.now() - t0 }));
await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS w245_stock');
await prisma.$disconnect();
