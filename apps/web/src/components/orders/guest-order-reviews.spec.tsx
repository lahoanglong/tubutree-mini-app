// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import type { GuestOrderReviewItemDTO } from '@tubutree/shared-types';
import { flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { ApiError } from '@/lib/client-api';

const m = vi.hoisted(() => ({ send: vi.fn(), track: vi.fn(), upload: null as null | { onChange: (v: string[]) => void; onBusyChange: (b: boolean) => void; max: number; maxDataUrlLength: number } }));
vi.mock('@/lib/guest-checkout/api', () => ({ guestReviewOrderItem: (...a: unknown[]) => m.send(...a) }));
vi.mock('@/lib/analytics', () => ({ trackPurchase: (...a: unknown[]) => m.track(...a) }));
vi.mock('@/components/evidence-upload', () => ({
  EvidenceUpload: (p: NonNullable<typeof m.upload>) => {
    m.upload = p;
    return <div data-testid="photos" />;
  },
}));

import { GuestOrderReviews } from './guest-order-reviews';

const KEY = 'A'.repeat(43);
const OPEN: GuestOrderReviewItemDTO = { slug: 'dau-goi', productName: 'Dầu gội', state: 'OPEN' };
const SOAP: GuestOrderReviewItemDTO = { slug: 'xa-phong', productName: 'Xà phòng', state: 'OPEN' };

let mounted: Rendered[] = [];
const onSettled = vi.fn();
const mount = (items: GuestOrderReviewItemDTO[]) => {
  const r = render(<GuestOrderReviews code="TB777" trackingKey={KEY} deliveredAt={new Date().toISOString()} items={items} onSettled={onSettled} />);
  mounted.push(r);
  return r.container;
};
const row = (c: HTMLElement, slug: string) => c.querySelector<HTMLElement>(`[data-testid="guest-review-${slug}"]`)!;
const open = (c: HTMLElement, slug: string) => act(() => row(c, slug).querySelector<HTMLButtonElement>('button')!.click());
const submit = async (c: HTMLElement) => {
  act(() => c.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
  await flush();
};

beforeEach(() => {
  m.send.mockReset().mockResolvedValue({ slug: 'dau-goi', state: 'DONE', already: false });
  m.track.mockReset();
  onSettled.mockReset();
  m.upload = null;
});
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
});

describe('Đánh giá món ở trang theo dõi đơn', () => {
  it('mỗi món một dòng: còn viết được thì có nút, đã gửi thì chỉ có trạng thái; chưa bấm thì chưa có form', () => {
    const c = mount([OPEN, { ...SOAP, state: 'PENDING' }, { slug: 'nuoc-rua', productName: 'Nước rửa', state: 'DONE' }]);
    expect(row(c, 'dau-goi').querySelector('button')!.getAttribute('aria-label')).toBe('Đánh giá Dầu gội');
    expect(row(c, 'xa-phong').textContent).toContain('Chờ duyệt ảnh');
    expect(row(c, 'xa-phong').querySelector('button')).toBeNull();
    expect(row(c, 'nuoc-rua').textContent).toContain('Đã đánh giá');
    expect(c.querySelector('form')).toBeNull();
  });

  it('gửi đúng món, số sao và chữ bằng khoá theo dõi; xong thì dòng đổi trạng thái và form đóng', async () => {
    const c = mount([OPEN, SOAP]);
    open(c, 'dau-goi');
    expect(c.querySelector('form')!.textContent).toContain('tên rút gọn');
    act(() => c.querySelector<HTMLButtonElement>('[role="radio"][aria-label="4 sao"]')!.click());
    typeInto(c.querySelector('textarea'), '  Thơm nhẹ ');
    await submit(c);
    expect(m.send.mock.calls).toEqual([['TB777', KEY, { slug: 'dau-goi', rating: 4, comment: 'Thơm nhẹ' }]]);
    expect(c.querySelector('form')).toBeNull();
    expect(row(c, 'dau-goi').textContent).toContain('Đã đánh giá');
    expect(row(c, 'xa-phong').querySelector('button')).not.toBeNull();
    expect(c.querySelector('[role="status"]')!.textContent).toBe('Cảm ơn bạn đã đánh giá.');
    expect(m.track.mock.calls).toEqual([['review_submitted', { orderAgeDays: 0 }]]);
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it('mỗi lúc một form: mở món khác thì form của món trước đóng', () => {
    const c = mount([OPEN, SOAP]);
    open(c, 'dau-goi');
    open(c, 'xa-phong');
    expect(c.querySelectorAll('form')).toHaveLength(1);
    expect(c.querySelector('form')!.getAttribute('aria-label')).toBe('Đánh giá Xà phòng');
  });

  it('có ảnh: tối đa 3 ảnh theo trần của máy chủ, gửi kèm ảnh và báo chờ duyệt; đang xử lý ảnh thì chưa gửi được', async () => {
    m.send.mockResolvedValue({ slug: 'dau-goi', state: 'PENDING', already: false });
    const c = mount([OPEN]);
    open(c, 'dau-goi');
    expect(m.upload).toMatchObject({ max: 3, maxDataUrlLength: 300_000 });
    act(() => m.upload!.onBusyChange(true));
    await submit(c);
    expect(m.send).not.toHaveBeenCalled();
    act(() => {
      m.upload!.onChange(['data:image/jpeg;base64,x']);
      m.upload!.onBusyChange(false);
    });
    expect(c.querySelector('form')!.textContent).toContain('hiện sau khi Tubu duyệt');
    await submit(c);
    expect(m.send.mock.calls[0]![2]).toEqual({ slug: 'dau-goi', rating: 5, images: ['data:image/jpeg;base64,x'] });
    expect(row(c, 'dau-goi').textContent).toContain('Chờ duyệt ảnh');
  });

  it('bấm gửi hai lần liền: một lần gửi', async () => {
    const c = mount([OPEN]);
    open(c, 'dau-goi');
    const btn = c.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    act(() => {
      btn.click();
      btn.click();
    });
    await flush();
    expect(m.send).toHaveBeenCalledOnce();
  });

  it('món đã có đánh giá từ trước: nói đúng, không cảm ơn như vừa gửi, không đếm lượt mới', async () => {
    m.send.mockResolvedValue({ slug: 'dau-goi', state: 'DONE', already: true });
    const c = mount([OPEN]);
    open(c, 'dau-goi');
    await submit(c);
    expect(c.querySelector('[role="status"]')!.textContent).toBe('Món này đã có đánh giá.');
    expect(m.track).not.toHaveBeenCalled();
  });

  it('máy chủ từ chối: giữ form và chữ đã viết, báo lý do, gửi lại được', async () => {
    m.send.mockRejectedValueOnce(new ApiError('Món này đã trả hàng nên không đánh giá mới được.', 400));
    const c = mount([OPEN]);
    open(c, 'dau-goi');
    typeInto(c.querySelector('textarea'), 'Tốt');
    await submit(c);
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('đã trả hàng');
    expect(c.querySelector('textarea')!.value).toBe('Tốt');
    await submit(c);
    expect(m.send).toHaveBeenCalledTimes(2);
    expect(c.querySelector('form')).toBeNull();
  });
});
