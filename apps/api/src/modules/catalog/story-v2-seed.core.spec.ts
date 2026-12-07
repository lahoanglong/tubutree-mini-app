import { claimsIn, parseStoryConfig } from '@tubutree/shared-types';
import { applySeed, parseSeedArgs, pickFlagship, planSeed, renderSeedTable, type SeedProduct, type SeedStore } from './story-v2-seed.core';

const prod = (over: Partial<SeedProduct> = {}): SeedProduct => ({
  id: 'p1',
  slug: 'nuoc-rua-chen',
  name: 'Nước rửa chén',
  brand: 'Fuwa3e',
  isCombo: false,
  storyConfig: null,
  sold: 10,
  variations: [{ id: 'v1', name: '500ml' }],
  brandHasText: true,
  existingKinds: [],
  ...over,
});

describe('pickFlagship', () => {
  it('lấy tối đa 10 theo số bán giảm dần, hoà thì theo slug; bỏ combo và SKU đã có storyConfig', () => {
    const list = Array.from({ length: 14 }, (_, i) => prod({ id: `p${i}`, slug: `sp-${String(i).padStart(2, '0')}`, sold: i }));
    list.push(prod({ id: 'combo', slug: 'combo', sold: 999, isCombo: true }), prod({ id: 'has', slug: 'has', sold: 998, storyConfig: { version: 1 } }));
    const picked = pickFlagship(list, 10);
    expect(picked).toHaveLength(10);
    expect(picked[0]!.slug).toBe('sp-13');
    expect(picked.map((p) => p.slug)).not.toContain('combo');
    expect(picked.map((p) => p.slug)).not.toContain('has');
  });
  it('--slugs ép đúng danh sách, giữ thứ tự, bỏ slug lạ', () => {
    const picked = pickFlagship([prod({ slug: 'a' }), prod({ id: 'p2', slug: 'b' })], 10, ['b', 'zzz', 'a']);
    expect(picked.map((p) => p.slug)).toEqual(['b', 'a']);
  });
});

describe('planSeed', () => {
  it('story v2 nháp (enabled=false) qua được parseStoryConfig({allowV2}) và không dính bộ chặn tuyên bố', () => {
    const plan = planSeed(prod({ variations: [{ id: 'v1', name: '500ml' }, { id: 'v2', name: '1 lít' }] }));
    expect(plan.status).toBe('PLAN');
    const parsed = parseStoryConfig(plan.story, { allowV2: true });
    expect(parsed.ok).toBe(true);
    expect((plan.story as { enabled: boolean }).enabled).toBe(false);
    expect(claimsIn(JSON.stringify(plan.story))).toEqual([]);
  });
  it('cảnh số liệu trỏ theo LOẠI (không cứng id), brand_origin chỉ khi nhãn có chữ, vòng cung chỉ khi ≥2 phân loại', () => {
    const a = planSeed(prod({ brandHasText: false })).story as { scenes: { kind: string }[] };
    expect(a.scenes.map((s) => s.kind)).toEqual(['facts_infographic']);
    const b = planSeed(prod({ variations: [{ id: 'v1', name: 'A' }, { id: 'v2', name: 'B' }] })).story as { scenes: { kind: string }[] };
    expect(b.scenes.map((s) => s.kind)).toEqual(['variant_arc', 'facts_infographic', 'brand_origin']);
  });
  it('nháp số liệu: gói Refill có REFILL_PACK + PLASTIC_AVOIDED; mọi SKU có CERTIFICATION + INGREDIENT_ORIGIN; toàn bộ DRAFT, không nguồn, không số gam', () => {
    const refill = planSeed(prod({ slug: 'refill-nuoc-rua-chen', name: 'Refill nước rửa chén' }));
    expect(refill.ecoDrafts.map((d) => d.kind).sort()).toEqual(['CERTIFICATION', 'INGREDIENT_ORIGIN', 'PLASTIC_AVOIDED', 'REFILL_PACK']);
    const plain = planSeed(prod());
    expect(plain.ecoDrafts.map((d) => d.kind).sort()).toEqual(['CERTIFICATION', 'INGREDIENT_ORIGIN']);
    for (const d of [...refill.ecoDrafts, ...plain.ecoDrafts]) expect(d).toMatchObject({ status: 'DRAFT', sourceUrl: '', sourceNote: '' });
    for (const d of [...refill.ecoDrafts, ...plain.ecoDrafts]) expect(d.valueGrams ?? null).toBeNull();
  });
  it('bỏ loại đã có dòng (mọi trạng thái): chạy lại không tạo trùng', () => {
    const plan = planSeed(prod({ existingKinds: ['CERTIFICATION', 'INGREDIENT_ORIGIN'] }));
    expect(plan.ecoDrafts).toEqual([]);
  });
  it('tên phân loại dính tuyên bố y tế thì bỏ vòng cung (không ghi chữ bị chặn)', () => {
    const plan = planSeed(prod({ variations: [{ id: 'v1', name: 'Chữa viêm da' }, { id: 'v2', name: '1 lít' }] }));
    const kinds = (plan.story as { scenes: { kind: string }[] }).scenes.map((s) => s.kind);
    expect(kinds).not.toContain('variant_arc');
  });
});

describe('applySeed', () => {
  const store = (): SeedStore & { calls: string[] } => {
    const calls: string[] = [];
    return {
      calls,
      productEcoFact: { createMany: jest.fn().mockImplementation(({ data }: { data: unknown[] }) => (calls.push(`eco:${data.length}`), Promise.resolve({ count: data.length }))) },
      product: { updateMany: jest.fn().mockImplementation(() => (calls.push('story'), Promise.resolve({ count: 1 }))) },
    } as never;
  };
  it('không --apply thì không đụng DB', async () => {
    const s = store();
    const out = await applySeed(s, [planSeed(prod())], { apply: false });
    expect(s.calls).toEqual([]);
    expect(out[0]!.result).toBe('DRY_RUN');
  });
  it('--apply: tạo nháp số liệu rồi ghi storyConfig có điều kiện storyConfig còn NULL', async () => {
    const s = store();
    const out = await applySeed(s, [planSeed(prod())], { apply: true });
    expect(s.calls).toEqual(['eco:2', 'story']);
    const where = (s.product.updateMany as jest.Mock).mock.calls[0][0].where;
    expect(where).toMatchObject({ id: 'p1' });
    expect(where).toHaveProperty('storyConfig');
    expect(out[0]!.result).toBe('APPLIED');
  });
  it('storyConfig đã bị ai ghi xen giữa (updateMany count 0) thì báo SKIPPED_CHANGED', async () => {
    const s = store();
    (s.product.updateMany as jest.Mock).mockResolvedValue({ count: 0 });
    const out = await applySeed(s, [planSeed(prod())], { apply: true });
    expect(out[0]!.result).toBe('SKIPPED_CHANGED');
  });
});

describe('parseSeedArgs + renderSeedTable', () => {
  it('mặc định dry-run, limit 10, brand Fuwa3e', () => {
    expect(parseSeedArgs([])).toEqual({ ok: true, value: { apply: false, limit: 10, brand: 'Fuwa3e', slugs: undefined } });
  });
  it('--apply --limit=3 --slugs=a,b', () => {
    expect(parseSeedArgs(['--apply', '--limit=3', '--slugs=a,b'])).toEqual({ ok: true, value: { apply: true, limit: 3, brand: 'Fuwa3e', slugs: ['a', 'b'] } });
  });
  it('đối số lạ hoặc limit sai: lỗi', () => {
    expect(parseSeedArgs(['--force']).ok).toBe(false);
    expect(parseSeedArgs(['--limit=0']).ok).toBe(false);
    expect(parseSeedArgs(['--limit=51']).ok).toBe(false);
  });
  it('bảng có tên SKU và số nháp', () => {
    expect(renderSeedTable([planSeed(prod())])).toContain('nuoc-rua-chen');
  });
});
