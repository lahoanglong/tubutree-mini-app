// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { click } from '@/test-utils/dom';
import { mount } from './harness';
import { AddOnRow, type AddOnRowItem } from './add-on-row';

const item = (slug: string, over: Partial<AddOnRowItem> = {}): AddOnRowItem => ({
  slug, variationId: `v-${slug}`, name: `Món ${slug}`, thumbnail: null, price: 50_000, ...over,
});
const tiles = (c: ParentNode) => Array.from(c.querySelectorAll<HTMLElement>('[data-testid="t"]'));
const adds = (c: ParentNode) => Array.from(c.querySelectorAll<HTMLButtonElement>('[data-testid="a"]'));
const row = (items: AddOnRowItem[], extra: Partial<Parameters<typeof AddOnRow<AddOnRowItem>>[0]> = {}) =>
  <AddOnRow items={items} onAdd={vi.fn()} tileTestId="t" addTestId="a" {...extra} />;

describe('AddOnRow (web)', () => {
  it('vẽ tối đa 3 ô, mỗi ô có tên, giá, slug và variationId', () => {
    const { container } = mount(row([item('a'), item('b', { price: 289_000 }), item('c'), item('d')]));
    expect(tiles(container).map((t) => t.dataset.slug)).toEqual(['a', 'b', 'c']);
    expect(tiles(container)[1]!.dataset.variationId).toBe('v-b');
    expect(tiles(container)[0]!.textContent).toContain('Món a');
    expect(tiles(container)[1]!.textContent).toContain('289.000đ');
    expect(container.querySelector('ul')!.children).toHaveLength(3);
  });

  it('nút "+" chỉ có biểu tượng, tên đọc gồm tên và giá, bấm gọi onAdd với đúng món', () => {
    const onAdd = vi.fn();
    const b = item('b', { price: 289_000 });
    const { container } = mount(row([item('a'), b], { onAdd }));
    expect(adds(container)[1]!.textContent).toBe('');
    expect(adds(container)[1]!.getAttribute('aria-label')).toBe('Thêm Món b, 289.000đ vào giỏ');
    click(adds(container)[1]!);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith(b);
  });

  it('busySlug (chuỗi hoặc danh sách) khoá và báo bận đúng ô, ô khác vẫn bấm được', () => {
    const onAdd = vi.fn();
    const { container } = mount(row([item('a'), item('b')], { busySlug: 'a', onAdd }));
    expect(adds(container).map((x) => x.getAttribute('aria-disabled'))).toEqual(['true', null]);
    expect(adds(container).map((x) => x.getAttribute('aria-busy'))).toEqual(['true', null]);
    click(adds(container)[0]!);
    expect(onAdd).not.toHaveBeenCalled();
    const list = mount(row([item('a'), item('b')], { busySlug: ['a', 'b'] }));
    expect(adds(list.container).map((x) => x.getAttribute('aria-busy'))).toEqual(['true', 'true']);
  });

  it('addedSlugs: nút thành dấu ✓, khoá, data-added, tên đọc "Đã thêm"', () => {
    const onAdd = vi.fn();
    const { container } = mount(row([item('a'), item('b')], { addedSlugs: new Set(['a']), onAdd }));
    const [a, b] = adds(container);
    expect(a!.getAttribute('aria-disabled')).toBe('true');
    expect(a!.hasAttribute('data-added')).toBe(true);
    expect(a!.getAttribute('aria-label')).toBe('Đã thêm Món a vào giỏ');
    expect(b!.hasAttribute('data-added')).toBe(false);
    click(a!);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('giá gạch chỉ do PriceTag vẽ: ô giảm giá có giá gạch, ô thường không', () => {
    const { container } = mount(row([item('a', { price: 40_000, compareAt: 60_000 }), item('b')]));
    expect(tiles(container)[0]!.querySelector('[style*="line-through"]')?.textContent).toContain('60.000đ');
    expect(tiles(container)[1]!.querySelector('[style*="line-through"]')).toBeNull();
  });

  it('id và hidden chuyển xuống danh sách; rỗng thì không vẽ gì', () => {
    const { container } = mount(row([item('a')], { id: 'x', hidden: true }));
    const ul = container.querySelector('ul')!;
    expect(ul.id).toBe('x');
    expect(ul.hidden).toBe(true);
    expect(mount(row([])).container.textContent).toBe('');
  });

  it('hàng gập (`hidden`) thật sự ẩn: mini.css có luật `.tubu-addon-row[hidden] { display: none }` thắng `display: grid`', () => {
    const css = readFileSync(resolve(__dirname, 'mini.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css.match(/\.tubu-addon-row\[hidden\]\s*\{\s*display:\s*none;?\s*\}/g)).toHaveLength(1);
  });

  it('busyLocksRow (trang chi tiết, một lệnh mỗi lúc): đang thêm một món thì mọi nút "+" báo khoá, chỉ ô đang thêm báo bận; chạm ô khác không gọi onAdd', () => {
    const onAdd = vi.fn();
    const { container } = mount(row([item('a'), item('b'), item('c')], { busySlug: 'a', busyLocksRow: true, onAdd }));
    expect(adds(container).map((x) => x.getAttribute('aria-disabled'))).toEqual(['true', 'true', 'true']);
    expect(adds(container).map((x) => x.getAttribute('aria-busy'))).toEqual(['true', null, null]);
    click(adds(container)[1]!);
    expect(onAdd).not.toHaveBeenCalled();
    const list = mount(row([item('a'), item('b')], { busySlug: ['a'], busyLocksRow: true }));
    expect(adds(list.container).map((x) => x.getAttribute('aria-disabled'))).toEqual(['true', 'true']);
  });

  it('nút đã thêm vẫn nhận tiêu điểm (aria-disabled, không disabled); chạm lại không gọi onAdd', () => {
    const onAdd = vi.fn();
    const { container } = mount(row([item('a'), item('b')], { addedSlugs: new Set(['b']), onAdd }));
    const done = adds(container)[1]!;
    expect(done.hasAttribute('disabled')).toBe(false);
    expect(done.getAttribute('aria-disabled')).toBe('true');
    done.focus();
    expect(document.activeElement).toBe(done);
    click(done);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('a11y: mọi nút có tên; nút "+" mang lớp vùng chạm 44', () => {
    const { container } = mount(row([item('a'), item('b')], { busySlug: 'a', addedSlugs: new Set(['b']) }));
    expect(unnamedControls(container)).toEqual([]);
    expect(smallTouchTargets(container)).toEqual([]);
    for (const b of adds(container)) expect(b.className).toContain('tubu-hit-44-square');
  });

  describe('mini.css khớp apps/miniapp/src/css/add-on-row.css', () => {
    const web = readFileSync(resolve(__dirname, 'mini.css'), 'utf8');
    const mini = readFileSync(resolve(__dirname, '../../../../miniapp/src/css/add-on-row.css'), 'utf8');
    const body = (css: string, sel: string) =>
      new RegExp(`(?:^|\\n)${sel.replace(/[.[\]()']/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
    const SELECTORS = [
      '.tubu-addon-row',
      '.tubu-addon-tile',
      '.tubu-addon-media',
      '.tubu-addon-plus',
      ".tubu-addon-plus[aria-disabled='true']:not([data-added])",
      ".tubu-addon-plus[data-added='true']",
      '.tubu-addon-tile-name',
    ];

    it.each(SELECTORS)('%s cùng số đo ở Mini App và web', (sel) => {
      expect(body(mini, sel)).not.toBe('');
      expect(body(web, sel)).toBe(body(mini, sel));
    });

    it('3 cột, ảnh 64, nút nhìn 32, và `.tubu-addon-plus` đứng sau `.tubu-hit-44-square` để position:absolute thắng', () => {
      expect(body(web, '.tubu-addon-row')).toMatch(/grid-template-columns:\s*repeat\(3,/);
      expect(body(web, '.tubu-addon-media')).toMatch(/width:\s*64px/);
      expect(body(web, '.tubu-addon-plus')).toMatch(/width:\s*32px/);
      expect(body(web, '.tubu-addon-plus')).toMatch(/position:\s*absolute/);
      expect(web.indexOf('.tubu-addon-plus {')).toBeGreaterThan(web.indexOf('.tubu-hit-44-square {'));
    });
  });
});
