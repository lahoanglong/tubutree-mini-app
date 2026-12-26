// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { smallTouchTargets } from '@/test-utils/a11y';
import { byText, click, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import ShortLinksRedirect from '../link-ngan/page';
import ReminderPreviewRedirect from '../xem-truoc-tin-nhac/page';
import SellerLinksPage from './page';

vi.mock('next/navigation', async (orig) => ({
  ...(await orig<typeof import('next/navigation')>()),
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

const auth = vi.hoisted(() => ({ value: { user: { role: 'ADMIN' } as { role: string } | null, status: 'authenticated', initialized: true } }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => auth.value }));
const copy = vi.hoisted(() => vi.fn());
vi.mock('@/lib/copy-text', () => ({ copyText: (t: string) => copy(t) }));
const print = vi.hoisted(() => vi.fn());
vi.mock('@/lib/insert-qr-card', async (orig) => ({ ...(await orig<typeof import('@/lib/insert-qr-card')>()), printInsertQrCard: print }));

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  copy.mockReset();
  print.mockReset();
  auth.value = { user: { role: 'ADMIN' }, status: 'authenticated', initialized: true };
  window.history.replaceState(null, '', '/');
});

const steps = (cart: number, placed: number) => ({ product_viewed: 0, add_or_buy: cart, checkout_started: 0, place_order_click: 0, order_placed: placed });
const FUNNEL = {
  generatedAt: '2026-12-24T03:00:00.000Z',
  window: 'd7',
  dimension: 'link',
  rows: [
    { key: 'ban-zalo-refill', sessions: 40, steps: steps(12, 5), paid: 3 },
    { key: 'ban-the-dot-1', sessions: 9, steps: steps(2, 1), paid: 0 },
  ],
  other: null,
};

async function open(funnel: { status?: number; body: unknown } = { body: FUNNEL }) {
  const f = mockFetch({ '/admin/analytics/funnel-by-source': funnel, '/config/public': { body: { freeshipThreshold: 199_000 } } });
  vi.stubGlobal('fetch', f.fn);
  const r = render(<SellerLinksPage />);
  mounted.push(r);
  await flush();
  return { c: r.container, f };
}
const button = (c: ParentNode, text: string) => [...c.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) ?? null;
const link = (c: ParentNode) => c.querySelector('[data-seller-url]')?.textContent;
const THE_IN = 'Thẻ in (đơn web, quầy, hội chợ)';

describe('Màn Link: hai tab', () => {
  const tabs = (c: ParentNode) => [...c.querySelectorAll('[role="group"][aria-label="Loại link"] button')].map((b) => [b.textContent, b.getAttribute('aria-pressed')]);

  it('mở thẳng là Link bán hàng; bấm Link rút gọn thì đổi tab, ghi ?tab=rut-gon, và chỉ khi đó mới tải danh sách link', async () => {
    const f = mockFetch({ '/admin/analytics/funnel-by-source': { body: FUNNEL }, '/config/public': { body: {} }, '/admin/short-links': { body: [] } });
    vi.stubGlobal('fetch', f.fn);
    window.history.replaceState(null, '', '/admin/link-ban-hang');
    const r = render(<SellerLinksPage />);
    mounted.push(r);
    await flush();
    const c = r.container;
    expect(c.querySelector('h1')!.textContent).toBe('Link');
    expect(tabs(c)).toEqual([['Link bán hàng', 'true'], ['Link rút gọn', 'false']]);
    expect(f.calls.some((x) => x.url.includes('/admin/short-links'))).toBe(false);

    click(button(c, 'Link rút gọn'));
    await flush();
    expect(tabs(c)).toEqual([['Link bán hàng', 'false'], ['Link rút gọn', 'true']]);
    expect(window.location.pathname + window.location.search).toBe('/admin/link-ban-hang?tab=rut-gon');
    expect(c.querySelector('form[aria-label="Tạo link rút gọn"]')).not.toBeNull();
    const linkName = c.querySelector<HTMLInputElement>('input[name="link-name"]')!;
    expect(linkName.closest('[hidden]')).not.toBeNull();
    typeInto(c.querySelector('form[aria-label="Tạo link rút gọn"] input[type="url"]'), 'https://tubutree.com/dang-go');

    click(button(c, 'Link bán hàng'));
    await flush();
    expect(window.location.search).toBe('');
    expect(linkName.closest('[hidden]')).toBeNull();
    // Chữ đang gõ ở tab kia còn nguyên khi quay lại.
    click(button(c, 'Link rút gọn'));
    expect(c.querySelector<HTMLInputElement>('form[aria-label="Tạo link rút gọn"] input[type="url"]')!.value).toBe('https://tubutree.com/dang-go');
    click(button(c, 'Link bán hàng'));
    expect(link(c)).toContain('ban-zalo');
  });

  it('link cũ /admin/link-ngan chuyển sang đúng tab Link rút gọn', () => {
    expect(() => ShortLinksRedirect()).toThrow('REDIRECT /admin/link-ban-hang?tab=rut-gon');
  });

  it('link cũ /admin/xem-truoc-tin-nhac chuyển sang tab Xem trước của Mẫu thông báo', () => {
    expect(() => ReminderPreviewRedirect()).toThrow('REDIRECT /admin?tab=notificationTemplates#xem-truoc');
  });
});

describe('Màn Link bán hàng', () => {
  it.each([
    [{ user: { role: 'STAFF' }, status: 'authenticated', initialized: true }, 'Chỉ quản trị viên'],
    [{ user: null, status: 'unauthenticated', initialized: true }, 'Cần đăng nhập'],
  ])('không phải ADMIN: không gọi API', async (who, text) => {
    auth.value = who as typeof auth.value;
    const { c, f } = await open();
    expect(c.textContent).toContain(text);
    expect(f.calls).toHaveLength(0);
  });

  it('mở ra có link dùng được ngay; đổi kênh, tình huống, tên thì link đổi theo; chép đúng link đang hiện', async () => {
    copy.mockResolvedValue(true);
    const { c } = await open();
    expect(link(c)).toBe('https://tubutree.com/?src=zalo&utm_campaign=ban-zalo-khach-san');
    click(button(c, 'Facebook'));
    expect(link(c)).toBe('https://tubutree.com/?src=facebook&utm_campaign=ban-fb-khach-san');
    typeInto(c.querySelector('select[name="situation"]'), 'refill');
    expect(link(c)).toBe('https://tubutree.com/tiet-kiem-refill?src=zalo-nhom&utm_campaign=ban-nhom-refill');
    typeInto(c.querySelector('input[name="link-name"]'), 'Nhóm Quận 7');
    expect(link(c)).toContain('utm_campaign=ban-nhom-nhom-quan-7');
    click(button(c, 'Sao chép link'));
    await flush();
    expect(copy).toHaveBeenCalledWith(link(c));
    expect(button(c, 'Đã sao chép')).not.toBeNull();
  });

  it('chép không được thì báo để chép tay, không nói đã chép', async () => {
    copy.mockResolvedValue(false);
    const { c } = await open();
    click(button(c, 'Sao chép link'));
    await flush();
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('Chưa sao chép được');
    expect(button(c, 'Đã sao chép')).toBeNull();
  });

  it('tên có số điện thoại hoặc trang ngoài Tubu: báo lý do, không còn link, mã QR hay nút chép', async () => {
    const { c } = await open();
    typeInto(c.querySelector('input[name="link-name"]'), 'Lan 0912345678');
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('số điện thoại');
    expect(link(c)).toBeUndefined();
    expect(button(c, 'Sao chép link')).toBeNull();
    typeInto(c.querySelector('input[name="link-name"]'), 'lan');
    typeInto(c.querySelector('input[name="target"]'), 'https://evil.com/x');
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('tubutree.com');
    expect(link(c)).toBeUndefined();
  });

  it('in thẻ A6: đúng link đang hiện, có mức miễn phí giao từ cấu hình', async () => {
    print.mockResolvedValue(undefined);
    const { c } = await open();
    // Thẻ in từ link kênh khác sẽ dồn lượt quét thẻ vào dòng của kênh đó.
    expect(button(c, 'In thẻ A6')).toBeNull();
    // Khách cũ trên sàn chỉ nhận link gửi tay, không có thẻ in.
    expect(button(c, THE_IN)).toBeNull();
    typeInto(c.querySelector('select[name="situation"]'), 'refill');
    click(button(c, THE_IN));
    click(button(c, 'In thẻ A6'));
    await flush();
    expect(print).toHaveBeenCalledTimes(1);
    expect(print.mock.calls[0]![0]).toContain('Hàng Tubu Tree từ 199.000đ được miễn phí giao');
  });

  it('API bản cũ trả số theo nguồn thay cho theo link: báo lỗi, không vẽ bảng sai', async () => {
    const { c } = await open({ body: { ...FUNNEL, dimension: 'source', rows: [{ key: 'google', sessions: 5, steps: steps(1, 1) }] } });
    expect(c.querySelector('[data-seller-results] table')).toBeNull();
    expect(c.querySelector('[data-seller-results]')!.textContent).toContain('Không tải được kết quả theo link');
  });

  it('mẫu tin là bản nháp: có link đang hiện, ghi rõ chờ duyệt, chưa cho chép; kênh thẻ giấy thì không có mẫu tin', async () => {
    const { c } = await open();
    const box = c.querySelector('[data-seller-message]')!;
    expect(box.textContent).toContain(link(c));
    expect(box.textContent).toContain('Bản nháp, chờ chủ duyệt');
    expect(button(c, 'Chép tin')!.disabled).toBe(true);
    typeInto(c.querySelector('select[name="situation"]'), 'refill');
    click(button(c, THE_IN));
    expect(c.querySelector('[data-seller-message]')).toBeNull();
  });

  it('bảng kết quả: bốn số mỗi link và dòng tổng; đổi khoảng ngày thì tải lại', async () => {
    const { c, f } = await open();
    const cells = [...c.querySelectorAll('[data-seller-results] tbody tr, [data-seller-results] tfoot tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
    expect(cells).toEqual([['40', '12', '5', '3'], ['9', '2', '1', '0'], ['49', '14', '6', '3']]);
    expect(c.querySelector('[data-seller-results]')!.textContent).toContain('refill');
    click(button(c, '30 ngày'));
    await flush();
    expect(f.calls.map((x) => x.url).filter((u) => u.includes('funnel-by-source'))).toEqual([expect.stringContaining('window=d7&by=link'), expect.stringContaining('window=d30&by=link')]);
  });

  it('chưa có số: nói rõ; lỗi tải: có nút thử lại, phần tạo link vẫn dùng được', async () => {
    const empty = await open({ body: { ...FUNNEL, rows: [] } });
    expect(byText(empty.c, 'p', 'Chưa có ai mở link')).not.toBeNull();
    const failed = await open({ status: 500, body: { message: 'x' } });
    expect(button(failed.c, 'Thử lại')).not.toBeNull();
    expect(link(failed.c)).toContain('ban-zalo');
  });

  it('nút bấm đủ 44px', async () => {
    const { c } = await open();
    // Chip dùng `min-h-[44px]` của chipClass, bộ dò chỉ nhận `min-h-11`.
    expect(smallTouchTargets(c.querySelector('main')!.lastElementChild as HTMLElement).filter((html) => !html.includes('min-h-[44px]'))).toEqual([]);
  });
});
