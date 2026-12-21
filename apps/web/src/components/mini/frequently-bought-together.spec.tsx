// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildFrequentlyBoughtBundle, smartAddonItems, type FbtLine } from '@tubutree/app-core/commerce/frequently-bought';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { click } from '@/test-utils/dom';
import { mount } from './harness';
import { FrequentlyBoughtTogether } from './frequently-bought-together';

const card = (n: number, over: Partial<ProductCard> = {}): ProductCard => ({
  id: `p${n}`, slug: `sp-${n}`, brand: 'Tubu', name: `Món ${n}`, thumbnail: null, basePrice: 50_000, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v${n}`, ...over,
});
const bundle = buildFrequentlyBoughtBundle({
  now: Date.parse('2026-11-08T03:00:00Z'),
  current: { productId: 'p0', slug: 'sp-0', name: 'Dầu gội bưởi', thumbnail: null, variationId: 'v0', price: 100_000, compareAt: null, inStock: true },
  candidates: [card(1, { name: 'Mật ong', basePrice: 60_000, salePrice: 45_000 }), card(2, { name: 'Rau muống' })],
})!;
const ITEMS: readonly FbtLine[] = smartAddonItems(bundle);
const PLAIN: readonly FbtLine[] = ITEMS.map((l) => ({ ...l, compareAt: null }));
const noop = () => undefined;

const tiles = (c: ParentNode) => Array.from(c.querySelectorAll<HTMLElement>('[data-testid="fbt-row"]'));
const adds = (c: ParentNode) => Array.from(c.querySelectorAll<HTMLButtonElement>('[data-testid="fbt-add"]'));

describe('FrequentlyBoughtTogether (web)', () => {
  it('dòng miễn phí giao chỉ hiện khi có câu', () => {
    const withNote = mount(<FrequentlyBoughtTogether items={ITEMS} onAdd={noop} note="Thêm một món là đủ miễn phí giao" />);
    expect(withNote.container.querySelector('[data-testid="fbt-freeship"]')?.textContent).toBe('Thêm một món là đủ miễn phí giao');
    const without = mount(<FrequentlyBoughtTogether items={ITEMS} onAdd={noop} />);
    expect(without.container.querySelector('[data-testid="fbt-freeship"]')).toBeNull();
  });

  it('chỉ vẽ các món kèm, mỗi ô một nút "+": không ô tick, không "Chọn tất cả", không nút thêm cả bộ', () => {
    const { container } = mount(<FrequentlyBoughtTogether items={ITEMS} onAdd={noop} />);
    expect(tiles(container).map((t) => t.dataset.variationId)).toEqual(['v1', 'v2']);
    expect(adds(container)).toHaveLength(2);
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    expect(container.querySelector('[data-testid="fbt-select-all"]')).toBeNull();
    expect(container.textContent).not.toContain('Món đang xem');
  });

  it('tiêu đề "Mua kèm tiết kiệm" khi có món giảm giá thật, "Thường mua kèm" khi không', () => {
    const { container } = mount(<FrequentlyBoughtTogether items={ITEMS} onAdd={noop} />);
    expect(container.querySelector('section[data-testid="fbt"]')?.getAttribute('aria-label')).toBe('Mua kèm tiết kiệm');
    expect(container.querySelector('h2')?.textContent).toBe('Mua kèm tiết kiệm');
    const plain = mount(<FrequentlyBoughtTogether items={PLAIN} onAdd={noop} />);
    expect(plain.container.querySelector('h2')?.textContent).toBe('Thường mua kèm');
  });

  it('bấm "+" của một ô gọi onAdd đúng món đó', () => {
    const onAdd = vi.fn();
    const { container } = mount(<FrequentlyBoughtTogether items={ITEMS} onAdd={onAdd} />);
    click(adds(container)[1]!);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith(ITEMS[1]);
  });

  it('busySlug khoá đúng một ô; addedSlugs đổi ô thành ✓ và khoá', () => {
    const onAdd = vi.fn();
    const { container } = mount(<FrequentlyBoughtTogether items={ITEMS} busySlug="sp-1" addedSlugs={new Set(['sp-2'])} onAdd={onAdd} />);
    expect(adds(container).map((b) => b.getAttribute('aria-disabled'))).toEqual(['true', 'true']);
    expect(adds(container).map((b) => b.getAttribute('aria-busy'))).toEqual(['true', null]);
    expect(adds(container)[1]!.hasAttribute('data-added')).toBe(true);
    click(adds(container)[0]!);
    click(adds(container)[1]!);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('giá gạch chỉ do PriceTag vẽ: ô giảm giá có giá gạch, ô thường không', () => {
    const { container } = mount(<FrequentlyBoughtTogether items={ITEMS} onAdd={noop} />);
    expect(tiles(container)[0]!.textContent).toContain('45.000đ');
    expect(tiles(container)[0]!.querySelector('[style*="line-through"]')?.textContent).toContain('60.000đ');
    expect(tiles(container)[1]!.querySelector('[style*="line-through"]')).toBeNull();
  });

  it('rỗng thì không vẽ gì', () => {
    const { container } = mount(<FrequentlyBoughtTogether items={[]} onAdd={noop} />);
    expect(container.textContent).toBe('');
  });

  it('a11y: mọi điều khiển có tên; nút "+" có vùng chạm 44', () => {
    const { container } = mount(<FrequentlyBoughtTogether items={ITEMS} onAdd={noop} />);
    expect(unnamedControls(container)).toEqual([]);
    expect(smallTouchTargets(container)).toEqual([]);
  });

  describe('mini.css', () => {
    const css = readFileSync(resolve(__dirname, 'mini.css'), 'utf8');
    const mini = readFileSync(resolve(__dirname, '../../../../miniapp/src/css/frequently-bought.css'), 'utf8');
    const rule = (src: string, sel: string) => new RegExp(`${sel.replace(/[.[\]()']/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(src)?.[1] ?? '';

    it('khối là dải trắng số đều; dòng miễn phí giao cùng số đo với Mini App; không còn lớp của dòng tick cũ', () => {
      expect(rule(css, '.tubu-fbt')).toMatch(/font-variant-numeric:\s*tabular-nums/);
      expect(rule(css, '.tubu-fbt-ship')).toMatch(/margin:\s*8px 0 0/);
      expect(rule(mini, '.tubu-fbt-ship')).toMatch(/margin:\s*8px 0 0/);
      expect(css).not.toMatch(/\.tubu-fbt-(row|check|select-all|save)\b/);
    });
  });
});
