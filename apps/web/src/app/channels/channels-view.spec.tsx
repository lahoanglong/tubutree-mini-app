// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { OFFICIAL_MARKETPLACES, OFFICIAL_SOCIALS } from '@tubutree/app-core/channels/official-channels';
import { render, type Rendered } from '@/test-utils/dom';
import { unnamedControls } from '@/test-utils/a11y';
import { ChannelsView } from './channels-view';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
  usePathname: () => '/channels',
}));

const CONFIG = {
  loyalty: { earnPct: 2, marketplaceEarnPct: 5, marketplaceClaimEnabled: true, marketplaceClaimMaxAgeDays: 60, vndPerPoint: 50, vndPerPointRedeem: 1 },
  chat: { enabled: false, hours: { start: '08:00', end: '21:00' } },
  waste: { enabled: true, dropoff: true, mailin: false, pickup: true },
  newCustomer: { welcomeVoucher: { amount: 30000, minOrder: 199000 }, firstOrderFreeShip: { enabled: true, minSubtotal: 199000 } },
  subscribeDiscountPct: 0.12,
  groupBuy: { discountPct: 15, targetSize: 3 },
  returnWindowDays: 7,
  support: { hotline: '0984 606 774', email: 'a@b.vn', zaloOaName: null },
  tubuZaloPhone: '0899149229',
} as unknown as PublicConfig;

let view: Rendered | undefined;
afterEach(() => view?.unmount());

const q = (sel: string) => view!.container.querySelector(sel);
const qa = (sel: string) => Array.from(view!.container.querySelectorAll(sel));

describe('ChannelsView', () => {
  it('mời mua trên web và bảng so sánh đứng trước danh sách gian hàng sàn', () => {
    view = render(<ChannelsView config={CONFIG} />);
    const ids = qa('section[id]').map((s) => s.id);
    const order = ['channels-hero', 'channels-compare', 'channels-support', 'channels-claim', 'channels-marketplaces', 'channels-socials'].map((id) => ids.indexOf(id));
    expect(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1]!))).toBe(true);
    expect(q('[data-testid="channels-welcome"]')?.textContent).toContain('30.000đ');
  });

  it('bảng có tiêu đề cột, mỗi dòng có tiêu đề hàng; dòng Điểm Xanh không ghi % khi web cộng ít hơn sàn', () => {
    view = render(<ChannelsView config={CONFIG} />);
    // 3 tiêu đề cột; cột nhãn chỉ hiện từ md.
    expect(qa('[data-testid="channels-compare"] th[scope="col"]')).toHaveLength(3);
    // Tên quyền lợi chiếm cả hàng ngang: không còn cột nhãn hẹp làm gãy chữ ở 390px.
    const labels = qa('[data-testid="channels-compare"] tbody th[scope="rowgroup"]');
    expect(labels).toHaveLength(8);
    expect(labels.every((th) => th.getAttribute('colspan') === '2')).toBe(true);
    expect(q('[data-row="points"]')?.textContent).not.toMatch(/%/);
  });

  it('từ md bảng trở lại 3 cột: nhãn đứng cùng hàng, hàng tên riêng chỉ còn ở điện thoại', () => {
    view = render(<ChannelsView config={CONFIG} />);
    const row = q('[data-row="points"]')!;
    const [title, marks] = Array.from(row.querySelectorAll('tr'));
    expect(title?.className).toContain('md:hidden');
    expect(marks?.querySelector('th[scope="row"]')?.className).toContain('md:table-cell');
    expect(q('[data-testid="channels-compare"] thead th')?.className).toContain('md:table-cell');
  });

  it('link sàn và mạng xã hội mở thẻ mới an toàn, đúng số link', () => {
    view = render(<ChannelsView config={CONFIG} />);
    const links = qa('a[data-channel]') as HTMLAnchorElement[];
    expect(links).toHaveLength(OFFICIAL_MARKETPLACES.length + OFFICIAL_SOCIALS.length);
    for (const a of links) {
      expect(a.target).toBe('_blank');
      expect(a.rel).toContain('noopener');
    }
    expect(unnamedControls(view.container)).toEqual([]);
  });

  it('chat tắt thì nút chính là Nhắn Zalo; bật thì có Chat với Tubu', () => {
    view = render(<ChannelsView config={CONFIG} />);
    expect(q('a[href="/ho-tro/chat"]')).toBeNull();
    expect(q('a[href="https://zalo.me/0899149229"]')).not.toBeNull();
    view.unmount();
    view = render(<ChannelsView config={{ ...CONFIG, chat: { enabled: true, hours: { start: '08:00', end: '21:00' } } }} />);
    expect(q('a[href="/ho-tro/chat"]')).not.toBeNull();
  });

  it('không đọc được cấu hình vẫn dựng trang: không thẻ quét đơn, không dòng ưu đãi', () => {
    view = render(<ChannelsView />);
    expect(q('#channels-claim')).toBeNull();
    expect(q('[data-testid="channels-welcome"]')).toBeNull();
    expect(qa('a[data-channel]').length).toBeGreaterThan(0);
  });
});
