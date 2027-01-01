// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { ApiError } from '@/lib/client-api';

const KEY = 'A'.repeat(43);
const m = vi.hoisted(() => ({
  track: vi.fn(),
  claim: vi.fn(),
  switchCod: vi.fn(),
  cancel: vi.fn(),
  reorder: vi.fn(),
  invite: vi.fn(),
  event: vi.fn(),
  flags: {} as Record<string, unknown>,
  push: vi.fn(),
  cartOn: true,
  guestOff: false,
  status: 'idle' as string,
  user: null as null | Record<string, unknown>,
  eta: null as null | { minDays: number; maxDays: number },
}));

vi.mock('next/navigation', () => ({ useParams: () => ({ code: 'TB777' }), useRouter: () => ({ push: m.push, replace: vi.fn() }), usePathname: () => '/don/TB777' }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: m.user, status: m.status, initialized: true }) }));
vi.mock('@/lib/guest-checkout/api', () => ({
  guestTrackOrder: (...a: unknown[]) => m.track(...a),
  claimGuestOrdersRequest: (...a: unknown[]) => m.claim(...a),
  guestSwitchToCod: (...a: unknown[]) => m.switchCod(...a),
  guestReorder: (...a: unknown[]) => m.reorder(...a),
  guestCancelOrder: (...a: unknown[]) => m.cancel(...a),
  guestReviewOrderItem: vi.fn(),
  guestInvite: (...a: unknown[]) => m.invite(...a),
}));
vi.mock('@/lib/analytics', async (orig) => ({ ...(await orig<typeof import('@/lib/analytics')>()), trackWebEvent: (...a: unknown[]) => m.event(...a) }));
vi.mock('@/lib/guest-cart/flag', () => ({ useGuestCartFlag: () => ({ enabled: m.cartOn, pending: false }) }));
vi.mock('@tubutree/app-core/queries/config', async (orig) => ({
  ...(await orig<typeof import('@tubutree/app-core/queries/config')>()),
  supportContactQuery: () => ({ queryKey: ['support-contact-test'], queryFn: async () => ({ hotline: '0901 234 567', email: 'a@b.vn', zaloOaName: null }) }),
}));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ tubuZaloPhone: '0899149229', shippingEta: m.eta, isLoaded: true, isPending: false, ...(m.guestOff ? { webGuestCheckoutEnabled: false } : {}), ...m.flags }) }));

import GuestOrderPage from './page';
import metadataLayout, { metadata } from './layout';
import { GUEST_CART_KEY } from '@/lib/guest-cart/store';
import { markJustPlaced, rememberGuestOrder } from '@/lib/guest-checkout/keys';
import { GUEST_REORDER_NOTE_KEY } from '@/lib/guest-cart/reorder';

const ORDER = {
  code: 'TB777',
  status: 'CONFIRMED',
  paymentMethod: 'COD',
  paymentStatus: 'UNPAID',
  createdAt: '2026-11-18T03:00:00.000Z',
  deliveredAt: null,
  statusTimes: { CONFIRMED: '2026-11-18T04:00:00.000Z' },
  subtotal: 240_000,
  discount: 0,
  shippingFee: 0,
  total: 240_000,
  items: [{ productName: 'Dầu gội', variationName: 'Chai 500ml', quantity: 2, unitPrice: 120_000, total: 240_000, isGift: false }],
  phoneMasked: '091****678',
  area: { ward: 'Cầu Giấy', province: 'Hà Nội' },
  siblings: [],
  expiresAt: null,
};

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<GuestOrderPage />);
  mounted.push(r);
  await flush(8);
  return r;
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  m.switchCod.mockReset().mockResolvedValue({ code: 'TB777', status: 'CONFIRMED', paymentMethod: 'COD' });
  m.cancel.mockReset();
  m.reorder.mockReset();
  m.invite.mockReset().mockResolvedValue({ referralCode: 'TUBUKHACH1' });
  m.event.mockReset();
  m.flags = {};
  m.push.mockReset();
  m.cartOn = true;
  window.history.replaceState(null, '', `/don/TB777#k=${KEY}`);
  m.track.mockReset().mockResolvedValue(ORDER);
  m.claim.mockReset().mockResolvedValue({ claimed: 1 });
  m.status = 'idle';
  m.user = null;
  m.eta = null;
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
});

describe('/don/[code] thẻ mời bạn của khách không đăng nhập (cờ referral.guest_invite_enabled)', () => {
  const OFFER = { inviteOffer: { points: 100, minOrderAmount: 199_000 } };
  const DELIVERED = { ...ORDER, ...OFFER, status: 'DELIVERED', deliveredAt: '2026-11-20T03:00:00.000Z' };
  const card = (r: Rendered) => r.container.querySelector<HTMLButtonElement>('[data-testid="guest-invite-card"]');
  const stubNavigator = (over: Record<string, unknown>) => {
    for (const [k, value] of Object.entries({ share: undefined, ...over })) Object.defineProperty(navigator, k, { value, configurable: true });
  };
  afterEach(() => stubNavigator({}));

  it('đơn đã giao: một thẻ, mức thưởng của máy chủ và điều kiện nhận điểm; chỉ xem thì chưa xin mã', async () => {
    m.track.mockResolvedValue(DELIVERED);
    const r = await mount();
    expect(m.invite).not.toHaveBeenCalled();
    expect(r.container.querySelectorAll('[data-testid="guest-invite-card"]')).toHaveLength(1);
    expect(card(r)!.textContent).toBe(
      'Bạn bè đăng nhập và mua đơn đầu từ 199k, cả hai nhận +100 Điểm XanhĐăng nhập Zalo ở máy này, xác nhận số điện thoại để nhận điểm.Gửi link',
    );
  });

  it('vừa đặt xong ở tab này: có thẻ; mở lại đơn chưa giao thì không, và không xin link', async () => {
    m.track.mockResolvedValue({ ...ORDER, ...OFFER });
    markJustPlaced(['TB777']);
    expect(card(await mount())).not.toBeNull();
    mounted.forEach((x) => x.unmount());
    mounted = [];
    sessionStorage.clear();
    m.invite.mockClear();
    expect(card(await mount())).toBeNull();
    expect(m.invite).not.toHaveBeenCalled();
  });

  it.each([
    ['máy chủ không mời (cờ tắt)', { status: 'DELIVERED' }, 'idle'],
    ['đang chờ chuyển khoản', { ...OFFER, paymentMethod: 'BANK_TRANSFER', status: 'PENDING_PAYMENT' }, 'idle'],
    ['đơn đã huỷ', { ...OFFER, status: 'CANCELLED' }, 'idle'],
    ['đơn đã trả', { ...OFFER, status: 'RETURNED' }, 'idle'],
    ['đã đăng nhập', { ...OFFER, status: 'DELIVERED' }, 'authenticated'],
  ])('không thẻ, không xin link: %s', async (_name, order, status) => {
    markJustPlaced(['TB777']);
    m.status = status;
    m.user = status === 'authenticated' ? { id: 'u1' } : null;
    m.track.mockResolvedValue({ ...ORDER, ...order });
    expect(card(await mount())).toBeNull();
    expect(m.invite).not.toHaveBeenCalled();
  });

  it('bấm mà không lấy được mã: báo một câu, không mở hộp chia sẻ; bấm lại thì xin lại, có mã rồi thì không xin nữa', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    stubNavigator({ share });
    m.track.mockResolvedValue(DELIVERED);
    m.invite.mockRejectedValueOnce(new ApiError('Không tìm thấy', 404));
    const r = await mount();
    await act(async () => card(r)!.click());
    expect(share).not.toHaveBeenCalled();
    expect(r.container.querySelector('[data-testid="guest-invite-status"]')?.textContent).toBe('Chưa lấy được link. Bạn thử lại nhé.');
    await act(async () => card(r)!.click());
    await act(async () => card(r)!.click());
    expect(share).toHaveBeenCalledTimes(2);
    expect(m.invite).toHaveBeenCalledTimes(2);
    expect(m.invite).toHaveBeenCalledWith('TB777', KEY);
  });

  it('bấm: hộp chia sẻ nhận link ?ref= mang mã của khách, không kèm khoá đơn, không hứa điểm cho bạn; ghi surface guest_order', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    stubNavigator({ share });
    m.track.mockResolvedValue(DELIVERED);
    const r = await mount();
    await act(async () => card(r)!.click());
    expect(share).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(share.mock.calls[0]![0]);
    expect(sent).toContain(`${window.location.origin}/?ref=TUBUKHACH1`);
    expect(sent).not.toContain(KEY);
    expect(sent).not.toContain('TB777');
    expect(sent).not.toContain('Điểm');
    expect(m.event).toHaveBeenCalledWith('green_card_shared', { method: 'share', surface: 'guest_order' });
  });

  it('không có hộp chia sẻ thì chép lời mời và báo; khách đóng hộp thì thôi', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubNavigator({ clipboard: { writeText } });
    m.flags = { referralShareCardEnabled: true };
    m.track.mockResolvedValue(DELIVERED);
    const r = await mount();
    await act(async () => card(r)!.click());
    expect(writeText).toHaveBeenCalledWith(`Sống xanh cùng mình nhé, vào Tubu Tree bằng link này rồi đăng nhập trước khi mua: ${window.location.origin}/moi/TUBUKHACH1`);
    expect(r.container.querySelector('[data-testid="guest-invite-status"]')?.textContent).toBe('Đã sao chép link mời bạn');

    writeText.mockClear();
    stubNavigator({ clipboard: { writeText }, share: vi.fn().mockRejectedValue(new DOMException('x', 'AbortError')) });
    await act(async () => card(r)!.click());
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe('/don/[code] theo dõi đơn không đăng nhập', () => {
  it('U3 máy chủ bật zaloFriendCard: thẻ mời kết bạn Zalo Tubu Tree có mã đơn và link https://zalo.me/0899149229; không có cờ thì không có thẻ', async () => {
    m.track.mockResolvedValue({ ...ORDER, zaloFriendCard: true });
    const on = (await mount()).container;
    const card = on.querySelector('[data-testid="guest-order-zalo-friend"]');
    expect(card).not.toBeNull();
    expect(card!.textContent).toContain('Nhận tin và theo dõi đơn TB777 miễn phí qua Zalo Tubu Tree');
    expect(card!.querySelector('a[href="https://zalo.me/0899149229"]')).not.toBeNull();
    mounted.forEach((x) => x.unmount());
    mounted = [];
    m.track.mockResolvedValue(ORDER);
    const off = (await mount()).container;
    expect(off.querySelector('[data-testid="guest-order-zalo-friend"]')).toBeNull();
    expect(off.textContent).not.toContain('Nhận tin và theo dõi đơn');
  });

  it.each([
    ['WAITING_CALL', 'Đang chờ hoàn tiền', 'Tubu Tree sẽ gọi số điện thoại đặt hàng để hỏi tài khoản nhận tiền. Bạn cũng có thể nhắn Tubu trước.'],
    ['WAITING_CHOICE', 'Đang chờ hoàn tiền', 'Đăng nhập Zalo rồi mở Đơn của tôi để chọn nơi nhận tiền.'],
    ['SENDING', 'Đang hoàn tiền', 'Tubu Tree đang chuyển tiền về tài khoản bạn đã báo.'],
    ['DONE', 'Đã hoàn tiền', 'Tubu Tree đã chuyển khoản. Chưa thấy tiền thì nhắn Tubu nhé.'],
    ['DONE_WALLET', 'Đã hoàn tiền', 'Tiền đã vào Ví Tubu. Đăng nhập Zalo để xem, hoặc nhắn Tubu để được giúp.'],
  ])('đơn đã huỷ, khoản hoàn %s: nói rõ trạng thái và cách liên hệ, không in số tiền hoàn; chỉ một chỗ nhắn Zalo', async (refundStatus, title, line) => {
    m.track.mockResolvedValue({ ...ORDER, status: 'CANCELLED', refundStatus });
    const c = (await mount()).container;
    const block = c.querySelector('[data-testid="guest-order-refund"]')!;
    expect(block.textContent).toContain(title);
    expect(block.textContent).toContain(line);
    expect(block.textContent).not.toMatch(/\d[\d.]*\s*đ/);
    expect(block.querySelector('a[href="tel:0901234567"]')).not.toBeNull();
    expect(c.querySelectorAll('[data-testid="guest-support-zalo"]')).toHaveLength(1);
    expect(block.querySelector('[data-testid="guest-support-zalo"]')).not.toBeNull();
  });

  it('không có khoản hoàn, hoặc API cũ không trả: không có khối hoàn tiền, khối hỗ trợ như cũ', async () => {
    m.track.mockResolvedValue({ ...ORDER, status: 'CANCELLED', refundStatus: null });
    const c = (await mount()).container;
    expect(c.querySelector('[data-testid="guest-order-refund"]')).toBeNull();
    expect(c.querySelector('[data-testid="guest-return-cancel"]')).not.toBeNull();
  });

  it('chờ chuyển khoản: hạn trả và thời gian còn lại nằm cạnh nút mở mã QR; hết chờ tiền thì không còn', async () => {
    const paymentDeadline = new Date(Date.now() + 40 * 60_000 + 20_000).toISOString();
    m.track.mockResolvedValue({ ...ORDER, status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', paymentDeadline });
    const text = (await mount()).container.querySelector('[data-testid="guest-order-deadline"]')!.textContent!;
    expect(text).toContain('Chuyển khoản trước');
    expect(text).toContain('Còn 40 phút');
    mounted.forEach((x) => x.unmount());
    mounted = [];
    m.track.mockResolvedValue({ ...ORDER, paymentDeadline: null });
    expect((await mount()).container.querySelector('[data-testid="guest-order-deadline"]')).toBeNull();
  });

  it('quá hạn chuyển khoản mà đơn chưa huỷ: không mời mở mã QR nữa, nói chuyển đúng hạn thì đơn được nhận lại, không thì hoàn tiền', async () => {
    const waiting = { ...ORDER, status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER' };
    m.track.mockResolvedValue({ ...waiting, paymentDeadline: new Date(Date.now() - 60_000).toISOString() });
    const c = (await mount()).container;
    expect(c.querySelector('[data-testid="guest-order-deadline"]')!.textContent).toBe(
      'Đơn đã quá hạn chuyển khoản. Nếu bạn chuyển đúng hạn, Tubu đang kiểm tra và sẽ nhận lại đơn; nếu không, Tubu hoàn tiền cho bạn.',
    );
    expect(c.textContent).not.toContain('Mở mã QR chuyển khoản');
    mounted.forEach((x) => x.unmount());
    mounted = [];
    m.track.mockResolvedValue({ ...waiting, paymentDeadline: null });
    expect((await mount()).container.textContent).toContain('Mở mã QR chuyển khoản');
  });

  it('metadata: noindex và no-referrer ở chính layout của app/don', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.referrer).toBe('no-referrer');
    expect(typeof metadataLayout).toBe('function');
  });

  it('gọi API với khoá trong #k=, hiện dòng thời gian, món, tổng, SĐT che, chỉ phường và tỉnh, nút chép đường dẫn và lối đăng nhập đưa đơn về tài khoản', async () => {
    const r = await mount();
    expect(m.track).toHaveBeenCalledWith('TB777', KEY);
    const text = r.container.textContent ?? '';
    expect(r.container.querySelector('[data-testid="order-timeline-tracker"]')).not.toBeNull();
    expect(text).toContain('Dầu gội');
    expect(text).toContain('240.000đ');
    expect(r.container.querySelector('[data-testid="guest-order-phone"]')?.textContent).toBe('091****678');
    expect(text).toContain('Cầu Giấy, Hà Nội');
    expect(r.container.querySelector('[data-testid="guest-order-copy-link"]')?.textContent).toContain('Chép đường dẫn theo dõi');
    expect(r.container.querySelector('[data-testid="guest-order-claim-link"]')?.textContent).toBe('Đăng nhập Zalo trên trình duyệt này để đưa đơn về tài khoản');
    expect(m.claim).not.toHaveBeenCalled();
  });

  it('tubu-w28-02: các mốc có giờ Đã đặt, Đã xác nhận, Đang giao, Hoàn tất dạng dọc; mốc chưa tới không có giờ', async () => {
    const r = await mount();
    const steps = [...r.container.querySelectorAll<HTMLElement>('.order-timeline--journey .order-timeline__step')];
    expect(steps.map((s) => [s.dataset.step, s.dataset.state])).toEqual([
      ['received', 'completed'],
      ['preparing', 'current'],
      ['shipping', 'upcoming'],
      ['delivered', 'upcoming'],
    ]);
    expect(steps.map((s) => s.textContent)).toEqual([
      expect.stringMatching(/^Đã đặt, đã qua\d{2}:\d{2} 18\/11(\/2026)?$/),
      expect.stringMatching(/^Đã xác nhận, hiện tại\d{2}:\d{2} 18\/11(\/2026)?$/),
      'Đang giao',
      'Hoàn tất',
    ]);
    expect(steps[1]!.getAttribute('aria-current')).toBe('step');
  });

  it('tubu-w28-02: nút Zalo một chạm mở chat ở thẻ mới không kèm Referer, chép "Hỗ trợ đơn <mã>" (không SĐT, không khoá) và báo đã chép', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const r = await mount();
    const region = r.container.querySelector<HTMLElement>('[aria-labelledby="guest-order-support"]')!;
    expect(region.querySelector('h2')?.textContent).toBe('Cần hỗ trợ?');
    const link = region.querySelector<HTMLAnchorElement>('[data-testid="guest-support-zalo"]')!;
    expect(link.textContent).toBe('Nhắn Zalo cho Tubu về đơn này');
    expect(link.getAttribute('href')).toBe('https://zalo.me/0899149229');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.className).toMatch(/\bmin-h-11\b/);
    const note = () => region.querySelector('[data-testid="guest-support-note"]')!;
    expect(note().getAttribute('aria-live')).toBe('polite');
    expect(note().textContent).toBe('');
    link.addEventListener('click', (e) => e.preventDefault());
    await act(async () => {
      link.click();
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0]![0] as string;
    expect(copied).toBe('Hỗ trợ đơn TB777');
    expect(copied).not.toContain(KEY);
    expect(copied).not.toMatch(/091|678|\*/);
    expect(note().textContent).toBe('Đã chép “Hỗ trợ đơn TB777”. Bạn dán vào khung chat Zalo nhé.');
  });

  it('tubu-w28-02: chép không được thì đọc mã đơn để khách gõ, liên kết vẫn mở chat', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, configurable: true });
    const r = await mount();
    const link = r.container.querySelector<HTMLAnchorElement>('[data-testid="guest-support-zalo"]')!;
    link.addEventListener('click', (e) => e.preventDefault());
    await act(async () => {
      link.click();
    });
    expect(r.container.querySelector('[data-testid="guest-support-note"]')?.textContent).toBe('Bạn nhắn kèm mã đơn TB777 để Tubu tra nhanh nhé.');
  });

  it('R53: khối "Cần đổi trả hoặc huỷ? Nhắn Tubu Tree" nằm trong mục hỗ trợ, hotline lấy từ cấu hình (gọi được bằng tel:)', async () => {
    const r = await mount();
    const region = r.container.querySelector<HTMLElement>('[aria-labelledby="guest-order-support"]')!;
    const note = region.querySelector('[data-testid="guest-return-cancel"]')!;
    expect(note.textContent).toContain('Cần đổi trả hoặc huỷ? Nhắn Tubu Tree');
    const tel = region.querySelector<HTMLAnchorElement>('[data-testid="guest-return-cancel-hotline"]')!;
    expect(tel.getAttribute('href')).toBe('tel:0901234567');
    expect(tel.className).toMatch(/\bmin-h-11\b/);
    expect(region.querySelector('[data-testid="guest-support-zalo"]')).not.toBeNull();
  });

  it('R53: nút chép mã đơn chép đúng mã (không khoá, không SĐT) và báo đã chép', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const r = await mount();
    const btn = r.container.querySelector<HTMLButtonElement>('[data-testid="guest-order-copy-code"]')!;
    expect(btn.textContent).toContain('Chép mã đơn');
    await act(async () => {
      btn.click();
    });
    expect(writeText).toHaveBeenCalledWith('TB777');
    expect(btn.textContent).toContain('Đã chép mã đơn');
    expect(String(writeText.mock.calls[0]![0])).not.toContain(KEY);
  });

  it('sai khoá hay sai mã (404) và thiếu khoá: cùng một câu, không lộ gì về đơn', async () => {
    m.track.mockRejectedValue(new ApiError('Không tìm thấy đơn hàng.', 404));
    const r = await mount();
    const nf = r.container.querySelector('[data-testid="guest-order-not-found"]')?.textContent;
    expect(nf).toContain('Không tìm thấy đơn hàng.');
    window.history.replaceState(null, '', '/don/TB777');
    m.track.mockClear();
    const r2 = await mount();
    expect(m.track).not.toHaveBeenCalled();
    expect(r2.container.querySelector('[data-testid="guest-order-not-found"]')?.textContent).toBe(nf);
  });

  it('không tìm thấy (mất khoá, khoá hết hạn): lối chính là tra cứu bằng mã đơn, điền sẵn mã đang mở', async () => {
    window.history.replaceState(null, '', '/don/TB777');
    const r = await mount();
    const nf = r.container.querySelector<HTMLElement>('[data-testid="guest-order-not-found"]')!;
    const link = nf.querySelector<HTMLAnchorElement>('[data-testid="guest-order-lookup-link"]')!;
    expect(link.getAttribute('href')).toBe('/don?ma=TB777');
    expect(link.textContent).toBe('Tra cứu bằng mã đơn');
    expect(link.className).toMatch(/\bmin-h-11\b/);
    expect(nf.querySelectorAll('a')[1]?.getAttribute('href')).toBe('/');
  });

  it('đã tắt mua không đăng nhập: không mời tra cứu bằng mã đơn, còn lối về trang chủ', async () => {
    m.guestOff = true;
    window.history.replaceState(null, '', '/don/TB777');
    const r = await mount();
    const nf = r.container.querySelector<HTMLElement>('[data-testid="guest-order-not-found"]')!;
    expect(nf.querySelector('[data-testid="guest-order-lookup-link"]')).toBeNull();
    expect(nf.querySelector('a')?.getAttribute('href')).toBe('/');
    m.guestOff = false;
  });

  it('điện thoại: khung chờ, câu không tìm thấy và câu lỗi tải đều có lề 16px, không chạm mép màn hình', async () => {
    const PAD = /(^|\s)px-4(\s|$)/;
    m.track.mockReturnValue(new Promise(() => undefined));
    const waiting = await mount();
    expect(waiting.container.querySelector('[role="status"][aria-busy="true"]')!.parentElement!.className).toMatch(PAD);
    m.track.mockRejectedValue(new ApiError('Không tìm thấy đơn hàng.', 404));
    const missing = await mount();
    expect(missing.container.querySelector('[data-testid="guest-order-not-found"]')!.className).toMatch(PAD);
    m.track.mockRejectedValue(new ApiError('Lỗi máy chủ', 500));
    const failed = await mount();
    await vi.waitFor(() => expect(failed.container.querySelector('[role="alert"]')).not.toBeNull(), { timeout: 8000 });
    expect(failed.container.querySelector('[role="alert"]')!.className).toMatch(PAD);
  }, 12_000);

  it('mở lại không có #k= (khoá lấy từ bộ nhớ trình duyệt, như khi quay về từ đăng nhập): nút chép vẫn chép đường dẫn có khoá', async () => {
    localStorage.setItem('tubu.guestCheckout.orders', JSON.stringify({ TB777: { k: KEY, at: Date.now() } }));
    window.history.replaceState(null, '', '/don/TB777');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const r = await mount();
    expect(m.track).toHaveBeenCalledWith('TB777', KEY);
    await act(async () => {
      r.container.querySelector<HTMLButtonElement>('[data-testid="guest-order-copy-link"]')!.click();
    });
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/don/TB777#k=${KEY}`);
  });

  it('đăng nhập trên trình duyệt có đơn chờ đưa về: gọi claim đúng một lần với deviceId, báo đơn đã về tài khoản', async () => {
    localStorage.setItem('tubu.guestCheckout.device', 'w_abcdefghijklmnopqrstuvwxyz012345');
    localStorage.setItem('tubu.guestCheckout.claimPending', '1');
    m.status = 'authenticated';
    m.user = { id: 'u1' };
    const r = await mount();
    expect(m.claim).toHaveBeenCalledTimes(1);
    expect(m.claim).toHaveBeenCalledWith('w_abcdefghijklmnopqrstuvwxyz012345');
    expect(r.container.querySelector('[data-testid="guest-order-claimed"]')?.textContent).toContain('Đơn đã về tài khoản của bạn.');
    expect(localStorage.getItem('tubu.guestCheckout.claimPending')).toBeNull();
  });
});

describe('/don/[code] khách chưa đăng nhập tự huỷ đơn', () => {
  const CANCELLABLE = { ...ORDER, cancellable: true };
  const cta = (r: Rendered) => r.container.querySelector<HTMLButtonElement>('[data-testid="guest-cancel"]');
  const sheet = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
  const submit = () => sheet()!.querySelector<HTMLButtonElement>('[data-testid="guest-cancel-submit"]')!;
  const fill = (phone: string, reason: string) => {
    typeInto(sheet()!.querySelector('[data-testid="guest-cancel-phone"]'), phone);
    click(sheet()!.querySelector(`input[value="${reason}"]`));
  };

  it('máy chủ không cho huỷ (cờ tắt, đã đóng gói, đã trả tiền): không có nút, vẫn còn lối nhắn Tubu', async () => {
    const r = await mount();
    expect(cta(r)).toBeNull();
    expect(r.container.querySelector('[data-testid="guest-return-cancel"]')).not.toBeNull();
  });

  it('nhập đúng SĐT và chọn lý do: gửi mã, SĐT đã chuẩn hoá và lý do; đơn thành Đã huỷ, nút biến mất, báo đã huỷ', async () => {
    m.track.mockResolvedValue(CANCELLABLE);
    m.cancel.mockResolvedValue({ ...ORDER, status: 'CANCELLED' });
    const r = await mount();
    click(cta(r));
    fill('091 234 5678', 'WRONG_ORDER');
    await act(async () => {
      submit().click();
      submit().click();
    });
    await flush(8);
    expect(m.cancel).toHaveBeenCalledTimes(1);
    expect(m.cancel).toHaveBeenCalledWith({ orderCode: 'TB777', phone: '0912345678', cancelReasonCode: 'WRONG_ORDER' });
    expect(sheet()).toBeNull();
    expect(cta(r)).toBeNull();
    expect(r.container.querySelector('#guest-order-status')!.textContent).toBe('Đã huỷ');
    expect(r.container.querySelector('[data-testid="guest-cancel-done"]')!.textContent).toContain('Đã huỷ đơn');
  });

  it('đơn tách: hộp huỷ nói rõ chỉ huỷ đơn này khi còn đơn khác cùng lần đặt; các đơn kia đã huỷ thì không nói', async () => {
    const noteWith = async (status: string) => {
      m.track.mockResolvedValue({ ...CANCELLABLE, siblings: [{ code: 'TB778', status, total: 90_000 }] });
      const r = await mount();
      click(cta(r));
      const note = sheet()!.textContent;
      r.unmount();
      return note;
    };
    expect(await noteWith('CONFIRMED')).toContain('Chỉ huỷ đơn TB777. Các đơn khác cùng lần đặt vẫn giao.');
    expect(await noteWith('CANCELLED')).not.toContain('Chỉ huỷ đơn');
  });

  it('thiếu SĐT hay thiếu lý do: báo tại ô, không gọi máy chủ', async () => {
    m.track.mockResolvedValue(CANCELLABLE);
    const r = await mount();
    click(cta(r));
    await act(async () => submit().click());
    expect(m.cancel).not.toHaveBeenCalled();
    expect(sheet()!.textContent).toContain('Số di động gồm 10 số');
    expect(sheet()!.textContent).toContain('Bạn chọn lý do huỷ');
  });

  it('SĐT không khớp (404): hộp còn mở, báo bằng đúng câu của trang tra cứu', async () => {
    m.track.mockResolvedValue(CANCELLABLE);
    m.cancel.mockRejectedValue(new ApiError('Not Found', 404));
    const r = await mount();
    click(cta(r));
    fill('0912345679', 'CHANGED_MIND');
    await act(async () => submit().click());
    await flush(8);
    expect(sheet()!.querySelector('[role="alert"]')!.textContent).toContain('Không tra được bằng mã và số này');
  });

  it('kho vừa đóng gói (400): tải lại đơn, nút mất mà lời của máy chủ vẫn còn', async () => {
    m.track.mockResolvedValueOnce(CANCELLABLE).mockResolvedValue({ ...ORDER, status: 'PACKED' });
    m.cancel.mockRejectedValue(new ApiError('Đơn đã đóng gói hoặc đang giao nên bạn chưa tự huỷ được.', 400));
    const r = await mount();
    click(cta(r));
    fill('0912345678', 'CHANGED_MIND');
    await act(async () => submit().click());
    await flush(8);
    expect(sheet()).toBeNull();
    expect(cta(r)).toBeNull();
    expect(r.container.querySelector('[data-testid="guest-cancel-error"]')!.textContent).toContain('Đơn đã đóng gói');
  });

  it('đơn chờ chuyển khoản: nhắc đừng huỷ nếu vừa chuyển tiền', async () => {
    m.track.mockResolvedValue({ ...CANCELLABLE, status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER' });
    const r = await mount();
    click(cta(r));
    expect(sheet()!.textContent).toContain('vừa chuyển khoản');
  });
});

const AWAITING = { ...ORDER, status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', codSwitchable: true };
const buttonByText = (label: string) => Array.from(document.body.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === label);

describe('/don/[code] đổi chuyển khoản chưa trả sang COD', () => {
  it('máy chủ cho đổi: nút phụ cao ≥44px dưới lối mở mã QR, xác nhận thì gọi bằng khoá theo dõi, tải lại đơn và báo đã đổi', async () => {
    m.track.mockResolvedValueOnce(AWAITING).mockResolvedValue({ ...AWAITING, status: 'CONFIRMED', paymentMethod: 'COD', codSwitchable: false });
    const r = await mount();
    const cta = r.container.querySelector<HTMLButtonElement>('[data-testid="cod-switch"] button')!;
    expect(cta.textContent).toBe('Đổi sang trả tiền khi nhận (COD)');
    expect(cta.className).toMatch(/\bmin-h-11\b/);
    await act(async () => cta.click());
    expect(document.body.textContent).toContain('Trả 240.000đ khi nhận hàng');
    expect(m.switchCod).not.toHaveBeenCalled();
    await act(async () => buttonByText('Đổi sang COD')!.click());
    await flush(8);
    expect(m.switchCod).toHaveBeenCalledWith('TB777', KEY);
    expect(m.track.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(r.container.querySelector('[data-testid="cod-switch-done"]')?.textContent).toBe('Đã đổi sang trả tiền khi nhận. Đơn đã được xác nhận.');
    expect(r.container.querySelector('[data-testid="cod-switch"]')).toBeNull();
  });

  it('"Giữ chuyển khoản": đóng tấm, không gọi máy chủ', async () => {
    m.track.mockResolvedValue(AWAITING);
    const r = await mount();
    await act(async () => r.container.querySelector<HTMLButtonElement>('[data-testid="cod-switch"] button')!.click());
    await act(async () => buttonByText('Giữ chuyển khoản')!.click());
    await flush(4);
    expect(m.switchCod).not.toHaveBeenCalled();
  });

  it('máy chủ từ chối (409, tiền vừa về): hiện câu của máy chủ và tải lại đơn', async () => {
    m.track.mockResolvedValueOnce(AWAITING).mockResolvedValue({ ...AWAITING, status: 'CONFIRMED', paymentStatus: 'PAID', codSwitchable: false });
    m.switchCod.mockRejectedValue(new ApiError('Đơn đã được thanh toán, không cần đổi sang COD.', 409, 'COD_SWITCH_REFUSED'));
    const r = await mount();
    await act(async () => r.container.querySelector<HTMLButtonElement>('[data-testid="cod-switch"] button')!.click());
    await act(async () => buttonByText('Đổi sang COD')!.click());
    await flush(8);
    expect(r.container.querySelector('[data-testid="cod-switch-done"]')).toBeNull();
    expect(m.track.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('máy chủ không cho đổi (thiếu cờ): không có nút', async () => {
    m.track.mockResolvedValue({ ...AWAITING, codSwitchable: false });
    const r = await mount();
    expect(r.container.querySelector('[data-testid="cod-switch"]')).toBeNull();
  });
});

const DELIVERED = { ...ORDER, status: 'DELIVERED', deliveredAt: '2026-11-20T03:00:00.000Z' };
const REORDER = {
  lines: [{ variationId: 'v1', slug: 'dau-goi', quantity: 2, maxQty: 5, productName: 'Dầu gội', variationName: 'Chai 500ml' }],
  skipped: [{ productName: 'Xà phòng', variationName: null, reason: 'OUT_OF_STOCK' }],
};

describe('/don/[code] "Mua lại đơn này" vào giỏ khách', () => {
  it('đơn đã giao: thêm món còn bán vào giỏ khách, ghi lời báo món hết hàng cho trang giỏ, sang /gio-hang', async () => {
    m.track.mockResolvedValue(DELIVERED);
    m.reorder.mockResolvedValue(REORDER);
    const r = await mount();
    const btn = r.container.querySelector<HTMLButtonElement>('[data-testid="guest-reorder"]')!;
    expect(btn.textContent).toBe('Mua lại đơn này');
    expect(btn.className).toMatch(/\bmin-h-11\b/);
    await act(async () => btn.click());
    await flush(4);
    expect(m.reorder).toHaveBeenCalledWith('TB777', KEY);
    expect(JSON.parse(localStorage.getItem(GUEST_CART_KEY)!)).toEqual([expect.objectContaining({ variationId: 'v1', slug: 'dau-goi', quantity: 2 })]);
    expect(JSON.parse(sessionStorage.getItem(GUEST_REORDER_NOTE_KEY)!).skipped).toEqual([{ name: 'Xà phòng', reason: 'OUT_OF_STOCK' }]);
    expect(m.push).toHaveBeenCalledWith('/gio-hang');
  });

  it('đơn đã huỷ cũng mua lại được; mọi món đều hết hàng: ở lại trang, báo ngay dưới nút, giỏ không đổi', async () => {
    m.track.mockResolvedValue({ ...ORDER, status: 'CANCELLED' });
    m.reorder.mockResolvedValue({ lines: [], skipped: REORDER.skipped });
    const r = await mount();
    await act(async () => r.container.querySelector<HTMLButtonElement>('[data-testid="guest-reorder"]')!.click());
    await flush(4);
    expect(m.push).not.toHaveBeenCalled();
    expect(localStorage.getItem(GUEST_CART_KEY)).toBeNull();
    const none = r.container.querySelector('[data-testid="guest-reorder-none"]')!;
    expect(none.textContent).toContain('Các món trong đơn này đều đã hết hàng hoặc ngừng bán.');
    expect(none.textContent).toContain('Xà phòng (hết hàng)');
  });

  it('lỗi mạng: báo dưới nút, bấm lại được', async () => {
    m.track.mockResolvedValue(DELIVERED);
    m.reorder.mockRejectedValueOnce(new ApiError('Lỗi máy chủ', 503)).mockResolvedValue(REORDER);
    const r = await mount();
    const btn = r.container.querySelector<HTMLButtonElement>('[data-testid="guest-reorder"]')!;
    await act(async () => btn.click());
    await flush(4);
    expect(r.container.querySelector('[data-testid="guest-reorder-error"]')).not.toBeNull();
    expect(btn.disabled).toBe(false);
    await act(async () => btn.click());
    await flush(4);
    expect(m.push).toHaveBeenCalledWith('/gio-hang');
  });

  it('không có nút khi đơn còn đang xử lý, khi giỏ khách tắt, hay khi đã đăng nhập', async () => {
    const r1 = await mount();
    expect(r1.container.querySelector('[data-testid="guest-reorder"]')).toBeNull();
    m.track.mockResolvedValue(DELIVERED);
    m.cartOn = false;
    const r2 = await mount();
    expect(r2.container.querySelector('[data-testid="guest-reorder"]')).toBeNull();
    m.cartOn = true;
    m.status = 'authenticated';
    m.user = { id: 'u1' };
    const r3 = await mount();
    expect(r3.container.querySelector('[data-testid="guest-reorder"]')).toBeNull();
    expect(m.reorder).not.toHaveBeenCalled();
  });

  const ADDRESS = { recipient: 'Nguyễn Văn An', phone: '0912345678', province: 'TP. Hồ Chí Minh', provinceCode: '84_VN79', ward: 'Phường Bến Thành', wardCode: '84_VN7901', street: '12 Lê Lợi' };
  const DRAFT_KEY = 'tubu.guestCheckout.draft';
  const tapReorder = async (reorder: unknown) => {
    m.track.mockResolvedValue({ ...DELIVERED, quickReorder: true });
    m.reorder.mockResolvedValue(reorder);
    const r = await mount();
    const btn = r.container.querySelector<HTMLButtonElement>('[data-testid="guest-reorder"]')!;
    expect(btn.textContent).toBe('Đặt lại đơn này');
    await act(async () => btn.click());
    await flush(4);
    expect(m.push).toHaveBeenCalledWith('/gio-hang');
  };

  it('cờ bật, máy chủ trả địa chỉ: điền nháp thanh toán của tab này, không ghi vào localStorage; giá đã mua đi theo lời báo', async () => {
    await tapReorder({ lines: [{ ...REORDER.lines[0], paidPrice: 110_000 }], skipped: [], address: ADDRESS });
    expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!)).toEqual({
      name: 'Nguyễn Văn An',
      phone: '0912345678',
      geo: { province: 'TP. Hồ Chí Minh', provinceCode: '84_VN79', ward: 'Phường Bến Thành', wardCode: '84_VN7901' },
      street: '12 Lê Lợi',
      note: '',
    });
    expect(JSON.stringify({ ...localStorage })).not.toContain('Lê Lợi');
    expect(JSON.parse(sessionStorage.getItem(GUEST_REORDER_NOTE_KEY)!).paid).toEqual({ v1: 110_000 });
  });

  it('máy chủ không trả địa chỉ (máy khác) thì không có nháp; khách đang gõ dở thì không ghi đè', async () => {
    await tapReorder(REORDER);
    expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
    m.push.mockReset();
    const typing = JSON.stringify({ name: 'Người khác', phone: '', geo: {}, street: '', note: '' });
    sessionStorage.setItem(DRAFT_KEY, typing);
    await tapReorder({ ...REORDER, address: ADDRESS });
    expect(sessionStorage.getItem(DRAFT_KEY)).toBe(typing);
  });
});

describe('giao hàng trên trang theo dõi: ngày dự kiến, vận đơn, đơn cùng lần đặt (tubu-w100)', () => {
  const text = (r: Rendered, id: string) => r.container.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

  it('ngày giao dự kiến chỉ hiện khi máy chủ báo đủ điều kiện và đã cấu hình khoảng ngày', async () => {
    m.eta = { minDays: 1, maxDays: 3 };
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-18T05:00:00.000Z'));
    m.track.mockResolvedValue({ ...ORDER, etaEligible: true });
    const on = await mount();
    expect(text(on, 'guest-order-eta')).toBe('19/11 – 21/11');
    m.track.mockResolvedValue({ ...ORDER, etaEligible: false });
    expect(text(await mount(), 'guest-order-eta')).toBeNull();
    m.track.mockResolvedValue(ORDER); // API cũ: không có trường
    expect(text(await mount(), 'guest-order-eta')).toBeNull();
    m.eta = null; // chủ shop chưa cấu hình
    m.track.mockResolvedValue({ ...ORDER, etaEligible: true });
    expect(text(await mount(), 'guest-order-eta')).toBeNull();
    vi.useRealTimers();
  });

  it('hãng và mã vận đơn hiện khi máy chủ trả; không có thì không có dòng', async () => {
    m.track.mockResolvedValue({ ...ORDER, status: 'SHIPPING', shippingPartner: 'GHN', shippingCode: 'GHN123456' });
    const r = await mount();
    expect(text(r, 'guest-order-waybill')).toBe('GHN123456');
    expect(r.container.textContent).toContain('Hãng vận chuyển');
    expect(r.container.textContent).toContain('GHN');
    m.track.mockResolvedValue({ ...ORDER, shippingPartner: null, shippingCode: null });
    expect(text(await mount(), 'guest-order-waybill')).toBeNull();
  });

  it('đơn tách nhiều đơn: link thẳng bằng khoá đã lưu của đơn đó; chưa có khoá thì về trang tra cứu với mã điền sẵn', async () => {
    const SAVED = 'S'.repeat(43);
    rememberGuestOrder(['TB778'], SAVED);
    m.track.mockResolvedValue({
      ...ORDER,
      siblings: [
        { code: 'TB778', status: 'SHIPPING', total: 90_000 },
        { code: 'TB779', status: 'CONFIRMED', total: 50_000 },
      ],
    });
    const r = await mount();
    const sec = r.container.querySelector('[data-testid="guest-order-siblings"]')!;
    expect(sec).not.toBeNull();
    const links = [...sec.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links).toEqual([
      ['TB778', `/don/TB778#k=${SAVED}`],
      ['TB779', '/don?ma=TB779'],
    ]);
    expect(sec.textContent).toContain('Đang giao');
    expect(sec.textContent).toContain('90.000đ');
  });

  it('mục đánh giá chỉ hiện khi máy chủ trả món; cờ tắt (không có trường), hết món hay đơn vừa về tài khoản thì không có', async () => {
    const reviews = [{ slug: 'dau-goi', productName: 'Dầu gội', state: 'OPEN' }];
    const delivered = { ...ORDER, status: 'DELIVERED', deliveredAt: '2026-11-20T03:00:00.000Z' };
    m.track.mockResolvedValue({ ...delivered, reviews });
    const on = await mount();
    await vi.waitFor(async () => {
      await flush(2);
      expect(text(on, 'guest-review-dau-goi')).toContain('Dầu gội');
    });
    m.track.mockResolvedValue(delivered);
    expect(text(await mount(), 'guest-order-reviews')).toBeNull();
    m.track.mockResolvedValue({ ...delivered, reviews: [] });
    expect(text(await mount(), 'guest-order-reviews')).toBeNull();
  });

  it('đơn một mình: không có khối đơn cùng lần đặt', async () => {
    expect(text(await mount(), 'guest-order-siblings')).toBeNull();
  });
});
