// @vitest-environment jsdom
import { act } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

import { MEMBER_PRICE_LABEL_TEXT, MEMBER_PRICES_MAX, resetMemberPrices, useMemberPrice } from './member-prices';

const voucher = { code: 'GIAM10', title: null, endAt: '2026-12-31T00:00:00.000Z', discount: 10000, perOrder: false };
const item = (productId: string, over: Record<string, unknown> = {}) => ({ productId, variationId: `v-${productId}`, price: 90000, retailPrice: 100000, voucher, ...over });
const ok = (items: ReturnType<typeof item>[], label = 'AFTER_VOUCHER') => ({ eligible: true, label, items });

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
