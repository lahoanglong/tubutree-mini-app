// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ExternalInsertQrCard } from './external-insert-qr-card';
import { byText, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { SITE_URL } from '@/lib/site';
import { insertQrCardPngBlob, printInsertQrCard, sellerQrCardSvg } from '@/lib/insert-qr-card';

const freeShipMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/use-free-ship-threshold', () => ({ useFreeShipThreshold: freeShipMock }));

vi.mock('@/lib/insert-qr-card', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/insert-qr-card')>()),
  insertQrCardPngBlob: vi.fn(),
  printInsertQrCard: vi.fn(),
}));

let mounted: Rendered[] = [];
beforeEach(() => {
  freeShipMock.mockReset();
  freeShipMock.mockReturnValue(199_000);
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.restoreAllMocks();
  vi.mocked(insertQrCardPngBlob).mockReset();
  vi.mocked(printInsertQrCard).mockReset();
});

const mount = () => {
  const r = render(<ExternalInsertQrCard />);
  mounted.push(r);
  return r;
};
const exactButton = (root: ParentNode, text: string) =>
  Array.from(root.querySelectorAll<HTMLElement>('button')).find((b) => b.textContent?.trim() === text) ?? null;
const linkText = (root: ParentNode) => root.querySelector('code')?.textContent ?? null;
const previewSvg = (root: ParentNode) => decodeURIComponent(root.querySelector('img')!.getAttribute('src')!.split(',').slice(1).join(','));

describe('ExternalInsertQrCard', () => {
  it('mặc định Đơn web, không đợt thẻ: link trang chủ ?utm_source=the-don-web và ảnh thẻ A6 dạng SVG', () => {
    const r = mount();
    expect(r.container.querySelector('h3')!.textContent).toBe('Thẻ in mã QR về web');
    expect(linkText(r.container)).toBe(`${SITE_URL}/?utm_source=the-don-web`);
    const img = r.container.querySelector('img')!;
    expect(img.getAttribute('src')!.startsWith('data:image/svg+xml')).toBe(true);
    expect(img.getAttribute('alt')).toBe(`Thẻ A6 Đơn web, mã QR dẫn tới ${SITE_URL}/?utm_source=the-don-web`);
    expect(byText(r.container, 'button', 'Đơn web')!.getAttribute('aria-pressed')).toBe('true');
    expect(r.container.textContent).not.toMatch(/funnel|o2o/i);
  });

  it('chọn nơi dùng và gõ đợt thẻ: link và mã đổi theo', () => {
    const r = mount();
    const before = r.container.querySelector('img')!.getAttribute('src');
    click(byText(r.container, 'button', 'Bán tại quầy'));
    typeInto(r.container.querySelector('input'), 'Box-2026-11');
    expect(linkText(r.container)).toBe(`${SITE_URL}/?utm_source=the-quay&card=box-2026-11`);
    expect(r.container.querySelector('img')!.getAttribute('src')).not.toBe(before);
  });

  it('ô đợt thẻ chặn 35 ký tự, có nhãn nhìn thấy; tag sai thì báo lỗi và không có mã để tải', () => {
    const r = mount();
    const input = r.container.querySelector('input')!;
    expect(input.maxLength).toBe(35);
    expect(input.closest('label')!.textContent).toContain('Tên đợt thẻ (không bắt buộc)');
    typeInto(input, 'có dấu');
    expect(r.container.querySelector('[role="alert"]')!.textContent).toContain('chữ thường không dấu');
    expect(r.container.querySelector('img')).toBeNull();
    expect(byText(r.container, 'button', 'Tải SVG')).toBeNull();
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('Tải SVG: tải tệp image/svg+xml tên theo nơi dùng và đợt thẻ', async () => {
    const blobs: Blob[] = [];
    // jsdom không có URL.createObjectURL/revokeObjectURL.
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: (b: Blob) => {
        blobs.push(b);
        return 'blob:qr';
      },
    });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });
    onTestFinished(() => {
      delete (URL as { createObjectURL?: unknown }).createObjectURL;
      delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
    });
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    const r = mount();
    typeInto(r.container.querySelector('input'), 'box-2026-11');
    click(byText(r.container, 'button', 'Tải SVG'));
    await flush();
    expect(names).toEqual(['tubu-qr-the-don-web-box-2026-11.svg']);
    expect(blobs[0]!.type).toBe('image/svg+xml');
    expect(await blobs[0]!.text()).toContain('shape-rendering="crispEdges"');
  });

  it('Tải PNG lỗi (trình duyệt không vẽ được): báo lỗi, không ném ra ngoài', async () => {
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) =>
      tag === 'canvas' ? { width: 0, height: 0, getContext: () => null } : realCreate(tag)) as typeof document.createElement);
    const r = mount();
    click(exactButton(r.container, 'Tải PNG'));
    await flush();
    expect(r.container.querySelector('[role="alert"]')!.textContent).toBe('Trình duyệt không vẽ được ảnh.');
  });

  it('có hai nút thẻ A6 đúng chữ của PO, trước nút "Chỉ mã QR"; tag sai thì không có nút nào', () => {
    const r = mount();
    const labels = Array.from(r.container.querySelectorAll('button'))
      .map((b) => b.textContent!.trim())
      .filter((t) => /A6|SVG|PNG/.test(t));
    expect(labels).toEqual(['Tải PNG thẻ A6 sẵn in (300 DPI)', 'In / Lưu PDF thẻ A6 (105×148 mm)', 'Tải SVG', 'Tải PNG']);
    typeInto(r.container.querySelector('input'), 'có dấu');
    expect(exactButton(r.container, 'Tải PNG thẻ A6 sẵn in (300 DPI)')).toBeNull();
    expect(exactButton(r.container, 'In / Lưu PDF thẻ A6 (105×148 mm)')).toBeNull();
  });

  it('Tải PNG thẻ A6: vẽ từ SVG của đúng nơi dùng rồi tải tệp tubu-the-a6-<nơi>-<đợt>.png', async () => {
    const png = new Blob(['png'], { type: 'image/png' });
    vi.mocked(insertQrCardPngBlob).mockResolvedValue(png);
    const blobs: Blob[] = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: (b: Blob) => (blobs.push(b), 'blob:card') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });
    onTestFinished(() => {
      delete (URL as { createObjectURL?: unknown }).createObjectURL;
      delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
    });
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    const r = mount();
    await flush();
    click(byText(r.container, 'button', 'Hội chợ'));
    typeInto(r.container.querySelector('input'), 'box-2026-11');
    click(exactButton(r.container, 'Tải PNG thẻ A6 sẵn in (300 DPI)'));
    await flush();
    expect(vi.mocked(insertQrCardPngBlob)).toHaveBeenCalledWith(sellerQrCardSvg(`${SITE_URL}/?utm_source=the-hoi-cho&card=box-2026-11`, { freeShipFrom: 199_000 }));
    expect(names).toEqual(['tubu-the-a6-the-hoi-cho-box-2026-11.png']);
    expect(blobs[0]).toBe(png);
  });

  it('Tải PNG thẻ A6 lỗi: báo lỗi, nút mở lại, không tải gì', async () => {
    vi.mocked(insertQrCardPngBlob).mockRejectedValue(new Error('Trình duyệt không dựng được ảnh thẻ.'));
    const r = mount();
    click(exactButton(r.container, 'Tải PNG thẻ A6 sẵn in (300 DPI)'));
    await flush();
    expect(r.container.querySelector('[role="alert"]')!.textContent).toBe('Trình duyệt không dựng được ảnh thẻ.');
    expect((exactButton(r.container, 'Tải PNG thẻ A6 sẵn in (300 DPI)') as HTMLButtonElement).disabled).toBe(false);
  });

  it('In / Lưu PDF: gửi SVG cỡ mm của đúng nơi dùng tới hộp thoại in; lỗi in thì báo lỗi', async () => {
    vi.mocked(printInsertQrCard).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Trình duyệt không mở được trang in.'));
    const r = mount();
    await flush();
    click(byText(r.container, 'button', 'Bán tại quầy'));
    click(exactButton(r.container, 'In / Lưu PDF thẻ A6 (105×148 mm)'));
    await flush();
    expect(vi.mocked(printInsertQrCard)).toHaveBeenCalledTimes(1);
    const svg = vi.mocked(printInsertQrCard).mock.calls[0]![0];
    expect(svg).toBe(sellerQrCardSvg(`${SITE_URL}/?utm_source=the-quay`, { unit: 'mm', freeShipFrom: 199_000 }));
    expect(svg).toContain('width="105mm" height="148mm"');
    expect(r.container.querySelector('[role="alert"]')).toBeNull();
    click(exactButton(r.container, 'In / Lưu PDF thẻ A6 (105×148 mm)'));
    await flush();
    expect(r.container.querySelector('[role="alert"]')!.textContent).toBe('Trình duyệt không mở được trang in.');
  });

  it('thẻ xem trước ghi mức miễn phí giao đang cấu hình; chưa biết mức thì không hứa', () => {
    const known = mount();
    expect(previewSvg(known.container)).toContain('từ 199.000đ được miễn phí giao');
    freeShipMock.mockReturnValue(null);
    const unknown = mount();
    expect(previewSvg(unknown.container)).not.toContain('miễn phí');
  });
});
