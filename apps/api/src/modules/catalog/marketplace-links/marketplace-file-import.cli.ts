/**
 * Nhập link sàn từ tệp danh sách sản phẩm tải ở trang người bán (CSV hoặc XLSX). Ba bước, mỗi bước mặc định chỉ xem:
 *
 *   plan  <tệp> --platform=shopee|lazada|tiktokshop --shop="Tên gian" --out=<bang-duyet.csv>   # chỉ đọc DB, ghi bảng duyệt
 *   apply <bang-duyet.csv> --undo-file=<hoan-tac.json> [--apply --confirm-db=<user@host:port/db>] # chỉ dòng duyet=co
 *   undo  <hoan-tac.json> [--apply --confirm-db=<user@host:port/db>]
 *
 * Chạy: pnpm --filter @tubutree/api catalog:marketplace-file -- <lệnh> ...
 * Bảng duyệt: mở bằng Excel, gõ `co` vào cột duyet của dòng đã xem, lưu lại CSV. Không đổi thứ tự cột, không sửa cột link/ten_gian.
 * Mã thoát: 0 xong, 3 có lỗi (không ghi gì), 2 bị từ chối (tham số, rào DB), 1 lỗi khác. DB không phải máy này cần --allow-remote.
 */
import { closeSync, fsyncSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { PrismaClient, type Prisma } from '@prisma/client';
import { DbTargetError, guardDbTarget, guardedPrismaOptions } from '../../../common/db-target-guard';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { PUBLIC_PRODUCT_WHERE } from '../public-product';
import {
  matchListings,
  planApply,
  planUndo,
  readListings,
  readReviewCsv,
  reviewCsv,
  type CurrentLinks,
  type UndoFile,
  type WebProduct,
} from './marketplace-file-match.core';
import { xlsxToCsv } from './marketplace-file-xlsx';
import { MARKETPLACE_PLATFORMS, SHOP_NAME_MAX } from './marketplace-links.core';

const CHUNK = 500;
const TX_TIMEOUT_MS = 120_000;

class Refused extends Error {}

const argOf = (name: string): string | undefined => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};
const has = (name: string): boolean => process.argv.includes(`--${name}`);
const positional = (): string[] => process.argv.slice(2).filter((a) => !a.startsWith('--'));

async function currentLinks(prisma: PrismaClient, ids: string[]): Promise<{ links: CurrentLinks; publicIds: Set<string> }> {
  const links = new Map<string, { platform: string; url: string; shopName: string }[]>();
  const publicIds = new Set<string>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const rows = await prisma.product.findMany({
      where: { id: { in: ids.slice(i, i + CHUNK) } },
      select: { id: true, isActive: true, approvalStatus: true, marketplaceLinks: { select: { platform: true, url: true, shopName: true } } },
    });
    for (const r of rows) {
      links.set(r.id, r.marketplaceLinks);
      if (r.isActive && r.approvalStatus === PUBLIC_PRODUCT_WHERE.approvalStatus) publicIds.add(r.id);
    }
  }
  return { links, publicIds };
}

async function planStep(prisma: PrismaClient, db: string): Promise<number> {
  const [file] = positional().slice(1);
  const platform = argOf('platform') ?? '';
  const shop = (argOf('shop') ?? '').trim();
  const out = argOf('out');
  if (!file || !out) throw new Refused('Thiếu đường dẫn tệp hoặc --out=<bang-duyet.csv>.');
  if (!(MARKETPLACE_PLATFORMS as readonly string[]).includes(platform)) throw new Refused(`--platform phải là một trong: ${MARKETPLACE_PLATFORMS.join(', ')}.`);
  if (!shop || shop.length > SHOP_NAME_MAX) throw new Refused(`--shop cần từ 1 đến ${SHOP_NAME_MAX} ký tự (Tubu và Fuwa3e là hai gian khác nhau).`);
  const bytes = readFileSync(file);
  const text = /\.xlsx$/i.test(file) ? xlsxToCsv(bytes) : bytes.toString('utf8');
  const listings = readListings(text, platform);
  const rows = await prisma.product.findMany({
    where: PUBLIC_PRODUCT_WHERE,
    select: {
      id: true,
      slug: true,
      name: true,
      variations: { select: { sku: true, name: true } },
      marketplaceLinks: { select: { platform: true, url: true, shopName: true } },
    },
  });
  const products: WebProduct[] = rows.map((r) => ({ ...r, links: r.marketplaceLinks }));
  const results = matchListings(listings, products);
  writeFileSync(out, reviewCsv(results, products, platform, shop, db), { flag: 'wx' });
  const count = (k: string) => results.filter((r) => r.kind === k).length;
  console.log(`DB: ${db} | ${listings.length} dòng | chắc ${count('chac')} | nghi ${count('nghi')} | không thấy ${count('khong-thay')}`);
  console.log(`Đã ghi bảng duyệt: ${out}. Chưa ghi gì vào DB.`);
  return 0;
}

async function applyStep(prisma: PrismaClient, db: string, apply: boolean): Promise<number> {
  const [file] = positional().slice(1);
  const undoPath = argOf('undo-file');
  if (!file || !undoPath) throw new Refused('Thiếu bảng duyệt hoặc --undo-file=<hoan-tac.json>.');
  const rows = readReviewCsv(readFileSync(file, 'utf8'));
  const ids = [...new Set(rows.filter((r) => r.duyet && r.productId).map((r) => r.productId))];
  const { links, publicIds } = await currentLinks(prisma, ids);
  const plan = planApply(rows, links, publicIds, db);
  for (const e of plan.errors) console.log(`  LỖI ${e}`);
  for (const s of plan.skipped) console.log(`  bỏ dòng ${s.line} (${s.productId}): ${s.reason}`);
  // In từng dòng sẽ ghi: cột duyet lệch một dòng trong Excel thì chữ ký không bắt được, người xem trước phải thấy đúng món, tên sàn và link.
  for (const w of plan.writes)
    console.log(`  GHI [${w.kind}] ${w.webName} <= "${w.listingName}" | ${w.platform} | ${w.shopName} | ${w.url}${w.before ? ` (thay ${w.before.url})` : ''}`);
  console.log(`DB: ${db} | sẽ ghi ${plan.writes.length} | bỏ ${plan.skipped.length} | lỗi ${plan.errors.length}`);
  if (plan.errors.length) {
    console.log('Có lỗi: không ghi gì.');
    return 3;
  }
  if (!apply) {
    console.log('Xem trước: chưa ghi gì. Thêm --apply --confirm-db=<...> để ghi.');
    return 0;
  }
  let written = 0;
  let lost = 0;
  await prisma.$transaction(
    async (tx) => {
      const done: UndoFile['writes'] = [];
      for (const w of plan.writes) {
        const after = { url: w.url, shopName: w.shopName };
        // Ghi có điều kiện: admin sửa link chen giữa lúc lập bảng và lúc nạp thì dòng đó bị bỏ, không bị đè.
        const count = w.before
          ? (await tx.productMarketplaceLink.updateMany({ where: { productId: w.productId, platform: w.platform, ...w.before }, data: after })).count
          : (await tx.productMarketplaceLink.createMany({ data: [{ productId: w.productId, platform: w.platform, ...after }], skipDuplicates: true })).count;
        if (count === 1) done.push({ productId: w.productId, platform: w.platform, before: w.before, after });
        else {
          lost++;
          console.log(`  bỏ ${w.productId} ${w.platform}: link vừa bị đổi lúc đang nạp`);
        }
      }
      // Tệp hoàn tác ghi xong (fsync) TRƯỚC khi commit; không ghi được thì giao dịch lăn lại. `wx`: không bao giờ đè tệp hoàn tác cũ.
      const fd = openSync(undoPath, 'wx');
      try {
        writeFileSync(fd, JSON.stringify({ db, writes: done } satisfies UndoFile, null, 2));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      written = done.length;
    },
    { timeout: TX_TIMEOUT_MS, maxWait: 10_000 },
  );
  console.log(`Đã ghi ${written} link, bỏ ${lost} do bị đổi lúc nạp. Hoàn tác: ${undoPath}`);
  return 0;
}

async function undoStep(prisma: PrismaClient, db: string, apply: boolean): Promise<number> {
  const [file] = positional().slice(1);
  if (!file) throw new Refused('Thiếu đường dẫn tệp hoàn tác.');
  const undo = JSON.parse(readFileSync(file, 'utf8')) as UndoFile;
  if (undo.db !== db) throw new Refused(`Tệp hoàn tác lập ở DB ${undo.db}, đang trỏ ${db}.`);
  const { links } = await currentLinks(prisma, [...new Set(undo.writes.map((w) => w.productId))]);
  const plan = planUndo(undo, links);
  for (const s of plan.skipped) console.log(`  bỏ ${s.productId} ${s.platform}: ${s.reason}`);
  console.log(`DB: ${db} | sẽ trả ${plan.restore.length} | bỏ ${plan.skipped.length}`);
  if (!apply) {
    console.log('Xem trước: chưa ghi gì. Thêm --apply --confirm-db=<...> để hoàn tác.');
    return 0;
  }
  let done = 0;
  await prisma.$transaction(
    async (tx) => {
      for (const r of plan.restore) {
        const where: Prisma.ProductMarketplaceLinkWhereInput = { productId: r.productId, platform: r.platform, ...r.from };
        const { count } = r.to
          ? await tx.productMarketplaceLink.updateMany({ where, data: r.to })
          : await tx.productMarketplaceLink.deleteMany({ where });
        done += count;
      }
    },
    { timeout: TX_TIMEOUT_MS, maxWait: 10_000 },
  );
  console.log(`Đã hoàn tác ${done} link.`);
  return 0;
}

async function main(): Promise<number> {
  const step = positional()[0];
  if (step !== 'plan' && step !== 'apply' && step !== 'undo') throw new Refused('Lệnh là plan, apply hoặc undo.');
  const write = has('apply') && step !== 'plan';
  const dbTarget = guardDbTarget(process.env.DATABASE_URL, {
    apply: write,
    allowRemote: has('allow-remote'),
    confirmDb: argOf('confirm-db'),
  });
  const prisma = new PrismaClient(guardedPrismaOptions(dbTarget));
  try {
    if (step === 'plan') return await planStep(prisma, dbTarget.label);
    return await (step === 'apply' ? applyStep : undoStep)(prisma, dbTarget.label, write);
  } finally {
    await prisma.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    const refused = err instanceof Refused || err instanceof DbTargetError;
    console.error(`${refused ? 'Từ chối' : 'Lỗi'}: ${safeErrorText(err)}`);
    process.exit(refused ? 2 : 1);
  },
);
