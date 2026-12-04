// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { duplicateControlNames, iconOnlyControlProblems, smallTouchTargets, unlabeledFields, unnamedControls } from '@/test-utils/a11y';
import { createQueryClient } from '@/lib/query-client';
import { FeatureFlagsCard } from './feature-flags-card';
import { OrderExtraFilters } from './order-extra-filters';

// W297: màn quản trị mới của #8/#9 không đo được bằng trình duyệt giả (công tắc cờ mới, ô lọc "Chỉ đơn Giờ vàng"): mọi điều khiển có tên, trường có nhãn,
// vùng bấm đủ 44px ở khổ điện thoại (jsdom không đo bố cục nên kiểm lớp `min-h-` của Tailwind), không trùng tên.

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

// smallTouchTargets cắt mô tả ở 120 ký tự nên lớp `min-h-[44px]` hay nằm ngoài chuỗi: tra lại lớp thật của phần tử.
const smallNotMin44 = (c: HTMLElement) => {
  const flagged = new Set(smallTouchTargets(c));
  return Array.from(c.querySelectorAll<HTMLElement>('button, input, select, textarea'))
    .filter((el) => flagged.has(el.outerHTML.slice(0, 120)) && !el.className.includes('min-h-[44px]'))
    .map((el) => el.outerHTML.slice(0, 120));
};
const problems = (c: HTMLElement) => ({
  unnamed: unnamedControls(c),
  iconOnly: iconOnlyControlProblems(c),
  unlabeled: unlabeledFields(c),
  // Quy ước admin: `min-h-[44px]` ở khổ điện thoại, nhỏ hơn từ `sm:` (như ops-tabs.spec).
  small: smallNotMin44(c),
  duplicates: duplicateControlNames(c),
});
const CLEAN = { unnamed: [], iconOnly: [], unlabeled: [], small: [], duplicates: [] };

describe('màn quản trị mới #8/#9: truy cập và vùng bấm', () => {
  it('bảng Bật/tắt tính năng với mọi cờ (kể cả cờ mới của #8/#9)', async () => {
    mockFetch({ '/admin/config': () => ({ body: [] }) });
    const r = render(<FeatureFlagsCard rows={[]} />, createQueryClient());
    mounted.push(r);
    await flush();
    expect(r.container.querySelectorAll('[data-flag]').length).toBeGreaterThan(20);
    expect(problems(r.container)).toEqual(CLEAN);
  });

  it('ô lọc đơn Giờ vàng (W289): đang có số đếm và đang lọc', async () => {
    for (const props of [{ value: {}, flashOrders: 7 }, { value: { flash: 'only' as const }, flashOrders: null }]) {
      const r = render(<OrderExtraFilters {...props} onChange={() => undefined} />);
      mounted.push(r);
      await flush();
      expect(r.container.querySelector('select[aria-label*="Giờ vàng"]')).not.toBeNull();
      expect(problems(r.container)).toEqual(CLEAN);
    }
  });
});
