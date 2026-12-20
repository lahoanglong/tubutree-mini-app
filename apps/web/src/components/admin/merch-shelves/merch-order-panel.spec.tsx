// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { unlabeledFields, unnamedControls } from '@/test-utils/a11y';
import { ApiError } from '@/lib/client-api';
import type { MerchOrderItem, MerchOrderView } from './api';
import { MerchOrderPanel, homeSlots } from './merch-order-panel';

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
vi.mock('./api', () => ({ getMerchOrder: api.get, saveMerchOrder: api.save }));

const item = (id: string, over: Partial<MerchOrderItem> = {}): MerchOrderItem => ({
  id,
  title: `Banner ${id}`,
  detail: null,
  images: [`https://img/${id}.webp`],
  startAt: '2026-12-20T00:00:00.000Z',
  endAt: '2027-01-05T00:00:00.000Z',
  live: true,
  audience: 'ALL',
  ...over,
});
const view = (items: MerchOrderItem[], over: Partial<MerchOrderView> = {}): MerchOrderView => ({ kind: 'home_banners', version: 'v1', homeLimit: 2, truncated: false, items, ...over });

let mounted: Rendered | null = null;
beforeEach(() => {
  api.get.mockResolvedValue(view([item('a'), item('b', { live: false }), item('c', { audience: 'NEW' }), item('d')]));
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.clearAllMocks();
});

async function mount(kind: 'home_banners' | 'home_combos' = 'home_banners') {
  mounted = render(<MerchOrderPanel kind={kind} />);
  await flush();
  return mounted.container;
}
const ids = (c: ParentNode) => Array.from(c.querySelectorAll('[data-testid="merch-order-item"]')).map((e) => e.getAttribute('data-id'));
const btn = (c: ParentNode, text: string) => byText(c, 'button', text) as HTMLButtonElement | null;
const badge = (c: ParentNode, id: string) => c.querySelector(`[data-id="${id}"]`)!.textContent ?? '';
const handle = (c: ParentNode, id: string) => c.querySelector<HTMLButtonElement>(`[data-id="${id}"] button[draggable]`);
const up = (c: ParentNode, id: string) => c.querySelector(`[aria-label="Đưa \\"Banner ${id}\\" lên"]`);

describe('homeSlots', () => {
  it('chỉ mục đang chạy chiếm chỗ; mục sắp chạy bỏ qua; quá trần thì ngoài', () => {
    expect(homeSlots([{ live: true }, { live: false }, { live: true }, { live: true }], 2)).toEqual([true, false, true, false]);
    expect(homeSlots([], 3)).toEqual([]);
  });
});

describe('MerchOrderPanel', () => {
  it('tải đúng thứ tự, đánh dấu mục lên Trang chủ / sắp chạy / ngoài số mục, nhóm khách; mọi điều khiển có tên', async () => {
    const c = await mount();
    expect(api.get).toHaveBeenCalledWith('home_banners');
    expect(ids(c)).toEqual(['a', 'b', 'c', 'd']);
    expect(badge(c, 'a')).toContain('Trên Trang chủ');
    expect(badge(c, 'b')).toContain('Sắp chạy');
    expect(badge(c, 'c')).toContain('Trên Trang chủ');
    expect(badge(c, 'c')).toContain('Khách mới');
    expect(badge(c, 'd')).toContain('Ngoài số mục hiện');
    expect(btn(c, 'Lưu thứ tự')!.disabled).toBe(true);
    expect(unnamedControls(c)).toEqual([]);
    expect(unlabeledFields(c)).toEqual([]);
  });

  it('bấm ↑ và phím mũi tên đổi chỗ, nhãn Trang chủ đi theo; Bỏ thay đổi trả về bản đã lưu', async () => {
    const c = await mount();
    click(up(c, 'd'));
    expect(ids(c)).toEqual(['a', 'b', 'd', 'c']);
    expect(badge(c, 'd')).toContain('Trên Trang chủ');
    expect(badge(c, 'c')).toContain('Ngoài số mục hiện');
    act(() => {
      handle(c, 'a')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    await flush();
    expect(ids(c)).toEqual(['b', 'a', 'd', 'c']);
    expect(document.activeElement).toBe(handle(c, 'a'));
    expect(btn(c, 'Lưu thứ tự')!.disabled).toBe(false);
    click(btn(c, 'Bỏ thay đổi'));
    expect(ids(c)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('kéo-thả một mục lên đầu', async () => {
    const c = await mount();
    act(() => {
      const start = new Event('dragstart', { bubbles: true });
      Object.assign(start, { dataTransfer: { effectAllowed: '', setData: vi.fn() } });
      handle(c, 'd')!.dispatchEvent(start);
    });
    act(() => {
      c.querySelector('[data-id="a"]')!.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
    });
    expect(ids(c)).toEqual(['d', 'a', 'b', 'c']);
  });

  it('Lưu gửi đủ id theo thứ tự mới kèm phiên bản, rồi hiện bản máy chủ trả', async () => {
    api.save.mockResolvedValue(view([item('b', { live: false }), item('a'), item('c'), item('d')], { version: 'v2' }));
    const c = await mount();
    click(up(c, 'b'));
    click(btn(c, 'Lưu thứ tự'));
    await flush();
    expect(api.save).toHaveBeenCalledWith('home_banners', 'v1', ['b', 'a', 'c', 'd']);
    expect(c.textContent).toContain('Đã lưu thứ tự');
    expect(btn(c, 'Lưu thứ tự')!.disabled).toBe(true);
  });

  it('409: báo danh sách vừa đổi, khoá Lưu, Tải lại lấy bản mới', async () => {
    api.save.mockRejectedValue(new ApiError('Danh sách vừa đổi', 409, 'ORDER_CHANGED'));
    const c = await mount();
    click(up(c, 'b'));
    click(btn(c, 'Lưu thứ tự'));
    await flush();
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Danh sách vừa đổi');
    expect(btn(c, 'Lưu thứ tự')!.disabled).toBe(true);
    api.get.mockResolvedValue(view([item('x'), item('a')], { version: 'v3' }));
    click(btn(c, 'Tải lại'));
    await flush();
    expect(ids(c)).toEqual(['x', 'a']);
    expect(c.querySelector('[role="alert"]')).toBeNull();
  });

  it('trống: lời dẫn sang tab tạo, không có nút Lưu', async () => {
    api.get.mockResolvedValue(view([], { kind: 'home_combos', homeLimit: 4 }));
    const c = await mount('home_combos');
    expect(c.querySelector('[data-testid="merch-order-empty"]')?.textContent).toContain('tab Combo');
    expect(btn(c, 'Lưu thứ tự')).toBeNull();
  });
});
