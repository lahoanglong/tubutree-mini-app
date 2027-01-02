import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { channelCacheKey, clientChannelMiddleware, currentClientChannel, hidesRestrictedProducts, runInClientChannel } from '../../common/client-channel';
import {
  MINIAPP_RESTRICTED_BRANDS,
  MINIAPP_RESTRICTED_CATEGORY_IDS,
  MINIAPP_RESTRICTED_PRODUCT_WHERE,
  MINIAPP_RESTRICTED_SLUGS,
  andChannelProductSql,
  channelAnd,
  channelMssFactsSelect,
  channelProductSql,
  channelProductWhere,
  isChannelVisible,
  isMiniappRestricted,
} from './miniapp-restricted';
import { PUBLIC_PRODUCT_WHERE } from './public-product';

const MINI = { miniapp: true, hideRestricted: true };
const inMini = <T>(fn: () => T) => runInClientChannel(MINI, fn);

describe('nhóm hàng Mini App ẩn khi chờ Zalo duyệt (mỹ phẩm, thực phẩm bảo vệ sức khoẻ)', () => {
  it('danh sách khớp catalog PROD 29/12: 2 danh mục, 4 thương hiệu, 26 slug ngoài danh mục, không trùng', () => {
    expect([...MINIAPP_RESTRICTED_CATEGORY_IDS]).toEqual(['cat-skincare', 'cat-personal']);
    expect([...MINIAPP_RESTRICTED_BRANDS]).toEqual(['Hector', 'Pơ Lang', 'Visante', 'Anbinest']);
    expect(MINIAPP_RESTRICTED_SLUGS).toHaveLength(26);
    expect(new Set(MINIAPP_RESTRICTED_SLUGS).size).toBe(26);
    for (const s of MINIAPP_RESTRICTED_SLUGS) expect(s).toMatch(/^[a-z0-9-]+$/);
  });

  it.each(['nuoc-rua-tay-dang-bot-fuwa3e-2l-361ad0', 'nuoc-rua-tay-fuwa3e-2l-f3f8b0'])('nước rửa tay 2L cũng ẩn như các cỡ khác: %s', (slug) => {
    expect(isMiniappRestricted({ brand: 'Fuwa3e', slug, categoryIds: ['cat-cleaning'] })).toBe(true);
  });

  it('luật trên dòng: danh mục (Tubu hoặc MSS), thương hiệu không phân biệt hoa thường, slug đích danh', () => {
    expect(isMiniappRestricted({ categoryIds: ['cat-cleaning', 'cat-personal'] })).toBe(true);
    expect(isMiniappRestricted({ categoryIds: ['cat-food'], mssEnrichment: { categoryIds: ['cat-skincare'] } })).toBe(true);
    expect(isMiniappRestricted({ brand: 'HECTOR', categoryIds: ['cat-coffee'] })).toBe(true);
    expect(isMiniappRestricted({ brand: 'Tubu Tree', slug: 'dau-goi-fuselab-hoa-cam-50g-04e0e6' })).toBe(true);
    expect(isMiniappRestricted({ brand: 'Fuwa3e', slug: 'nuoc-rua-tay-dang-gel-fuwa3e-300ml-37dfc0', categoryIds: ['cat-cleaning'] })).toBe(true);
    // Hàng thường vẫn bán trên Mini App: nước giặt, đồ cho bé không bôi lên da, đồ ăn, cà phê.
    expect(isMiniappRestricted({ brand: 'Fuwa3e', slug: 'nuoc-giat-huong-cam-fuwa3e-500ml', categoryIds: ['cat-cleaning'] })).toBe(false);
    expect(isMiniappRestricted({ brand: 'Pineboo', slug: 'nuoc-giat-cho-be-pineboo-500ml', categoryIds: ['cat-baby', 'cat-cleaning'] })).toBe(false);
    expect(isMiniappRestricted({ brand: 'Sokfarm', categoryIds: ['cat-baby', 'cat-food'] })).toBe(false);
    expect(isMiniappRestricted({ brand: 'Tubu Tree', categoryIds: ['cat-coffee'], mssEnrichment: null })).toBe(false);
    expect(isMiniappRestricted({})).toBe(false);
  });

  it('ngoài request Mini App (web, cron, admin): không lọc, giữ nguyên điều kiện và SQL', () => {
    expect(currentClientChannel()).toBeUndefined();
    expect(hidesRestrictedProducts()).toBe(false);
    expect(channelCacheKey()).toBe('all');
    const where = { ...PUBLIC_PRODUCT_WHERE, slug: 'x' };
    expect(channelProductWhere(where)).toBe(where);
    const flash: Prisma.FlashSaleItemWhereInput = { flashSale: { isActive: true } };
    expect(channelAnd(flash, (p) => ({ variation: { product: p } }))).toBe(flash);
    expect(channelProductSql('p').sql).toBe('TRUE');
    // Câu SQL có chỉ mục một phần (tìm gần đúng) giữ nguyên từng chữ trên web; web cũng không đọc thêm quan hệ MSS.
    expect(andChannelProductSql('p')).toBe(Prisma.empty);
    expect(channelMssFactsSelect()).toBe(false);
    expect(isChannelVisible({ categoryIds: ['cat-skincare'] })).toBe(true);
  });

  it('Mini App tắt cờ ẩn: như web', () => {
    runInClientChannel({ miniapp: true, hideRestricted: false }, () => {
      expect(hidesRestrictedProducts()).toBe(false);
      expect(channelCacheKey()).toBe('all');
      expect(channelProductSql('p').sql).toBe('TRUE');
    });
  });

  it('request Mini App đang ẩn: bọc AND + NOT, không đè OR/AND của nơi gọi', () => {
    const where = { ...PUBLIC_PRODUCT_WHERE, OR: [{ slug: 'a' }, { slug: 'b' }] };
    const wrapped = inMini(() => channelProductWhere(where));
    expect(wrapped).toEqual({ AND: [where, { NOT: MINIAPP_RESTRICTED_PRODUCT_WHERE }] });
    const flash = inMini(() => channelAnd<Prisma.FlashSaleItemWhereInput>({ quota: { gt: 0 } }, (p) => ({ variation: { product: p } })));
    expect(flash).toEqual({ AND: [{ quota: { gt: 0 } }, { variation: { product: { NOT: MINIAPP_RESTRICTED_PRODUCT_WHERE } } }] });
    expect(inMini(() => channelCacheKey())).toBe('mini');
    expect(inMini(() => andChannelProductSql('p')).sql).toMatch(/^AND NOT \(/);
    expect(inMini(() => channelMssFactsSelect())).toEqual({ select: { categoryIds: true } });
    expect(inMini(() => isChannelVisible({ categoryIds: ['cat-skincare'] }))).toBe(false);
    expect(inMini(() => isChannelVisible({ categoryIds: ['cat-cleaning'], slug: 'nuoc-giat' }))).toBe(true);
  });

  it('SQL thô: tham số hoá danh mục, thương hiệu (chữ thường), slug và danh mục MSS trên bí danh bảng', () => {
    const sql = inMini(() => channelProductSql('p'));
    expect(sql.sql).toContain('NOT (');
    expect(sql.sql).toContain('"p"."categoryIds" && ?::text[]');
    expect(sql.sql).toContain('lower("p"."brand") = ANY(?::text[])');
    expect(sql.sql).toContain('"p"."slug" = ANY(?::text[])');
    expect(sql.sql).toContain('FROM "product_mss_enrichment" e WHERE e."productId" = "p"."id"');
    expect(sql.values).toEqual([
      [...MINIAPP_RESTRICTED_CATEGORY_IDS],
      ['hector', 'pơ lang', 'visante', 'anbinest'],
      [...MINIAPP_RESTRICTED_SLUGS],
      [...MINIAPP_RESTRICTED_CATEGORY_IDS],
    ]);
    // Bí danh lạ không chèn được dấu nháy kép vào câu SQL.
    expect(inMini(() => channelProductSql('p"; DROP')).sql).toContain('"p; DROP"."slug"');
    expect(Prisma.sql`SELECT 1 WHERE ${sql}`.sql).toContain('WHERE NOT (');
  });
});

describe('clientChannelMiddleware', () => {
  type Seen = { channel: ReturnType<typeof currentClientChannel>; afterAwait: ReturnType<typeof currentClientChannel> };
  const run = (headers: Record<string, string | string[] | undefined>, readFlag: () => Promise<boolean>) =>
    new Promise<Seen>((resolve) => {
      const next: NextFunction = () => {
        const channel = currentClientChannel();
        void Promise.resolve().then(() => resolve({ channel, afterAwait: currentClientChannel() }));
      };
      clientChannelMiddleware(readFlag)({ headers } as Request, {} as Response, next);
    });

  it('web và request không khai kênh: không gắn ngữ cảnh, không đọc cờ', async () => {
    const readFlag = jest.fn(async () => true);
    expect((await run({ 'x-client-platform': 'web' }, readFlag)).channel).toBeUndefined();
    expect((await run({}, readFlag)).channel).toBeUndefined();
    expect(readFlag).not.toHaveBeenCalled();
  });

  it('Mini App: gắn ngữ cảnh theo cờ, giữ qua await; header hoa thường lẫn lộn vẫn nhận', async () => {
    expect(await run({ 'x-client-platform': 'miniapp' }, async () => true)).toEqual({ channel: MINI, afterAwait: MINI });
    expect((await run({ 'x-client-platform': ' MiniApp ' }, async () => true)).channel).toEqual(MINI);
    expect((await run({ 'x-client-platform': ['miniapp', 'web'] }, async () => true)).channel).toEqual(MINI);
    expect((await run({ 'x-client-platform': 'miniapp' }, async () => false)).channel).toEqual({ miniapp: true, hideRestricted: false });
  });

  it('đọc cờ lỗi: vẫn ẩn (lọt hàng hạn chế lên Mini App đang chờ duyệt tệ hơn ẩn thừa)', async () => {
    expect((await run({ 'x-client-platform': 'miniapp' }, async () => Promise.reject(new Error('db down')))).channel).toEqual(MINI);
  });
});
