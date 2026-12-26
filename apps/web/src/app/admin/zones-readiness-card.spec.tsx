// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ZonesReadinessDto } from '@tubutree/shared-types';
import { ZonesReadinessCard } from './zones-readiness-card';
import { click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});
const mount = () => {
  const r = render(<ZonesReadinessCard />);
  mounted.push(r);
  return r;
};

const LIGHTS: ZonesReadinessDto['lights'] = [
  { key: 'wards', label: 'Danh sách phường loại trừ', ok: true, detail: '40 mã phường loại đã nạp.' },
  { key: 'storefronts', label: 'Gian hàng Thực phẩm và Hoa', ok: true, detail: 'Thực phẩm: cho-deli (chưa công khai); Hoa: la-vie-est-belle (chưa công khai).' },
  { key: 'owners', label: 'Gian hàng có chủ vào được Cổng người bán', ok: true, detail: 'Thực phẩm: cho-deli có chủ; Hoa: la-vie-est-belle có chủ.' },
  { key: 'skus', label: 'Ít nhất 10 SKU mỗi khu', ok: true, detail: 'Thực phẩm 12/10 (0 đang bật), Hoa 11/10 (0 đang bật).' },
  { key: 'checkout', label: 'Checkout đóng an toàn', ok: true, detail: 'Hàng rào Chỉ giao TP.HCM đang BẬT.' },
];
const DATA: ZonesReadinessDto = {
  generatedAt: '2026-12-09T20:00:00.000Z',
  lights: LIGHTS,
  ready: true,
  flags: { zonesEnabled: false, foodEnabled: false, flowerEnabled: false, hcmOnlyEnabled: true, internalPreviewEnabled: false },
  internalPreviewUserCount: 2,
  excludedWardCount: 40,
  storefronts: [],
};
const stub = (over: Partial<ZonesReadinessDto> = {}) => {
  const m = mockFetch({ '/admin/zones-readiness': { body: { ...DATA, ...over } } });
  vi.stubGlobal('fetch', m.fn);
  return m;
};
const rows = (r: Rendered) => Array.from(r.container.querySelectorAll<HTMLElement>('[data-zone-light]'));

describe('ZonesReadinessCard (năm đèn mở bán)', () => {
  it('đủ điều kiện: năm đèn Đạt, nhãn "Đủ điều kiện mở bán", thứ tự đúng, chưa bật khu nào', async () => {
    stub();
    const r = mount();
    await flush(10);
    expect(rows(r).map((x) => x.dataset.zoneLight)).toEqual(['wards', 'storefronts', 'owners', 'skus', 'checkout']);
    expect(rows(r).every((x) => x.dataset.ok === 'true' && x.textContent!.includes('Đạt'))).toBe(true);
    expect(r.container.textContent).toContain('Đủ điều kiện mở bán');
    expect(r.container.textContent).toContain('Hiện chưa bật khu nào cho khách');
  });
  it('có đèn đỏ: chữ "Chưa đạt" (không chỉ màu), đếm số điều kiện còn thiếu, nêu việc cần làm của đèn đó', async () => {
    stub({
      ready: false,
      lights: LIGHTS.map((l) => (l.key === 'wards' ? { ...l, ok: false, detail: 'Chưa có mã phường loại hợp lệ: lọt hàng rào. Nạp bằng scripts/hcm-excluded-wards.ts.' } : l.key === 'skus' ? { ...l, ok: false, detail: 'Hoa 9/10.' } : l)),
    });
    const r = mount();
    await flush(10);
    const bad = rows(r).filter((x) => x.dataset.ok === 'false');
    expect(bad.map((x) => x.dataset.zoneLight)).toEqual(['wards', 'skus']);
    expect(bad.every((x) => x.textContent!.includes('Chưa đạt'))).toBe(true);
    expect(bad[0]!.textContent).toContain('hcm-excluded-wards.ts');
    expect(r.container.textContent).toContain('Còn 2 điều kiện chưa đạt');
    expect(r.container.textContent).not.toContain('Đủ điều kiện mở bán');
  });
  it('mỗi đèn có biểu tượng (ẩn với trình đọc màn hình) và tên đèn là tiêu đề h3', async () => {
    stub();
    const r = mount();
    await flush(10);
    for (const row of rows(r)) {
      expect(row.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      expect(row.querySelector('h3')!.textContent!.length).toBeGreaterThan(3);
    }
  });
  it('báo khu đang bật; khu bật mà zones.enabled tắt thì nói rõ', async () => {
    stub({ flags: { zonesEnabled: false, foodEnabled: true, flowerEnabled: true, hcmOnlyEnabled: true, internalPreviewEnabled: false } });
    const r = mount();
    await flush(10);
    expect(r.container.textContent).toContain('Đang bật: Thực phẩm và Hoa');
    expect(r.container.textContent).toContain('zones.enabled đang tắt');
  });
  const sw = (r: Rendered) => r.container.querySelector<HTMLButtonElement>('[data-zone-preview] button[role="switch"]')!;
  it('công tắc thử nghiệm nội bộ tắt: dải vàng nói khách thường vẫn chưa thấy; không có đường dẫn trang thử nghiệm', async () => {
    stub();
    const r = mount();
    await flush(10);
    expect(sw(r).getAttribute('aria-checked')).toBe('false');
    const note = r.container.querySelector('[data-zone-preview-state="off"]')!;
    expect(note.textContent).toContain('Khách thường vẫn chưa thấy');
    expect(r.container.querySelector('a[href="/tai-khoan/thu-nghiem-noi-bo"]')).toBeNull();
    expect(r.container.textContent).toContain('2 tài khoản test');
  });
  it('bật: PUT đúng khoá zones.internal_preview_enabled = true (không động tới cờ khu công khai), tải lại thẻ', async () => {
    const puts: unknown[] = [];
    let on = false;
    const m = mockFetch({
      '/admin/config': (init) => {
        puts.push(JSON.parse(String(init?.body)));
        on = true;
        return { body: { ok: true } };
      },
      '/admin/zones-readiness': () => ({ body: { ...DATA, flags: { ...DATA.flags, internalPreviewEnabled: on } } }),
    });
    vi.stubGlobal('fetch', m.fn);
    const r = mount();
    await flush(10);
    click(sw(r));
    await flush(15);
    expect(puts).toEqual([{ key: 'zones.internal_preview_enabled', value: true }]);
    expect(sw(r).getAttribute('aria-checked')).toBe('true');
    expect(r.container.querySelector('[data-zone-preview-state="on"]')!.textContent).toContain('Khách thường chưa thấy');
    expect(r.container.querySelector('a[href="/tai-khoan/thu-nghiem-noi-bo"]')).not.toBeNull();
  });
  it('đang bật thì bấm là tắt (value false); máy chủ từ chối thì báo lỗi và công tắc giữ nguyên', async () => {
    const m = mockFetch({
      '/admin/config': { status: 400, body: { message: 'từ chối' } },
      '/admin/zones-readiness': { body: { ...DATA, flags: { ...DATA.flags, internalPreviewEnabled: true } } },
    });
    vi.stubGlobal('fetch', m.fn);
    const r = mount();
    await flush(10);
    click(sw(r));
    await flush(15);
    expect(JSON.parse(String(m.calls.find((c) => c.url.includes('/admin/config'))!.init!.body))).toEqual({ key: 'zones.internal_preview_enabled', value: false });
    expect(r.container.querySelector('[role="alert"]')!.textContent).toContain('Không đổi được công tắc');
    expect(sw(r).getAttribute('aria-checked')).toBe('true');
  });
  it('khu đã mở cho khách: dải nói công tắc không còn đổi gì', async () => {
    stub({ ready: false, flags: { zonesEnabled: true, foodEnabled: true, flowerEnabled: false, hcmOnlyEnabled: true, internalPreviewEnabled: true } });
    const r = mount();
    await flush(10);
    expect(r.container.querySelector('[data-zone-preview-state="on"]')!.textContent).toContain('không còn đổi gì');
  });

  it('đủ điều kiện và cả hai khu đã mở cho khách: không hiện bảng', async () => {
    stub({ flags: { zonesEnabled: true, foodEnabled: true, flowerEnabled: true, hcmOnlyEnabled: true, internalPreviewEnabled: false } });
    const r = mount();
    await flush(10);
    expect(r.container.textContent).toBe('');
  });

  it('còn một khu chưa mở thì vẫn giữ bảng và công tắc thử nghiệm nội bộ', async () => {
    stub({ flags: { zonesEnabled: true, foodEnabled: true, flowerEnabled: false, hcmOnlyEnabled: true, internalPreviewEnabled: false } });
    const r = mount();
    await flush(10);
    expect(sw(r)).not.toBeNull();
  });
  it('lỗi tải: báo lỗi và có nút thử lại; chỉ GET, không có nút bật khu', async () => {
    const m = mockFetch({ '/admin/zones-readiness': { status: 500, body: { message: 'lỗi' } } });
    vi.stubGlobal('fetch', m.fn);
    const r = mount();
    await flush(10);
    expect(r.container.textContent).toContain('Không tải được điều kiện mở bán');
    expect(Array.from(r.container.querySelectorAll('button')).map((b) => b.textContent)).toEqual(expect.arrayContaining([expect.stringMatching(/thử lại/i)]));
    expect(r.container.textContent).not.toMatch(/Bật khu/);
    expect(m.calls.every((c) => (c.init?.method ?? 'GET') === 'GET')).toBe(true);
  });
});
