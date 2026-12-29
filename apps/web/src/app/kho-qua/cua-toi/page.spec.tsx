// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { headingProblems, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { makeGiftRedemption } from '@/components/loyalty/reward-fixtures';

const state = vi.hoisted(() => ({
  phase: 'authenticated' as string,
  mine: [] as object[],
  failOnce: false,
  failMine: false,
  calls: [] as string[],
  push: vi.fn(),
  back: vi.fn(),
  search: '',
  use: vi.fn(),
  notice: null as { code: string; text: string; error: boolean } | null,
  gifts: [] as object[],
  failGifts: false,
  giftsGate: null as Promise<void> | null,
  inCartError: null as string | null,
  posts: [] as [string, unknown][],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: state.push, back: state.back }),
  useSearchParams: () => new URLSearchParams(state.search),
  usePathname: () => '/kho-qua/cua-toi',
}));

vi.mock('@/components/ui/qr-code', () => ({ QrCode: ({ value }: { value: string }) => <div data-testid="qr">{value}</div> }));
vi.mock('@/lib/use-coupon-use', () => ({
  useCouponUse: () => ({ copy: vi.fn(), use: state.use, notice: state.notice, cancel: vi.fn() }),
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => state.phase }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ retrySession: vi.fn() }) }));
vi.mock('@/lib/core-http', () => ({
  coreHttp: {
    get: async (path: string) => {
      state.calls.push(path);
      if (state.failOnce) {
        state.failOnce = false;
        throw new Error('mất mạng');
      }
      if (path === '/me/loyalty/rewards/mine') {
        if (state.failMine) throw new Error('mất mạng');
        return state.mine;
      }
      if (path === '/event-wheel/gifts') {
        if (state.giftsGate) await state.giftsGate;
        if (state.failGifts) throw new Error('mất mạng');
        return { gifts: state.gifts };
      }
      throw new Error(`chưa mock ${path}`);
    },
    post: async (path: string, body: unknown) => {
      state.posts.push([path, body]);
      if (state.inCartError) throw Object.assign(new Error(state.inCartError), { status: 409, response: { data: { message: state.inCartError } } });
      return { ok: true };
    },
  },
}));

import RewardsMinePage from './page';

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<RewardsMinePage />);
  mounted.push(r);
  await flush(8);
  return r.container;
};
const entry = (c: HTMLElement, name: string) => {
  const el = Array.from(c.querySelectorAll<HTMLElement>('[data-redemption]')).find((x) => x.textContent?.includes(name));
  if (!el) throw new Error(`không thấy ${name}`);
  return el;
};

beforeEach(() => {
  state.phase = 'authenticated';
  state.mine = [];
  state.failOnce = false;
  state.failMine = false;
  state.calls = [];
  state.gifts = [];
  state.failGifts = false;
  state.giftsGate = null;
  state.inCartError = null;
  state.posts = [];
  state.push.mockClear();
  state.back.mockClear();
  state.search = '';
  state.use.mockReset();
  state.notice = null;
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  document.body.innerHTML = '';
});

const GIFT = { id: 'g1', label: 'Bình nước Tubu', status: 'AVAILABLE', expiresAt: '2027-01-10T16:59:59.999Z', live: true, sub: 'Còn 11 ngày' };

describe('/kho-qua/cua-toi — quà trúng ở vòng quay', () => {
  it('chỉ có quà vòng quay: hiện Túi quà, không báo chưa đổi quà; "Nhận quà ngay" bỏ quà vào giỏ rồi mở giỏ', async () => {
    state.gifts = [GIFT];
    const c = await mount();
    expect(c.textContent).toContain('Bình nước Tubu');
    expect(c.textContent).not.toContain('Bạn chưa đổi quà nào');
    click(byText(c, 'button', 'Nhận quà ngay'));
    await flush(8);
    expect(state.posts).toEqual([['/event-wheel/gifts/g1/cart', { platform: 'web', on: true }]]);
    expect(state.push).toHaveBeenCalledWith('/gio-hang');
  });
  it('có cả quà đổi điểm lẫn hai quà vòng quay: hiện đủ; quà đã trong giỏ chỉ mở giỏ', async () => {
    state.mine = [makeGiftRedemption()];
    state.gifts = [{ ...GIFT, id: 'g2', label: 'Túi vải vòng quay', status: 'IN_CART' }, GIFT];
    const c = await mount();
    expect(c.textContent).toContain('Gói hạt giống Tubu');
    expect(c.textContent).toContain('Túi vải vòng quay');
    expect(c.textContent).toContain('Bình nước Tubu');
    click(byText(c, 'button', 'Xem giỏ'));
    await flush(8);
    expect(state.posts).toEqual([]);
    expect(state.push).toHaveBeenCalledWith('/gio-hang');
  });
  it('quà tạm hết hàng: báo lời máy chủ ngay ở Túi quà, không sang giỏ', async () => {
    state.gifts = [GIFT];
    state.inCartError = 'Quà tạm hết hàng.';
    const c = await mount();
    click(byText(c, 'button', 'Nhận quà ngay'));
    await flush(8);
    const alert = c.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe('Quà tạm hết hàng.');
    expect(alert?.className).toContain('text-danger-fg');
    expect(state.push).not.toHaveBeenCalled();
  });
  it('túi quà chưa trả lời thì còn khung chờ: danh sách không hiện trước rồi bị túi quà đẩy xuống', async () => {
    let open = () => {};
    state.giftsGate = new Promise<void>((r) => (open = r));
    state.mine = [makeGiftRedemption()];
    state.gifts = [GIFT];
    const c = await mount();
    expect(c.textContent).not.toContain('Gói hạt giống Tubu');
    open();
    await flush(8);
    expect(c.textContent).toContain('Gói hạt giống Tubu');
    expect(c.textContent).toContain('Bình nước Tubu');
  });
  it('tải túi quà lỗi khi đã có quà đổi: vẫn hiện quà đổi, có Thử lại, thử lại thì thấy quà vòng quay', async () => {
    state.failGifts = true;
    state.mine = [makeGiftRedemption()];
    const c = await mount();
    expect(c.textContent).toContain('Gói hạt giống Tubu');
    state.failGifts = false;
    state.gifts = [GIFT];
    click(byText(c, 'button', 'Thử lại'));
    await flush(8);
    expect(c.textContent).toContain('Bình nước Tubu');
    expect(c.textContent).not.toContain('Thử lại');
  });
  it('bấm Thử lại: khối lỗi giữ chỗ trong lúc chờ; quà về thì chèn dưới danh sách', async () => {
    state.failGifts = true;
    state.mine = [makeGiftRedemption()];
    const c = await mount();
    let open = () => {};
    state.giftsGate = new Promise<void>((r) => (open = r));
    state.failGifts = false;
    state.gifts = [GIFT];
    click(byText(c, 'button', 'Thử lại'));
    await flush(8);
    expect(byText(c, 'button', 'Thử lại')).not.toBeNull();
    expect(c.textContent).toContain('mất mạng');
    open();
    await flush(8);
    expect(c.textContent).not.toContain('Thử lại');
    expect(c.textContent!.indexOf('Bình nước Tubu')).toBeGreaterThan(c.textContent!.indexOf('Gói hạt giống Tubu'));
  });
  it('túi quà treo quá 3 giây: hiện mã đổi quà trước, quà về sau nằm dưới danh sách', async () => {
    let open = () => {};
    state.giftsGate = new Promise<void>((r) => (open = r));
    state.mine = [makeGiftRedemption()];
    state.gifts = [GIFT];
    const c = await mount();
    expect(c.textContent).not.toContain('Gói hạt giống Tubu');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 3100));
    });
    expect(c.textContent).toContain('QG-8K2M9P4T');
    open();
    await flush(8);
    expect(c.textContent!.indexOf('Bình nước Tubu')).toBeGreaterThan(c.textContent!.indexOf('Gói hạt giống Tubu'));
  }, 10_000);
  it('túi trống còn trong bộ nhớ đệm, không có quà đổi, hỏi lại quá 3 giây: vẫn không báo chưa có quà', async () => {
    state.giftsGate = new Promise<void>(() => {});
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['event-wheel', 'gifts'], { gifts: [] });
    const r = render(<RewardsMinePage />, qc);
    mounted.push(r);
    await act(async () => {
      await new Promise((done) => setTimeout(done, 3100));
    });
    expect(r.container.textContent).not.toContain('Bạn chưa đổi quà nào');
  }, 10_000);
  it('túi trống còn trong bộ nhớ đệm: hỏi lại khi vào trang, chưa có trả lời thì không báo chưa có quà', async () => {
    let open = () => {};
    state.giftsGate = new Promise<void>((r) => (open = r));
    state.gifts = [GIFT];
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
    qc.setQueryData(['event-wheel', 'gifts'], { gifts: [] });
    const r = render(<RewardsMinePage />, qc);
    mounted.push(r);
    await flush(8);
    expect(r.container.textContent).not.toContain('Bạn chưa đổi quà nào');
    open();
    await flush(8);
    expect(r.container.textContent).toContain('Bình nước Tubu');
  });
  it('không tải được Túi quà và không có quà đổi: không được báo chưa có quà, thử lại thì thấy quà', async () => {
    state.failGifts = true;
    const c = await mount();
    expect(c.textContent).not.toContain('Bạn chưa đổi quà nào');
    state.failGifts = false;
    state.gifts = [GIFT];
    click(byText(c, 'button', 'Thử lại'));
    await flush(8);
    expect(c.textContent).toContain('Bình nước Tubu');
  });
});

describe('/kho-qua/cua-toi — Quà của tôi', () => {
  it('READY: mã QG- cỡ lớn + QR, nơi nhận kèm địa chỉ và giờ, hạn nhận theo giờ VN', async () => {
    state.mine = [makeGiftRedemption()];
    const c = await mount();
    const row = entry(c, 'Gói hạt giống Tubu');
    expect(row.querySelector('p')?.textContent).toBe('QG-8K2M9P4T');
    expect(row.querySelector('[data-testid="qr"]')?.textContent).toBe('QG-8K2M9P4T');
    expect(row.textContent).toContain('Tự động thêm (0đ) vào đơn mua hàng kế tiếp của bạn, hoặc đọc mã này khi ghé kho Tubu');
    expect(row.textContent).toContain('Nhận tại Kho Tubu TP.HCM');
    expect(row.textContent).toContain('99 Nguyễn Văn Linh, Phường Tân Phong, TP.HCM');
    expect(row.textContent).toContain('T2 08:00–17:00');
    expect(row.textContent).toContain('Hạn nhận 17/12/2026');
  });

  it('READY: nhãn "Chờ nhận" và QR căn giữa; lượt đã nhận hoặc đã huỷ không có nhãn', async () => {
    state.mine = [makeGiftRedemption()];
    const c = await mount();
    const row = entry(c, 'Gói hạt giống Tubu');
    expect(row.textContent).toContain('Chờ nhận');
    const center = row.querySelector<HTMLElement>('[data-testid="qr-center"]')!;
    expect(center.className).toContain('justify-center');
    expect(center.querySelector('[data-testid="qr"]')).not.toBeNull();
    mounted.forEach((m) => m.unmount());
    mounted = [];
    state.mine = [makeGiftRedemption({ id: 'f', giftName: 'Túi vải Tubu', status: 'FULFILLED', claimPoint: null, fulfilledAt: '2026-10-25T17:30:00.000Z' })];
    expect((await mount()).textContent).not.toContain('Chờ nhận');
  });

  it('CANCELLED: lý do và số điểm đã hoàn (kể cả 0), không lộ mã', async () => {
    state.mine = [
      makeGiftRedemption({ id: 'a', status: 'CANCELLED', code: 'QG-AAAAAAAA', claimPoint: null, cancelReason: 'Quá hạn nhận', refundedPoints: 25_000 }),
      makeGiftRedemption({ id: 'b', giftName: 'Túi vải Tubu', status: 'CANCELLED', code: 'QG-BBBBBBBB', claimPoint: null, cancelReason: 'Gian lận', refundedPoints: 0 }),
    ];
    const c = await mount();
    expect(c.textContent).toContain('Đã huỷ: Quá hạn nhận');
    expect(c.textContent).toContain('Đã hoàn 25.000 điểm');
    expect(c.textContent).toContain('Đã hoàn 0 điểm');
    expect(c.textContent).not.toContain('QG-AAAAAAAA');
  });

  it('CANCELLED không có lý do → "không rõ lý do"', async () => {
    state.mine = [makeGiftRedemption({ status: 'CANCELLED', claimPoint: null, cancelReason: null, refundedPoints: null })];
    const c = await mount();
    expect(c.textContent).toContain('Đã huỷ: không rõ lý do');
    expect(c.textContent).toContain('Đã hoàn 0 điểm');
  });

  it('FULFILLED: ngày nhận theo giờ VN', async () => {
    state.mine = [makeGiftRedemption({ status: 'FULFILLED', claimPoint: null, fulfilledAt: '2026-10-25T17:30:00.000Z' })];
    const c = await mount();
    expect(c.textContent).toContain('Đã nhận ngày 26/10/2026');
  });

  it('sắp xếp: quà sẵn sàng nhận lên trước, rồi mới nhất trước', async () => {
    state.mine = [
      makeGiftRedemption({ id: 'old', giftName: 'Quà cũ', status: 'FULFILLED', claimPoint: null, fulfilledAt: '2026-10-18T03:00:00.000Z', createdAt: '2026-10-10T03:00:00.000Z' }),
      makeGiftRedemption({ id: 'new', giftName: 'Quà mới', status: 'FULFILLED', claimPoint: null, fulfilledAt: '2026-10-19T03:00:00.000Z', createdAt: '2026-10-18T03:00:00.000Z' }),
      makeGiftRedemption({ id: 'ready', giftName: 'Quà sẵn sàng', createdAt: '2026-10-01T03:00:00.000Z' }),
    ];
    const c = await mount();
    const names = Array.from(c.querySelectorAll('[data-redemption]')).map((e) => ['Quà sẵn sàng', 'Quà mới', 'Quà cũ'].find((n) => e.textContent?.includes(n)));
    expect(names).toEqual(['Quà sẵn sàng', 'Quà mới', 'Quà cũ']);
  });

  describe('lượt mã giảm giá', () => {
    const voucher = (extra: Record<string, unknown> = {}) =>
      makeGiftRedemption({ giftKind: 'VOUCHER', giftName: 'Miễn phí vận chuyển', status: 'FULFILLED', code: null, couponCode: 'FREESHIP-ABC', claimPoint: null, ...extra });

    it('mã còn hạn: phiếu mã như ở Ưu đãi, nút "Dùng ngay" gọi dùng mã', async () => {
      state.mine = [voucher({ couponEndAt: '2099-12-31T10:00:00.000Z', couponUsed: false })];
      const c = await mount();
      const row = entry(c, 'Miễn phí vận chuyển');
      expect(row.querySelector('[data-testid="voucher-code"]')?.textContent).toBe('FREESHIP-ABC');
      expect(row.querySelector('[data-testid="voucher-expiry"]')?.textContent).toContain('31/12');
      const btn = row.querySelector<HTMLButtonElement>('button')!;
      expect(btn.textContent).toContain('Dùng ngay');
      click(btn);
      expect(state.use).toHaveBeenCalledWith('FREESHIP-ABC');
    });

    it.each([
      ['đã dùng', { couponEndAt: '2099-12-31T10:00:00.000Z', couponUsed: true }, 'Đã dùng'],
      ['hết hạn', { couponEndAt: '2020-01-01T10:00:00.000Z', couponUsed: false }, 'Đã hết hạn'],
      ['đã bị dọn khỏi hệ thống', { couponCode: null }, 'Đã hết hạn'],
    ])('mã %s: đóng dấu trên phiếu, không có nút', async (_name, extra, stamp) => {
      state.mine = [voucher(extra)];
      const row = entry(await mount(), 'Miễn phí vận chuyển');
      expect(row.querySelector('[data-testid="voucher-stamp"]')?.textContent).toBe(stamp);
      expect(row.querySelector('button')).toBeNull();
    });

    it('câu báo của mã nào hiện dưới mã đó', async () => {
      state.mine = [voucher({ couponEndAt: '2099-12-31T10:00:00.000Z', couponUsed: false })];
      state.notice = { code: 'FREESHIP-ABC', text: 'Giỏ hàng đang trống', error: true };
      const row = entry(await mount(), 'Miễn phí vận chuyển');
      expect(row.querySelector('[role="alert"]')?.textContent).toBe('Giỏ hàng đang trống');
    });
  });

  it('rỗng → thông báo và lối về tab Đổi quà', async () => {
    const c = await mount();
    expect(c.textContent).toContain('Bạn chưa đổi quà nào');
    click(byText(c, 'button', 'Đổi quà')!);
    expect(state.push).toHaveBeenCalledWith('/uu-dai?tab=rewards');
    expect(c.querySelector('svg[aria-hidden]')).not.toBeNull();
  });

  it('rỗng, vừa từ tab Đổi quà sang: nút "Đổi quà" lùi về tab đó, không chồng thêm một mục lịch sử', async () => {
    // Ghi bằng hàm gốc của trình duyệt: `nav-depth` vá `history.replaceState` để tự đóng dấu độ sâu.
    const ghi = (s: unknown) => Object.getPrototypeOf(window.history).replaceState.call(window.history, s, '');
    ghi({ tubuDepth: 1, tubuPrev: '/uu-dai?tab=rewards' });
    const c = await mount();
    click(byText(c, 'button', 'Đổi quà')!);
    expect(state.back).toHaveBeenCalledTimes(1);
    expect(state.push).not.toHaveBeenCalled();
    ghi(null);
  });

  it('mở từ "Xem ví mã" (?new=): mã vừa đổi lên đầu và có nhãn "Mới"', async () => {
    state.search = 'new=REWARD-NEW';
    state.mine = [
      makeGiftRedemption({ id: 'r1', giftKind: 'VOUCHER', status: 'FULFILLED', code: null, couponCode: 'REWARD-OLD', giftName: 'Mã cũ', createdAt: '2026-10-20T00:00:00.000Z' }),
      makeGiftRedemption({ id: 'r2', giftKind: 'VOUCHER', status: 'FULFILLED', code: null, couponCode: 'REWARD-NEW', giftName: 'Mã mới đổi', createdAt: '2026-10-10T00:00:00.000Z' }),
    ];
    const c = await mount();
    const names = Array.from(c.querySelectorAll('[data-redemption]')).map((e) => e.textContent ?? '');
    expect(names[0]).toContain('Mã mới đổi');
    expect(names[0]).toContain('Mới');
    expect(names[1]).not.toContain('Mới');
  });

  it('lỗi tải → ErrorState + Thử lại gọi lại API', async () => {
    state.failOnce = true;
    state.mine = [makeGiftRedemption()];
    const c = await mount();
    expect(c.textContent).toContain('mất mạng');
    click(byText(c, 'button', 'Thử lại'));
    await flush(5);
    expect(c.textContent).toContain('QG-8K2M9P4T');
    // Màn lỗi cả trang còn đọc hotline từ cấu hình công khai: không tính request đó.
    expect(state.calls.filter((p) => p === '/me/loyalty/rewards/mine')).toHaveLength(2);
  });

  it('đã có danh sách rồi tải lại nền lỗi: giữ danh sách đang xem, không thay bằng màn lỗi', async () => {
    state.mine = [makeGiftRedemption()];
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const r = render(<RewardsMinePage />, qc);
    mounted.push(r);
    await flush(8);
    expect(r.container.textContent).toContain('QG-8K2M9P4T');
    state.failMine = true;
    await act(async () => {
      await qc.invalidateQueries({ queryKey: ['loyalty-rewards', 'mine'] });
    });
    await flush(4);
    expect(state.calls.filter((p) => p === '/me/loyalty/rewards/mine').length).toBeGreaterThanOrEqual(2);
    expect(r.container.textContent).toContain('QG-8K2M9P4T');
    expect(r.container.textContent).not.toContain('Thử lại');
  });

  it('đang khôi phục phiên → không gọi API; khách → đăng nhập quay lại /kho-qua/cua-toi', async () => {
    state.phase = 'loading';
    await mount();
    expect(state.calls).toHaveLength(0);
    mounted.forEach((m) => m.unmount());
    mounted = [];
    state.phase = 'guest';
    const c = await mount();
    expect(c.querySelector('a[href*="/dang-nhap"]')?.getAttribute('href')).toContain(encodeURIComponent('/kho-qua/cua-toi'));
    expect(state.calls).toHaveLength(0);
  });

  it('một h1, không gắn đường dẫn Tài khoản, điều khiển đủ tên, vùng chạm đủ lớn', async () => {
    state.mine = [makeGiftRedemption()];
    const c = await mount();
    expect(headingProblems(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
    expect(c.querySelector('h1')?.textContent).toBe('Quà của tôi');
    expect(c.querySelector('nav[aria-label="Đường dẫn"]')).toBeNull();
    expect(c.querySelector('header a[aria-label="Đổi quà"]')?.getAttribute('href')).toBe('/uu-dai?tab=rewards');
    // Nút lùi nổi ở điện thoại (mở thẳng bằng link) về cùng đích với link đầu trang.
    expect(c.querySelector('h1')?.closest('header')?.getAttribute('data-back-href')).toBe('/uu-dai?tab=rewards');
    expect(c.querySelector('[data-testid="ecosystem-nav-pills"]')).toBeNull();
    expect(c.querySelector('a[href="/kho-qua/cua-toi"]')).toBeNull();
  });
});

describe('/kho-qua/cua-toi — giao diện điện thoại như Mini App', () => {
  it('thẻ viền mảnh không bóng như Card outline', async () => {
    state.mine = [makeGiftRedemption()];
    const c = await mount();
    expect(c.querySelector('[data-redemption]')!.className).toContain('max-md:shadow-none');
  });
});

