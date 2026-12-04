/**
 * W285: HAI tiến trình Node thật dùng chung Postgres + Redis cục bộ. Tiến trình A ghi `set()` một cờ, tiến trình B (đã cache cờ) đọc lại.
 * Chạy: DATABASE_URL=postgresql://…@localhost:…/… REDIS_URL=redis://localhost:… tsx scripts/w285/two-process.ts
 * Chỉ chạy với DB và Redis localhost. Chương trình cha spawn hai con (`child A|B`) và điều khiển qua stdin/stdout từng dòng JSON.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { Queue } from 'bullmq';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ConfigInvalidationBus, CONFIG_CROSS_INVALIDATE_KEY } from '../../src/modules/system-config/config-invalidation-bus';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';

const KEY = 'flash_sale.enabled';
const redisUrl = process.env.REDIS_URL ?? '';
const dbUrl = process.env.DATABASE_URL ?? '';
if (!/\/\/(localhost|127\.0\.0\.1)[:/]/.test(redisUrl) || !/@(localhost|127\.0\.0\.1)[:/]/.test(dbUrl)) throw new Error('Chỉ chạy với DB và Redis localhost.');

async function child(): Promise<void> {
  const u = new URL(redisUrl);
  const queue = new Queue('notifications', { connection: { host: u.hostname, port: Number(u.port) } });
  const prisma = new PrismaService();
  await prisma.$connect();
  const bus = new ConfigInvalidationBus(queue);
  const svc = new SystemConfigService(prisma, undefined, bus);
  bus.onModuleInit();
  await new Promise((r) => setTimeout(r, 300));
  const reply = (o: unknown) => process.stdout.write(`${JSON.stringify(o)}\n`);
  reply({ ready: true });
  const rl = createInterface({ input: process.stdin });
  rl.on('line', async (line) => {
    const cmd = JSON.parse(line) as { op: string; key?: string; value?: unknown };
    if (cmd.op === 'get') reply({ op: 'get', value: await svc.get(cmd.key!, null) });
    if (cmd.op === 'set') {
      await svc.set(cmd.key!, cmd.value as boolean, 'w285');
      reply({ op: 'set' });
    }
    if (cmd.op === 'quit') {
      await bus.onModuleDestroy();
      await queue.close();
      await prisma.$disconnect();
      process.exit(0);
    }
  });
}

interface Child {
  proc: ChildProcessWithoutNullStreams;
  ready: Promise<void>;
  call: (c: object) => Promise<{ value?: unknown }>;
}

function spawnChild(name: string): Child {
  const proc = spawn('npx', ['tsx', __filename, 'child', name], { env: process.env, stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting: ((o: { ready?: boolean; value?: unknown }) => void)[] = [];
  let markReady: () => void = () => undefined;
  const ready = new Promise<void>((r) => {
    markReady = r;
  });
  createInterface({ input: proc.stdout }).on('line', (l) => {
    try {
      const o = JSON.parse(l) as { ready?: boolean; value?: unknown };
      if (o.ready) markReady();
      else waiting.shift()?.(o);
    } catch {
      /* dòng log khác */
    }
  });
  const call = (c: object) =>
    new Promise<{ value?: unknown }>((res) => {
      waiting.push(res);
      proc.stdin.write(`${JSON.stringify(c)}\n`);
    });
  return { proc, ready, call };
}

async function setFlag(prisma: PrismaService, key: string, value: boolean): Promise<void> {
  await prisma.systemConfig.upsert({ where: { key }, update: { value }, create: { key, value, category: key.split('.')[0]! } });
}

async function scenario(crossOn: boolean, prisma: PrismaService): Promise<{ bBefore: unknown; bAfter: unknown; aAfter: unknown }> {
  await setFlag(prisma, KEY, true);
  await setFlag(prisma, CONFIG_CROSS_INVALIDATE_KEY, crossOn);
  const a = spawnChild('A');
  const b = spawnChild('B');
  await Promise.all([a.ready, b.ready]);
  const bBefore = (await b.call({ op: 'get', key: KEY })).value; // B nạp cache = true
  await a.call({ op: 'set', key: KEY, value: false }); // A tắt khẩn
  await new Promise((r) => setTimeout(r, 400));
  const bAfter = (await b.call({ op: 'get', key: KEY })).value;
  const aAfter = (await a.call({ op: 'get', key: KEY })).value;
  a.proc.stdin.write('{"op":"quit"}\n');
  b.proc.stdin.write('{"op":"quit"}\n');
  await new Promise((r) => setTimeout(r, 800));
  return { bBefore, bAfter, aAfter };
}

async function parent(): Promise<void> {
  const prisma = new PrismaService();
  await prisma.$connect();
  const off = await scenario(false, prisma);
  const on = await scenario(true, prisma);
  console.log(JSON.stringify({ crossOff: off, crossOn: on }));
  const must = (ok: boolean, msg: string) => {
    if (!ok) throw new Error(msg);
  };
  must(off.bBefore === true && off.aAfter === false, 'cờ tắt: A phải thấy false');
  must(off.bAfter === true, 'cờ tắt: B phải còn cache cũ (hành vi cũ)');
  must(on.bBefore === true && on.aAfter === false, 'cờ bật: A phải thấy false');
  must(on.bAfter === false, 'cờ bật: B phải thấy false ngay');
  await prisma.$disconnect();
  console.log('OK');
  process.exit(0);
}

void (process.argv[2] === 'child' ? child() : parent()).catch((e) => {
  console.error(e);
  process.exit(1);
});
