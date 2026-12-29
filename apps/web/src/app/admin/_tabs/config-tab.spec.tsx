// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unnamedControls } from '@/test-utils/a11y';
import { click, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import { ADMIN_CONFIG_ROWS } from '@/test-utils/fixtures/admin-config-rows';
import { ConfigTab } from './config-tab';

let mounted: Rendered | null = null;
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/config': () => ({ body: ADMIN_CONFIG_ROWS }) }).fn));
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const open = async (hash = '') => {
  window.history.replaceState(null, '', `/admin?tab=config${hash}`);
  mounted = render(<ConfigTab />);
  await flush();
  return mounted.container;
};
const tabs = (c: HTMLElement) => [...c.querySelectorAll<HTMLButtonElement>('[data-config-tabs] [role="tab"]')];
const pick = (c: HTMLElement, label: string) => click(tabs(c).find((t) => t.textContent === label)!);
const shownPanels = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[role="tabpanel"]')].filter((p) => !p.hidden).map((p) => p.id);

const SECTIONS = [
  ['Bật/tắt', 'bat-tat-tinh-nang', '[data-feature-flags]'],
  ['Cửa hàng', 'thong-tin-cua-hang', '[data-shop-info]'],
  ['Chính sách', 'chinh-sach', '[data-legal-pages]'],
  ['Đối tác', 'luat-doi-tac', '[data-partner-rules]'],
  ['Điểm Xanh', 'diem-xanh', 'input[aria-label="Điểm ngày 1"]'],
  ['Nối Zalo', 'noi-zalo', '#bridge-h'],
  ['Kỹ thuật', 'cai-dat-ky-thuat', '[data-config-params]'],
] as const;

describe('ConfigTab: một hàng tab, mỗi lúc một tab', () => {
  it('bảy tab đúng thứ tự; mở không kèm mục thì vào Bật/tắt và chưa dựng tab nào khác', async () => {
    const c = await open();
    expect(tabs(c).map((t) => t.textContent)).toEqual(SECTIONS.map(([label]) => label));
    expect(shownPanels(c)).toEqual(['bat-tat-tinh-nang']);
    expect(c.querySelectorAll('[role="tabpanel"]')).toHaveLength(1);
    expect(c.querySelector('[data-config-toc]')).toBeNull();
  });

  it.each(SECTIONS)('link tới mục "%s" (#%s) mở đúng tab', async (label, id, marker) => {
    const c = await open(`#${id}`);
    expect(shownPanels(c)).toEqual([id]);
    expect(tabs(c).find((t) => t.getAttribute('aria-selected') === 'true')!.textContent).toBe(label);
    expect(c.querySelector(`#${id} ${marker}`), marker).not.toBeNull();
  });

  it.each(SECTIONS)('bấm "%s": đổi tab, ghi #%s lên URL, giữ ?tab=config', async (label, id) => {
    const c = await open();
    pick(c, label);
    await flush();
    expect(shownPanels(c)).toEqual([id]);
    expect(window.location.search).toBe('?tab=config');
    expect(window.location.hash).toBe(`#${id}`);
  });

  it('mục Nối Zalo có thẻ Báo đơn mới qua Zalo đứng đầu', async () => {
    const c = await open('#noi-zalo');
    expect(c.querySelector('#noi-zalo > :first-child')!.hasAttribute('data-staff-order-alert')).toBe(true);
  });

  it('API cấu hình hỏng: mục Nối Zalo vẫn mở được để nối lại hay tắt chat; mục khác báo lỗi', async () => {
    vi.stubGlobal('fetch', vi.fn(mockFetch({ '/admin/config': { status: 500, body: {} } }).fn));
    const c = await open('#noi-zalo');
    expect(c.querySelector('#noi-zalo #bridge-h')).not.toBeNull();
    pick(c, 'Bật/tắt');
    await flush();
    expect(c.querySelector('[data-feature-flags]')).toBeNull();
    expect(c.textContent).toContain('Không tải được danh sách cấu hình.');
  });

  it('mục lạ trên URL: rơi về Bật/tắt; đổi # khi đang xem thì đổi tab theo', async () => {
    const c = await open('#khong-co');
    expect(shownPanels(c)).toEqual(['bat-tat-tinh-nang']);
    act(() => {
      window.history.replaceState(null, '', '/admin?tab=config#diem-xanh');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(shownPanels(c)).toEqual(['diem-xanh']);
  });

  it('thẻ "Tính năng chờ mở" đứng cuối tab Bật/tắt', async () => {
    const c = await open();
    expect(c.querySelector('#bat-tat-tinh-nang')!.lastElementChild!.matches('[data-pending-features]')).toBe(true);
  });

  it('tab Kỹ thuật gồm Gomdon, đồng bộ thực phẩm, đồng bộ đối tác và bảng tham số', async () => {
    const c = await open('#cai-dat-ky-thuat');
    const heads = [...c.querySelectorAll('#cai-dat-ky-thuat h2')].map((h) => h.textContent!.trim());
    expect(heads).toEqual(['Thu kèm rác qua Gomdon (kỹ thuật)', 'Đồng bộ thực đơn Chợ Deli', 'Đồng bộ đối tác', 'Tất cả tham số (JSON)']);
  });

  it('chữ đang gõ dở không mất khi sang tab khác rồi quay lại', async () => {
    const c = await open('#thong-tin-cua-hang');
    const name = () => c.querySelector<HTMLInputElement>('input[placeholder^="Công ty"]')!;
    typeInto(name(), 'Công ty đang gõ dở');
    pick(c, 'Chính sách');
    await flush();
    pick(c, 'Cửa hàng');
    await flush();
    expect(name().value).toBe('Công ty đang gõ dở');
  });

  it('lưu xong mà lượt tải lại hỏng: báo lỗi nhưng giữ nguyên chữ gõ dở ở bài khác', async () => {
    let gets = 0;
    vi.stubGlobal('fetch', vi.fn(mockFetch({
      '/admin/config': (init) => {
        if (init?.method === 'PUT') return { body: { ok: true } };
        gets += 1;
        return gets === 1 ? { body: ADMIN_CONFIG_ROWS } : { status: 500, body: { message: 'hỏng' } };
      },
    }).fn));
    const c = await open('#chinh-sach');
    const area = (slug: string) => c.querySelector<HTMLTextAreaElement>(`[data-legal="${slug}"] textarea`)!;
    typeInto(area('gia'), 'Giá đang gõ dở');
    typeInto(area('doi-tra'), 'Đổi trả mới');
    click([...c.querySelectorAll<HTMLButtonElement>('[data-legal="doi-tra"] button')].find((b) => b.textContent === 'Lưu')!);
    await flush(10);
    expect(gets).toBe(2);
    expect(c.textContent).toContain('Không tải được danh sách cấu hình.');
    expect(area('gia').value).toBe('Giá đang gõ dở');
  });

  it('mọi ô nhập ở cả bảy tab có tên truy cập thật', async () => {
    const c = await open();
    for (const [label] of SECTIONS) {
      pick(c, label);
      await flush();
    }
    expect(c.querySelectorAll('[role="tabpanel"]')).toHaveLength(7);
    expect(unnamedControls(c).filter((d) => /^<(input|select|textarea)/.test(d))).toEqual([]);
  });

  it('bảng tham số: nhóm gập sẵn, bấm tiêu đề thì mở, có chữ tìm thì nhóm khớp tự mở', async () => {
    const c = await open('#cai-dat-ky-thuat');
    const params = c.querySelector('[data-config-params]')!;
    const heads = [...params.querySelectorAll<HTMLButtonElement>('h3 button')];
    expect(heads.length).toBeGreaterThan(5);
    expect(heads.every((b) => b.getAttribute('aria-expanded') === 'false')).toBe(true);
    click(heads[0]!);
    expect(heads[0]!.getAttribute('aria-expanded')).toBe('true');
    typeInto(params.querySelector('input[aria-label="Tìm khoá cấu hình"]'), 'attendance.late_fine');
    expect(params.querySelector('input[aria-label="attendance.late_fine"]')!.closest('[hidden]')).toBeNull();
  });
});
