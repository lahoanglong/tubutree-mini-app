import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StoryScenesV2 } from './story-scenes-v2';
import { wantsStoryV2 } from './story-v2-gate';

const STEP = { title: 'Ép lạnh', body: 'Ép ở nhiệt độ phòng.', source: { kind: 'packaging_image', url: 'https://cdn.example.vn/pack.jpg', rightsNote: 'Hợp đồng số 12' } };
const mk = (id: string, kind: string, label: string | null) => ({ id, kind, variationId: null, valueGrams: kind === 'PLASTIC_AVOIDED' ? 120 : null, baselineText: kind === 'PLASTIC_AVOIDED' ? 'so với 20 chai 500ml' : null, co2Grams: null, label, sourceUrl: `https://src.example.org/${id}` });
const FIVE = [mk('a', 'REFILL_PACK', null), mk('b', 'PLASTIC_AVOIDED', null), mk('c', 'RETURNABLE_PACKAGING', null), mk('d', 'CERTIFICATION', 'Giấy ABC'), mk('e', 'INGREDIENT_ORIGIN', 'Vùng nguyên liệu A')];
const cfg = (scenes: unknown[]) => ({ version: 2, enabled: true, scenes });
const ALL = cfg([
  { kind: 'facts_infographic', display: 'number', facts: [{ ecoFactKind: 'CERTIFICATION' }, { ecoFactKind: 'INGREDIENT_ORIGIN' }] },
  { kind: 'brand_origin', show: ['story', 'origin', 'storyImages'] },
  { kind: 'process_timeline', steps: [STEP, { ...STEP, title: 'Đóng gói', body: '' }] },
  { kind: 'usage_steps', steps: [{ ...STEP, title: 'Lắc đều' }] },
]);
const BRAND = { story: 'Câu chuyện nhãn', origin: 'Đà Lạt', storyImages: ['https://cdn.example.vn/b1.jpg', 'javascript:x'] };
const mount = (config: unknown, over: Record<string, unknown> = {}) =>
  render(<StoryScenesV2 config={config} ecoFacts={FIVE} brand={BRAND} variationId={null} {...over} />);

describe('wantsStoryV2: cổng', () => {
  it('chỉ khi cờ là boolean true VÀ cấu hình là version 2', () => {
    expect(wantsStoryV2(true, { version: 2 })).toBe(true);
    for (const flag of [false, undefined, null, 'true', 1]) expect(wantsStoryV2(flag, { version: 2 }), String(flag)).toBe(false);
    for (const c of [null, undefined, 'x', { version: 1 }, { version: '2' }, []]) expect(wantsStoryV2(true, c)).toBe(false);
  });
});

describe('StoryScenesV2 (Mini App)', () => {
  it('vẽ số liệu, thương hiệu, quy trình, cách dùng bằng chữ; số liệu loại đã hiện ở Điểm nổi bật bị bỏ', () => {
    const { container } = mount(ALL, { shownEcoKinds: ['CERTIFICATION'] });
    const t = container.textContent ?? '';
    for (const s of ['Vùng nguyên liệu A', 'Câu chuyện nhãn', 'Đà Lạt', 'Ép lạnh', 'Ép ở nhiệt độ phòng.', 'Đóng gói', 'Lắc đều']) expect(t, s).toContain(s);
    expect(t).not.toContain('Giấy ABC');
    for (const id of ['story2-facts', 'story2-brand', 'story2-process', 'story2-usage']) expect(container.querySelector(`[data-testid="${id}"]`), id).not.toBeNull();
  });

  it('không có link ngoài (webview Zalo chặn): nguồn chỉ là chữ "Nguồn: tên miền"', () => {
    const { container } = mount(ALL);
    expect(container.querySelectorAll('a')).toHaveLength(0);
    expect(container.textContent).toContain('Nguồn: src.example.org');
    expect(container.textContent).toContain('Nguồn: cdn.example.vn');
  });

  it('không bao giờ có ghi chú quyền dùng; ảnh nhãn chỉ https', () => {
    const { container } = mount(ALL);
    expect(container.innerHTML).not.toMatch(/Hợp đồng|rightsNote|quyền dùng/);
    const imgs = [...container.querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(imgs).toEqual(['https://cdn.example.vn/b1.jpg']);
  });

  it('bước ở trong danh sách có thứ tự, đúng thứ tự', () => {
    const { container } = mount(ALL);
    const items = [...container.querySelectorAll('[data-testid="story2-process"] ol > li')].map((li) => li.textContent);
    expect(items[0]).toContain('Ép lạnh');
    expect(items[1]).toContain('Đóng gói');
  });

  it('cấu hình không phải v2, rỗng hay rác: không dựng gì', () => {
    for (const c of [null, 'x', { version: 1, enabled: true, scenes: [] }, cfg([]), { ...ALL, enabled: false }]) {
      expect(mount(c).container.innerHTML, JSON.stringify(c)).toBe('');
    }
  });

  it('số liệu DRAFT hoặc RETIRED không ra', () => {
    const facts = [{ ...mk('e', 'INGREDIENT_ORIGIN', 'Vùng nguyên liệu A'), status: 'DRAFT' }];
    const { container } = mount(cfg([{ kind: 'facts_infographic', display: 'bar', facts: [{ ecoFactKind: 'INGREDIENT_ORIGIN' }] }]), { ecoFacts: facts });
    expect(container.innerHTML).toBe('');
  });

  it('chữ <script> chỉ là chữ', () => {
    const { container } = mount(cfg([{ kind: 'brand_origin', show: ['story'] }]), { brand: { story: '<script>alert(1)</script>' } });
    expect(container.querySelector('script')).toBeNull();
  });
});

describe('StoryScenesV2: 375px', () => {
  const css = readFileSync(resolve(__dirname, '../../css/story-v2.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('mọi hàng chữ co được (min-width:0, overflow-wrap) và ảnh không rộng hơn khung', () => {
    expect(css).toMatch(/\.tubu-story2\s*\{[^}]*min-width:\s*0/);
    expect(css).toMatch(/overflow-wrap:\s*anywhere/);
    expect(css).toMatch(/\.tubu-story2-img\s*\{[^}]*max-width:\s*100%/);
    expect(css).not.toMatch(/(?<![\w-])width:\s*\d{3,}px/);
    expect(css).not.toMatch(/min-width:\s*[1-9]\d*px/);
  });
  it('không có phần tử chạm được nên không cần vùng chạm 44px (không button, không link)', () => {
    const { container } = mount(ALL);
    expect(container.querySelectorAll('a, button, [role="button"], [tabindex]')).toHaveLength(0);
  });
});
