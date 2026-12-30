import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PURCHASED_HINT_KEY, purchasedSkeletonHeight } from '@tubutree/app-core/home-layout';

const purchased = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock('../../hooks/use-purchased-items', () => ({
  PURCHASED_RAIL_LIMIT: 10,
  usePurchasedItems: () => ({ data: purchased.data, isLoading: false }),
}));
// Chunk chưa về suốt ca: chỉ có chỗ giữ.
vi.mock('./home-below', () => new Promise(() => undefined));

import { HomePurchasedRail } from './home-lazy';

const item = (n: number) => ({ productId: `p${n}`, variationId: `v${n}`, price: 50_000, salePrice: null, stock: 3, inStock: true, lastPurchasedAt: new Date().toISOString() });
const height = (exclude?: ReadonlySet<string>) => {
  const view = render(<HomePurchasedRail source="home_rail" excludeVariations={exclude} />);
  return view.container.querySelector<HTMLElement>('[data-testid="purchased-rail-loading"]')?.style.height;
};

describe('chỗ giữ kệ Mua lại khi dữ liệu đã về mà chunk chưa về', () => {
  beforeEach(() => localStorage.clear());

  it('máy chưa nhớ gì, một món: giữ đúng một dòng', () => {
    purchased.data = { items: [item(1)] };
    expect(height()).toBe(`${purchasedSkeletonHeight('one')}px`);
  });

  it('từ hai món: giữ đúng một kệ', () => {
    purchased.data = { items: [item(1), item(2)] };
    expect(height()).toBe(`${purchasedSkeletonHeight('many')}px`);
  });

  it('lần trước có kệ mà nay không còn món nào để vẽ: không giữ gì', () => {
    localStorage.setItem(PURCHASED_HINT_KEY, 'many');
    purchased.data = { items: [item(1)] };
    expect(height(new Set(['v1']))).toBeUndefined();
  });
});
