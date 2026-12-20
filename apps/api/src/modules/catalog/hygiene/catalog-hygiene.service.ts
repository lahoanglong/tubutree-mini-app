import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, type CatalogHygieneKind as DbKind, type CatalogHygieneZone as DbZone } from '@prisma/client';
import {
  CATALOG_HYGIENE_KINDS,
  CATALOG_HYGIENE_PAGE_DEFAULT,
  CATALOG_HYGIENE_PAGE_MAX,
  CATALOG_HYGIENE_ZONES,
  type CatalogHygieneIssueDto,
  type CatalogHygieneKind,
  type CatalogHygieneResponse,
  type CatalogHygieneScanDto,
  type CatalogHygieneScanStartResponse,
  type CatalogHygieneZone,
} from '@tubutree/shared-types';
import { runExclusive } from '../../../common/cron-leader/run-exclusive';
import { markCronSkipped, TrackCron } from '../../../common/cron-run/track-cron';
import { CRON_TZ } from '../../../common/cron-tz';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { SERVED_IMAGE_MIMES } from '../../../common/served-image';
import { PrismaService } from '../../../prisma/prisma.service';
import { CHODELI_STOREFRONT_ID_KEY } from '../../integrations/chodeli/chodeli-flags';
import { SystemConfigService } from '../../system-config/system-config.service';
import { LVEB_STOREFRONT_SLUG } from '../lveb/lveb-import';
import { ZONE_STOREFRONTS_KEY, zoneIdsOfZone } from '../zone-storefronts';
import { cut, productFindings, remoteImageUrls, zoneOf, type HygieneProductInput, type HygieneVariation, type ImageValueInput, type ProbeOutcome } from './catalog-hygiene.rules';
import { mapWithLimit, probeImage } from './image-probe';

/** Cờ bật lượt quét đêm. Nút "Quét ngay" của admin chạy được cả khi cờ tắt. */
export const HYGIENE_SCAN_ENABLED_KEY = 'catalog.hygiene_scan_enabled';
export const HYGIENE_BATCH = 200;
/** Trần link ảnh tải thử một lượt (catalog ~1.500 SKU × ~3 ảnh). Vượt trần thì link còn lại chỉ được kiểm dạng, lượt quét ghi số đã bỏ. */
export const HYGIENE_MAX_PROBES = 15_000;
/** Số link tải thử cùng lúc: đủ nhanh (vài phút cho cả catalog) mà không dội CDN của đối tác. */
export const HYGIENE_PROBE_CONCURRENCY = 6;
const LEASE_KEY = 'catalog-hygiene.scan';
const HEAD_CHARS = 1_100;

const ZONE_TO_DB: Record<CatalogHygieneZone, DbZone> = { tubu: 'TUBU', food: 'FOOD', flower: 'FLOWER', partner: 'PARTNER' };
const KIND_TO_DB: Record<CatalogHygieneKind, DbKind> = {
  zero_price: 'ZERO_PRICE',
  no_variation: 'NO_VARIATION',
  broken_image: 'BROKEN_IMAGE',
  short_description: 'SHORT_DESCRIPTION',
};
const zoneFromDb = (z: DbZone): CatalogHygieneZone => z.toLowerCase() as CatalogHygieneZone;
const kindFromDb = (k: DbKind): CatalogHygieneKind => k.toLowerCase() as CatalogHygieneKind;

/** Data URL ảnh raster mà endpoint ảnh phục vụ được: cùng nguồn MIME với served-image.ts. */
const SERVABLE_DATA_URL_RE = `^data:(${SERVED_IMAGE_MIMES.join('|')});base64,[A-Za-z0-9+/]+={0,2}$`;

export interface ProductRow {
  id: string;
  storefrontId: string | null;
  thumbHead: string | null;
  thumbLen: number | null;
  thumbServable: boolean | null;
  imageHeads: (string | null)[];
  imageLens: (number | null)[];
  imageServable: (boolean | null)[];
  descLen: number;
}

export interface HygieneListQuery {
  zone?: CatalogHygieneZone;
  kind?: CatalogHygieneKind;
  cursor?: string;
  limit?: number;
}

export type HygieneScanResult = 'done' | 'failed' | 'locked' | 'busy';

/** Con trỏ trang: vị trí loại lỗi, mốc thấy lần đầu (ms), id. Khớp thứ tự (kind, firstSeenAt giảm dần, id). */
export function encodeHygieneCursor(kind: CatalogHygieneKind, firstSeenAt: Date, id: string): string {
  return Buffer.from(`${CATALOG_HYGIENE_KINDS.indexOf(kind)}.${firstSeenAt.getTime()}.${id}`, 'utf8').toString('base64url');
}

export function decodeHygieneCursor(raw: string): { kind: CatalogHygieneKind; firstSeenAt: Date; id: string } | null {
  const m = /^(\d)\.(\d{1,15})\.([A-Za-z0-9_-]{1,64})$/.exec(Buffer.from(raw, 'base64url').toString('utf8'));
  const kind = m ? CATALOG_HYGIENE_KINDS[Number(m[1])] : undefined;
  return m && kind ? { kind, firstSeenAt: new Date(Number(m[2])), id: m[3]! } : null;
}

/**
 * Quét vệ sinh dữ liệu catalog: mọi sản phẩm đang bán và đã duyệt (Tubu Tree, khu Thực phẩm, khu Hoa, đối tác khác), theo lô 200 sản phẩm
 * theo id, mỗi lô 2 truy vấn đọc (sản phẩm + phân loại) và 1 câu ghi, không đọc cả ảnh base64 ra bộ nhớ (SQL chỉ trả phần đầu, độ dài và cờ hợp lệ).
 * Lỗi ghi kiểu upsert (sản phẩm, loại) nên chạy lại bao nhiêu lần cũng ra cùng một bảng; lượt xong trọn vẹn mới xoá lỗi đã hết.
 */
@Injectable()
export class CatalogHygieneService {
  private readonly logger = new Logger(CatalogHygieneService.name);
  private inflight: Promise<HygieneScanResult> | null = null;
  /** Thay được trong test. */
  probe: (url: string) => Promise<ProbeOutcome> = (url) => probeImage(url);
  /** Thay được trong test. */
  maxProbes = HYGIENE_MAX_PROBES;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  @Cron('0 20 4 * * *', { name: 'catalog-hygiene.scan', timeZone: CRON_TZ })
  @TrackCron()
  async scanCron(): Promise<void> {
    if ((await this.config.get<unknown>(HYGIENE_SCAN_ENABLED_KEY, false)) !== true) {
      markCronSkipped('DISABLED');
      return;
    }
    const r = await this.runScan('cron', null);
    if (r === 'locked' || r === 'busy') markCronSkipped(r === 'busy' ? 'RUNNING' : 'LOCKED');
  }

  /** Admin bấm "Quét ngay": chạy nền, trả ngay. Đang có lượt chạy (ở tiến trình này hay tiến trình khác) thì không mở lượt mới. */
  async startManual(actorId: string): Promise<CatalogHygieneScanStartResponse> {
    if (this.inflight || (await this.isRunning())) return { started: false };
    // Kiểm lại sau await: hai lần bấm sát nhau chỉ một lần mở lượt (kiểm và gán inflight cùng một nhịp đồng bộ trong runScan).
    if (this.inflight) return { started: false };
    void this.runScan('manual', actorId);
    return { started: true };
  }

  runScan(trigger: 'cron' | 'manual', actorId: string | null): Promise<HygieneScanResult> {
    if (this.inflight) return Promise.resolve('busy');
    const p = runExclusive(this.prisma, LEASE_KEY, () => this.scanOnce(trigger, actorId))
      .then((r): HygieneScanResult => (r.acquired ? r.value : 'locked'))
      .catch((err: unknown): HygieneScanResult => {
        this.logger.error(`Lượt quét vệ sinh catalog không chạy được: ${cut(safeErrorText(err))}`);
        return 'failed';
      })
      .finally(() => {
        this.inflight = null;
      });
    this.inflight = p;
    return p;
  }

  /**
   * Đang quét = lượt của tiến trình này (kể cả lúc vừa bấm, chưa kịp giành khoá) hoặc khoá lượt chạy còn hạn. Không dựa vào dòng
   * RUNNING: tiến trình chết giữa lượt để lại dòng đó, còn khoá tự hết hạn sau 2 phút nên nút Quét ngay không bị kẹt.
   */
  private async isRunning(): Promise<boolean> {
    if (this.inflight) return true;
    const rows = await this.prisma.$queryRaw<{ n: number }[]>`
      SELECT 1 AS n FROM cron_leases WHERE name = ${`run:${LEASE_KEY}`} AND "expiresAt" >= (now() AT TIME ZONE 'UTC') LIMIT 1`;
    return rows.length > 0;
  }

  private async scanOnce(trigger: 'cron' | 'manual', actorId: string | null): Promise<HygieneScanResult> {
    // Đang giữ khoá lượt chạy nên dòng RUNNING còn lại là của tiến trình đã chết giữa lượt: đóng lại để màn admin không chờ mãi.
    await this.prisma.catalogHygieneScan.updateMany({
      where: { status: 'RUNNING' },
      data: { status: 'FAILED', finishedAt: new Date(), error: 'Lượt quét bị ngắt giữa chừng (máy chủ khởi động lại).' },
    });
    const scan = await this.prisma.catalogHygieneScan.create({ data: { trigger, actorId }, select: { id: true } });
    let productsScanned = 0;
    let imagesChecked = 0;
    const skipped = new Set<string>();
    try {
      const zones = await this.loadZones();
      const probed = new Map<string, ProbeOutcome>();
      let cursor = '';
      for (;;) {
        const rows = await this.readBatch(cursor);
        if (rows.length === 0) break;
        cursor = rows[rows.length - 1]!.id;
        const variations = await this.prisma.variation.findMany({
          where: { productId: { in: rows.map((r) => r.id) } },
          select: { productId: true, sku: true, retailPrice: true, salePrice: true, isActive: true },
        });
        const byProduct = new Map<string, HygieneVariation[]>();
        for (const v of variations) {
          const list = byProduct.get(v.productId);
          if (list) list.push(v);
          else byProduct.set(v.productId, [v]);
        }
        const inputs = rows.map((r) => toProductInput(r, zoneOf(r.storefrontId, zones), byProduct.get(r.id) ?? []));

        const fresh = [...new Set(inputs.flatMap(remoteImageUrls))].filter((u) => !probed.has(u) && !skipped.has(u));
        const room = Math.max(0, this.maxProbes - imagesChecked);
        const take = fresh.slice(0, room);
        for (const u of fresh.slice(room)) skipped.add(u);
        const outcomes = await mapWithLimit(take, HYGIENE_PROBE_CONCURRENCY, (u) => this.probe(u));
        take.forEach((u, i) => probed.set(u, outcomes[i]!));
        imagesChecked += take.length;

        const findings = inputs.flatMap((p) => productFindings(p, (u) => probed.get(u)).map((f) => ({ productId: p.id, zone: p.zone, ...f })));
        await this.upsertFindings(scan.id, findings);
        // Link vượt trần tải thử chưa được kết luận: giữ lỗi ảnh vỡ đã biết (gắn vào lượt này) thay vì để bước dọn cuối lượt gỡ nhầm.
        const brokenNow = new Set(findings.filter((f) => f.kind === 'broken_image').map((f) => f.productId));
        const unsure = inputs.filter((p) => !brokenNow.has(p.id) && remoteImageUrls(p).some((u) => skipped.has(u))).map((p) => p.id);
        if (unsure.length > 0) {
          await this.prisma.catalogHygieneIssue.updateMany({ where: { productId: { in: unsure }, kind: 'BROKEN_IMAGE' }, data: { scanId: scan.id } });
        }
        productsScanned += rows.length;
        if (rows.length < HYGIENE_BATCH) break;
      }
      // Chỉ tới đây khi mọi lô đã xong: lỗi không còn thấy (đã sửa, sản phẩm đã ẩn hay bị xoá) mới được gỡ.
      await this.prisma.catalogHygieneIssue.deleteMany({ where: { scanId: { not: scan.id } } });
      const issuesFound = await this.prisma.catalogHygieneIssue.count();
      await this.prisma.catalogHygieneScan.update({
        where: { id: scan.id },
        data: { status: 'OK', finishedAt: new Date(), productsScanned, imagesChecked, imagesSkipped: skipped.size, issuesFound },
      });
      this.logger.log(`Quét vệ sinh catalog xong: ${productsScanned} sản phẩm, tải thử ${imagesChecked} ảnh, ${issuesFound} lỗi còn mở.`);
      return 'done';
    } catch (err) {
      const msg = cut(safeErrorText(err));
      this.logger.error(`Quét vệ sinh catalog lỗi: ${msg}`);
      await this.prisma.catalogHygieneScan
        .update({ where: { id: scan.id }, data: { status: 'FAILED', finishedAt: new Date(), productsScanned, imagesChecked, imagesSkipped: skipped.size, error: msg } })
        .catch((e: unknown) => this.logger.error(`Không ghi được kết quả lượt quét hỏng: ${cut(safeErrorText(e))}`));
      return 'failed';
    }
  }

  /** Gian hàng khu Thực phẩm và khu Hoa theo cấu hình khu, cộng gian hàng Chợ Deli và La Vie Est Belle (có cả khi khu chưa bật). */
  private async loadZones(): Promise<{ food: Set<string>; flower: Set<string> }> {
    const [zoneCfg, chodeliId, lveb] = await Promise.all([
      this.config.get<unknown>(ZONE_STOREFRONTS_KEY, null),
      this.config.get<unknown>(CHODELI_STOREFRONT_ID_KEY, null),
      this.prisma.storefront.findUnique({ where: { slug: LVEB_STOREFRONT_SLUG }, select: { id: true } }),
    ]);
    const food = new Set(zoneIdsOfZone(zoneCfg, 'food'));
    if (typeof chodeliId === 'string' && chodeliId !== '') food.add(chodeliId);
    const flower = new Set(zoneIdsOfZone(zoneCfg, 'flower'));
    if (lveb) flower.add(lveb.id);
    return { food, flower };
  }

  private readBatch(afterId: string): Promise<ProductRow[]> {
    return this.prisma.$queryRaw<ProductRow[]>`
      SELECT p.id,
             p."storefrontId",
             left(p.thumbnail, ${HEAD_CHARS}::int) AS "thumbHead",
             length(p.thumbnail) AS "thumbLen",
             CASE WHEN p.thumbnail LIKE 'data:%' THEN p.thumbnail ~ ${SERVABLE_DATA_URL_RE} END AS "thumbServable",
             ARRAY(SELECT left(u, ${HEAD_CHARS}::int) FROM unnest(p.images) WITH ORDINALITY AS t(u, o) ORDER BY o) AS "imageHeads",
             ARRAY(SELECT length(u) FROM unnest(p.images) WITH ORDINALITY AS t(u, o) ORDER BY o) AS "imageLens",
             ARRAY(SELECT CASE WHEN u LIKE 'data:%' THEN u ~ ${SERVABLE_DATA_URL_RE} END FROM unnest(p.images) WITH ORDINALITY AS t(u, o) ORDER BY o) AS "imageServable",
             length(btrim(regexp_replace(regexp_replace(p.description, '<[^>]*>|&[A-Za-z0-9#]+;', ' ', 'g'), '\\s+', ' ', 'g')))::int AS "descLen"
        FROM products p
       WHERE p."isActive" = true
         AND p."approvalStatus" = 'APPROVED'
         AND p.id > ${afterId}
       ORDER BY p.id
       LIMIT ${HYGIENE_BATCH}`;
  }

  /** Một câu lệnh mỗi lô. JOIN `products` để sản phẩm bị xoá giữa lượt quét không làm hỏng cả lô vì khoá ngoại. */
  private async upsertFindings(scanId: string, findings: { productId: string; zone: CatalogHygieneZone; kind: CatalogHygieneKind; detail: string }[]): Promise<void> {
    if (findings.length === 0) return;
    const now = new Date();
    const values = findings.map((f) => Prisma.sql`(${randomUUID()}, ${f.productId}, ${ZONE_TO_DB[f.zone]}, ${KIND_TO_DB[f.kind]}, ${f.detail})`);
    await this.prisma.$executeRaw`
      INSERT INTO catalog_hygiene_issues (id, "productId", zone, kind, detail, "scanId", "firstSeenAt", "lastSeenAt")
      SELECT v.id, v.pid, v.zone::"CatalogHygieneZone", v.kind::"CatalogHygieneKind", v.detail, ${scanId}, ${now}, ${now}
        FROM (VALUES ${Prisma.join(values)}) AS v(id, pid, zone, kind, detail)
        JOIN products p ON p.id = v.pid
      ON CONFLICT ("productId", kind) DO UPDATE
         SET zone = EXCLUDED.zone, detail = EXCLUDED.detail, "scanId" = EXCLUDED."scanId", "lastSeenAt" = EXCLUDED."lastSeenAt"`;
  }

  async list(q: HygieneListQuery): Promise<CatalogHygieneResponse> {
    const limit = Math.min(Math.max(q.limit ?? CATALOG_HYGIENE_PAGE_DEFAULT, 1), CATALOG_HYGIENE_PAGE_MAX);
    const cursor = q.cursor ? decodeHygieneCursor(q.cursor) : null;
    if (q.cursor && !cursor) throw new BadRequestException('Con trỏ trang không hợp lệ, tải lại danh sách.');
    const zoneWhere: Prisma.CatalogHygieneIssueWhereInput = q.zone ? { zone: ZONE_TO_DB[q.zone] } : {};
    const where: Prisma.CatalogHygieneIssueWhereInput = { ...zoneWhere, ...(q.kind ? { kind: KIND_TO_DB[q.kind] } : {}) };
    if (cursor) {
      const after = CATALOG_HYGIENE_KINDS.slice(CATALOG_HYGIENE_KINDS.indexOf(cursor.kind) + 1).map((k) => KIND_TO_DB[k]);
      const k = KIND_TO_DB[cursor.kind];
      where.AND = [
        {
          OR: [
            ...(after.length > 0 ? [{ kind: { in: after } }] : []),
            { kind: k, firstSeenAt: { lt: cursor.firstSeenAt } },
            { kind: k, firstSeenAt: cursor.firstSeenAt, id: { gt: cursor.id } },
          ],
        },
      ];
    }
    const [rows, byZone, byKind, lastScan, running] = await Promise.all([
      this.prisma.catalogHygieneIssue.findMany({
        where,
        orderBy: [{ kind: 'asc' }, { firstSeenAt: 'desc' }, { id: 'asc' }],
        take: limit + 1,
        select: { id: true, productId: true, zone: true, kind: true, detail: true, firstSeenAt: true, product: { select: { name: true, slug: true } } },
      }),
      this.prisma.catalogHygieneIssue.groupBy({ by: ['zone'], _count: { _all: true } }),
      this.prisma.catalogHygieneIssue.groupBy({ by: ['kind'], where: zoneWhere, _count: { _all: true } }),
      this.prisma.catalogHygieneScan.findFirst({ where: { status: { not: 'RUNNING' } }, orderBy: { startedAt: 'desc' } }),
      this.isRunning(),
    ]);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const zoneCounts = Object.fromEntries(CATALOG_HYGIENE_ZONES.map((z) => [z, 0])) as Record<CatalogHygieneZone, number>;
    for (const r of byZone) zoneCounts[zoneFromDb(r.zone)] = r._count._all;
    const kindCounts = Object.fromEntries(CATALOG_HYGIENE_KINDS.map((k) => [k, 0])) as Record<CatalogHygieneKind, number>;
    for (const r of byKind) kindCounts[kindFromDb(r.kind)] = r._count._all;
    const issues: CatalogHygieneIssueDto[] = page.map((r) => ({
      id: r.id,
      productId: r.productId,
      productName: r.product.name,
      productSlug: r.product.slug,
      zone: zoneFromDb(r.zone),
      kind: kindFromDb(r.kind),
      detail: r.detail,
      firstSeenAt: r.firstSeenAt.toISOString(),
    }));
    return {
      lastScan: lastScan ? scanDto(lastScan) : null,
      running,
      counts: { total: Object.values(zoneCounts).reduce((a, b) => a + b, 0), byZone: zoneCounts, byKind: kindCounts },
      issues,
      nextCursor: rows.length > limit && last ? encodeHygieneCursor(kindFromDb(last.kind), last.firstSeenAt, last.id) : null,
    };
  }
}

function scanDto(s: {
  id: string;
  status: 'RUNNING' | 'OK' | 'FAILED';
  trigger: string;
  startedAt: Date;
  finishedAt: Date | null;
  productsScanned: number;
  imagesChecked: number;
  imagesSkipped: number;
  issuesFound: number;
}): CatalogHygieneScanDto {
  return {
    id: s.id,
    status: s.status === 'OK' ? 'ok' : s.status === 'FAILED' ? 'failed' : 'running',
    trigger: s.trigger === 'manual' ? 'manual' : 'cron',
    startedAt: s.startedAt.toISOString(),
    finishedAt: s.finishedAt?.toISOString() ?? null,
    productsScanned: s.productsScanned,
    imagesChecked: s.imagesChecked,
    imagesSkipped: s.imagesSkipped,
    issuesFound: s.issuesFound,
  };
}

const imageInput = (head: string | null | undefined, length: number | null | undefined, servable: boolean | null | undefined): ImageValueInput => ({
  head: head ?? '',
  length: length ?? 0,
  servable: servable ?? null,
});

export function toProductInput(r: ProductRow, zone: CatalogHygieneZone, variations: readonly HygieneVariation[]): HygieneProductInput {
  return {
    id: r.id,
    zone,
    thumbnail: r.thumbHead === null ? null : imageInput(r.thumbHead, r.thumbLen, r.thumbServable),
    images: (r.imageHeads ?? []).map((h, i) => imageInput(h, r.imageLens?.[i], r.imageServable?.[i])),
    descriptionLength: Number(r.descLen) || 0,
    variations,
  };
}
