/**
 * Nhập link sàn của từng món từ tệp CSV vào `product_marketplace_links`. XEM TRƯỚC mặc định: in kết quả từng dòng, không ghi gì.
 *
 *   pnpm --filter @tubutree/api catalog:marketplace-links -- <tệp.csv>                                   # xem trước
 *   pnpm --filter @tubutree/api catalog:marketplace-links -- <tệp.csv> --apply --confirm-db=<user@host:port/db>
 *
 * Trong container (chỉ có dist/): node dist/modules/catalog/marketplace-links/marketplace-links-import.cli.js <tệp.csv> [...]
 *
 * Cột: product (id hoặc slug), platform (shopee|lazada|tiktokshop), url, shopName. Một dòng lỗi là không ghi dòng nào.
 * Mã thoát: 0 xong, 3 có dòng lỗi (không ghi gì), 2 bị từ chối (tham số, rào DB), 1 lỗi khác. DB không phải máy này cần --allow-remote.
 */
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, guardDbTarget, guardedPrismaOptions } from '../../../common/db-target-guard';
import { safeErrorText } from '../../../common/prisma-log-safe';
import {
  linkWrites,
  planLinksImport,
  readLinksCsv,
  type LinkTarget,
} from './marketplace-links-import.core';

const LOOKUP_CHUNK = 500;

function argOf(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

async function loadTargets(prisma: PrismaClient, keys: string[]): Promise<LinkTarget[]> {
  const out = new Map<string, LinkTarget>();
  // Theo lô để câu IN không phình theo cỡ tệp.
  for (let i = 0; i < keys.length; i += LOOKUP_CHUNK) {
    const chunk = keys.slice(i, i + LOOKUP_CHUNK);
    const rows = await prisma.product.findMany({
      where: { OR: [{ id: { in: chunk } }, { slug: { in: chunk } }] },
      select: {
        id: true,
        slug: true,
        marketplaceLinks: { select: { platform: true, url: true, shopName: true } },
      },
    });
    for (const r of rows) out.set(r.id, r);
  }
  return [...out.values()];
}

async function main(): Promise<number> {
  const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('Thiếu đường dẫn tệp CSV.');
    return 2;
  }
  const apply = process.argv.includes('--apply');
  let dbTarget;
  try {
    dbTarget = guardDbTarget(process.env.DATABASE_URL, {
      apply,
      allowRemote: process.argv.includes('--allow-remote'),
      confirmDb: argOf('confirm-db'),
    });
  } catch (err) {
    if (err instanceof DbTargetError) {
      console.error(`Từ chối: ${safeErrorText(err)}`);
      return 2;
    }
    throw err;
  }
  const rows = readLinksCsv(readFileSync(file, 'utf8'));
  const prisma = new PrismaClient(guardedPrismaOptions(dbTarget));
  try {
    console.log(
      `DB: ${dbTarget.label} | ${rows.length} dòng | chế độ: ${apply ? 'APPLY (ghi thật)' : 'xem trước (không ghi)'}`,
    );
    const keys = [...new Set(rows.flatMap((r) => (r.product ? [r.product] : [])))];
    const results = planLinksImport(rows, await loadTargets(prisma, keys));
    for (const r of results)
      console.log(
        `  dòng ${r.line} ${r.product} ${r.platform}: ${r.action}${r.action === 'error' ? ` (${r.reason})` : ''}`,
      );
    const count = (action: string) => results.filter((r) => r.action === action).length;
    console.log(
      `Tạo ${count('create')} | sửa ${count('update')} | không đổi ${count('unchanged')} | lỗi ${count('error')}`,
    );
    if (count('error')) {
      console.log('Có dòng lỗi: không ghi gì.');
      return 3;
    }
    if (!apply) {
      console.log('Xem trước: chưa ghi gì. Thêm --apply để ghi.');
      return 0;
    }
    const writes = linkWrites(results);
    await prisma.$transaction(
      writes.map(({ productId, platform, url, shopName }) =>
        prisma.productMarketplaceLink.upsert({
          where: { productId_platform: { productId, platform } },
          create: { productId, platform, url, shopName },
          update: { url, shopName },
        }),
      ),
    );
    console.log(`Đã ghi ${writes.length} link.`);
    return 0;
  } catch (err) {
    console.error(`Lỗi: ${safeErrorText(err)}`);
    return 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`Lỗi: ${safeErrorText(err)}`);
    process.exit(1);
  },
);
