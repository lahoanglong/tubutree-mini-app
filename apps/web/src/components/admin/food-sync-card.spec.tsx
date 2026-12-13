// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { FoodSyncCard, foodSyncSummary } from './food-sync-card';

const REPORT = {
  mode: 'dry-run',
  written: { created: 0, updated: 0, deactivated: 0 },
  planned: { create: 3, update: 12, deactivate: 1, reject: 2, nameChangePending: 0, missingImage: 4, heldInactive: 0 },
  haltedReason: null,
  create: [], update: [], deactivate: [], reject: [],
};

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

function mount(body: unknown = REPORT, status = 200) {
  const m = mockFetch({ '/admin/food-sync/run': { status, body } });
  vi.stubGlobal('fetch', vi.fn(m.fn));
  const r = render(<FoodSyncCard />);
  mounted.push(r);
  return { r, m };
}
const btn = (r: Rendered, name: string) => [...r.container.querySelectorAll('button')].find((b) => b.textContent === name) as HTMLButtonElement;

describe('FoodSyncCard', () => {
  it('Xem thử gọi apply:false, không hỏi xác nhận, hiện kết quả', async () => {
    const { r, m } = mount();
    click(btn(r, 'Xem thử'));
    await flush();
    expect(m.calls).toHaveLength(1);
    expect(JSON.parse(String(m.calls[0]!.init?.body))).toEqual({ apply: false });
    expect(r.container.querySelector('[data-food-sync-result]')?.textContent).toBe('Xem thử, chưa ghi gì: sẽ tạo 3, sẽ sửa 12, sẽ ẩn 1.');
    for (const b of r.container.querySelectorAll('button')) expect(b.className).toContain('min-h-[44px]');
  });

  it('Chạy đồng bộ hỏi xác nhận trước; chưa xác nhận thì chưa gọi API', async () => {
    const { r, m } = mount();
    click(btn(r, 'Chạy đồng bộ'));
    await flush();
    expect(m.calls).toHaveLength(0);
    expect(document.body.textContent).toContain('Chạy đồng bộ thực đơn Chợ Deli?');
  });

  it('lỗi (cờ tắt): hiện câu lỗi', async () => {
    const { r } = mount({ message: 'food.sync.enabled đang tắt' }, 400);
    click(btn(r, 'Xem thử'));
    await flush();
    expect(r.container.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('câu kết quả khi đã ghi', () => {
    expect(foodSyncSummary({ ...REPORT, mode: 'apply', written: { created: 1, updated: 2, deactivated: 0 } } as never)).toBe('Đã ghi: tạo 1, sửa 2, ẩn 0.');
  });
});
