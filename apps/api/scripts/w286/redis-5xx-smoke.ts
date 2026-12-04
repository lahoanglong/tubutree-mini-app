/**
 * W286: Lua + hgetall thật trên Redis localhost. Hai "instance" (hai Queue = hai kết nối, hai cửa sổ, hai service) cùng ghi lỗi 5xx; mỗi bên phải đọc ra TỔNG.
 * Chạy: REDIS_URL=redis://localhost:… tsx scripts/w286/redis-5xx-smoke.ts   (chỉ localhost)
 */
import { Queue } from 'bullmq';
import { ServerErrorWindow, SERVER_ERROR_MAX_KEYS_PER_MINUTE } from '../../src/modules/ops/server-error-window';
import { ServerErrorSharedService } from '../../src/modules/ops/server-error-shared.service';

const url = process.env.REDIS_URL ?? '';
if (!/\/\/(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error('Chỉ chạy với Redis localhost.');
const must = (ok: boolean, msg: string) => {
  if (!ok) throw new Error(msg);
};

async function main() {
  const u = new URL(url);
  const conn = { host: u.hostname, port: Number(u.port) };
  const mk = async (mode: string) => {
    const queue = new Queue('w286-smoke', { connection: conn });
    const win = new ServerErrorWindow(new Date(Date.now() - 3_600_000));
    const svc = new ServerErrorSharedService({ get: async () => mode } as never, queue);
    (svc as unknown as { window: unknown }).window = win;
    svc.onModuleInit();
    await svc.refresh();
    return { queue, win, svc };
  };
  const a = await mk('redis');
  const b = await mk('redis');
  const m = await mk('memory');
  await new Promise((r) => setTimeout(r, 300));
  const now = new Date();
  for (let i = 0; i < 30; i++) a.win.record('GET /api/a', 500, now);
  for (let i = 0; i < 20; i++) b.win.record('GET /api/a', 503, now);
  for (let i = 0; i < SERVER_ERROR_MAX_KEYS_PER_MINUTE + 10; i++) b.win.record(`POST /api/r${i}`, 500, now);
  m.win.record('GET /api/solo', 500, now);
  await new Promise((r) => setTimeout(r, 800));
  const total = 30 + 20 + SERVER_ERROR_MAX_KEYS_PER_MINUTE + 10;
  const sa = await a.win.snapshotAsync(now, 3);
  const sb = await b.win.snapshotAsync(now, 3);
  const sm = await m.win.snapshotAsync(now, 3);
  console.log(JSON.stringify({ a: sa.total, b: sb.total, memoryMode: sm.total, top: sa.routes[0] }));
  must(sa.total === total && sb.total === total, `tổng phải là ${total}, nhận ${sa.total}/${sb.total}`);
  must(sa.routes[0]!.route === 'GET /api/a' && sa.routes[0]!.count === 50, 'route đầu phải là GET /api/a = 50');
  must(sm.total === 1, 'chế độ memory chỉ thấy số của mình');
  for (const x of [a, b, m]) {
    x.svc.onModuleDestroy();
    await x.queue.close();
  }
  console.log('OK');
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
