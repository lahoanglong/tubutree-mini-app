// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// Cùng ý nghĩa brand-view.tsx của Mini App: theo dõi/bỏ theo dõi (cần đăng nhập), chia sẻ, dải chia sẻ kiếm tiền cho CTV đủ điều kiện,
// khối đại lý theo trạng thái hồ sơ.

const mocks = vi.hoisted(() => ({
  phase: 'authenticated' as 'authenticated' | 'guest' | 'loading' | 'unavailable',
  push: vi.fn(),
  retrySession: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
  share: vi.fn(),
  offer: null as null | { amount: number; minOrder: number },
  follow: { following: false, followerCount: 12 } as { following: boolean; followerCount: number },
  ste: { eligible: false } as unknown,
  steError: false,
  dealer: { isDealer: false } as unknown,
  dealerReady: true,
}));
vi.mock('@/components/affiliate/share-poster', () => ({
  SharePoster: (p: { input: unknown }) => <div data-testid="poster">{JSON.stringify(p.input)}</div>,
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ retrySession: mocks.retrySession }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post, delete: mocks.del } }));
vi.mock('@/lib/platform-bridge', () => ({ platformBridge: { share: mocks.share } }));
vi.mock('@/lib/use-welcome-offer', () => ({ useWelcomeOffer: () => mocks.offer }));
vi.mock('@/lib/route-map', () => ({ isWebRouteReady: (p: string) => (p === '/dai-ly' ? mocks.dealerReady : true) }));

import { BrandActions, BrandDealerBlock, BrandPromoCode } from './brand-actions';

let mounted: Rendered[] = [];
const mount = async (ui: Parameters<typeof render>[0]) => {
  const r = render(ui);
  mounted.push(r);
  await flush(5);
  return r.container;
};
// Thân trang đặt các phần ở nhiều chỗ; ở đây xếp liền nhau và in số người theo dõi để kiểm tra trạng thái dùng chung.
const withParts = (followerCount: number) => (
  <BrandActions slug="sachi" name="Sachi" followerCount={followerCount}>
    {(p) => (
      <>
        {p.buttons}
        {p.note}
        {p.banner}
        <span data-testid="followers">{p.followerCount} người theo dõi</span>
      </>
    )}
  </BrandActions>
);
const actions = () => withParts(12);
const btn = (root: ParentNode, name: string | RegExp) =>
  Array.from(root.querySelectorAll('button')).find((b) => {
    const t = (b.getAttribute('aria-label') ?? b.textContent ?? '').trim();
    return typeof name === 'string' ? t === name : name.test(t);
  });

beforeEach(() => {
  mocks.phase = 'authenticated';
  mocks.offer = null;
  mocks.follow = { following: false, followerCount: 12 };
  mocks.ste = { eligible: false };
  mocks.steError = false;
  mocks.dealer = { isDealer: false };
  mocks.dealerReady = true;
  mocks.push.mockReset();
  mocks.retrySession.mockReset();
  mocks.share.mockReset().mockResolvedValue('shared');
  mocks.get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/brand/sachi/follow-state') return mocks.follow;
    if (path === '/brand/sachi/share-to-earn') {
      if (mocks.steError) throw new Error('403');
      return mocks.ste;
    }
    if (path === '/dealer/me') return mocks.dealer;
    throw new Error(`chưa mock ${path}`);
  });
  mocks.post.mockReset().mockResolvedValue({ following: true, followerCount: 13 });
  mocks.del.mockReset().mockResolvedValue({ following: false, followerCount: 12 });
  window.history.replaceState(null, '', '/brand/sachi');
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  document.body.innerHTML = '';
});

describe('/brand/[slug] — theo dõi thương hiệu', () => {
  it('trao số người theo dõi cho thân trang; khách đăng nhập thì lấy số mới nhất từ API', async () => {
    const c = await mount(actions());
    expect(c.querySelector('[data-testid="followers"]')!.textContent).toBe('12 người theo dõi');
    mounted.pop()!.unmount();
    mocks.follow = { following: false, followerCount: 20 };
    const c2 = await mount(actions());
    expect(c2.querySelector('[data-testid="followers"]')!.textContent).toBe('20 người theo dõi');
  });

  it('nút Theo dõi và Chia sẻ là nút của đầu shop, không phải thanh dính đáy', async () => {
    const c = await mount(actions());
    expect(c.querySelector('[data-sticky-bar]')).toBeNull();
    expect(btn(c, 'Theo dõi')).toBeDefined();
    expect(btn(c, 'Chia sẻ')?.getAttribute('aria-label')).toBe('Chia sẻ');
  });

  it('Theo dõi gửi POST /brand/:slug/follow, báo đã theo dõi và cập nhật số người ngay', async () => {
    const c = await mount(actions());
    click(btn(c, 'Theo dõi')!);
    await flush(5);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledWith('/brand/sachi/follow');
    expect(c.querySelector('[role="status"]')?.textContent).toBe('Đã theo dõi thương hiệu');
    expect(btn(c, 'Đang theo dõi')).toBeDefined();
    expect(c.textContent).toContain('13 người theo dõi');
  });

  it('đang theo dõi thì bấm lại gửi DELETE /brand/:slug/follow', async () => {
    mocks.follow = { following: true, followerCount: 12 };
    const c = await mount(actions());
    expect(btn(c, 'Đang theo dõi')!.getAttribute('aria-pressed')).toBe('true');
    // Điện thoại chỉ còn dấu tích: chữ rộng ~175px đứng cạnh tên làm tên thương hiệu vỡ giữa chữ.
    expect(btn(c, 'Đang theo dõi')!.querySelector('.sr-only')?.className).toContain('md:not-sr-only');
    // `.zaui-btn` có min-width 120px: không gỡ thì nút dấu tích vẫn rộng như cũ.
    expect(btn(c, 'Đang theo dõi')!.className).toContain('!min-w-11');
    // Ô biểu tượng của `.zaui-btn` luôn chừa 8px bên phải, nên chữ ẩn đi thì dấu tích lệch trái: dấu phải nằm chung hộp căn giữa với chữ.
    expect(btn(c, 'Đang theo dõi')!.querySelector('.zaui-btn-icon')).toBeNull();
    const box = btn(c, 'Đang theo dõi')!.querySelector('.sr-only')!.parentElement!;
    expect(box.className.split(/\s+/)).toContain('justify-center');
    expect(box.querySelector('svg')).not.toBeNull();
    click(btn(c, 'Đang theo dõi')!);
    await flush(5);
    expect(mocks.del).toHaveBeenCalledWith('/brand/sachi/follow');
    expect(mocks.post).not.toHaveBeenCalled();
    expect(c.querySelector('[role="status"]')?.textContent).toBe('Đã bỏ theo dõi');
  });

  it('theo dõi lỗi: báo cần đăng nhập, nút giữ nguyên', async () => {
    mocks.post.mockRejectedValue(new Error('401'));
    const c = await mount(actions());
    click(btn(c, 'Theo dõi')!);
    await flush(5);
    expect(c.querySelector('[role="alert"]')?.textContent).toBe('Cần đăng nhập để theo dõi thương hiệu.');
    expect(btn(c, 'Theo dõi')).toBeDefined();
  });

  it('khách chưa đăng nhập: Theo dõi sang đăng nhập rồi quay lại trang nhãn, không gọi API theo dõi/kiếm tiền (tránh 401)', async () => {
    mocks.phase = 'guest';
    window.history.replaceState(null, '', '/brand/sachi?utm=zalo');
    const c = await mount(actions());
    click(btn(c, 'Theo dõi')!);
    expect(mocks.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fbrand%2Fsachi%3Futm%3Dzalo');
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(c.textContent).toContain('12 người theo dõi');
  });

  it('phiên chập chờn: Theo dõi thử khôi phục phiên, không đưa khách đi đăng nhập lại', async () => {
    mocks.phase = 'unavailable';
    const c = await mount(actions());
    click(btn(c, 'Theo dõi')!);
    expect(mocks.retrySession).toHaveBeenCalledTimes(1);
    expect(mocks.push).not.toHaveBeenCalled();
  });
});

describe('/brand/[slug] — chia sẻ', () => {
  it('Chia sẻ mở sheet có link nhãn (không mã giới thiệu), ảnh poster QR, nút chia sẻ và sao chép; không có bài mẫu', async () => {
    const c = await mount(actions());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    click(btn(c, 'Chia sẻ')!);
    const dlg = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dlg.querySelector('h2')?.textContent).toBe('Chia sẻ thương hiệu');
    expect(dlg.textContent).toContain(`${window.location.origin}/brand/sachi`);
    expect(dlg.textContent).not.toContain('ref=');
    expect(JSON.parse(dlg.querySelector('[data-testid="poster"]')!.textContent ?? '')).toEqual({ kind: 'store', title: 'Sachi', path: '/brand/sachi', referralCode: null });
    expect(dlg.textContent).not.toContain('Lời đăng gợi ý');
    expect(unnamedControls(dlg)).toEqual([]);
    expect(smallTouchTargets(dlg)).toEqual([]);
  });

  it('nút chia sẻ trong sheet gọi cầu nối với đường dẫn nhãn', async () => {
    const c = await mount(actions());
    click(btn(c, 'Chia sẻ')!);
    click(btn(document.body, 'Chia sẻ qua thiết bị')!);
    await flush(2);
    expect(mocks.share).toHaveBeenCalledWith({ title: 'Sachi trên Tubu Tree', text: 'Tubu Tree tặng khách mới mã giảm giá cho đơn đầu', path: '/brand/sachi' });
  });

  it('có mã chào mừng thật: lời chia sẻ nhãn mở bằng đúng ưu đãi đó', async () => {
    mocks.offer = { amount: 30000, minOrder: 199000 };
    const c = await mount(actions());
    click(btn(c, 'Chia sẻ')!);
    click(btn(document.body, 'Chia sẻ qua thiết bị')!);
    await flush(2);
    expect(mocks.share).toHaveBeenCalledWith({ title: 'Sachi trên Tubu Tree', text: 'Tubu Tree tặng khách mới mã 30.000đ cho đơn đầu từ 199k', path: '/brand/sachi' });
  });

  it('Sao chép link chép link tuyệt đối và báo đã sao chép; chép lỗi thì nói chép tay', async () => {
    const c = await mount(actions());
    click(btn(c, 'Chia sẻ')!);
    click(btn(document.body, 'Sao chép link')!);
    await flush(3);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/brand/sachi`);
    expect(document.querySelector('[role="dialog"] [role="status"]')?.textContent).toBe('Đã sao chép');
    (navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('x'));
    click(btn(document.body, 'Sao chép link')!);
    await flush(3);
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain('Không sao chép được');
  });

  it('nút Đóng đóng sheet', async () => {
    const c = await mount(actions());
    click(btn(c, 'Chia sẻ')!);
    click(btn(document.body, 'Đóng')!);
    await flush(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe('/brand/[slug] — dải chia sẻ kiếm tiền', () => {
  const eligible = { eligible: true, maxAffiliateRate: 15, referralCode: 'AFF1', brandSlug: 'sachi' };

  it('không đủ điều kiện hoặc API lỗi: không có dải', async () => {
    const c = await mount(actions());
    expect(c.textContent).not.toContain('hoa hồng');
    mounted.pop()!.unmount();
    mocks.steError = true;
    const c2 = await mount(actions());
    expect(c2.textContent).not.toContain('Bấm để lấy link');
  });

  it('CTV đủ điều kiện: dải nêu hoa hồng tối đa, bấm mở sheet với link và bài mẫu mang mã giới thiệu', async () => {
    mocks.ste = eligible;
    const c = await mount(actions());
    const strip = btn(c, /nhận tới 15% hoa hồng/)!;
    expect(strip.textContent).toContain('Bấm để lấy link + lời đăng gắn mã giới thiệu của bạn.');
    click(strip);
    const dlg = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const link = `${window.location.origin}/brand/sachi?ref=AFF1`;
    expect(dlg.textContent).toContain(link);
    expect(dlg.textContent).toContain('Lời đăng gợi ý (chạm để sao chép)');
    // Link chỉ in một lần (dòng dưới ảnh QR), không lặp trong từng bài mẫu; chép thì vẫn kèm.
    expect(dlg.textContent!.split(link)).toHaveLength(2);
    expect(dlg.textContent).toContain('Mình tin dùng Sachi \u{1F33F} Ghé xem & ưu đãi nha');
    expect(dlg.textContent).toContain('Sachi — hàng chính hãng, sống xanh \u{1F49A}');
    click(btn(dlg, /^Mình tin dùng Sachi/)!);
    await flush(3);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`Mình tin dùng Sachi \u{1F33F} Ghé xem & ưu đãi nha ${link}`);
  });

  it('chia sẻ của CTV đi cùng đường dẫn có ?ref=, kèm bài mẫu đầu', async () => {
    mocks.ste = eligible;
    const c = await mount(actions());
    click(btn(c, 'Chia sẻ')!);
    click(btn(document.body, 'Chia sẻ qua thiết bị')!);
    await flush(2);
    expect(mocks.share).toHaveBeenCalledWith({
      title: 'Sachi trên Tubu Tree',
      text: 'Tubu Tree tặng khách mới mã giảm giá cho đơn đầu. Mình tin dùng Sachi \u{1F33F} Ghé xem & ưu đãi nha',
      path: '/brand/sachi?ref=AFF1',
    });
  });

  it('poster của CTV mang mã giới thiệu của họ', async () => {
    mocks.ste = eligible;
    const c = await mount(actions());
    click(btn(c, 'Chia sẻ')!);
    const poster = document.querySelector('[data-testid="poster"]')!;
    expect(JSON.parse(poster.textContent ?? '')).toEqual({ kind: 'store', title: 'Sachi', path: '/brand/sachi', referralCode: 'AFF1' });
  });

  it('nhãn chưa có tỉ lệ hoa hồng: dải vẫn chia sẻ được, không in "nhận tới % hoa hồng"', async () => {
    mocks.ste = { ...eligible, maxAffiliateRate: 0 };
    const c = await mount(actions());
    const strip = btn(c, /^Chia sẻ thương hiệu này/)!;
    expect(strip.textContent).not.toContain('%');
    click(strip);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });
});

describe('/brand/[slug] — chương trình đại lý', () => {
  const REWARDS = [{ id: 'd1', type: 'TOUR', title: 'Thưởng quý', description: 'Đạt chỉ tiêu', threshold: 50_000_000, period: 'QUARTER' }];
  const block = () => <BrandDealerBlock rewards={REWARDS} />;

  it('khách chưa đăng nhập vẫn thấy chương trình và nút "Đăng ký đại lý" như Mini App, không gọi /dealer/me', async () => {
    mocks.phase = 'guest';
    const c = await mount(block());
    expect(c.querySelector('h2')?.textContent).toBe('Chương trình đại lý');
    expect(c.textContent).toContain('Thưởng quý');
    expect(c.querySelector('a[href="/dai-ly"]')?.textContent).toBe('Đăng ký đại lý');
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('khách lẻ đã đăng nhập (chưa có hồ sơ): thấy chương trình, nút "Đăng ký đại lý" dẫn /dai-ly', async () => {
    const c = await mount(block());
    expect(c.textContent).toContain('Thưởng quý');
    expect(c.querySelector('a[href="/dai-ly"]')?.textContent).toBe('Đăng ký đại lý');
  });

  it('khách lẻ đã đăng nhập: gọi /dealer/me để chọn chữ nút, chưa có hồ sơ thì "Đăng ký đại lý"', async () => {
    const c = await mount(block());
    expect(mocks.get).toHaveBeenCalledWith('/dealer/me');
    expect(c.querySelector('a[href="/dai-ly"]')?.textContent).toBe('Đăng ký đại lý');
  });

  it('/dealer/me lỗi hoặc hồ sơ bị từ chối: vẫn thấy chương trình, nút "Đăng ký đại lý" như Mini App', async () => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/dealer/me') throw new Error('500');
      throw new Error(`chưa mock ${path}`);
    });
    const c = await mount(block());
    expect(mocks.get).toHaveBeenCalledWith('/dealer/me');
    expect(c.textContent).toContain('Thưởng quý');
    expect(c.querySelector('a[href="/dai-ly"]')?.textContent).toBe('Đăng ký đại lý');
    mounted.pop()!.unmount();
    mocks.get.mockClear();
    mocks.get.mockImplementation(async () => ({ isDealer: false, status: 'REJECTED' }));
    const c2 = await mount(block());
    expect(mocks.get).toHaveBeenCalledWith('/dealer/me');
    expect(c2.textContent).toContain('Thưởng quý');
    expect(c2.querySelector('a[href="/dai-ly"]')?.textContent).toBe('Đăng ký đại lý');
  });

  it('đại lý đã duyệt: thấy thưởng, nút "Vào kênh đại lý" dẫn /dai-ly', async () => {
    mocks.dealer = { isDealer: true, status: 'APPROVED' };
    const c = await mount(block());
    expect(c.querySelector('h2')?.textContent).toBe('Chương trình đại lý');
    expect(c.textContent).toContain('Thưởng quý');
    expect(c.textContent).toContain('Đạt doanh số 50.000.000đ / quý');
    expect(c.querySelector('a[href="/dai-ly"]')?.textContent).toBe('Vào kênh đại lý');
  });

  it('hồ sơ đang chờ duyệt: nút "Xem hồ sơ đại lý"', async () => {
    mocks.dealer = { isDealer: false, status: 'PENDING' };
    const c = await mount(block());
    expect(c.querySelector('a[href="/dai-ly"]')?.textContent).toBe('Xem hồ sơ đại lý');
  });

  it('route /dai-ly chưa làm xong: ẩn nút nhưng vẫn thấy chương trình', async () => {
    mocks.dealerReady = false;
    mocks.dealer = { isDealer: true, status: 'APPROVED' };
    const c = await mount(block());
    expect(c.textContent).toContain('Thưởng quý');
    expect(c.querySelector('a[href="/dai-ly"]')).toBeNull();
  });

  it('nhãn không có chương trình đại lý: không dựng gì và không gọi API', async () => {
    const c = await mount(<BrandDealerBlock rewards={[]} />);
    expect(c.textContent).toBe('');
    expect(mocks.get).not.toHaveBeenCalled();
  });
});

describe('/brand/[slug] — mã giảm giá của khuyến mãi', () => {
  it('chạm nút chép mã vào clipboard rồi báo dán ở bước thanh toán', async () => {
    const c = await mount(<BrandPromoCode code="XANH10" />);
    click(btn(c, 'Sao chép mã XANH10')!);
    await flush(3);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('XANH10');
    expect(c.querySelector('[role="status"]')?.textContent).toBe('Đã chép mã XANH10 — dán ở bước thanh toán');
  });

  it('chép không được thì hiện mã để khách tự nhập', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    const c = await mount(<BrandPromoCode code="XANH10" />);
    click(btn(c, 'Sao chép mã XANH10')!);
    await flush(3);
    expect(c.querySelector('[role="status"]')?.textContent).toBe('Mã giảm giá: XANH10');
  });

  it('không có mã thì không vẽ gì', async () => {
    const c = await mount(<BrandPromoCode code={null} />);
    expect(c.querySelector('button')).toBeNull();
  });
});

describe('/brand/[slug] — Theo dõi khoá chạm đúp (W79B, Mini ↔ web)', () => {
  const pending = <T,>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };

  it('hai cú chạm cùng một khung hình (dữ liệu chưa kịp vẽ lại) chỉ gửi một lệnh; nút aria-busy, không disabled', async () => {
    const call = pending<{ following: boolean; followerCount: number }>();
    mocks.post.mockReturnValue(call.promise);
    const c = await mount(actions());
    const follow = btn(c, 'Theo dõi')!;
    await act(async () => {
      follow.click();
      follow.click();
    });
    await flush(1);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.del).not.toHaveBeenCalled();
    expect(btn(c, 'Theo dõi')!.getAttribute('aria-busy')).toBe('true');
    expect(btn(c, 'Theo dõi')!.hasAttribute('disabled')).toBe(false);
    await act(async () => call.resolve({ following: true, followerCount: 13 }));
    await flush(3);
    expect(btn(c, 'Đang theo dõi')!.hasAttribute('aria-busy')).toBe(false);
  });

  it('lệnh lỗi nhả khoá: chạm lại gửi được lần hai, lỗi cũ xoá khi gửi lại', async () => {
    mocks.post.mockRejectedValueOnce(new Error('401')).mockResolvedValue({ following: true, followerCount: 13 });
    const c = await mount(actions());
    click(btn(c, 'Theo dõi')!);
    await flush(5);
    expect(c.querySelector('[role="alert"]')?.textContent).toBe('Cần đăng nhập để theo dõi thương hiệu.');
    click(btn(c, 'Theo dõi')!);
    expect(c.querySelector('[role="alert"]')).toBeNull();
    await flush(5);
    expect(mocks.post).toHaveBeenCalledTimes(2);
    expect(c.querySelector('[role="status"]')?.textContent).toBe('Đã theo dõi thương hiệu');
  });
});
