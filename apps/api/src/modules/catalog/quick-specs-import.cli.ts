/**
 * Nhập thông số nhanh (Quick-Specs) từ tệp JSON vào `products.quickSpecs`. DRY-RUN mặc định: in kế hoạch, không ghi gì.
 *
 *   pnpm --filter @tubutree/api catalog:quick-specs -- <tệp.json>                                   # dry run
 *   pnpm --filter @tubutree/api catalog:quick-specs -- <tệp.json> --apply --confirm-db=<user@host:port/db>
 *
 * Khuôn tệp và luật ở `quick-specs-import.core.ts`. Mã thoát: 0 xong, 3 xong nhưng có dòng bị bỏ, 2 bị từ chối (tham số, rào DB), 1 lỗi khác.
 * DB không phải máy này cần --allow-remote.
 */
import { readFileSync } from 'node:fs';
import { Prisma, PrismaClient } from '@prisma/client';
import { DbTargetError, guardDbTarget, guardedPrismaOptions } from '../../common/db-target-guard';
import { safeErrorText } from '../../common/prisma-log-safe';
import {
  planQuickSpecsImport,
  readQuickSpecsFile,
  type QuickSpecsTarget,
} from './quick-specs-import.core';

const LOOKUP_CHUNK = 500;

function argOf(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

async function loadTargets(
  prisma: PrismaClient,
  slugs: string[],
  skus: string[],
): Promise<QuickSpecsTarget[]> {
  const out = new Map<string, QuickSpecsTarget>();
  const select = {
    id: true,
    slug: true,
    brand: true,
    quickSpecs: true,
    imageIllustrative: true,
    storefront: { select: { slug: true } },
    variations: { select: { sku: true } },
  } satisfies Prisma.ProductSelect;
  // Theo lô để câu IN không phình theo cỡ tệp.
  for (let i = 0; i < Math.max(slugs.length, skus.length); i += LOOKUP_CHUNK) {
    const s = slugs.slice(i, i + LOOKUP_CHUNK);
    const k = skus.slice(i, i + LOOKUP_CHUNK);
    const rows = await prisma.product.findMany({
      where: {
        OR: [
          ...(s.length ? [{ slug: { in: s } }] : []),
          ...(k.length ? [{ variations: { some: { sku: { in: k } } } }] : []),
        ],
      },
      select,
    });
    for (const r of rows)
      out.set(r.id, {
        id: r.id,
        slug: r.slug,
        brand: r.brand,
        storefrontSlug: r.storefront?.slug ?? null,
        skus: r.variations.map((v) => v.sku),
        quickSpecs: r.quickSpecs,
        imageIllustrative: r.imageIllustrative,
      });
  }
  return [...out.values()];
}

async function main(): Promise<number> {
  const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('Thiếu đường dẫn tệp JSON.');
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
  const rows = readQuickSpecsFile(JSON.parse(readFileSync(file, 'utf8')));
  const prisma = new PrismaClient(guardedPrismaOptions(dbTarget));
  try {
    console.log(
      `DB: ${dbTarget.label} | ${rows.length} dòng | chế độ: ${apply ? 'APPLY (ghi thật)' : 'dry-run (không ghi)'}`,
    );
    const slugs = [...new Set(rows.flatMap((r) => (r.slug ? [r.slug] : [])))];
    const skus = [...new Set(rows.flatMap((r) => (r.sku ? [r.sku] : [])))];
    const plan = planQuickSpecsImport(rows, await loadTargets(prisma, slugs, skus));
    console.log(
      `Ghi ${plan.write.length} | không đổi ${plan.unchanged} | bỏ ${plan.reject.length}`,
    );
    for (const w of plan.write)
      console.log(
        `  ~ ${w.slug} ${w.quickSpecs.kind}${w.imageIllustrative !== undefined ? ` Hình minh hoạ=${w.imageIllustrative}` : ''}`,
      );
    for (const r of plan.reject)
      console.log(`  ! dòng ${r.row} ${r.key} ${r.reason}${r.detail ? ` (${r.detail})` : ''}`);
    if (apply && plan.write.length) {
      await prisma.$transaction(
        plan.write.map((w) =>
          prisma.product.update({
            where: { id: w.productId },
            data: {
              quickSpecs: w.quickSpecs as unknown as Prisma.InputJsonValue,
              ...(w.imageIllustrative !== undefined
                ? { imageIllustrative: w.imageIllustrative }
                : {}),
            },
            select: { id: true },
          }),
        ),
      );
      console.log(`Đã ghi ${plan.write.length} sản phẩm.`);
    } else if (!apply) console.log('Dry-run: chưa ghi gì.');
    return plan.reject.length ? 3 : 0;
  } catch (err) {
    console.error(`Lỗi: ${safeErrorText(err)}`);
    return 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().then((code) => process.exit(code));
