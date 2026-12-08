// @vitest-environment jsdom
import { act } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

const mock = vi.hoisted(() => {
  class FakeApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  }
  return {
    ApiError: FakeApiError,
    calls: [] as { path: string; body: { productIds: string[] } }[],
    impl: null as null | ((ids: string[]) => Promise<unknown>),
    auth: null as null | { status: string; user: { id: string } | null },
  };
});
vi.mock('@/lib/client-api', () => ({
  ApiError: mock.ApiError,
  apiFetch: (path: string, opts: { body: { productIds: string[] } }) => {
    mock.calls.push({ path, body: opts.body });
    return mock.impl!(opts.body.productIds);
  },
}));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => mock.auth }));

import { MEMBER_PRICE_LABEL_TEXT, MEMBER_PRICES_MAX, MEMBER_PRICES_STALE_EVENT, invalidateMemberPrices, loadMemberPricesStore, memberConditionText, resetMemberPrices, useMemberPrice, useMemberPrices } from './member-prices';

// Kho nạp lười (chỉ khi có người đăng nhập dùng hook): nạp sẵn để các ca đo hành vi của kho, không đo thời gian nạp.
beforeAll(async () => {
  await loadMemberPricesStore();
});

const voucher = { code: 'GIAM10', title: null, endAt: '2099-12-31T00:00:00.000Z', discount: 10000, perOrder: false };
const item = (productId: string, over: Record<string, unknown> = {}) => ({ productId, variationId: `v-${productId}`, price: 90000, retailPrice: 100000, voucher, ...over });
const ok = (items: ReturnType<typeof item>[], label = 'AFTER_VOUCHER', autoApply = true) => ({ eligible: true, label, autoApply, items });

function Probe({ id }: { id: string }) {
  const m = useMemberPrice(id);
  return <span data-testid={id}>{m ? `${m.price}/${m.retailPrice}/${m.label}/${m.variationId}` : 'none'}</span>;
}
const text = (r: Rendered, id: string) => r.container.querySelector(`[data-testid="${id}"]`)!.textContent;
const wait = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

let mounted: Rendered[] = [];
const mount = (ui: React.ReactElement) => {
  const r = render(ui);
  mounted.push(r);
  return r;
};

beforeEach(() => {
  resetMemberPrices();
  mock.calls = [];
  mock.auth = { status: 'authenticated', user: { id: 'u1' } };
  mock.impl = async (ids) => ok(ids.map((id) => item(id)));
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.restoreAllMocks();
});

describe('useMemberPrice: chưa đăng nhập', () => {
  it.each([
    ['không có AuthProvider', null],
    ['chưa xác thực', { status: 'idle', user: null }],
    ['đang tải phiên', { status: 'loading', user: null }],
    ['đang tải phiên nhưng còn user cũ trong bộ nhớ', { status: 'loading', user: { id: 'u1' } }],
    ['chưa xác thực nhưng còn user cũ', { status: 'idle', user: { id: 'u1' } }],
    ['có trạng thái nhưng không có user', { status: 'authenticated', user: null }],
  ])('%s: không gọi API, không có giá', async (_n, auth) => {
    mock.auth = auth;
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(mock.calls).toHaveLength(0);
    expect(text(r, 'p1')).toBe('none');
  });
});

describe('useMemberPrice: đã đăng nhập', () => {
  it('nhiều thẻ cùng trang: MỘT lượt gọi gộp, mỗi id một lần, đúng đường dẫn', async () => {
    const r = mount(
      <>
        <Probe id="p1" />
        <Probe id="p2" />
        <Probe id="p1" />
      </>,
    );
    await wait();
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]!.path).toBe('/me/member-prices');
    expect([...mock.calls[0]!.body.productIds].sort()).toEqual(['p1', 'p2']);
    expect(text(r, 'p1')).toBe('90000/100000/AFTER_VOUCHER/v-p1');
  });

  it('con số của máy chủ giữ nguyên (không cộng trừ), kèm nhãn cấu hình MEMBER', async () => {
    mock.impl = async () => ok([item('p1', { price: 77777, retailPrice: 99999 })], 'MEMBER');
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(text(r, 'p1')).toBe('77777/99999/MEMBER/v-p1');
    expect(MEMBER_PRICE_LABEL_TEXT).toEqual({ AFTER_VOUCHER: 'Giá sau voucher', MEMBER: 'Giá thành viên' });
  });

  it('nhãn lạ của máy chủ rơi về mặc định AFTER_VOUCHER', async () => {
    mock.impl = async (ids) => ok(ids.map((id) => item(id)), 'KHAC');
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(text(r, 'p1')).toContain('AFTER_VOUCHER');
  });

  it('sản phẩm máy chủ không trả: không có giá, và không hỏi lại ngay', async () => {
    mock.impl = async () => ok([item('p1')]);
    const r = mount(
      <>
        <Probe id="p1" />
        <Probe id="p2" />
      </>,
    );
    await wait();
    expect(text(r, 'p2')).toBe('none');
    mount(<Probe id="p2" />);
    await wait();
    expect(mock.calls).toHaveLength(1);
  });

  it.each([
    ['giá bằng giá lẻ', { price: 100000, retailPrice: 100000 }],
    ['giá cao hơn giá lẻ', { price: 120000, retailPrice: 100000 }],
    ['giá 0đ', { price: 0, retailPrice: 100000 }],
    ['giá âm', { price: -5, retailPrice: 100000 }],
  ])('phản hồi bất thường (%s): không hiện giá', async (_n, over) => {
    mock.impl = async () => ok([item('p1', over)]);
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(text(r, 'p1')).toBe('none');
  });

  it(`hơn ${MEMBER_PRICES_MAX} sản phẩm: chia lượt, mỗi lượt không quá ${MEMBER_PRICES_MAX}`, async () => {
    const ids = Array.from({ length: 95 }, (_, i) => `p${i}`);
    mount(
      <>
        {ids.map((id) => (
          <Probe key={id} id={id} />
        ))}
      </>,
    );
    await wait(150);
    expect(mock.calls.map((c) => c.body.productIds.length)).toEqual([40, 40, 15]);
    expect(new Set(mock.calls.flatMap((c) => c.body.productIds)).size).toBe(95);
  });
});

describe('useMemberPrice: cờ tắt / chưa đủ điều kiện / lỗi', () => {
  it('cờ tắt (404): không giá, và sản phẩm khác trong 5 phút KHÔNG gọi lại', async () => {
    mock.impl = async () => {
      throw new mock.ApiError('Not Found', 404);
    };
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(text(r, 'p1')).toBe('none');
    mount(<Probe id="p2" />);
    await wait();
    expect(mock.calls).toHaveLength(1);
  });

  it('chưa đủ điều kiện (khách mới, eligible=false): y như hiện nay, không gọi lại trong 5 phút', async () => {
    mock.impl = async () => ({ eligible: false, items: [] });
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(text(r, 'p1')).toBe('none');
    mount(<Probe id="p2" />);
    await wait();
    expect(mock.calls).toHaveLength(1);
  });

  it('hết 5 phút khách đã thành khách cũ: hỏi lại và thấy giá', async () => {
    mock.impl = async () => ({ eligible: false, items: [] });
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(text(r, 'p1')).toBe('none');
    const real = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(real + 5 * 60_000 + 1000);
    mock.impl = async (ids) => ok(ids.map((id) => item(id)));
    r.unmount();
    mounted = [];
    const r2 = mount(<Probe id="p1" />);
    await wait();
    expect(text(r2, 'p1')).toContain('90000/100000');
  });

  it.each([401, 403])('%i: coi như tắt, không giá', async (status) => {
    mock.impl = async () => {
      throw new mock.ApiError('x', status);
    };
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(text(r, 'p1')).toBe('none');
  });

  it('lỗi mạng / 500: không giá, không vòng lặp, thử lại sau 1 phút (không phải 5 phút)', async () => {
    let fail = true;
    mock.impl = async (ids) => {
      if (fail) throw new Error('mất mạng');
      return ok(ids.map((id) => item(id)));
    };
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(text(r, 'p1')).toBe('none');
    expect(mock.calls).toHaveLength(1);
    r.unmount();
    mounted = [];
    mount(<Probe id="p1" />);
    await wait();
    expect(mock.calls).toHaveLength(1);
    fail = false;
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    const r3 = mount(<Probe id="p1" />);
    await wait();
    expect(mock.calls).toHaveLength(2);
    expect(text(r3, 'p1')).toContain('90000/100000');
  });

  it('500 không tắt các sản phẩm khác (khác với 404)', async () => {
    mock.impl = async () => {
      throw new mock.ApiError('boom', 500);
    };
    mount(<Probe id="p1" />);
    await wait();
    mount(<Probe id="p2" />);
    await wait();
    expect(mock.calls).toHaveLength(2);
  });
});

describe('useMemberPrice: đổi người dùng, đăng xuất, máy chủ', () => {
  it('đăng xuất thì giá biến mất, người khác đăng nhập không thấy giá của người trước', async () => {
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(text(r, 'p1')).toContain('90000');
    mock.auth = null;
    r.unmount();
    mounted = [];
    const out = mount(<Probe id="p1" />);
    await wait();
    expect(text(out, 'p1')).toBe('none');
    mock.auth = { status: 'authenticated', user: { id: 'u2' } };
    mock.impl = async () => ({ eligible: false, items: [] });
    const other = mount(<Probe id="p1" />);
    await wait();
    expect(text(other, 'p1')).toBe('none');
    expect(mock.calls).toHaveLength(2);
  });

  it('đổi tài khoản giữa chừng: phản hồi muộn của người cũ bị bỏ', async () => {
    let release!: (v: unknown) => void;
    mock.impl = () => new Promise((r) => (release = r));
    const a = mount(<Probe id="p1" />);
    await wait();
    mock.auth = { status: 'authenticated', user: { id: 'u2' } };
    mock.impl = async () => ({ eligible: false, items: [] });
    a.unmount();
    mounted = [];
    const b = mount(<Probe id="p1" />);
    await act(async () => release(ok([item('p1')])));
    await wait();
    expect(text(b, 'p1')).toBe('none');
  });

  it('HTML dựng ở máy chủ (SSR) không bao giờ có giá thành viên, kể cả khi kho đã có dữ liệu', async () => {
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(text(r, 'p1')).toContain('90000');
    const html = renderToString(<Probe id="p1" />);
    expect(html).toContain('none');
    expect(html).not.toContain('90000');
  });
});

function MapProbe({ ids }: { ids: string[] }) {
  const m = useMemberPrices(ids);
  return <span data-testid="map">{[...m.entries()].map(([k, v]) => `${k}:${v.price}`).join(',') || 'none'}</span>;
}

describe('useMemberPrice: Opus vòng 1 (cache, id, lỗi)', () => {
  it('voucher đã quá endAt thì không hiện giá dù mục còn mới', async () => {
    mock.impl = async (ids) => ok(ids.map((id) => item(id, { voucher: { ...voucher, endAt: new Date(Date.now() + 5_000).toISOString() } })));
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(text(r, 'p1')).toContain('90000');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000);
    r.unmount();
    mounted = [];
    const r2 = mount(<Probe id="p1" />);
    await wait();
    expect(text(r2, 'p1')).toBe('none');
  });

  it('mục cũ hơn FRESH_MS được hỏi lại ngay cả khi thành phần vẫn mở (không cần mount mới)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'Date', 'clearTimeout', 'clearInterval'] });
    try {
      const r = render(<Probe id="p1" />);
      mounted.push(r);
      await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
      expect(mock.calls).toHaveLength(1);
      await act(async () => void (await vi.advanceTimersByTimeAsync(6 * 60_000)));
      expect(mock.calls.length).toBeGreaterThanOrEqual(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sự kiện giỏ áp/gỡ mã hoặc đặt đơn: xoá kho và hỏi lại ngay', async () => {
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(mock.calls).toHaveLength(1);
    mock.impl = async () => ({ eligible: true, label: 'AFTER_VOUCHER', items: [] });
    await act(async () => void window.dispatchEvent(new Event(MEMBER_PRICES_STALE_EVENT)));
    await wait();
    expect(mock.calls).toHaveLength(2);
    expect(text(r, 'p1')).toBe('none');
  });

  it('invalidateMemberPrices xoá giá cũ ngay trước khi hỏi lại (không giữ giá của mã đã dùng)', async () => {
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(text(r, 'p1')).toContain('90000');
    mock.impl = () => new Promise(() => undefined);
    await act(async () => invalidateMemberPrices());
    expect(text(r, 'p1')).toBe('none');
  });

  it('id không hợp lệ (khung chờ dùng slug dài/ký tự lạ) không bao giờ gửi', async () => {
    mount(
      <>
        <Probe id="p1" />
        <Probe id={'x'.repeat(65)} />
        <Probe id="có dấu cách" />
      </>,
    );
    await wait();
    expect(mock.calls.flatMap((c) => c.body.productIds)).toEqual(['p1']);
  });

  it('productId undefined (thẻ ẩn giá): không gọi API', async () => {
    function U() {
      useMemberPrice(undefined);
      return null;
    }
    mount(<U />);
    await wait();
    expect(mock.calls).toHaveLength(0);
  });

  it('400 cả lượt: hỏi lại từng id, chỉ id xấu bị đánh dấu, id tốt vẫn có giá', async () => {
    mock.impl = async (ids) => {
      if (ids.length > 1 || ids[0] === 'bad') throw new mock.ApiError('Bad Request', 400);
      return ok(ids.map((id) => item(id)));
    };
    const r = mount(
      <>
        <Probe id="good1" />
        <Probe id="bad" />
        <Probe id="good2" />
      </>,
    );
    await wait(200);
    expect(text(r, 'good1')).toContain('90000');
    expect(text(r, 'good2')).toContain('90000');
    expect(text(r, 'bad')).toBe('none');
  });

  it('nhiều lượt: 404 ở lượt đầu thì các lượt sau KHÔNG gửi', async () => {
    mock.impl = async () => {
      throw new mock.ApiError('Not Found', 404);
    };
    const ids = Array.from({ length: 95 }, (_, i) => `p${i}`);
    mount(
      <>
        {ids.map((id) => (
          <Probe key={id} id={id} />
        ))}
      </>,
    );
    await wait(150);
    expect(mock.calls).toHaveLength(1);
  });

  it('eligible:false ở lượt đầu: các lượt sau không gửi', async () => {
    mock.impl = async () => ({ eligible: false, items: [] });
    const ids = Array.from({ length: 95 }, (_, i) => `p${i}`);
    mount(
      <>
        {ids.map((id) => (
          <Probe key={id} id={id} />
        ))}
      </>,
    );
    await wait(150);
    expect(mock.calls).toHaveLength(1);
  });

  it('đổi người dùng giữa chừng: lượt cũ kết thúc không xoá id đang bay của người mới (không gửi trùng)', async () => {
    let releaseOld!: (v: unknown) => void;
    mock.impl = () => new Promise((r) => (releaseOld = r));
    const a = mount(<Probe id="p1" />);
    await wait();
    expect(mock.calls).toHaveLength(1);
    mock.auth = { status: 'authenticated', user: { id: 'u2' } };
    mock.impl = () => new Promise(() => undefined);
    a.unmount();
    mounted = [];
    mount(<Probe id="p1" />);
    await wait();
    expect(mock.calls).toHaveLength(2);
    await act(async () => releaseOld(ok([item('p1')])));
    await wait();
    mount(<Probe id="p1" />);
    await wait();
    expect(mock.calls).toHaveLength(2);
  });
});

describe('useMemberPrices (giỏ)', () => {
  it('một lượt hỏi gộp cho nhiều sản phẩm, trả bản đồ giá còn hạn', async () => {
    const r = mount(<MapProbe ids={['p1', 'p2']} />);
    await wait();
    expect(mock.calls).toHaveLength(1);
    expect(r.container.textContent).toBe('p1:90000,p2:90000');
  });
  it('chưa đăng nhập: không gọi, bản đồ rỗng', async () => {
    mock.auth = null;
    const r = mount(<MapProbe ids={['p1']} />);
    await wait();
    expect(mock.calls).toHaveLength(0);
    expect(r.container.textContent).toBe('none');
  });
});

describe('memberConditionText', () => {
  it('mã perOrder nói "1 sản phẩm, 1 mã mỗi đơn", mã phần trăm không nói "1 sản phẩm"', () => {
    expect(memberConditionText({ perOrder: true })).toBe('1 sản phẩm, 1 mã mỗi đơn');
    expect(memberConditionText({ perOrder: false })).toBe('mỗi đơn dùng 1 mã');
  });
});

function AutoProbe({ id }: { id: string }) {
  const m = useMemberPrice(id);
  return <span data-testid="auto">{m ? String(m.autoApply) : 'none'}</span>;
}

describe('Opus vòng 2: autoApply và phản hồi cũ', () => {
  it('autoApply do máy chủ báo được giữ trên giá; thiếu trường thì coi là false (không hứa)', async () => {
    mock.impl = async (ids) => ok(ids.map((id) => item(id)), 'AFTER_VOUCHER', false);
    const r = mount(<AutoProbe id="p1" />);
    await wait();
    expect(r.container.textContent).toBe('false');
    resetMemberPrices();
    mounted.forEach((m) => m.unmount());
    mounted = [];
    mock.impl = async (ids) => ({ eligible: true, items: ids.map((id) => item(id)) });
    const r2 = mount(<AutoProbe id="p2" />);
    await wait();
    expect(r2.container.textContent).toBe('false');
  });

  it('phản hồi của lượt hỏi đã bay TRƯỚC khi xoá kho (đặt đơn) bị bỏ: không ghi lại giá của mã đã dùng như giá mới', async () => {
    let releaseOld!: (v: unknown) => void;
    mock.impl = () => new Promise((r) => (releaseOld = r));
    const r = mount(<Probe id="p1" />);
    await wait();
    expect(mock.calls).toHaveLength(1);
    mock.impl = async () => ok([]);
    await act(async () => void window.dispatchEvent(new Event(MEMBER_PRICES_STALE_EVENT)));
    await wait();
    expect(mock.calls).toHaveLength(2);
    await act(async () => releaseOld(ok([item('p1')])));
    await wait();
    expect(text(r, 'p1')).toBe('none');
  });
});
