/**
 * Kéo bù đơn chat (Zalo) mà webhook và lượt kéo dự phòng đã bỏ sót, nạp vào `external_orders`. KHÔNG tạo claim, KHÔNG cộng điểm, KHÔNG gửi tin: cron 30 phút
 * xét từng đơn theo luật đang chạy (mốc bắt đầu, tuổi đơn, vận đơn, trần tháng). Khai nguồn trong `pancake.order_source_map.chatSources` TRƯỚC.
 *
 *   npx tsx scripts/backfill-chat-orders.ts --source=<mã nguồn> --since=YYYY-MM-DD --out=<kế-hoạch.json>
 *     Mặc định CHẠY THỬ: GET Pancake, chỉ đọc DB, in số đếm và điểm ước tính. Tệp kế hoạch chỉ có id đơn, không có dữ liệu khách.
 *   npx tsx scripts/backfill-chat-orders.ts --apply --plan-file=<kế-hoạch.json> --out=<nhật-ký.jsonl> --confirm-db=<nhãn DB> [--limit=N]
 *     NẠP đúng các đơn của kế hoạch, đọc lại bản mới nhất từ Pancake. KHÔNG chạy trên PROD khi chưa có lệnh của chủ. Chạy lại chỉ nạp đơn còn thiếu.
 *   npx tsx scripts/backfill-chat-orders.ts --undo --plan-file=<nhật-ký.jsonl> --out=<bản-sao.jsonl> --confirm-db=<nhãn DB>
 *     Xoá đúng các dòng lượt đó đã tạo, trừ đơn đã đổi hoặc claim đã có người nhận hay duyệt: in claimId để xử lý ở màn Đơn ngoài app.
 *
 * Trong container API chỉ ghi được vào /tmp và tệp ở đó mất khi thay container: `docker cp` nhật ký ra máy chủ NGAY SAU --apply.
 * DB từ xa (kể cả từ trong container API) cần thêm --allow-remote. Mọi request Pancake không phải GET bị chặn.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import type { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import type { Env } from '../src/config/env.validation';
import {
  estimateChatPoints,
  ordersToStore,
  pullSourceOrders,
  selectMissingChatOrders,
  storeMissingChatOrders,
  undoChatOrderBackfill,
  type JournalLine,
} from '../src/modules/external-points/chat-order-backfill';
import { assertGetOnly } from '../src/modules/integrations/pancake/pancake-self-edit-probe';
import { PancakeClient } from '../src/modules/integrations/pancake/pancake.client';
import { SystemConfigService } from '../src/modules/system-config/system-config.service';
import type { PrismaService } from '../src/prisma/prisma.service';

const PANCAKE_BASE_URL_DEFAULT = 'https://pos.pages.fm/api/v1';

interface Plan {
  version: 1;
  source: string;
  since: string;
  ids: string[];
}

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name: string) => process.argv.includes(`--${name}`);
const vn = (n: number) => n.toLocaleString('vi-VN');
const scrub = (msg: string): string => msg.replace(/api_key=[^&\s"']+/gi, 'api_key=***');

function pancake(): PancakeClient {
  const env = {
    get: (k: string) => (k === 'PANCAKE_BASE_URL' ? process.env.PANCAKE_BASE_URL || PANCAKE_BASE_URL_DEFAULT : (process.env[k] ?? '')),
  } as unknown as ConfigService<Env, true>;
  const client = new PancakeClient(env);
  if (!client.isConfigured()) throw new Error('Pancake chưa cấu hình (PANCAKE_API_KEY/PANCAKE_SHOP_ID)');
  assertGetOnly((client as unknown as { http: Parameters<typeof assertGetOnly>[0] }).http);
  return client;
}

function sourceAndSince(source: unknown, since: unknown): { source: string; since: Date } {
  if (typeof source !== 'string' || !/^-?\d+$/.test(source)) throw new Error('Cần --source=<mã nguồn Pancake, số nguyên>');
  const at = typeof since === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(since) ? new Date(`${since}T00:00:00+07:00`) : null;
  if (!at || Number.isNaN(at.getTime())) throw new Error('Cần --since=YYYY-MM-DD (ngày Việt Nam)');
  return { source, since: at };
}

function readPlan(file: string): Plan {
  const p = JSON.parse(readFileSync(file, 'utf8')) as Partial<Plan> | null;
  if (p?.version !== 1 || !Array.isArray(p.ids) || !p.ids.every((i) => typeof i === 'string' && i !== '')) throw new Error('Không phải tệp kế hoạch kéo bù đơn chat');
  return p as Plan;
}

function readJournal(file: string): JournalLine[] {
  const lines = readFileSync(file, 'utf8').split('\n').filter((l) => l.trim());
  return lines.map((l) => {
    const j = JSON.parse(l) as Partial<JournalLine>;
    if (typeof j.rowId !== 'string' || !j.rowId || typeof j.pancakeOrderId !== 'string' || j.pancakeUpdatedAt === undefined) throw new Error('Không phải nhật ký của --apply');
    return j as JournalLine;
  });
}

async function dryRun(prisma: PrismaService, config: SystemConfigService, out: string, label: string) {
  const { source, since } = sourceAndSince(arg('source'), arg('since'));
  const pulled = await pullSourceOrders(pancake(), source, since);
  const { missing, skipped } = await selectMissingChatOrders(prisma, config, pulled, since);
  const est = await estimateChatPoints(prisma, config, missing, new Date());
  const plan: Plan = { version: 1, source, since: arg('since')!, ids: ordersToStore(missing, est).map((o) => String(o['id'])) };
  writeFileSync(out, `${JSON.stringify(plan, null, 2)}\n`, { flag: 'wx' });
  console.log(`Pancake trả ${vn(pulled.length)} đơn. Sẽ nạp ${vn(plan.ids.length)} đơn. Bỏ qua: ${JSON.stringify(skipped)}`);
  console.log('Điểm ước tính nếu nạp bây giờ (cron quyết sau, tính vào trần tháng này):');
  for (const [k, g] of Object.entries(est.groups)) console.log(`  ${k}: ${vn(g.orders)} đơn, ${vn(g.points)} điểm`);
  console.log(`  Không được điểm: ${JSON.stringify(est.skipped)}`);
  console.log(`  Không nạp ${vn(est.expired.length)} đơn chưa có thành viên đã quá hạn giữ điểm; hạn giữ gần nhất của các đơn còn lại: ${est.firstHoldEnds ?? 'không có'}`);
  console.log(`Kế hoạch: ${out}\nNhãn cho --confirm-db: ${label}\nChạy thử, chưa ghi DB.`);
}

async function apply(prisma: PrismaService, config: SystemConfigService, planFile: string, out: string) {
  const plan = readPlan(planFile);
  const { source, since } = sourceAndSince(plan.source, plan.since);
  const rawLimit = arg('limit');
  const limit = rawLimit === undefined ? Infinity : Number(rawLimit);
  if (rawLimit !== undefined && (!Number.isInteger(limit) || limit < 1)) throw new Error('--limit phải là số nguyên dương');
  writeFileSync(out, '', { flag: 'wx' });
  const wanted = new Set(plan.ids);
  const pulled = (await pullSourceOrders(pancake(), source, since)).filter((o) => wanted.has(String(o['id'])));
  const { missing, skipped } = await selectMissingChatOrders(prisma, config, pulled, since);
  // Tính lại lúc nạp: từ lúc lập kế hoạch có thể đã thêm đơn quá hạn giữ điểm.
  const est = await estimateChatPoints(prisma, config, missing, new Date());
  const todo = ordersToStore(missing, est);
  const res = await storeMissingChatOrders(prisma, config, todo.slice(0, limit),(l) => appendFileSync(out, `${JSON.stringify(l)}\n`));
  console.log(`Đã nạp ${vn(res.created)}/${vn(plan.ids.length)} đơn. Webhook tạo trước: ${vn(res.alreadyStored)}. Bỏ qua: ${JSON.stringify(skipped)}. Lỗi: ${JSON.stringify(res.failed)}`);
  console.log(`Có trong kế hoạch nhưng Pancake không trả lại: ${vn(wanted.size - pulled.length)}. Quá hạn giữ điểm nên không nạp: ${vn(est.expired.length)}. Còn chờ vì --limit: ${vn(Math.max(0, todo.length - limit))}`);
  console.log(`Nhật ký để hoàn tác: ${out}`);
  if (Object.keys(res.failed).length > 0) process.exitCode = 1;
}

async function undo(prisma: PrismaService, journalFile: string, out: string) {
  const lines = readJournal(journalFile);
  writeFileSync(out, '', { flag: 'wx' });
  const res = await undoChatOrderBackfill(prisma, lines, (r) => appendFileSync(out, `${JSON.stringify(r)}\n`));
  console.log(`Đã xoá ${vn(res.removed)}/${vn(lines.length)} đơn. Bản sao: ${out}. Giữ lại ${vn(res.kept.length)}:`);
  for (const k of res.kept) console.log(`  ${k.reason}${k.claimId ? ` claim ${k.claimId}, ${vn(k.points)} điểm` : ''}`);
}

async function main() {
  const modes = (['apply', 'undo'] as const).filter(flag);
  if (modes.length > 1) throw new Error('Chọn một: --apply hoặc --undo');
  const mode = modes[0];
  const planFile = arg('plan-file');
  const out = arg('out');
  if (!out) throw new Error('Cần --out=<tệp ghi ra>');
  if (mode && !planFile) throw new Error(`--${mode} cần --plan-file`);

  const target = guardDbTarget(process.env.DATABASE_URL, { apply: mode !== undefined, confirmDb: arg('confirm-db'), allowRemote: flag('allow-remote') });
  const prisma = new PrismaClient(guardedPrismaOptions(target));
  try {
    console.log(formatFingerprint(await dbFingerprint(prisma, 'external_orders'), 'external_orders'));
    const db = prisma as unknown as PrismaService;
    const config = new SystemConfigService(db);
    if (mode === 'apply') await apply(db, config, planFile!, out);
    else if (mode === 'undo') await undo(db, planFile!, out);
    else await dryRun(db, config, out, target.label);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(scrub(e instanceof Error ? e.message : String(e)));
  process.exit(exitCodeFor(e));
});
