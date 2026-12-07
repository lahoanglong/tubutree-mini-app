// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

const state = vi.hoisted(() => ({ member: null as null | Record<string, unknown>, askedFor: [] as (string | undefined)[] }));
vi.mock('@/lib/member-prices', async (orig) => ({
  ...(await orig<typeof import('@/lib/member-prices')>()),
  useMemberPrice: (id: string | undefined) => {
    state.askedFor.push(id);
    return state.member;
  },
}));

import { MemberPriceCartNote } from './member-price-note';

const LINE = { productId: 'p1', variationId: 'v1', unitPrice: 120000 };
const MEMBER = { productId: 'p1', variationId: 'v1', price: 108000, retailPrice: 120000, voucher: { code: 'GIAM12' }, label: 'AFTER_VOUCHER' };

let mounted: Rendered[] = [];
const note = (line: Record<string, unknown> = LINE, appliedCode?: string | null) => {
  const r = render(<MemberPriceCartNote line={line as never} appliedCode={appliedCode} />);
  mounted.push(r);
  return r.container.querySelector('[data-testid="cart-member-note"]');
};

beforeEach(() => {
  state.member = null;
  state.askedFor = [];
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('MemberPriceCartNote', () => {
  it('không có giá thành viên (cờ tắt / chưa đăng nhập / khách mới): không vẽ gì', () => {
    expect(note()).toBeNull();
  });

  it('chưa áp mã: nói giá sau voucher sẽ có khi dùng mã nào, kèm điều kiện một mã mỗi đơn', () => {
    state.member = MEMBER;
    const n = note()!;
    expect(n.textContent).toBe('Giá sau voucher 108.000đ khi dùng mã GIAM12 (1 sản phẩm, 1 mã mỗi đơn)');
    expect(n.getAttribute('data-applied')).toBe('false');
  });

  it('đã áp đúng mã của giá thành viên (không phân biệt hoa thường): nói đã tính theo mã, không in lại số', () => {
    state.member = MEMBER;
    const n = note(LINE, 'giam12')!;
    expect(n.textContent).toBe('Giá sau voucher: đã tính theo mã GIAM12 (1 sản phẩm, 1 mã mỗi đơn)');
    expect(n.getAttribute('data-applied')).toBe('true');
  });

  it('giỏ đang áp MÃ KHÁC: vẫn nói giá có khi dùng mã của giá thành viên, không nói đã tính', () => {
    state.member = MEMBER;
    expect(note(LINE, 'KHAC')!.getAttribute('data-applied')).toBe('false');
  });

  it('nhãn MEMBER của cấu hình đổi chữ', () => {
    state.member = { ...MEMBER, label: 'MEMBER' };
    expect(note()!.textContent).toMatch(/^Giá thành viên 108\.000đ khi dùng mã GIAM12/);
  });

  it.each([
    ['phân loại của dòng khác phân loại máy chủ tính', { ...LINE, variationId: 'v2' }],
    ['giá dòng khác giá lẻ máy chủ dùng để tính', { ...LINE, unitPrice: 99000 }],
    ['dòng Giờ vàng', { ...LINE, isFlash: true }],
  ])('%s: không vẽ', (_n, line) => {
    state.member = MEMBER;
    expect(note(line)).toBeNull();
  });

  it('dòng không có productId (API cũ): hỏi hook với undefined, không vẽ', () => {
    expect(note({ variationId: 'v1', unitPrice: 120000 })).toBeNull();
    expect(state.askedFor).toContain(undefined);
  });
});
