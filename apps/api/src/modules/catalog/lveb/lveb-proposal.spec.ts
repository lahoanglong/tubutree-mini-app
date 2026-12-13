import type { PrismaClient } from '@prisma/client';
import type { LvebProductPlan } from './lveb-import';
import { applyLvebProposal, LvebApplyError, proposeFlowers, renderProposalMarkdown } from './lveb-proposal';

const IMG = 'https://cdn.lavieestbelle.vn/media/images/products/a.jpg';
const flower = (slug: string, over: Partial<LvebProductPlan> = {}): LvebProductPlan => ({
  sku: `LVEB-${slug}`,
  slug: `lveb-${slug}`,
  name: `Hoa ${slug}`,
  brand: 'La Vie Est Belle',
  fulfilment: 'MERCHANT',
  basePrice: 450000,
  description: 'mô tả',
  images: [IMG],
  tags: ['Bó hoa'],
  sourceUrl: `https://lavieestbelle.vn/products/${slug}`,
  fulfillmentPartner: 'LAVIEESTBELLE',
  ...over,
});

describe('proposeFlowers', () => {
  const items = [
    ...['a', 'b', 'c', 'd'].map((s) => flower(s, { tags: ['Bó hoa'] })),
    ...['e', 'f'].map((s) => flower(s, { tags: ['Giỏ hoa'] })),
    flower('g', { tags: ['Lẵng hoa'] }),
  ];

  it('lấy đa dạng: mỗi nhóm một món trước khi lấy món thứ hai', () => {
    const out = proposeFlowers(items, 3);
    expect(new Set(out.map((i) => i.tags[0])).size).toBe(3);
  });

  it('ổn định giữa các lần chạy và không vượt số món có', () => {
    expect(proposeFlowers(items, 15).map((i) => i.sku)).toEqual(proposeFlowers([...items].reverse(), 15).map((i) => i.sku));
    expect(proposeFlowers(items, 15)).toHaveLength(items.length);
  });

  it('trần 20 món', () => {
    const many = Array.from({ length: 40 }, (_, i) => flower(`m${i}`));
    expect(proposeFlowers(many, 99)).toHaveLength(20);
  });

  it('nhiều ảnh được ưu tiên trong nhóm', () => {
    const out = proposeFlowers([flower('x'), flower('y', { images: [IMG, IMG] })], 1);
    expect(out[0]?.sku).toBe('LVEB-y');
  });
});

function fakePrisma(opts: { storefront?: unknown; haveSkus?: string[] } = {}) {
  const create = jest.fn().mockResolvedValue({});
  const tx = {
    variation: { findMany: jest.fn(async () => (opts.haveSkus ?? []).map((sku) => ({ sku }))) },
    product: { findMany: jest.fn(async () => []), create },
  };
  const prisma = {
    storefront: { findFirst: jest.fn().mockResolvedValue('storefront' in opts ? opts.storefront : { id: 'sf', type: 'MERCHANT', isPartner: true, title: 'La Vie Est Belle' }) },
    $transaction: jest.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
  };
  return { prisma: prisma as unknown as PrismaClient, create };
}

describe('applyLvebProposal', () => {
  it('tạo món CHỜ DUYỆT và TẮT, tồn 99, đúng gian hàng', async () => {
    const t = fakePrisma();
    const r = await applyLvebProposal(t.prisma, [flower('a'), flower('b')]);
    expect(r.created).toEqual(['LVEB-a', 'LVEB-b']);
    const data = t.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ storefrontId: 'sf', approvalStatus: 'PENDING_REVIEW', isActive: false, fulfilment: 'MERCHANT' });
    expect(data.variations.create).toMatchObject({ sku: 'LVEB-a', stock: 99, isActive: false });
  });

  it('chạy lại không nhân đôi: SKU đã có thì bỏ qua, không sửa', async () => {
    const t = fakePrisma({ haveSkus: ['LVEB-a'] });
    const r = await applyLvebProposal(t.prisma, [flower('a'), flower('b')]);
    expect(r.created).toEqual(['LVEB-b']);
    expect(r.existing).toEqual(['LVEB-a']);
    expect(t.create).toHaveBeenCalledTimes(1);
  });

  it('giá hỏng bị từ chối, không tạo', async () => {
    const t = fakePrisma();
    const r = await applyLvebProposal(t.prisma, [flower('a', { basePrice: 500 })]);
    expect(r.created).toEqual([]);
    expect(r.rejected).toEqual([{ sku: 'LVEB-a', reason: 'PRICE_BELOW_MIN' }]);
  });

  it('thiếu gian hàng hoặc không phải đối tác: dừng, không ghi', async () => {
    for (const storefront of [null, { id: 'sf', type: 'MERCHANT', isPartner: false, title: 'x' }]) {
      const t = fakePrisma({ storefront });
      await expect(applyLvebProposal(t.prisma, [flower('a')])).rejects.toBeInstanceOf(LvebApplyError);
      expect(t.create).not.toHaveBeenCalled();
    }
  });
});

describe('renderProposalMarkdown', () => {
  it('liệt kê tên, giá, nhãn, ảnh; ghi rõ chưa ghi DB', () => {
    const md = renderProposalMarkdown([flower('a')], new Date('2026-12-13T00:00:00Z'));
    expect(md).toContain('1. **Hoa a** · 450.000đ');
    expect(md).toContain('Chưa ghi gì vào DB');
  });
});
