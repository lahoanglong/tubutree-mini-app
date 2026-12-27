import { describe, expect, it } from 'vitest';
import { CHANNELS_PATH, channelsCopy } from '@tubutree/app-core/channels/official-channels';
import { REFILL_LANDING_PATH, refillLandingCopy } from '@tubutree/app-core/refill/refill-landing';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { GUIDE_PATH } from '@/lib/articles';
import { DISCOVER_LINKS, NAV_LABELS_V2, REFILL_DISCOVER_PATH, WEB_DESKTOP_NAV, isDesktopNavActive, readyDesktopNav, webNavLabelsV2On, webNavSnapshot } from '@/lib/web-nav';

// Ảnh chụp khoá lúc chuyển DISCOVER_LINKS khỏi chân trang (W327): cờ tắt phải ra ĐÚNG ảnh này (href và nhãn, theo thứ tự).
const SNAPSHOT_OFF = {
  tabs: [
    { href: '/', label: 'Trang chủ' },
    { href: '/san-pham', label: 'Danh mục' },
    { href: '/quet-ma', label: 'Quét mã' },
    { href: '/uu-dai', label: 'Ưu đãi' },
    { href: '/tai-khoan', label: 'Cá nhân' },
  ],
  desktop: [
    { href: '/san-pham', label: 'Sản phẩm' },
    { href: '/bo-qua-tang', label: 'Bộ quà tặng' },
    { href: '/vuon-xanh', label: 'Vườn Xanh' },
    { href: '/doi-rac', label: 'Đổi rác & Kho quà' },
    { href: '/uu-dai', label: 'Mua chung & Xoay vòng' },
    { href: '/cau-chuyen', label: 'Hành trình nguyên liệu' },
  ],
  program: [
    { href: '/gio-vang', label: 'Giờ vàng' },
    { href: '/uu-dai?codes=all', label: 'Mã giảm giá' },
    { href: '/doi-rac', label: 'Đổi rác lấy quà' },
    { href: '/uu-dai?tab=rewards', label: 'Đổi quà' },
    { href: '/mua-chung', label: 'Mua chung' },
    { href: '/cong-dong', label: 'Cộng đồng' },
  ],
  discover: [
    { href: '/san-pham', label: 'Danh mục sản phẩm' },
    { href: '/ban-chay', label: 'Bán chạy nhất' },
    { href: '/tiet-kiem-refill', label: 'Tiết kiệm với Refill' },
    { href: '/uu-dai', label: 'Ưu đãi' },
    { href: '/gio-vang', label: 'Giờ vàng' },
    { href: '/uu-dai?codes=all', label: 'Mã giảm giá' },
    { href: '/bo-qua-tang', label: 'Bộ quà tặng' },
    { href: '/mua-chung', label: 'Mua chung' },
    { href: '/cong-dong', label: 'Cộng đồng' },
    { href: '/cau-chuyen', label: 'Câu chuyện thương hiệu' },
    { href: '/cam-nang', label: 'Cẩm nang' },
    { href: 'https://blog.tubutree.com', label: 'Blog' },
    { href: '/gioi-thieu', label: 'Về Tubu Tree' },
    { href: '/channels', label: 'Kênh chính thức Tubu Tree' },
  ],
};

const hrefs = (s: Record<string, { href: string }[]>) => Object.values(s).flatMap((list) => list.map((i) => i.href));

describe('DISCOVER_LINKS ở web-nav.ts (chuyển từ chân trang, giữ nguyên)', () => {
  it('đúng 14 lối vào, thứ tự và chữ như chân trang cũ; cờ tắt thì cả ảnh chụp y hệt', () => {
    expect(webNavSnapshot()).toEqual(SNAPSHOT_OFF);
    expect(webNavSnapshot({ labelsV2: false })).toEqual(SNAPSHOT_OFF);
    expect(DISCOVER_LINKS).toHaveLength(14);
    expect(DISCOVER_LINKS.filter((l) => l.webOnly).map((l) => l.to)).toEqual(['/cam-nang', '/channels']);
    expect(DISCOVER_LINKS.filter((l) => l.external).map((l) => l.to)).toEqual(['https://blog.tubutree.com']);
  });

  it('chuỗi ghi thẳng khớp nguồn chữ và đường dẫn gốc (không lệch khi nguồn đổi)', () => {
    const byTo = Object.fromEntries(DISCOVER_LINKS.map((l) => [l.to, l.label]));
    expect(REFILL_DISCOVER_PATH).toBe(REFILL_LANDING_PATH.web);
    expect(byTo[REFILL_LANDING_PATH.web]).toBe(refillLandingCopy('title'));
    expect(byTo[CHANNELS_PATH]).toBe(channelsCopy('title'));
    expect(byTo[GUIDE_PATH]).toBe(fillCopy('guide.title'));
  });
});

describe('mục "Mua chung & Xoay vòng" ở thanh đầu máy tính', () => {
  it('dẫn về Ưu đãi (có cả hai lối), sáng ở Ưu đãi, Mua chung và Giờ vàng, không mục nào khác sáng theo', () => {
    const active = (path: string) => WEB_DESKTOP_NAV.filter((i) => isDesktopNavActive(path, i)).map((i) => i.path);
    for (const path of ['/uu-dai', '/mua-chung', '/mua-chung/abc', '/gio-vang']) expect(active(path), path).toEqual(['/uu-dai']);
  });
});

describe('bộ nhãn đơn sau cờ web.nav_labels_v2_enabled (W327)', () => {
  it('cờ bật: tập href KHÔNG giảm (giữ nguyên cả thứ tự); chỉ nhãn hai mục ghép đổi, các danh sách khác y nguyên', () => {
    const on = webNavSnapshot({ labelsV2: true });
    expect(hrefs(on)).toEqual(hrefs(SNAPSHOT_OFF));
    expect(on.tabs).toEqual(SNAPSHOT_OFF.tabs);
    expect(on.program).toEqual(SNAPSHOT_OFF.program);
    expect(on.discover).toEqual(SNAPSHOT_OFF.discover);
    expect(on.desktop.map((i) => i.href)).toEqual(SNAPSHOT_OFF.desktop.map((i) => i.href));
    const changed = on.desktop.filter((item, i) => item.label !== SNAPSHOT_OFF.desktop[i]!.label);
    expect(changed).toEqual([
      { href: '/doi-rac', label: 'Đổi rác lấy quà' },
      { href: '/uu-dai', label: 'Mua chung và ưu đãi' },
    ]);
  });

  it('bộ nhãn đơn không có dấu "&" ở thanh đầu máy tính', () => {
    for (const item of webNavSnapshot({ labelsV2: true }).desktop) expect(item.label, item.href).not.toContain('&');
    for (const label of Object.values(NAV_LABELS_V2)) expect(label).not.toContain('&');
  });

  it('readyDesktopNav: cờ tắt trả đúng các mục gốc (cùng đối tượng); bật chỉ đổi nhãn, giữ matchPrefixes và mục nào hiện', () => {
    const off = readyDesktopNav();
    expect(readyDesktopNav({ labelsV2: false })).toEqual(off);
    for (const item of off) expect(WEB_DESKTOP_NAV).toContain(item);
    const on = readyDesktopNav({ labelsV2: true });
    expect(on.map((i) => i.path)).toEqual(off.map((i) => i.path));
    expect(on.map((i) => i.matchPrefixes)).toEqual(off.map((i) => i.matchPrefixes));
    expect(on.map((i) => i.wideOnly)).toEqual(off.map((i) => i.wideOnly));
    for (const [i, item] of on.entries()) {
      const expected = NAV_LABELS_V2[item.path] ?? off[i]!.label;
      expect(item.label).toBe(expected);
    }
  });

  it('webNavLabelsV2On: chỉ boolean true mới bật; thiếu cấu hình hay API cũ thì tắt', () => {
    expect(webNavLabelsV2On({ webNavLabelsV2Enabled: true })).toBe(true);
    for (const v of [false, 'true', 1, null, undefined]) expect(webNavLabelsV2On({ webNavLabelsV2Enabled: v })).toBe(false);
    expect(webNavLabelsV2On({})).toBe(false);
    expect(webNavLabelsV2On(null)).toBe(false);
    expect(webNavLabelsV2On(undefined)).toBe(false);
  });
});
