// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { StatsSection } from './storefront-panels';

const state = vi.hoisted(() => ({ orders30d: 0 }));
vi.mock('@/lib/core-http', () => ({
  coreHttp: { get: async () => ({ orders30d: state.orders30d, revenue30d: 0, commission30d: 0, byProduct: [] }), post: async () => ({}) },
}));

let mounted: Rendered | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const text = async (orders30d: number) => {
  state.orders30d = orders30d;
  mounted = render(<StatsSection />);
  await flush();
  return mounted.container.textContent ?? '';
};

describe('Thống kê 30 ngày của gian hàng', () => {
  it('có đơn mà không tách được theo sản phẩm thì không nói "Chưa có đơn nào"', async () => {
    const t = await text(11);
    expect(t).toContain('11 đơn');
    expect(t).not.toContain('Chưa có đơn nào');
  });

  it('không có đơn thì mời chia sẻ', async () => {
    expect(await text(0)).toContain('Chưa có đơn nào qua gian hàng');
  });
});
