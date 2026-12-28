// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ProductDetail } from '@tubutree/app-core/api/catalog';
import { fivePartStory } from '@tubutree/app-core/commerce/story-fixture';
import { storyParts } from '@tubutree/app-core/commerce/story-parts';
import { FIVE_PART_STORIES } from '@tubutree/app-core/commerce/story-presets-launch';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { PdpSelectionProvider } from '@/components/pdp-selection';
import { PdpStory } from './pdp-story';

// Hai khối câu chuyện nạp lười (chunk riêng, không tính vào JS tải lần đầu): nạp sẵn để ca đầu không phải chờ chunk về.
beforeAll(async () => {
  await Promise.all([import('./pdp-story-band'), import('@/components/mini/product-story-showcase'), import('@/components/mini/story-scenes-v2')]);
});

const PRODUCT = {
  id: 'p1', slug: 'khong-co-preset', brand: 'Tubu', name: 'Xà phòng', shortDesc: null, description: 'Mô tả', images: ['https://cdn.test/a.jpg'], thumbnail: null,
  basePrice: 1, salePrice: null, certifications: [], ingredients: null,
  storyConfig: fivePartStory(),
  variations: [{ id: 'v1', sku: 'a', name: 'Bưởi', attributes: {}, retailPrice: 1, salePrice: null, stock: 5 }],
} as unknown as ProductDetail;

let mounted: Rendered[] = [];
const mount = async (product: ProductDetail, extra: { storyV2?: boolean } = {}) => {
  const r = render(
    <PdpSelectionProvider initialId="v1">
      <PdpStory product={product} {...extra} />
    </PdpSelectionProvider>,
  );
  mounted.push(r);
  await flush();
  return r.container;
};

beforeEach(() => {
  window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('PdpStory', () => {
  it('không có cấu hình thì không dựng gì và không có nút mở', async () => {
    const c = await mount({ ...PRODUCT, storyConfig: null, slug: 'khong-co', variations: [] } as unknown as ProductDetail);
    expect(c.querySelector('[data-testid="pdp-story"]')).toBeNull();
    expect(c.querySelector('[data-testid="pdp-story-open"]')).toBeNull();
  });

  it('đủ 5 phần thì vẽ cả 5; thiếu một phần thì ẩn cả khối, không hiện nửa vời', async () => {
    expect((await mount(PRODUCT)).querySelectorAll('[data-testid="story-step-card"]')).toHaveLength(5);
    const half = await mount({ ...PRODUCT, storyConfig: fivePartStory({ drop: 1 }) } as unknown as ProductDetail);
    expect(half.querySelector('[data-testid="pdp-story"]')).toBeNull();
    expect(half.innerHTML).toBe('');
  });

  it('chưa lưu cấu hình riêng: món có câu chuyện viết sẵn mà ảnh còn đúng thì hiện; ảnh không còn trong món thì ẩn', async () => {
    const [slug, story] = Object.entries(FIVE_PART_STORIES)[0]!;
    const images = [...new Set(storyParts(story)!.map((p) => p.photoUrl))];
    const id = images.map((src) => /^\/public-image\/product\/([^/]+)\//.exec(src)?.[1]).find(Boolean)!;
    const own = { ...PRODUCT, id, storyConfig: null, slug, images } as unknown as ProductDetail;
    expect((await mount(own)).querySelectorAll('[data-testid="story-step-card"]')).toHaveLength(5);
    const gone = images.filter((src) => !src.startsWith(`/public-image/product/${id}/`));
    expect(gone.length).toBeLessThan(images.length);
    expect((await mount({ ...own, images: gone } as ProductDetail)).querySelector('[data-testid="pdp-story"]')).toBeNull();
  });

  it('một ảnh hỏng hẳn: ẩn cả khối, không để lại khung trống', async () => {
    const c = await mount(PRODUCT);
    act(() => void c.querySelector('[data-testid="story-step-card"] img')!.dispatchEvent(new Event('error')));
    expect(c.querySelector('[data-testid="pdp-story"]')).toBeNull();
  });

  it('không có nút "Xem câu chuyện sản phẩm" mở lại cùng nội dung dưới dải, và không dựng khung toàn màn (dải đã kể đủ các chương ngay trên trang)', async () => {
    const c = await mount(PRODUCT);
    expect(c.querySelector('[data-testid="pdp-story-open"]')).toBeNull();
    expect(c.textContent).not.toContain('Xem câu chuyện sản phẩm');
    expect(c.querySelector('[role="dialog"]')).toBeNull();
    expect(c.querySelector('[data-fullscreen="true"]')).toBeNull();
    expect(c.querySelectorAll('[data-testid="product-story"]')).toHaveLength(1);
    expect(c.querySelector('[data-testid="pdp-story"] > button')).toBeNull();
  });

  it('một bản duy nhất, mọi khổ (không còn bản riêng cho điện thoại và máy tính), gốc khối mang data-pdp-block="story"', async () => {
    const c = await mount(PRODUCT);
    const all = c.querySelectorAll('[data-testid="pdp-story"]');
    expect(all).toHaveLength(1);
    const el = all[0]!;
    expect(el.getAttribute('data-pdp-block')).toBe('story');
    expect(el.className.split(' ')).not.toContain('hidden');
    expect(el.className).not.toContain('md:hidden');
    expect(el.className).not.toContain('tubu-pdp-order');
  });

  it('chỉ vẽ khi sản phẩm có câu chuyện riêng đang bật: cấu hình tắt (kịch bản mẫu) thì không có khối', async () => {
    const off = { ...PRODUCT, storyConfig: fivePartStory({ enabled: false }) } as unknown as ProductDetail;
    const c = await mount(off);
    expect(c.querySelector('[data-pdp-block="story"]')).toBeNull();
  });
});

const V2_CONFIG = {
  version: 2,
  enabled: true,
  scenes: [
    { kind: 'process_timeline', steps: [{ title: 'Ép lạnh', body: 'Ép ở nhiệt độ phòng.', source: { kind: 'packaging_image', url: 'https://cdn.test/p.jpg', rightsNote: 'Hợp đồng số 12' } }] },
    { kind: 'facts_infographic', display: 'number', facts: [{ ecoFactKind: 'CERTIFICATION' }] },
  ],
};
const WITH_V2 = {
  ...PRODUCT,
  storyConfig: V2_CONFIG,
  slug: 'khong-co-preset-v2',
  ecoFacts: [{ id: 'f1', kind: 'CERTIFICATION', variationId: null, valueGrams: null, baselineText: null, co2Grams: null, label: 'Giấy ABC', sourceUrl: 'https://abc.example.org/g' }],
} as unknown as ProductDetail;

describe('PdpStory: câu chuyện v2 (cờ product_story.v2_enabled)', () => {
  it('cờ tắt (mặc định): sản phẩm có cấu hình v2 không dựng gì, y như sản phẩm chưa có câu chuyện', async () => {
    const off = await mount(WITH_V2);
    expect(off.innerHTML).toBe((await mount({ ...WITH_V2, storyConfig: null } as unknown as ProductDetail)).innerHTML);
    expect(off.querySelector('[data-testid="pdp-story"]')).toBeNull();
    expect((await mount(WITH_V2, { storyV2: false })).innerHTML).toBe(off.innerHTML);
  });

  it('cờ tắt: sản phẩm có câu chuyện v1 vẽ giống hệt khi truyền hay không truyền storyV2', async () => {
    const a = await mount(PRODUCT);
    const b = await mount(PRODUCT, { storyV2: false });
    expect(b.innerHTML).toBe(a.innerHTML);
    expect(a.querySelector('[data-testid="story2-root"]')).toBeNull();
  });

  it('cờ bật: cấu hình v2 vẽ khối mới với chữ, và không lộ ghi chú quyền dùng', async () => {
    const c = await mount(WITH_V2, { storyV2: true });
    expect(c.querySelector('[data-testid="pdp-story"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="story2-process"]')!.textContent).toContain('Ép lạnh');
    expect(c.innerHTML).not.toMatch(/Hợp đồng|rightsNote/);
  });

  it('cờ bật nhưng sản phẩm chỉ có v1: không thêm khối v2', async () => {
    const c = await mount(PRODUCT, { storyV2: true });
    expect(c.querySelector('[data-testid="story2-root"]')).toBeNull();
    expect(c.querySelector('[data-testid="pdp-story"]')).not.toBeNull();
  });

  it('cờ bật: số liệu cùng loại đã có ở Điểm nổi bật bị bỏ (khỏi lặp), loại chưa hiện thì ra', async () => {
    const c = await mount(WITH_V2, { storyV2: true });
    expect(c.querySelector('[data-testid="story2-facts"]')).toBeNull();
    const mk = (id: string, kind: string, label: string | null) => ({ id, kind, variationId: null, valueGrams: kind === 'PLASTIC_AVOIDED' ? 100 : null, baselineText: null, co2Grams: null, label, sourceUrl: `https://src.example.org/${id}` });
    // Năm loại: Điểm nổi bật chỉ vẽ 3 dòng (trần), nên chỉ 3 loại đầu coi là đã hiện; CERTIFICATION và INGREDIENT_ORIGIN bị cắt ở đó nên vẫn ra ở cảnh số liệu.
    const five = [mk('a', 'REFILL_PACK', null), mk('b', 'PLASTIC_AVOIDED', null), mk('c', 'RETURNABLE_PACKAGING', null), mk('d', 'CERTIFICATION', 'Giấy ABC'), mk('e', 'INGREDIENT_ORIGIN', 'Vùng nguyên liệu A')];
    const cfg = { ...V2_CONFIG, scenes: [{ kind: 'facts_infographic', display: 'number', facts: [{ ecoFactKind: 'REFILL_PACK' }, { ecoFactKind: 'CERTIFICATION' }, { ecoFactKind: 'INGREDIENT_ORIGIN' }] }] };
    const d = await mount({ ...WITH_V2, ecoFacts: five, storyConfig: cfg } as unknown as ProductDetail, { storyV2: true });
    const text = d.querySelector('[data-testid="story2-facts"]')!.textContent!;
    expect(text).toContain('Vùng nguyên liệu A');
    expect(text).toContain('Giấy ABC');
    expect(text).not.toContain('Xem nguồn · src.example.org/a');
    expect(d.querySelectorAll('[data-testid="story2-facts"] li, [data-testid="story2-facts"] [data-fact]').length).toBeLessThanOrEqual(2);
  });
});
