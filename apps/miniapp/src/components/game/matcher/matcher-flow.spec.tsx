import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gameCopy } from '@tubutree/app-core/game-mini/copy';
import { MATCHER_CONTENT_KEY } from '@tubutree/app-core/game-mini/matcher';
import { matcherCopy } from '@tubutree/app-core/game-mini/matcher-copy';
import { WEEKLY_RUN_REFRESH_KEY, readRunCounts, weekRunCount } from '@tubutree/app-core/game-weekly-eco';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  login: vi.fn(),
  track: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
  status: 'authenticated' as 'authenticated' | 'idle',
  /** Tài khoản thật (có SĐT hay Zalo thật); tài khoản khách theo thiết bị (`guest_…`) có phiên nhưng không thật. */
  real: true,
}));
vi.mock('zmp-ui', async (orig) => ({ ...(await orig<Record<string, unknown>>()), useNavigate: () => vi.fn(), useLocation: () => ({ search: '?from=play_today' }) }));
vi.mock('../../../lib/smart-nav', () => ({ useSmartNavigate: () => mocks.navigate }));
vi.mock('../../../hooks/use-auth-phase', () => ({ useAuthPhase: () => (mocks.status === 'authenticated' ? 'authenticated' : 'guest') }));
vi.mock('../../../hooks/use-login-notice', () => ({ useLoginWithNotice: () => mocks.login }));
vi.mock('../../../services/analytics', () => ({ trackEvent: mocks.track }));
vi.mock('../../../services/cart-key', () => ({ cartStorefrontSlug: () => null }));
vi.mock('../../../services/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post } }));
vi.mock('../../../store/auth', () => ({
  useAuthStore: { getState: () => ({ status: mocks.status, user: mocks.real ? { phone: '0912345678', zaloId: 'z-1' } : { phone: null, zaloId: 'guest_d1' } }) },
}));

import MatcherFlow from './matcher-flow';

/**
 * Chọn Chuẩn Xanh trong Mini App: câu hỏi và bộ gợi ý từ API, 5 bước bằng chạm, nộp một lần; MỘT nút thêm cả bộ (một lệnh lô dù chạm đúp, khách
 * chưa đăng nhập đăng nhập tại chỗ rồi bộ được thêm tiếp); cờ tắt thì báo tạm nghỉ.
 */

const opt = (value: string, label: string) => ({ value, label, tags: [value] });
const CONTENT = {
  questions: [
    { code: 'need', step: 1, prompt: 'Bạn đang cần đồ cho việc gì nhất?', options: [opt('laundry', 'Giặt quần áo'), opt('kitchen', 'Rửa chén, bếp')], when: null },
    { code: 'kitchen_how', step: 2, prompt: 'Nhà bạn rửa chén thế nào?', options: [opt('hand', 'Rửa tay'), opt('machine', 'Máy rửa chén')], when: ['kitchen'] },
    { code: 'laundry_who', step: 2, prompt: 'Giặt cho ai là chính?', options: [opt('family', 'Cả nhà'), opt('kids', 'Bé nhỏ')], when: ['laundry'] },
    { code: 'size_home', step: 3, prompt: 'Bạn muốn mua cỡ nào?', options: [opt('small', 'Chai nhỏ'), opt('large', 'Chai lớn')], when: ['laundry', 'kitchen'] },
  ],
  trivia: [
    { id: 't-a', prompt: 'Baking soda có tính gì?', options: ['Axit nhẹ', 'Kiềm nhẹ'], answer: 1, explanation: 'Muối kiềm nhẹ.', sourceUrl: 'https://www.example.org/a' },
    { id: 't-b', prompt: 'Axit citric giúp gì?', options: ['Tạo bọt', 'Tan cặn vôi'], answer: 1, explanation: 'Hoà tan cặn.', sourceUrl: 'https://www.example.org/b' },
  ],
};
const item = (n: number) => ({
  slug: `mon-${n}`,
  productId: `p-${n}`,
  variationId: `v-${n}`,
  name: `Món xanh ${n}`,
  variationName: null,
  imageUrl: null,
  price: 100_000,
  compareAtPrice: null,
  flash: false,
  why: `Lý do ${n}`,
});
const RESULT = { outcomeId: 'o-kitchen', code: 'kitchen_machine', title: 'Bộ máy rửa chén', fallback: false, items: [item(1), item(2)], total: 200_000, water: 0 };

let client: QueryClient;
const wrap = (ui: ReactNode) => <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
/** Số ván "Chơi game xanh" của tuần trên máy (khối Nhiệm vụ tuần đọc đúng bộ đếm này). */
const weekRuns = () => weekRunCount(readRunCounts(localStorage), new Date());
const arcadeInvalidated = () => client.getQueryState(WEEKLY_RUN_REFRESH_KEY)?.isInvalidated === true;
/** Bộ đếm nạp bằng import động: chờ lượt nạp và lượt ghi sau nó xong rồi mới khẳng định "không tính". */
const settle = () =>
  act(async () => {
    await import('@tubutree/app-core/game-weekly-eco');
    await new Promise((r) => setTimeout(r, 0));
  });
const value = (v: string) => document.querySelector<HTMLElement>(`button[data-value="${v}"]`)!;
const resultPosts = () => mocks.post.mock.calls.filter((c) => c[0] === '/game/matcher/result');
const cartPosts = () => mocks.post.mock.calls.filter((c) => c[0] === '/cart/items/batch');

/** Câu hỏi về từ API: nút Bắt đầu chờ (loading) tới lúc có nội dung. */
async function start() {
  render(wrap(<MatcherFlow />));
  const btn = await screen.findByRole('button', { name: matcherCopy('intro.start') });
  await waitFor(() => expect(btn).not.toBeDisabled());
  fireEvent.click(btn);
  await screen.findByTestId('matcher-question-1');
}

async function play(resultId = 'matcher-result') {
  await start();
  fireEvent.click(value('kitchen'));
  fireEvent.click(screen.getByTestId('matcher-trivia').querySelector('.tubu-mg-option')!);
  await screen.findByTestId('matcher-trivia-feedback');
  fireEvent.click(screen.getByRole('button', { name: matcherCopy('next') }));
  fireEvent.click(value('machine'));
  fireEvent.click(screen.getByTestId('matcher-trivia').querySelector('.tubu-mg-option')!);
  fireEvent.click(await screen.findByRole('button', { name: matcherCopy('next') }));
  fireEvent.click(value('large'));
  return screen.findByTestId(resultId);
}

afterEach(() => void vi.useRealTimers());

beforeEach(() => {
  // Ván được ghi theo giờ lúc nộp, ca đọc số ván theo giờ lúc khẳng định: ghim để không rơi sang hai tuần.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-18T12:00:00+07:00'));
  mocks.status = 'authenticated';
  mocks.real = true;
  localStorage.clear();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Trạng thái mini game đã tải: khối Nhiệm vụ tuần theo dõi truy vấn này để đọc lại bộ đếm.
  client.setQueryData(WEEKLY_RUN_REFRESH_KEY, { runs: [] });
  for (const m of [mocks.get, mocks.post, mocks.navigate, mocks.login, mocks.track]) m.mockReset();
  mocks.get.mockImplementation((path: string) => (path === '/game/matcher' ? Promise.resolve(CONTENT) : Promise.reject(new Error(`unmocked ${path}`))));
});

describe('MatcherFlow (Mini App)', () => {
  it('5 bước bằng chạm nộp đúng một lần; tiêu đề game dùng chung chữ với dòng "Chơi hôm nay"', async () => {
    mocks.post.mockResolvedValue(RESULT);
    await play();
    expect(screen.getAllByText(gameCopy('game.matcher.title')).length).toBeGreaterThan(0);
    expect(resultPosts()).toHaveLength(1);
    expect(resultPosts()[0]![1]).toMatchObject({ answers: expect.any(Object) });
    expect(screen.getByTestId('matcher-items').querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByTestId('matcher-total')).toHaveTextContent(matcherCopy('result.total', { n: 2 }));
    expect(mocks.track).toHaveBeenCalledWith('matcher_started', 'miniapp', { entry: 'play_today' });
  });

  it('thêm cả bộ: chạm đúp vẫn một lệnh lô cho mọi món; xong thì nút thành "Xem giỏ" mở /cart', async () => {
    let release: (v: unknown) => void = () => {};
    mocks.post.mockImplementation((path: string) => (path === '/game/matcher/result' ? Promise.resolve(RESULT) : new Promise((r) => (release = r))));
    await play();
    const add = screen.getByRole('button', { name: matcherCopy('result.addAll') });
    fireEvent.click(add);
    fireEvent.click(add);
    await waitFor(() => expect(cartPosts()).toHaveLength(1));
    expect(cartPosts()[0]![1]).toMatchObject({ items: [{ variationId: 'v-1', quantity: 1 }, { variationId: 'v-2', quantity: 1 }], addSource: 'pdp' });
    await act(async () => release({ items: [], subtotal: 0, discount: 0, itemCount: 2 }));
    await waitFor(() => expect(screen.getByTestId('matcher-add-status')).toHaveTextContent(matcherCopy('result.added', { n: 2 })));
    fireEvent.click(screen.getByRole('button', { name: matcherCopy('result.viewCart') }));
    expect(mocks.navigate).toHaveBeenCalledWith('/cart');
    expect(cartPosts()).toHaveLength(1);
  });

  it('khách chưa đăng nhập: đăng nhập Zalo tại chỗ rồi bộ được thêm, kết quả giữ nguyên; bỏ dở thì không ghi gì', async () => {
    mocks.status = 'idle';
    mocks.post.mockResolvedValue(RESULT);
    await play();
    mocks.login.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole('button', { name: matcherCopy('result.addAll') }));
    await waitFor(() => expect(mocks.login).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: matcherCopy('result.addAll') })).not.toBeDisabled());
    expect(cartPosts()).toHaveLength(0);
    mocks.login.mockImplementationOnce(async () => {
      mocks.status = 'authenticated';
    });
    fireEvent.click(screen.getByRole('button', { name: matcherCopy('result.addAll') }));
    await waitFor(() => expect(screen.getByTestId('matcher-add-status')).toHaveTextContent(matcherCopy('result.added', { n: 2 })));
    expect(mocks.login).toHaveBeenCalledTimes(2);
    expect(cartPosts()).toHaveLength(1);
    expect(screen.getByTestId('matcher-result')).toBeInTheDocument();
  });

  it('lùi một bước giữ đáp án đã chọn', async () => {
    await start();
    fireEvent.click(value('kitchen'));
    await screen.findByTestId('matcher-trivia');
    fireEvent.click(screen.getByTestId('matcher-back'));
    expect(value('kitchen')).toHaveAttribute('aria-pressed', 'true');
  });

  it.each([
    [4, true],
    [0, false],
  ])('lượt có %i Giọt nước: làm mới số giọt của Vườn Xanh (hồ sơ game) = %s, không tải lại bộ câu hỏi', async (water, refreshed) => {
    client.setQueryData(['game', 'profile'], { waterDrops: 3 });
    mocks.post.mockResolvedValue({ ...RESULT, water });
    await play();
    expect(client.getQueryState(['game', 'profile'])?.isInvalidated).toBe(refreshed);
    expect(client.getQueryState(MATCHER_CONTENT_KEY)?.isInvalidated).toBe(false);
  });

  describe('Nhiệm vụ tuần "Chơi game xanh"', () => {
    it('tài khoản thật: máy chủ ra bộ thì tính đúng một ván và làm mới trạng thái mini game; chọn lại từ đầu là ván thứ hai', async () => {
      mocks.post.mockResolvedValue(RESULT);
      expect(weekRuns()).toBe(0);
      await play();
      await waitFor(() => expect(weekRuns()).toBe(1));
      expect(arcadeInvalidated()).toBe(true);
      fireEvent.click(screen.getByTestId('matcher-again'));
      fireEvent.click(await screen.findByRole('button', { name: matcherCopy('intro.start') }));
      fireEvent.click(value('kitchen'));
      fireEvent.click(screen.getByTestId('matcher-trivia').querySelector('.tubu-mg-option')!);
      fireEvent.click(await screen.findByRole('button', { name: matcherCopy('next') }));
      fireEvent.click(value('hand'));
      fireEvent.click(screen.getByTestId('matcher-trivia').querySelector('.tubu-mg-option')!);
      fireEvent.click(await screen.findByRole('button', { name: matcherCopy('next') }));
      fireEvent.click(value('small'));
      await waitFor(() => expect(resultPosts()).toHaveLength(2));
      await waitFor(() => expect(weekRuns()).toBe(2));
    });

    it.each([
      ['tài khoản khách theo thiết bị (guest_…)', () => (mocks.real = false)],
      ['chưa đăng nhập', () => (mocks.status = 'idle')],
    ])('%s: không tính, không làm mới', async (_name, arrange) => {
      mocks.post.mockResolvedValue(RESULT);
      arrange();
      await play();
      await settle();
      expect(weekRuns()).toBe(0);
      expect(arcadeInvalidated()).toBe(false);
    });

    it('bộ rỗng (nhóm tạm hết hàng) không tính', async () => {
      mocks.post.mockResolvedValue({ ...RESULT, items: [], total: 0 });
      await play('matcher-result-empty');
      expect(screen.getByTestId('matcher-result-empty').querySelector('svg[width="120"]')).not.toBeNull();
      await settle();
      expect(weekRuns()).toBe(0);
      expect(arcadeInvalidated()).toBe(false);
    });
  });

  it('cờ tắt (404 GAME_DISABLED): báo tạm nghỉ, nút về Vườn Xanh; không nộp gì', async () => {
    mocks.get.mockRejectedValue({ response: { status: 404, data: { code: 'GAME_DISABLED' } } });
    render(wrap(<MatcherFlow />));
    const off = await screen.findByTestId('matcher-off');
    expect(off).toHaveTextContent(matcherCopy('error.disabled'));
    expect(off.querySelector('svg[width="120"]')).not.toBeNull();
    expect(off.querySelectorAll('button.zaui-btn-primary')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: matcherCopy('error.home') }));
    expect(mocks.navigate).toHaveBeenCalledWith('/game');
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('tải câu hỏi lỗi: biểu tượng lỗi, một câu, một "Thử lại" đặc', async () => {
    mocks.get.mockRejectedValue(new Error('mạng'));
    render(wrap(<MatcherFlow />));
    const box = await screen.findByTestId('matcher-load-error', undefined, { timeout: 5000 });
    expect(box.querySelector('[data-testid="error-state-icon"]')).not.toBeNull();
    expect(box).toHaveTextContent(matcherCopy('error.load'));
    expect(box.querySelectorAll('button.zaui-btn-primary')).toHaveLength(1);
  });
});
