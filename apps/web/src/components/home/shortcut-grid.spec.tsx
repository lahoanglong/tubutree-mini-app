// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({
  cfg: { isLoaded: true, waste: { enabled: true } } as Record<string, unknown>,
  gardenDot: false,
  phase: 'authenticated' as string,
  recycleOpen: false,
  recycleArgs: [] as unknown[],
  cfgArgs: [] as unknown[],
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/use-recycle-open-requests', () => ({
  useRecycleOpenRequests: (...a: unknown[]) => {
    mocks.recycleArgs = a;
    return mocks.recycleOpen;
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/use-public-config', () => ({
  usePublicConfig: (...a: unknown[]) => {
    mocks.cfgArgs = a;
    return mocks.cfg;
  },
}));
vi.mock('@/lib/use-engagement-dots', () => ({ useEngagementDots: () => ({ garden: mocks.gardenDot, profile: false, checkInElsewhere: false }) }));

import { ShortcutGrid } from './shortcut-grid';

let mounted: Rendered | null = null;
const mount = (props: { initialConfig?: Record<string, unknown>; flashLive?: boolean } = {}) => {
  mounted = render(<ShortcutGrid initialConfig={props.initialConfig as never} flashLive={props.flashLive} />);
  return mounted.container;
};
const cells = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLAnchorElement>('[data-testid="service-grid"] > a'));
const ids = (c: HTMLElement) => cells(c).map((el) => el.dataset.service);
const recycleRow = (c: HTMLElement) => c.querySelector<HTMLAnchorElement>('[data-testid="home-recycle-row"]')!;

beforeEach(() => {
  mocks.gardenDot = false;
  mocks.phase = 'authenticated';
  mocks.recycleOpen = false;
  mocks.cfg = { isLoaded: true, waste: { enabled: true } };
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('ShortcutGrid web khi tạm ngưng đặt hàng', () => {
  it('bỏ ô Mua chung và Định kỳ, không chèn ô trống; mở bán thì còn nguyên', () => {
    expect(ids(mount({ flashLive: false })).slice(0, 2)).toEqual(['subscription', 'groupBuy']);
    mounted?.unmount();
    mocks.cfg = { isLoaded: true, waste: { enabled: true }, orderingPaused: true };
    expect(ids(mount({ flashLive: false }))).toEqual(['enzyme', 'guides', 'garden', 'refill', 'combo', 'voucher']);
  });
});

describe('ShortcutGrid web: hàng "Đổi rác lấy quà" + lưới 8 icon dịch vụ 2x4', () => {
  it('đúng 8 ô liên kết thật, thứ tự Thực phẩm, Hoa, Enzyme, Cẩm nang, Vườn Xanh, Đổi vỏ, Combo, Mã giảm giá khi bật khu; không nút "Thêm", không hộp thoại', () => {
    mocks.cfg = { isLoaded: true, waste: { enabled: true }, zoneCards: [{ key: 'food', slug: 'a' }], foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, flowerZoneEnabled: true };
    const c = mount();
    expect(ids(c)).toEqual(['food', 'flower', 'enzyme', 'guides', 'garden', 'refill', 'combo', 'voucher']);
    expect(cells(c).every((el) => el.tagName === 'A' && el.getAttribute('href')?.startsWith('/'))).toBe(true);
    expect(c.querySelector('button')).toBeNull();
    expect(cells(c).map((el) => el.getAttribute('href')).slice(0, 5)).toEqual(['/thuc-pham', '/hoa-tuoi', '/san-pham?q=enzyme', '/cam-nang', '/vuon-xanh']);
  });

  it('chưa bật khu: vẫn đủ 8 ô, Giờ vàng và Mua chung đứng thế chỗ; flashLive=false thì Giờ vàng nhường Giao định kỳ', () => {
    expect(ids(mount())).toEqual(['flash', 'groupBuy', 'enzyme', 'guides', 'garden', 'refill', 'combo', 'voucher']);
    mounted?.unmount();
    expect(ids(mount({ flashLive: false }))[0]).toBe('subscription');
    expect(cells(mount({ flashLive: false }))).toHaveLength(8);
  });

  it('hàng Đổi rác là liên kết thật tới /doi-rac; chấm "có việc hôm nay" chỉ ở ô Vườn Xanh và nghĩa nằm ở aria-label', () => {
    let c = mount();
    expect(recycleRow(c).getAttribute('href')).toBe('/doi-rac');
    expect(c.querySelector('[data-testid="garden-card-dot"]')).toBeNull();
    mounted?.unmount();
    mocks.gardenDot = true;
    c = mount();
    const cell = c.querySelector('[data-service="garden"]')!;
    expect(cell.querySelector('[data-testid="garden-card-dot"]')?.className).toBe('tubu-remind-dot tubu-remind-dot--card');
    expect(cell.getAttribute('aria-label')).toMatch(/^Vườn Xanh, có việc hôm nay\. /);
    expect(c.querySelectorAll('[data-testid="garden-card-dot"]')).toHaveLength(1);
  });

  it('tạm ngưng đặt hàng: hàng Đổi rác chỉ còn tiêu đề, không hứa miễn ship; mở bán thì giữ dòng phụ', () => {
    let row = recycleRow(mount());
    expect(row.getAttribute('aria-label')).toBe('Đổi rác lấy quà. Miễn ship đơn sau, nhận Điểm Xanh');
    mounted?.unmount();
    mocks.cfg = { isLoaded: true, waste: { enabled: true }, orderingPaused: true };
    row = recycleRow(mount());
    expect(row.getAttribute('aria-label')).toBe('Đổi rác lấy quà');
    expect(row.textContent?.trim()).toBe('Đổi rác lấy quà');
    expect(row.querySelector('.tubu-recycle-row-line')).toBeNull();
  });

  it('Đổi rác tạm dừng nhưng khách còn yêu cầu đang mở: hàng ghi "Yêu cầu của tôi", tới /doi-rac/yeu-cau; lưới vẫn 8 ô', () => {
    mocks.cfg = { isLoaded: true, waste: { enabled: false } };
    mocks.recycleOpen = true;
    const c = mount();
    expect(cells(c)).toHaveLength(8);
    expect(recycleRow(c).textContent).toContain('Yêu cầu của tôi');
    expect(recycleRow(c).getAttribute('href')).toBe('/doi-rac/yeu-cau');
    expect(mocks.recycleArgs).toEqual([true, true]);
  });

  it('cấu hình dựng sẵn từ server được truyền cho usePublicConfig; cấu hình đang chờ vẫn đủ hàng Đổi rác + 8 ô (không đổi chiều cao)', () => {
    const initial = { waste: { enabled: true } };
    mount({ initialConfig: initial });
    expect(mocks.cfgArgs[0]).toBe(initial);
    mounted?.unmount();
    mocks.cfg = { isLoaded: false, isPending: true, waste: { enabled: false } };
    const c = mount();
    expect(cells(c)).toHaveLength(8);
    expect(recycleRow(c)).not.toBeNull();
  });

  it('không dùng lề âm tay; tên truy cập của mỗi ô bắt đầu bằng chữ nhìn thấy (WCAG 2.5.3)', () => {
    const src = fs.readFileSync(path.join(__dirname, 'shortcut-grid.tsx'), 'utf8');
    expect(src).not.toMatch(/margin: '0 -16px'|-mx-/);
    const c = mount();
    for (const el of cells(c)) {
      const visible = (el.querySelector('[data-shortcut-label]')?.textContent ?? '').trim().toLowerCase();
      expect((el.getAttribute('aria-label') ?? '').toLowerCase().startsWith(visible), `${el.getAttribute('aria-label')} / ${visible}`).toBe(true);
    }
  });

  it('không lặp dòng miễn phí giao dưới lưới (khối quà khách mới và thanh giỏ đã nói ngưỡng; Mini cũng không có)', () => {
    mocks.cfg = { isLoaded: true, waste: { enabled: true }, freeshipThreshold: 199_000, foodZone: { partner: 'CHODELI' }, flowerZoneEnabled: true };
    const c = mount();
    expect(c.querySelector('[data-testid="zone-freeship-note"]')).toBeNull();
    expect(c.textContent).not.toContain('miễn phí giao hàng từ');
  });
});
