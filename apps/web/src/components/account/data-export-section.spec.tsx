// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import { DATA_EXPORT_COPY } from '@tubutree/app-core/data-export-copy';
import { DataExportSection } from './data-export-section';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const setup = (config: Record<string, unknown>, exportRoute: { status?: number; body: unknown } = { body: { user: { id: 'u1' } } }) => {
  const f = mockFetch({ '/config/public': { body: { freeshipThreshold: 1, subscribeDiscountPct: 0, affiliateWalletMultiplier: 1, cashbackHoldDays: 1, waste: {}, ...config } }, '/me/data-export': exportRoute });
  vi.stubGlobal('fetch', f.fn);
  const create = vi.fn(() => 'blob:x');
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }));
  const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  const r = render(<DataExportSection />);
  mounted.push(r);
  return { r, f, create, clicked };
};

describe('Tải dữ liệu của tôi', () => {
  it('cờ tắt hoặc thiếu: không vẽ gì và không gọi /me/data-export', async () => {
    const { r, f } = setup({});
    await flush();
    expect(r.container.querySelector('[data-data-export]')).toBeNull();
    expect(f.calls.some((c) => c.url.includes('/me/data-export'))).toBe(false);
  });

  it('cờ bật: bấm nút gọi API và tải tệp json, báo xong', async () => {
    const { r, f, create, clicked } = setup({ dataExportEnabled: true });
    await flush();
    click(byText(r.container, 'button', DATA_EXPORT_COPY.button));
    await flush();
    expect(f.calls.filter((c) => c.url.includes('/me/data-export'))).toHaveLength(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(r.container.textContent).toContain(DATA_EXPORT_COPY.doneWeb);
  });

  it('Q-T28: lưu tệp lỗi (trình duyệt chặn) thì giữ dữ liệu; "Lưu lại tệp" lưu lần nữa mà KHÔNG gọi API lại (tránh 429)', async () => {
    const { r, f, clicked } = setup({ dataExportEnabled: true });
    await flush();
    clicked.mockImplementationOnce(() => {
      throw new Error('blocked');
    });
    click(byText(r.container, 'button', DATA_EXPORT_COPY.button));
    await flush();
    expect(r.container.textContent).toContain(DATA_EXPORT_COPY.saveFailed);
    click(byText(r.container, 'button', DATA_EXPORT_COPY.saveAgain));
    await flush();
    expect(f.calls.filter((c) => c.url.includes('/me/data-export'))).toHaveLength(1);
    expect(clicked).toHaveBeenCalledTimes(2);
    expect(r.container.textContent).toContain(DATA_EXPORT_COPY.doneWeb);
    expect(byText(r.container, 'button', DATA_EXPORT_COPY.button)).not.toBeNull();
  });

  it('429: báo đã tải trong 24 giờ, không tạo tệp', async () => {
    const { r, create } = setup({ dataExportEnabled: true }, { status: 429, body: { message: 'x' } });
    await flush();
    click(byText(r.container, 'button', DATA_EXPORT_COPY.button));
    await flush();
    expect(r.container.textContent).toContain(DATA_EXPORT_COPY.tooSoon);
    expect(create).not.toHaveBeenCalled();
  });

  it('lỗi mạng chủ: báo lỗi chung', async () => {
    const { r } = setup({ dataExportEnabled: true }, { status: 500, body: { message: 'x' } });
    await flush();
    click(byText(r.container, 'button', DATA_EXPORT_COPY.button));
    await flush();
    expect(r.container.textContent).toContain(DATA_EXPORT_COPY.failed);
  });
});
