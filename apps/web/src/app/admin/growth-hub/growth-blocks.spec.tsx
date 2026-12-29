// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PURCHASE_FUNNEL_STEPS, type AdminGrowthOverviewDTO } from '@tubutree/shared-types';
import { answerConfirm, click, confirmDialog, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import type { ConfigRow } from '@/lib/admin-client';
import { ConfigTab } from '../_tabs/config-tab';
import { GrowthFunnel } from './growth-funnel';
import { capLine, remarketingTable } from './growth-remarketing';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const cfg = (o: Record<string, unknown>): ConfigRow[] => Object.entries(o).map(([key, value]) => ({ key, value, description: null, category: key.split('.')[0]! }));

const FUNNEL_TOTALS: Record<string, number> = { product_viewed: 200, add_or_buy: 50, checkout_started: 20, place_order_click: 12, order_placed: 10 };
const overview = (days: 7 | 30): AdminGrowthOverviewDTO => ({
  generatedAt: '2026-11-18T08:00:00.000Z',
  days,
  sinceDay: days === 7 ? '2026-11-12' : '2026-10-20',
  funnel: {
    rows: PURCHASE_FUNNEL_STEPS.map((step) => ({ step, web: FUNNEL_TOTALS[step]!, miniapp: 0, total: FUNNEL_TOTALS[step]! })),
    sessions: { web: 300, miniapp: 0, total: 300 },
  },
  repeat: { newBuyers: 8, newBuyersWithSecond: 4, buyers: 10, returningBuyers: 2 },
  games: { players: 20, buyers: 5, byGame: [{ game: 'match', players: 12, buyers: 3 }, { game: 'kitchen_swap', players: 4, buyers: 1 }] },
  daily: Array.from({ length: days }, (_, i) => ({
    day: new Date(Date.parse(days === 7 ? '2026-11-12' : '2026-10-20') + i * 86_400_000).toISOString().slice(0, 10),
    orders: i,
    players: 2,
  })),
  referralFirstOrder: { rewarded: 12, blocked: { SELF: 0, PHONE: 1, ZALO: 0, ADDRESS: 1, IP: 3 } },
  referralShares: { share: 1234, copy: 56 },
  remarketing: {
    windowHours: 72,
    rows: [
      { notice: 'abandoned_cart', sent: 200, znsSent: 50, znsCapped: 12, znsMonthlyCapped: 7, orders: 10, revenue: 2_500_000 },
      { notice: 'winback', sent: 40, znsSent: 0, znsCapped: 0, znsMonthlyCapped: 0, orders: 1, revenue: 180_000 },
      { notice: 'wishlist_price_drop', sent: 0, znsSent: 0, znsCapped: 0, znsMonthlyCapped: 0, orders: 0, revenue: 0 },
      { notice: 'refill_21d', sent: 30, znsSent: 30, znsCapped: 0, znsMonthlyCapped: 0, orders: 3, revenue: 540_000 },
      { notice: 'payment_reminder', sent: 8, znsSent: 0, znsCapped: 0, znsMonthlyCapped: 0, orders: 5, revenue: 1_200_000 },
    ],
    proactiveCap: { perDay: 1, perWeek: 4 },
  },
});

/** Phễu ở tab Phễu mua (Báo cáo) và các nhóm công tắc ở tab Cấu hình, dựng cạnh nhau; `section` là tab của Cấu hình. */
function setup(configRows: ConfigRow[], { week = overview(7), days = 7, section = '' }: { week?: AdminGrowthOverviewDTO; days?: 7 | 30; section?: string } = {}) {
  window.history.replaceState(null, '', `/admin?tab=config${section}`);
  const puts: { key: string; value: unknown }[] = [];
  const api = mockFetch({
    '/admin/config': (init) => {
      if (init?.method === 'PUT') {
        puts.push(JSON.parse(String(init.body)));
        return { body: { ok: true } };
      }
      return { body: configRows };
    },
    '/admin/growth/overview?days=30': { body: overview(30) },
    '/admin/growth/overview': { body: week },
  });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(
    <>
      <GrowthFunnel days={days} />
      <ConfigTab />
    </>,
  );
  mounted.push(r);
  return { ...r, puts, calls: api.calls };
}
const POINTS = { section: '#diem-xanh' };

const sw = (root: ParentNode, label: string) => root.querySelector<HTMLButtonElement>(`button[role="switch"][aria-label="${label}"]`)!;
const row = (root: ParentNode, key: string) => root.querySelector<HTMLElement>(`[data-growth-key="${key}"]`)!;
const input = (root: ParentNode, label: string) => root.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const saveBtn = (root: ParentNode, key: string) => row(root, key).querySelector<HTMLButtonElement>('button[type="submit"]')!;

const group = (root: ParentNode, id: string) => root.querySelector<HTMLElement>(`[data-growth-group="${id}"]`)!;
const search = (root: ParentNode) => root.querySelector<HTMLInputElement>('input[aria-label="Lọc tính năng"]');

describe('các nhóm công tắc nằm trong Cấu hình', () => {
  it('Bật/tắt có ba nhóm gập sẵn như các nhóm cờ khác; Điểm Xanh có trần điểm và kinh tế đơn hàng', async () => {
    const { container } = setup(cfg({ 'game.mini.enabled': true, 'game.mini.match.enabled': true, 'theme.seasonal': 'tet' }));
    await flush(8);
    const heads = [...container.querySelectorAll('[data-growth-group]')].map((g) => g.querySelector('h3 button')!);
    expect(heads.map((h) => h.getAttribute('aria-expanded'))).toEqual(['false', 'false', 'false']);
    expect(heads[0]!.textContent).toContain('Game và Vườn Xanh');
    expect(heads[0]!.textContent).toContain('Đang bật 2/11');
    expect(heads[1]!.textContent).toContain('Tết');
    expect(row(container, 'game.mini.match.enabled').closest('[hidden]')).not.toBeNull();
    click(heads[0]!);
    expect(row(container, 'game.mini.match.enabled').closest('[hidden]')).toBeNull();

    const points = setup([], POINTS);
    await flush(8);
    expect([...points.container.querySelectorAll('#diem-xanh [data-growth-group]')].map((g) => g.getAttribute('data-growth-group'))).toEqual(['caps', 'economy']);
  });

  it('ô tìm công tắc lọc cả ba nhóm; số đang gõ dở không mất khi lọc rồi xoá lọc', async () => {
    const { container } = setup([]);
    await flush(8);
    const field = input(container, 'Thưởng người mời khi bạn được mời mua đơn thứ 2');
    typeInto(field, '7000');
    typeInto(search(container), 'ghep san pham voi cong dung');
    expect(group(container, 'games').hidden).toBe(false);
    expect(row(container, 'game.mini.match.enabled').closest('[hidden]')).toBeNull();
    expect(row(container, 'game.mini.origin.enabled').hidden).toBe(true);
    expect(group(container, 'growth').hidden).toBe(true);
    expect(container.querySelector('[data-flags-count]')!.textContent).toBe('Hiện 1 tính năng');
    typeInto(search(container), '');
    expect(input(container, 'Thưởng người mời khi bạn được mời mua đơn thứ 2').value).toBe('7000');
  });

  it('"Đang bật (n)" tính cả công tắc của ba nhóm và chỉ giữ công tắc đang bật', async () => {
    const { container } = setup(cfg({ 'game.mini.enabled': true }));
    await flush(8);
    const btn = [...container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((b) => b.textContent!.startsWith('Đang bật ('))!;
    const on = Number(/\d+/.exec(btn.textContent!)![0]);
    expect(on).toBe([...container.querySelectorAll('[role="switch"][aria-checked="true"]')].length);
    click(btn);
    expect(row(container, 'game.mini.enabled').closest('[hidden]')).toBeNull();
    expect(row(container, 'game.mini.match.enabled').hidden).toBe(true);
    expect(group(container, 'season').hidden).toBe(true);
    expect(container.querySelector('[data-flags-count]')!.textContent).toBe(`Hiện ${on} tính năng`);
  });

  it('công tắc nằm ở tab Điểm Xanh: tìm hoặc lọc "Đang bật" ở Bật/tắt có nút dẫn sang, không báo "không có tính năng"', async () => {
    const { container } = setup(cfg({ 'commerce.gift_trial_enabled': true }));
    await flush(8);
    const link = () => container.querySelector<HTMLButtonElement>('[data-flags-elsewhere]');
    expect(link()).toBeNull();
    click([...container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((b) => b.textContent!.startsWith('Đang bật ('))!);
    expect(link()!.textContent).toContain('Quà tặng dùng thử 0đ');
    typeInto(search(container), 'qua tang dung thu');
    expect(container.textContent).not.toContain('Không có tính năng nào khớp');
    click(link()!);
    await flush();
    expect(window.location.hash).toBe('#diem-xanh');
  });

  it('"Đang bật" giữ nhóm Giao diện theo mùa khi đang chạy mùa khác mặc định', async () => {
    const { container } = setup(cfg({ 'theme.seasonal': 'tet' }));
    await flush(8);
    click([...container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((b) => b.textContent!.startsWith('Đang bật ('))!);
    expect(group(container, 'season').hidden).toBe(false);
  });

  it('không tải được cấu hình: báo lỗi, không có công tắc nào để bấm', async () => {
    vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/config': { status: 500, body: {} } }).fn));
    const r = render(<ConfigTab />);
    mounted.push(r);
    await flush(8);
    expect(r.container.textContent).toContain('Không tải được danh sách cấu hình.');
    expect(r.container.querySelectorAll('[role="switch"]')).toHaveLength(0);
  });
});

describe('phễu và từng công tắc', () => {
  it('phễu 7 ngày: mỗi bước một thanh kèm % so với bước trước (không lặp thành thẻ), mua lần 2, người chơi đặt đơn và bảng theo game', async () => {
    const { container, calls } = setup([]);
    await flush(8);
    const text = container.textContent!;
    expect(calls.some((c) => c.url.includes('/admin/growth/overview?days=7'))).toBe(true);
    const bars = [...container.querySelectorAll('ol[aria-label="Phễu theo bước"] li')].map((li) => li.textContent!);
    expect(bars).toHaveLength(4);
    ['Xem sản phẩm', 'Thêm giỏ', 'Bắt đầu thanh toán', 'Đặt đơn thành công'].forEach((label, i) => expect(bars[i]).toContain(label));
    expect(bars[1]).toContain('· 25%');
    expect(bars[2]).toContain('· 40%');
    expect(bars[3]).toContain('· 50%');
    expect(text.split('Bắt đầu thanh toán')).toHaveLength(2);
    // Mua lần 2: 4/8 khách mua lần đầu; người chơi đặt đơn: 5/20.
    expect(text).toContain('Quay lại mua lần 2');
    expect(text).toContain('4/8 khách mua lần đầu');
    expect(text).toContain('5/20 người chơi');
    expect(text).toContain('Từ xem sản phẩm tới đặt đơn: 5%');
    expect(text).toContain('Ghép Cặp');
    expect(text).toContain('Căn Bếp Xanh');
    expect(text).toContain('Kỳ 7 ngày còn ngắn');
    expect(container.querySelectorAll('svg[role="img"]')).toHaveLength(2);
  });

  it('thưởng mời bạn đơn đầu: số cặp đã thưởng, số đơn chặn theo IP và lý do khác, tỷ lệ chặn theo IP để theo dõi chặn nhầm', async () => {
    const { container } = setup([]);
    await flush(8);
    const box = container.querySelector<HTMLElement>('[data-referral-guard]')!;
    expect(box).not.toBeNull();
    const text = box.textContent!;
    expect(text).toContain('Thưởng mời bạn đơn đầu');
    expect(box.querySelector('[data-guard="rewarded"]')!.textContent).toBe('12');
    expect(box.querySelector('[data-guard="ip"]')!.textContent).toBe('3');
    expect(box.querySelector('[data-guard="other"]')!.textContent).toBe('2');
    expect(text).toContain('SĐT 1 · Địa chỉ 1');
    // 3 chặn theo IP / (12 đã thưởng + 3 chặn theo IP) = 20%.
    expect(text).toContain('Chặn theo IP chiếm 20%');
    // Lượt bấm gửi link mời (sự kiện green_card_shared) cùng khối với thưởng đơn đầu.
    expect(box.querySelector('[data-guard="shares"]')!.textContent).toBe('1.290');
    expect(box.querySelector('[data-referral-shares]')!.textContent).toContain('chia sẻ 1.234 · sao chép 56');
  });

  it('đặt hàng không đăng nhập: số đơn đặt được, lượt chặn vì chung mạng và vì lý do khác; API cũ thì không có khối, đọc lỗi thì nói chưa đọc được', async () => {
    const guestOrders = { placed: 1200, blocked: { NETWORK: 7, PHONE_OPEN: 2, PHONE_WINDOW: 0, DEVICE: 1, FILTER: 4 } };
    const { container } = setup([], { week: { ...overview(7), guestOrders } });
    await flush(8);
    const box = container.querySelector<HTMLElement>('[data-guest-orders]')!;
    expect(box.querySelector('[data-guard="guest-placed"]')!.textContent).toBe('1.200');
    expect(box.querySelector('[data-guard="guest-network"]')!.textContent).toBe('7');
    expect(box.querySelector('[data-guard="guest-other"]')!.textContent).toBe('7');
    expect(box.textContent).toContain('SĐT còn đơn chưa xong 2 · Cùng máy 1 · Nghi đơn ảo 4');
    expect(box.textContent).not.toContain('SĐT quá 4 đơn');

    vi.unstubAllGlobals();
    const old = setup([], { week: overview(7) });
    await flush(8);
    expect(old.container.textContent).toContain('Quay lại mua lần 2');
    expect(old.container.querySelector('[data-guest-orders]')).toBeNull();

    vi.unstubAllGlobals();
    const failed = setup([], { week: { ...overview(7), guestOrders: null } });
    await flush(8);
    expect(failed.container.querySelector('[data-guest-orders]')?.textContent).toContain('Chưa đọc được số đơn đặt không đăng nhập');
    expect(failed.container.querySelector('[data-guard="guest-placed"]')).toBeNull();
  });

  it('Tin nào ra đơn: mỗi loại tin một dòng, đơn trên 100 tin, ZNS bị trần theo từng trần, doanh thu mỗi tin ZNS, dòng tổng và trần đang áp', async () => {
    const { container } = setup([]);
    await flush(8);
    const box = container.querySelector<HTMLElement>('[data-remarketing]')!;
    expect(box.textContent).toContain('Tin nào ra đơn');
    const cells = (key: string) => [...box.querySelectorAll(`[data-remarketing-row="${key}"] > *`)].map((c) => c.textContent);
    // 10 đơn / 200 tin = 5 đơn trên 100 tin; 2.500.000đ / 50 tin ZNS = 50.000đ.
    expect(cells('abandoned_cart')).toEqual(['Nhắc giỏ bỏ quên', '200', '5012 trần ngày/tuần7 trần tháng', '10', '5', '2.500.000đ', '50.000đ']);
    // Không có tin ZNS thì không chia được; chưa gửi tin nào thì là gạch.
    expect(cells('winback')).toEqual(['Mã mời quay lại', '40', '0', '1', '2,5', '180.000đ', '—']);
    expect(cells('wishlist_price_drop')).toEqual(['Giá món Yêu thích giảm', '0', '0', '0', '—', '0đ', '—']);
    expect(cells('payment_reminder')).toEqual(['Nhắc chuyển khoản', '8', '0', '5', '62,5', '1.200.000đ', '—']);
    // Tổng: 278 tin, 80 ZNS, 19 đơn, 4.420.000đ. Doanh thu / tin ZNS chỉ chia doanh thu của loại tin có ZNS: (2.500.000 + 540.000) / 80 = 38.000đ.
    expect(cells('total')).toEqual(['Tổng', '278', '8012 trần ngày/tuần7 trần tháng', '19', '6,8', '4.420.000đ', '38.000đ']);
    expect(box.querySelector('[data-remarketing-cap]')!.textContent).toContain('tối đa 1 tin/ngày và 4 tin/7 ngày mỗi khách');
    expect(box.querySelector('[data-remarketing-error]')).toBeNull();
  });

  it('Tin nào ra đơn: API báo null thì ghi chưa đọc được, phễu vẫn hiện; API cũ không trả khối thì không có bảng', async () => {
    const failed = setup([], { week: { ...overview(7), remarketing: null } });
    await flush(8);
    expect(failed.container.querySelector('[data-remarketing-error]')!.textContent).toContain('Chưa đọc được số liệu tin nhắc');
    expect(failed.container.querySelector('[data-remarketing-row]')).toBeNull();
    expect(failed.container.textContent).toContain('Quay lại mua lần 2');
    failed.unmount();
    mounted = [];
    vi.unstubAllGlobals();

    const { remarketing: _omit, ...old } = overview(7);
    const legacy = setup([], { week: old });
    await flush(8);
    expect(legacy.container.textContent).toContain('Quay lại mua lần 2');
    expect(legacy.container.querySelector('[data-remarketing]')).toBeNull();
  });

  it('remarketingTable: loại API chưa trả là dòng 0 theo đúng thứ tự; trần tắt có câu riêng', () => {
    const t = remarketingTable({ windowHours: 72, rows: [{ notice: 'refill_21d', sent: 4, znsSent: 2, znsCapped: 1, znsMonthlyCapped: 0, orders: 1, revenue: 99_999 }], proactiveCap: null });
    expect(t.rows.map((r) => r.key)).toEqual(['abandoned_cart', 'winback', 'wishlist_price_drop', 'refill_21d', 'payment_reminder']);
    expect(t.rows[3]).toMatchObject({ ordersPer100: 25, revenuePerZns: 50_000 });
    expect(t.total).toMatchObject({ sent: 4, znsSent: 2, znsCapped: 1, orders: 1, revenue: 99_999 });
    expect(capLine(null)).toContain('đang tắt');
  });

  it('kỳ 30 ngày thì gọi days=30 và vẽ 30 cột mỗi biểu đồ', async () => {
    const { container, calls } = setup([], { days: 30 });
    await flush(8);
    expect(calls.some((c) => c.url.includes('/admin/growth/overview?days=30'))).toBe(true);
    expect(container.querySelector('svg[role="img"]')!.querySelectorAll('title')).toHaveLength(30);
    expect(container.textContent).not.toContain('Kỳ 7 ngày còn ngắn');
  });

  it('bật một game hỏi xác nhận rồi PUT đúng khoá; game bật mà công tắc chung tắt thì báo "Chờ công tắc chung"', async () => {
    const { container, puts } = setup(cfg({ 'game.mini.enabled': false, 'game.mini.origin.enabled': true }));
    await flush(8);
    expect(row(container, 'game.mini.origin.enabled').textContent).toContain('Chờ công tắc chung');
    expect(row(container, 'game.mini.match.enabled').textContent).not.toContain('Chờ công tắc chung');
    click(sw(container, 'Ghép Cặp'));
    await flush();
    expect(confirmDialog()!.textContent).toContain('Bật "Ghép Cặp"?');
    answerConfirm(true);
    await flush(8);
    expect(puts).toEqual([{ key: 'game.mini.match.enabled', value: true }]);
    expect(row(container, 'game.mini.match.enabled').textContent).toContain('Đã bật.');
  });

  it('giao diện theo mùa: chưa có dòng thì "Mặc định"; chọn Giáng Sinh hỏi xác nhận rồi PUT theme.seasonal = "christmas"', async () => {
    const { container, puts } = setup(cfg({ 'game.mini.enabled': true }));
    await flush(8);
    const season = row(container, 'theme.seasonal');
    const radios = [...season.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(radios.map((r) => r.textContent)).toEqual(['Mặc định', 'Giáng Sinh (Noel Xanh)', 'Tết']);
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    expect(season.textContent).toContain('Đang chạy: Mặc định');
    click(season.querySelector('[data-choice="none"]'));
    await flush();
    expect(confirmDialog()).toBeNull();
    click(season.querySelector('[data-choice="christmas"]'));
    await flush();
    expect(confirmDialog()!.textContent).toContain('Đổi sang "Giáng Sinh (Noel Xanh)"?');
    expect(confirmDialog()!.textContent).toContain('Mặc định → Giáng Sinh (Noel Xanh)');
    answerConfirm(true);
    await flush(8);
    expect(puts).toEqual([{ key: 'theme.seasonal', value: 'christmas' }]);
    expect(row(container, 'theme.seasonal').textContent).toContain('Đã đổi sang Giáng Sinh (Noel Xanh).');
  });

  it('giao diện theo mùa đang Giáng Sinh: nút Giáng Sinh được chọn, về Mặc định cũng hỏi trước', async () => {
    const { container, puts } = setup(cfg({ 'theme.seasonal': 'christmas' }));
    await flush(8);
    const season = row(container, 'theme.seasonal');
    expect(season.querySelector('[data-choice="christmas"]')!.getAttribute('aria-checked')).toBe('true');
    click(season.querySelector('[data-choice="none"]'));
    await flush();
    answerConfirm(false);
    await flush();
    expect(puts).toEqual([]);
  });

  it('huỷ xác nhận thì không ghi; tắt công tắc chung có lời cảnh báo riêng', async () => {
    const { container, puts } = setup(cfg({ 'game.mini.enabled': true }));
    await flush(8);
    click(sw(container, 'Lượt chơi có thưởng (công tắc chung)'));
    await flush();
    expect(confirmDialog()!.textContent).toContain('Mọi game mini đóng với khách ngay');
    answerConfirm(false);
    await flush();
    expect(puts).toEqual([]);
  });

  it('khoá chưa có trên hệ thống (Căn Bếp Xanh, quà 0đ, thưởng đánh giá ảnh) bị khoá, không gửi ghi', async () => {
    const points = setup(cfg({ 'game.mini.enabled': true }), POINTS);
    await flush(8);
    expect(input(points.container, 'Mốc mở quà tặng dùng thử 0đ').disabled).toBe(true);
    expect(input(points.container, 'Thưởng đánh giá có ảnh thật (Góc Sống Xanh)').disabled).toBe(true);
    const { container, puts } = setup(cfg({ 'game.mini.enabled': true }));
    await flush(8);
    expect(sw(container, 'Căn Bếp Xanh').disabled).toBe(true);
    expect(row(container, 'game.mini.kitchen_swap.enabled').textContent).toContain('Chưa có trên hệ thống');
    click(sw(container, 'Căn Bếp Xanh'));
    await flush();
    expect(confirmDialog()).toBeNull();
    expect(puts).toEqual([]);
  });

  it('khoá đã có dòng thì mở: quà 0đ đang 299.000đ không báo lệch chuẩn', async () => {
    const { container } = setup(cfg({ 'commerce.gift_trial_min_order': 299_000, 'reviews.photo_reward_points': 100 }), POINTS);
    await flush(8);
    expect(input(container, 'Mốc mở quà tặng dùng thử 0đ').disabled).toBe(false);
    expect(input(container, 'Mốc mở quà tặng dùng thử 0đ').value).toBe('299000');
    expect(row(container, 'commerce.gift_trial_min_order').textContent).not.toContain('Khác mức chuẩn');
    expect(row(container, 'reviews.photo_reward_points').textContent).toContain('Khác mức chuẩn 50 Điểm Xanh');
  });

  it('mốc miễn phí giao lệch chuẩn: báo, điền mức chuẩn, xác nhận cũ → mới rồi PUT số nguyên', async () => {
    const { container, puts } = setup(cfg({ 'shipping.free_threshold': 150_000 }), POINTS);
    await flush(8);
    const r = row(container, 'shipping.free_threshold');
    expect(r.textContent).toContain('Khác mức chuẩn 199.000đ');
    expect(r.textContent).toContain('Đang chạy: 150.000đ.');
    expect(saveBtn(container, 'shipping.free_threshold').disabled).toBe(true);
    click([...r.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Điền mức chuẩn'))!);
    await flush();
    expect(input(container, 'Mốc miễn phí giao hàng').value).toBe('199000');
    click(saveBtn(container, 'shipping.free_threshold'));
    await flush();
    expect(confirmDialog()!.textContent).toContain('150.000đ → 199.000đ');
    answerConfirm(true);
    await flush(8);
    expect(puts).toEqual([{ key: 'shipping.free_threshold', value: 199_000 }]);
  });

  it('trần dùng Điểm Xanh: hiện 20, chặn trên 20%, lưu 15% thành 0,15', async () => {
    const { container, puts } = setup(cfg({ 'loyalty.max_redeem_pct': 0.2 }), POINTS);
    await flush(8);
    const field = input(container, 'Trần giảm voucher + Điểm Xanh mỗi đơn');
    expect(field.value).toBe('20');
    typeInto(field, '25');
    await flush();
    expect(saveBtn(container, 'loyalty.max_redeem_pct').disabled).toBe(true);
    expect(row(container, 'loyalty.max_redeem_pct').textContent).toContain('Nhập phần trăm 0–20');
    typeInto(field, '15');
    await flush();
    click(saveBtn(container, 'loyalty.max_redeem_pct'));
    await flush();
    expect(confirmDialog()!.textContent).toContain('20% → 15%');
    answerConfirm(true);
    await flush(8);
    expect(puts).toEqual([{ key: 'loyalty.max_redeem_pct', value: 0.15 }]);
  });

  it('lỗi máy chủ khi lưu thì báo đúng dòng, không báo đã lưu', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        mockFetch({
          '/admin/config': (init) =>
            init?.method === 'PUT'
              ? { status: 400, body: { message: '"game.mini.points_daily_cap": phải là số nguyên 0–500 Điểm Xanh/ngày.' } }
              : { body: cfg({ 'game.mini.points_daily_cap': 100 }) },
        }).fn,
      ),
    );
    window.history.replaceState(null, '', '/admin?tab=config#diem-xanh');
    const r = render(<ConfigTab />);
    mounted.push(r);
    const { container } = r;
    await flush(8);
    typeInto(input(container, 'Điểm Xanh tối đa mỗi khách mỗi ngày'), '120');
    await flush();
    click(saveBtn(container, 'game.mini.points_daily_cap'));
    await flush();
    answerConfirm(true);
    await flush(8);
    const rowEl = row(container, 'game.mini.points_daily_cap');
    expect(rowEl.querySelector('[role="alert"]')?.textContent).toContain('0–500');
    expect(rowEl.textContent).not.toContain('Đã lưu.');
  });

  it('điểm danh ngày luôn bật, hiện tổng tuần và mở tab Điểm Xanh', async () => {
    const { container } = setup(cfg({ 'loyalty.checkin_points': [10, 10, 10, 20, 20, 20, 50] }));
    await flush(8);
    const r = row(container, 'loyalty.checkin_points');
    expect(r.textContent).toContain('Luôn bật');
    expect(r.textContent).toContain('tổng 340 Điểm Xanh mỗi tuần');
    expect(r.textContent).toContain('Ngày 7 cộng thêm 200 Điểm Xanh và 1 lượt Vòng quay sự kiện');
    click([...r.querySelectorAll('button')].find((b) => b.textContent?.includes('Sửa bảng điểm'))!);
    await flush();
    expect(window.location.hash).toBe('#diem-xanh');
    expect(container.querySelector<HTMLElement>('#diem-xanh')!.hidden).toBe(false);
    expect(input(container, 'Điểm ngày 1').value).toBe('10');
  });
});
