// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import type { MemberPriceView } from '@/lib/member-prices';
import { MemberPriceCartNote, couponReallyApplied, memberNoteApplies } from './member-price-note';

const VIEW: MemberPriceView = {
  productId: 'p1',
  variationId: 'v1',
  price: 108000,
  retailPrice: 120000,
  voucher: { code: 'GIAM12', title: null, endAt: '2099-01-01T00:00:00.000Z', discount: 12000, perOrder: false },
  label: 'AFTER_VOUCHER',
  autoApply: true,
};
const LINE = { variationId: 'v1', unitPrice: 120000 };

let mounted: Rendered[] = [];
const note = (view: MemberPriceView, applied: boolean) => {
  const r = render(<MemberPriceCartNote view={view} applied={applied} />);
  mounted.push(r);
  return r.container.querySelector('[data-testid="cart-member-note"]')!;
};
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('MemberPriceCartNote', () => {
  it('chưa áp: nói giá sau voucher có khi dùng mã nào, kèm điều kiện theo loại mã (không phải perOrder: mỗi đơn dùng 1 mã)', () => {
    const n = note(VIEW, false);
    expect(n.textContent).toBe('Giá sau voucher 108.000đ khi dùng mã GIAM12 (mỗi đơn dùng 1 mã)');
    expect(n.getAttribute('data-applied')).toBe('false');
  });

  it('mã perOrder (giảm một lần cho cả đơn): điều kiện nói "1 sản phẩm, 1 mã mỗi đơn"', () => {
    const n = note({ ...VIEW, voucher: { ...VIEW.voucher, perOrder: true } }, false);
    expect(n.textContent).toContain('(1 sản phẩm, 1 mã mỗi đơn)');
  });

  it('đã áp: nói đã tính theo mã, không in lại số', () => {
    const n = note(VIEW, true);
    expect(n.textContent).toBe('Giá sau voucher: đã tính theo mã GIAM12 (mỗi đơn dùng 1 mã)');
    expect(n.getAttribute('data-applied')).toBe('true');
  });

  it('nhãn MEMBER của cấu hình đổi chữ', () => {
    expect(note({ ...VIEW, label: 'MEMBER' }, false).textContent).toMatch(/^Giá thành viên 108\.000đ khi dùng mã GIAM12/);
  });
});

describe('couponReallyApplied: chỉ nói "đã tính" khi mã THẬT SỰ đang giảm', () => {
  const ok = { code: 'GIAM12', discount: 12000 };
  it('có mã, giảm > 0, không lời báo, không thiếu đơn tối thiểu: đã áp', () => {
    expect(couponReallyApplied(ok)).toBe(true);
    expect(couponReallyApplied({ ...ok, couponNotice: null, couponShortfall: null })).toBe(true);
  });
  it('mã đang giảm kèm lời báo "Giờ vàng không tính mã" vẫn là đã áp (lời báo chỉ nói về dòng Giờ vàng)', () => {
    expect(couponReallyApplied({ ...ok, couponNotice: 'Dòng Giờ vàng không tính mã giảm giá.' })).toBe(true);
  });
  it.each([
    ['mã còn trong giỏ nhưng giảm 0đ', { ...ok, discount: 0 }],
    ['giảm 0đ kèm lời báo chưa áp', { code: 'GIAM12', discount: 0, couponNotice: 'Mã chưa áp vì …' }],
    ['thiếu đơn tối thiểu (shortfall)', { ...ok, couponShortfall: 50000 }],
    ['shortfall = 0 vẫn là có mục thiếu', { ...ok, couponShortfall: 0 }],
    ['không có mã', { code: null, discount: 12000 }],
    ['mã rỗng', { code: '', discount: 12000 }],
  ])('%s: chưa áp', (_n, c) => {
    expect(couponReallyApplied(c)).toBe(false);
  });
});

describe('memberNoteApplies: dòng nào được ghi chú', () => {
  it('đúng phân loại, đúng giá lẻ, không Giờ vàng', () => {
    expect(memberNoteApplies(VIEW, LINE, 0)).toBe(true);
    expect(memberNoteApplies(VIEW, { ...LINE, variationId: 'v2' }, 0)).toBe(false);
    expect(memberNoteApplies(VIEW, { ...LINE, unitPrice: 99000 }, 0)).toBe(false);
    expect(memberNoteApplies(VIEW, { ...LINE, isFlash: true }, 0)).toBe(false);
  });
  it('mã phần trăm: mọi dòng đủ điều kiện đều được ghi', () => {
    expect(memberNoteApplies(VIEW, LINE, 0)).toBe(true);
    expect(memberNoteApplies(VIEW, LINE, 3)).toBe(true);
  });
  it('mã perOrder (một lần cho cả đơn): chỉ dòng đủ điều kiện ĐẦU TIÊN, dòng sau không ghi (không nói giảm trên nhiều dòng)', () => {
    const perOrder = { ...VIEW, voucher: { ...VIEW.voucher, perOrder: true } };
    expect(memberNoteApplies(perOrder, LINE, 0)).toBe(true);
    expect(memberNoteApplies(perOrder, LINE, 1)).toBe(false);
  });
});
