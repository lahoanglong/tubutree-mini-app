// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { publicConfigQuery, supportContactQuery } from '@tubutree/app-core/queries/config';
import { BUY_ELSEWHERE_CTA } from '@tubutree/app-core/commerce/ordering-pause';
import { AuthContext } from '@/lib/auth-context-ref';
import { coreHttp } from '@/lib/core-http';
import { click } from '@/test-utils/dom';
import { mount } from './mini/harness';
import { QuickAddButton } from './mini/product-card-quick-add';
import { AddOnRow } from './mini/add-on-row';
import { ComboCard } from './mini/combo-card';

function renderWith(paused: boolean, node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(publicConfigQuery(coreHttp).queryKey, (paused ? { orderingPaused: true } : {}) as never);
  client.setQueryData(supportContactQuery(coreHttp).queryKey, { hotline: '0984606774', email: null, zaloOaName: null } as never);
  return mount(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

const consult = () => Array.from(document.body.querySelectorAll<HTMLButtonElement>('button')).filter((b) => (b.getAttribute('aria-label') ?? b.textContent) === 'Nhận tư vấn');
const addOn = { slug: 'a', variationId: 'v', name: 'Món A', thumbnail: null, price: 10_000 };
const surfaces = (onAdd: () => void) => (
  <>
    <QuickAddButton name="Món A" busy={false} onPress={onAdd} />
    <AddOnRow items={[addOn]} onAdd={onAdd} tileTestId="tile" addTestId="add-on" />
  </>
);

describe('tạm ngưng đặt hàng', () => {
  it('tắt: giữ nguyên nút thêm giỏ', () => {
    const onAdd = vi.fn();
    const { container } = renderWith(false, surfaces(onAdd));
    expect(consult()).toHaveLength(0);
    click(container.querySelector<HTMLElement>('[data-testid="add-on"]')!);
    expect(onAdd).toHaveBeenCalled();
  });

  it('bật: khách được cấp đặt thử vẫn thêm giỏ được', () => {
    const onAdd = vi.fn();
    const { container } = renderWith(true, <AuthContext.Provider value={{ user: { role: 'CUSTOMER', canTestOrder: true } } as never}>{surfaces(onAdd)}</AuthContext.Provider>);
    expect(consult()).toHaveLength(0);
    click(container.querySelector<HTMLElement>('[data-testid="add-on"]')!);
    expect(onAdd).toHaveBeenCalled();
  });

  it('bật: nút thêm giỏ thành Nhận tư vấn, mở ngăn có số gọi, không thêm giỏ', () => {
    const onAdd = vi.fn();
    const { container } = renderWith(true, surfaces(onAdd));
    expect(container.querySelector('[data-testid="add-on"]')).toBeNull();
    expect(consult()).toHaveLength(2);
    click(consult()[0]!);
    expect(document.body.querySelector('[role="dialog"] a[href="tel:0984606774"]')).not.toBeNull();
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('bật: nút của đúng một món thành Chọn nơi mua', () => {
    const onAdd = vi.fn();
    renderWith(
      true,
      <>
        <QuickAddButton name="Món A" productId="p" busy={false} onPress={onAdd} />
        <AddOnRow items={[{ ...addOn, productId: 'p' }]} onAdd={onAdd} tileTestId="tile" addTestId="add-on" />
      </>,
    );
    expect(consult()).toHaveLength(0);
    expect(document.body.querySelectorAll(`button[aria-label="${BUY_ELSEWHERE_CTA}"]`)).toHaveLength(2);
  });

  it('bật: món không có nơi bán nào thì ngăn cho gọi và nhắn; có nơi bán thì giữ danh sách sàn', () => {
    const open = (data: object) => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
      client.setQueryData(publicConfigQuery(coreHttp).queryKey, { orderingPaused: true } as never);
      client.setQueryData(supportContactQuery(coreHttp).queryKey, { hotline: '0984606774', email: null, zaloOaName: null } as never);
      client.setQueryData(['marketplace-links', 'p'], data);
      const r = mount(
        <QueryClientProvider client={client}>
          <QuickAddButton name="Món A" productId="p" busy={false} onPress={vi.fn()} />
        </QueryClientProvider>,
      );
      click(document.body.querySelector<HTMLElement>(`button[aria-label="${BUY_ELSEWHERE_CTA}"]`)!);
      const dialog = document.body.querySelector('[role="dialog"]')!;
      const seen = {
        call: dialog.querySelectorAll('a[href="tel:0984606774"]').length,
        shops: dialog.querySelectorAll('a[href*="shopee.vn"]').length,
        zalo: dialog.querySelectorAll('a[href^="https://zalo.me/"]').length,
      };
      r.unmount();
      return seen;
    };
    expect(open({ brand: 'Tiệm', links: [], tiktokShopUrl: '', partner: true })).toEqual({ call: 1, shops: 0, zalo: 1 });
    const listed = open({ brand: 'Tubu Tree', links: [], tiktokShopUrl: '' });
    expect(listed.call).toBe(0);
    expect(listed.shops).toBeGreaterThan(0);
  });

  it('bật: thẻ combo chỉ còn Nhận tư vấn', () => {
    const item = { id: 'p', name: 'Món A', price: 10_000, stock: 'in' } as never;
    renderWith(true, <ComboCard title="Bộ" items={[item]} pct={0} total={10_000} comboTotal={10_000} onAddAll={vi.fn()} />);
    expect(consult().length).toBeGreaterThan(0);
  });
});
