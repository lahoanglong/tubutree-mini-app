// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets } from '@/test-utils/a11y';
import { ApiError } from '@/lib/client-api';
import type { PublicReview } from '@/lib/reviews-client';
import { HelpfulRow, ShopReplyBlock, useReviewHelpful } from './review-feedback';

const mocks = vi.hoisted(() => ({
  auth: { status: 'authenticated', initialized: true, sessionUnavailable: false } as Record<string, unknown>,
  mine: [] as string[],
  mineCalls: [] as string[][],
  setCalls: [] as { id: string; on: boolean }[],
  setImpl: null as null | ((id: string, on: boolean) => Promise<{ helpful: boolean; count: number }>),
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/reviews-client', () => ({
  fetchHelpfulMine: async (_slug: string, ids: string[]) => {
    mocks.mineCalls.push([...ids]);
    return { ids: mocks.mine.filter((i) => ids.includes(i)) };
  },
  setReviewHelpful: (id: string, on: boolean) => {
    mocks.setCalls.push({ id, on });
    return mocks.setImpl ? mocks.setImpl(id, on) : Promise.resolve({ helpful: on, count: on ? 6 : 4 });
  },
}));

const review = (id: string, over: Partial<PublicReview> = {}): PublicReview => ({ id, rating: 5, comment: 'tốt', images: [], videoUrl: null, createdAt: '2026-12-01T00:00:00.000Z', author: 'An', helpfulCount: 5, ...over });

function Harness({ items, own = [], enabled = true }: { items: PublicReview[]; own?: string[]; enabled?: boolean }) {
  const h = useReviewHelpful('tinh-dau', items, new Set(own), enabled);
  return (
    <>
      {items.map((r) => (
        <div key={r.id} data-id={r.id}>
          <HelpfulRow review={r} own={own.includes(r.id)} state={h.stateOf(r)} busy={h.busy.has(r.id)} onToggle={() => void h.toggle(r)} />
        </div>
      ))}
      {h.error && <p role="alert">{h.error}</p>}
    </>
  );
}

let mounted: Rendered[] = [];
const mount = async (ui: React.ReactElement) => {
  const r = render(ui);
  mounted.push(r);
  await flush(4);
  return r.container;
};
const btn = (c: HTMLElement, id: string) => c.querySelector<HTMLButtonElement>(`[data-id="${id}"] [data-testid="review-helpful"]`);

beforeEach(() => {
  mocks.auth = { status: 'authenticated', initialized: true, sessionUnavailable: false };
  mocks.mine = [];
  mocks.mineCalls = [];
  mocks.setCalls = [];
  mocks.setImpl = null;
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('HelpfulRow / useReviewHelpful (W208)', () => {
  it('một lần hỏi "tôi đã bấm" cho cả trang (không gọi mạng từng dòng); đã bấm thì nút sáng và aria-pressed', async () => {
    mocks.mine = ['b'];
    const c = await mount(<Harness items={[review('a'), review('b'), review('c')]} />);
    expect(mocks.mineCalls).toEqual([['a', 'b', 'c']]);
    expect(btn(c, 'a')!.getAttribute('aria-pressed')).toBe('false');
    expect(btn(c, 'b')!.getAttribute('aria-pressed')).toBe('true');
    expect(btn(c, 'a')!.textContent).toBe('Hữu ích · 5');
    // Nút là hộp flex: chữ và dấu chấm tách thành hai con thì trình duyệt nuốt khoảng trắng giữa chúng.
    expect([...btn(c, 'a')!.childNodes].map((n) => n.textContent)).toEqual(['Hữu ích · 5']);
  });

  it('số lượt 0 thì ẩn số; đánh giá không có helpfulCount (cờ tắt/API cũ) không vẽ gì và không hỏi mạng', async () => {
    const c = await mount(<Harness items={[review('a', { helpfulCount: 0 }), review('b', { helpfulCount: undefined })]} />);
    expect(btn(c, 'a')!.textContent).toBe('Hữu ích');
    expect(btn(c, 'b')).toBeNull();
    const c2 = await mount(<Harness items={[review('b', { helpfulCount: undefined })]} enabled />);
    expect(c2.textContent).toBe('');
  });

  it('cờ tắt (enabled=false): không hỏi "tôi đã bấm"', async () => {
    await mount(<Harness items={[review('a')]} enabled={false} />);
    expect(mocks.mineCalls).toEqual([]);
  });

  it('bấm: đổi ngay (lạc quan) rồi theo số máy chủ trả; bấm lại là bỏ', async () => {
    const c = await mount(<Harness items={[review('a')]} />);
    click(btn(c, 'a'));
    expect(btn(c, 'a')!.getAttribute('aria-pressed')).toBe('true');
    expect(btn(c, 'a')!.textContent).toBe('Hữu ích · 6');
    await flush(3);
    expect(mocks.setCalls).toEqual([{ id: 'a', on: true }]);
    click(btn(c, 'a'));
    await flush(3);
    expect(mocks.setCalls[1]).toEqual({ id: 'a', on: false });
    expect(btn(c, 'a')!.textContent).toBe('Hữu ích · 4');
  });

  it('lỗi mạng: hoàn lại trạng thái cũ và báo câu nói rõ; quá tần suất (429) có câu riêng', async () => {
    const c = await mount(<Harness items={[review('a')]} />);
    mocks.setImpl = () => Promise.reject(new ApiError('x', 500));
    click(btn(c, 'a'));
    await flush(3);
    expect(btn(c, 'a')!.getAttribute('aria-pressed')).toBe('false');
    expect(btn(c, 'a')!.textContent).toBe('Hữu ích · 5');
    expect(c.querySelector('[role="alert"]')!.textContent).toBe('Chưa ghi nhận được lượt bấm. Bạn thử lại nhé.');
    mocks.setImpl = () => Promise.reject(new ApiError('x', 429));
    click(btn(c, 'a'));
    await flush(3);
    expect(c.querySelector('[role="alert"]')!.textContent).toBe('Bạn bấm nhanh quá, đợi một chút nhé.');
  });

  it('chạm đôi khi đang gửi không gửi lần hai', async () => {
    let release!: () => void;
    mocks.setImpl = () => new Promise((r) => (release = () => r({ helpful: true, count: 6 })));
    const c = await mount(<Harness items={[review('a')]} />);
    click(btn(c, 'a'));
    click(btn(c, 'a'));
    expect(mocks.setCalls).toHaveLength(1);
    release();
    await flush(3);
  });

  it('khách chưa đăng nhập bấm: sang đăng nhập (kèm quay lại), không gọi API ghi', async () => {
    mocks.auth = { status: 'guest', initialized: true, sessionUnavailable: false };
    const assign = vi.fn();
    vi.stubGlobal('location', { pathname: '/san-pham/tinh-dau', search: '', assign });
    const c = await mount(<Harness items={[review('a')]} />);
    expect(mocks.mineCalls).toEqual([]);
    click(btn(c, 'a'));
    expect(assign).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent(String(assign.mock.calls[0]![0]))).toContain('/san-pham/tinh-dau');
    expect(mocks.setCalls).toEqual([]);
    vi.unstubAllGlobals();
  });

  it('đánh giá của chính khách: không có nút, chỉ chữ "N người thấy hữu ích" khi có người bấm; không hỏi mạng cho dòng đó', async () => {
    const c = await mount(<Harness items={[review('mine', { helpfulCount: 3 }), review('quiet', { helpfulCount: 0 })]} own={['mine', 'quiet']} />);
    expect(btn(c, 'mine')).toBeNull();
    expect(c.querySelector('[data-id="mine"]')!.textContent).toBe('3 người thấy hữu ích');
    expect(c.querySelector('[data-id="quiet"]')!.textContent).toBe('');
    expect(mocks.mineCalls).toEqual([]);
  });

  it('vùng chạm nút >= 44px', async () => {
    const c = await mount(<Harness items={[review('a')]} />);
    expect(smallTouchTargets(c)).toEqual([]);
  });
});

describe('ShopReplyBlock (W208)', () => {
  const reply = { text: 'Cảm ơn bạn đã tin dùng ạ <b>không</b> là thẻ', at: '2026-12-02T00:00:00.000Z', author: 'Tubu Tree' };
  it('tiêu đề "Phản hồi từ Tubu Tree", chữ thuần (thẻ HTML hiện nguyên chữ, không dựng thẻ), có ngày', async () => {
    const c = await mount(<ShopReplyBlock reply={reply} />);
    expect(c.textContent).toContain('Phản hồi từ Tubu Tree');
    expect(c.textContent).toContain('<b>không</b>');
    expect(c.querySelector('b')).toBeNull();
    expect(c.querySelector('a')).toBeNull();
  });
  it('chữ dài (> 5 dòng) gập, "Xem thêm" mở trong cùng khối; chữ ngắn không có nút', async () => {
    const long = await mount(<ShopReplyBlock reply={{ ...reply, text: Array.from({ length: 8 }, (_, i) => `Dòng ${i}`).join('\n') }} />);
    expect(long.querySelector('p.line-clamp-5')).not.toBeNull();
    click(byText(long, 'button', 'Xem thêm'));
    expect(long.querySelector('p.line-clamp-5')).toBeNull();
    expect(byText(long, 'button', 'Xem thêm')).toBeNull();
    const short = await mount(<ShopReplyBlock reply={reply} />);
    expect(byText(short, 'button', 'Xem thêm')).toBeNull();
  });
});
