import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ZmpUi from 'zmp-ui';
import type { ReviewItem } from '../services/shop-api';

const mocks = vi.hoisted(() => ({
  status: 'authenticated' as string,
  login: vi.fn(),
  openSnackbar: vi.fn(),
  mine: [] as string[],
  mineCalls: [] as string[][],
  setCalls: [] as { id: string; on: boolean }[],
  setImpl: null as null | ((id: string, on: boolean) => Promise<{ helpful: boolean; count: number }>),
}));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<typeof ZmpUi>()),
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('../store/auth', () => {
  const useAuthStore = Object.assign((sel?: (s: unknown) => unknown) => (sel ? sel({ status: mocks.status }) : { status: mocks.status }), { getState: () => ({ status: mocks.status, error: null }) });
  return { useAuthStore };
});
vi.mock('../hooks/use-login-notice', () => ({ useLoginWithNotice: () => mocks.login }));
vi.mock('../services/shop-api', () => ({
  fetchHelpfulMine: async (_slug: string, ids: string[]) => {
    mocks.mineCalls.push([...ids]);
    return { ids: mocks.mine.filter((i) => ids.includes(i)) };
  },
  setReviewHelpful: (id: string, on: boolean) => {
    mocks.setCalls.push({ id, on });
    return mocks.setImpl ? mocks.setImpl(id, on) : Promise.resolve({ helpful: on, count: on ? 6 : 4 });
  },
}));

import { HelpfulRow, ShopReplyBlock, useReviewHelpful } from './review-feedback';

const review = (id: string, over: Partial<ReviewItem> = {}): ReviewItem => ({ id, rating: 5, comment: 'tốt', images: [], videoUrl: null, createdAt: '2026-12-01T00:00:00.000Z', author: 'An', helpfulCount: 5, ...over });

function Harness({ items, own = [], enabled = true }: { items: ReviewItem[]; own?: string[]; enabled?: boolean }) {
  const h = useReviewHelpful('tinh-dau', items, new Set(own), enabled);
  return (
    <>
      {items.map((r) => (
        <div key={r.id} data-id={r.id}>
          <HelpfulRow review={r} own={own.includes(r.id)} state={h.stateOf(r)} busy={h.busy.has(r.id)} onToggle={() => void h.toggle(r)} />
        </div>
      ))}
    </>
  );
}
const mount = async (ui: React.ReactElement) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const r = render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
  await act(async () => {
    await new Promise((res) => setTimeout(res, 0));
  });
  return r;
};
const btn = (id: string) => document.querySelector<HTMLButtonElement>(`[data-id="${id}"] [data-testid="review-helpful"]`);
const settle = () => act(async () => void (await new Promise((res) => setTimeout(res, 0))));

beforeEach(() => {
  mocks.status = 'authenticated';
  mocks.login.mockReset().mockResolvedValue(undefined);
  mocks.openSnackbar.mockReset();
  mocks.mine = [];
  mocks.mineCalls = [];
  mocks.setCalls = [];
  mocks.setImpl = null;
});

describe('HelpfulRow / useReviewHelpful trên Mini (W208)', () => {
  it('một lần hỏi "tôi đã bấm" cho cả trang; đã bấm thì aria-pressed; số lượt 0 thì ẩn số', async () => {
    mocks.mine = ['b'];
    await mount(<Harness items={[review('a'), review('b'), review('z', { helpfulCount: 0 })]} />);
    // Chờ kết quả "tôi đã bấm" về (truy vấn async): một lần setTimeout(0) không đủ khi máy tải cao.
    await waitFor(() => expect(btn('b')!.getAttribute('aria-pressed')).toBe('true'));
    expect(mocks.mineCalls).toEqual([['a', 'b', 'z']]);
    expect(btn('a')!.getAttribute('aria-pressed')).toBe('false');
    expect(btn('a')!.textContent).toBe('Hữu ích · 5');
    expect(btn('z')!.textContent).toBe('Hữu ích');
  });

  it('cờ tắt hoặc API cũ (không có helpfulCount): không vẽ nút, không hỏi mạng', async () => {
    await mount(<Harness items={[review('a', { helpfulCount: undefined })]} />);
    expect(btn('a')).toBeNull();
    await mount(<Harness items={[review('a')]} enabled={false} />);
    expect(mocks.mineCalls).toEqual([]);
  });

  it('bấm đổi ngay (lạc quan) rồi theo số máy chủ; bấm lại là bỏ', async () => {
    await mount(<Harness items={[review('a')]} />);
    fireEvent.click(btn('a')!);
    expect(btn('a')!.getAttribute('aria-pressed')).toBe('true');
    expect(btn('a')!.textContent).toBe('Hữu ích · 6');
    await settle();
    fireEvent.click(btn('a')!);
    await settle();
    expect(mocks.setCalls).toEqual([{ id: 'a', on: true }, { id: 'a', on: false }]);
    expect(btn('a')!.textContent).toBe('Hữu ích · 4');
    // Nút là hộp flex: chữ và dấu chấm tách thành hai con thì trình duyệt nuốt khoảng trắng giữa chúng.
    expect([...btn('a')!.childNodes].map((n) => n.textContent)).toEqual(['Hữu ích · 4']);
  });

  it('lỗi: hoàn lại trạng thái cũ, báo bằng thanh thông báo (429 có câu riêng)', async () => {
    await mount(<Harness items={[review('a')]} />);
    mocks.setImpl = () => Promise.reject({ response: { status: 500 } });
    fireEvent.click(btn('a')!);
    await settle();
    expect(btn('a')!.getAttribute('aria-pressed')).toBe('false');
    expect(mocks.openSnackbar).toHaveBeenLastCalledWith({ text: 'Chưa ghi nhận được lượt bấm. Bạn thử lại nhé.', type: 'error' });
    mocks.setImpl = () => Promise.reject({ response: { status: 429 } });
    fireEvent.click(btn('a')!);
    await settle();
    expect(mocks.openSnackbar).toHaveBeenLastCalledWith({ text: 'Bạn bấm nhanh quá, đợi một chút nhé.', type: 'error' });
  });

  it('chạm đôi khi đang gửi không gửi lần hai', async () => {
    let release!: () => void;
    mocks.setImpl = () => new Promise((r) => (release = () => r({ helpful: true, count: 6 })));
    await mount(<Harness items={[review('a')]} />);
    fireEvent.click(btn('a')!);
    fireEvent.click(btn('a')!);
    expect(mocks.setCalls).toHaveLength(1);
    release();
    await settle();
  });

  it('khách chưa đăng nhập: bấm mở đăng nhập, không gọi API ghi và không hỏi "tôi đã bấm"', async () => {
    mocks.status = 'guest';
    await mount(<Harness items={[review('a')]} />);
    expect(mocks.mineCalls).toEqual([]);
    fireEvent.click(btn('a')!);
    await settle();
    expect(mocks.login).toHaveBeenCalledTimes(1);
    expect(mocks.setCalls).toEqual([]);
  });

  it('đánh giá của chính khách: không có nút, chỉ chữ "N người thấy hữu ích" khi có người bấm', async () => {
    await mount(<Harness items={[review('mine', { helpfulCount: 3 }), review('quiet', { helpfulCount: 0 })]} own={['mine', 'quiet']} />);
    expect(btn('mine')).toBeNull();
    expect(document.querySelector('[data-id="mine"]')!.textContent).toBe('3 người thấy hữu ích');
    expect(document.querySelector('[data-id="quiet"]')!.textContent).toBe('');
    expect(mocks.mineCalls).toEqual([]);
  });

  it('vùng chạm nút >= 44px', async () => {
    await mount(<Harness items={[review('a')]} />);
    expect(btn('a')!.className).toContain('tubu-review-helpful');
  });
});

describe('ShopReplyBlock trên Mini (W208)', () => {
  const reply = { text: 'Cảm ơn bạn ạ <b>không</b> là thẻ', at: '2026-12-02T00:00:00.000Z', author: 'Tubu Tree' };
  it('tiêu đề "Phản hồi từ Tubu Tree", chữ thuần (thẻ HTML hiện nguyên chữ)', () => {
    render(<ShopReplyBlock reply={reply} />);
    expect(screen.getByText('Phản hồi từ Tubu Tree')).toBeTruthy();
    expect(document.body.textContent).toContain('<b>không</b>');
    expect(document.querySelector('b')).toBeNull();
    expect(screen.queryByText('Xem thêm')).toBeNull();
  });
  it('chữ dài gập sau 5 dòng, "Xem thêm" mở trong cùng khối', async () => {
    render(<ShopReplyBlock reply={{ ...reply, text: Array.from({ length: 8 }, (_, i) => `Dòng ${i}`).join('\n') }} />);
    fireEvent.click(screen.getByText('Xem thêm'));
    await waitFor(() => expect(screen.queryByText('Xem thêm')).toBeNull());
  });
});
