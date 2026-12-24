// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import PackingPage from './page';
import { PACKING_COPY } from './packing-desk';

const auth = vi.hoisted(() => ({ value: { user: { role: 'ADMIN' } as { role: string } | null, status: 'authenticated', initialized: true } }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => auth.value }));
vi.mock('@/lib/image-compress', () => ({ readAndCompressImage: async () => 'data:image/jpeg;base64,QUJD' }));
vi.mock('@/lib/code-scan', () => ({ useCameraAvailable: () => false, useCameraScan: () => undefined }));

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  auth.value = { user: { role: 'ADMIN' }, status: 'authenticated', initialized: true };
});

const MATCHED = { result: 'MATCHED', kind: 'ORDER', code: 'TB123', channel: 'checkout', status: 'PROCESSING', itemCount: 3, pancakeOrderId: null };

async function search(code: string, route: { status?: number; body: unknown }) {
  const f = mockFetch({ '/staff/packing/lookup': route });
  vi.stubGlobal('fetch', f.fn);
  const r = render(<PackingPage />);
  mounted.push(r);
  await flush();
  typeInto(r.container.querySelector('#packing-code'), code);
  click(byText(r.container, 'button', PACKING_COPY.lookup));
  await flush();
  return { r, f };
}

describe('Quét đóng gói', () => {
  it('mã khớp: hiện loại, mã, trạng thái, số dòng và gọi API với mã đã mã hoá', async () => {
    const { r, f } = await search('TB 123', { body: MATCHED });
    const card = r.container.querySelector('[data-packing-order]')!;
    expect(card.textContent).toContain('Đơn web Tubu');
    expect(card.textContent).toContain('TB123');
    expect(card.textContent).toContain('PROCESSING');
    expect(card.textContent).toContain('3');
    expect(JSON.stringify(f.calls.map((c) => c.url))).toContain('code=TB%20123');
  });

  it('trạng thái đơn hiện chữ tiếng Việt như màn Đơn hàng, không in mã CONFIRMED', async () => {
    const { r } = await search('TB123', { body: { ...MATCHED, status: 'CONFIRMED' } });
    const card = r.container.querySelector('[data-packing-order]')!;
    expect(card.textContent).toContain('Đã xác nhận');
    expect(card.textContent).not.toContain('CONFIRMED');
  });

  it('đơn sàn hiện "Chưa giao xong" thay cho mã OPEN', async () => {
    const { r } = await search('SPX1', { body: { ...MATCHED, kind: 'EXTERNAL_ORDER', code: 'SPX1', channel: 'shopee', status: 'OPEN' } });
    const card = r.container.querySelector('[data-packing-order]')!;
    expect(card.textContent).toContain('Chưa giao xong');
    expect(card.textContent).not.toContain('OPEN');
  });

  it('mã không khớp: nhắc kiểm lại mã, không hiện thẻ đơn', async () => {
    const { r } = await search('XYZ', { body: { result: 'UNMATCHED' } });
    expect(r.container.textContent).toContain(PACKING_COPY.unmatched);
    expect(r.container.querySelector('[data-packing-order]')).toBeNull();
  });

  it('cờ tắt (404): báo màn đang tắt', async () => {
    const { r } = await search('TB1', { status: 404, body: { message: 'Not Found' } });
    expect(r.container.textContent).toContain(PACKING_COPY.disabled);
  });

  it('lỗi máy chủ: báo không tra được', async () => {
    const { r } = await search('TB1', { status: 500, body: { message: 'x' } });
    expect(r.container.textContent).toContain(PACKING_COPY.failed);
  });

  describe('ảnh đóng gói (lưu thật)', () => {
    const SIG = { enabled: true, cloudName: 'demo', apiKey: 'k', timestamp: 1, publicId: 'packing/t/TB123/abc', signature: 'sig', resourceType: 'image', overwrite: 'false', allowedFormats: 'jpg' };
    const SAVED = { id: 'P1', url: 'https://res.cloudinary.com/demo/image/upload/packing/t/TB123/abc.jpg', createdAt: '2026-12-13T01:00:00Z', mine: true };

    async function openWith(opts: { sign?: unknown; saveStatus?: number; cloudOk?: boolean; existing?: unknown[]; listStatus?: number }) {
      const cloud = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(opts.cloudOk === false ? {} : { secure_url: SAVED.url }), { status: opts.cloudOk === false ? 400 : 200 }));
      const f = mockFetch({
        '/staff/packing/lookup': { body: MATCHED },
        '/upload-signature': { body: opts.sign ?? SIG },
        '/staff/packing/photos': (init) => (init?.method === 'POST' ? { status: opts.saveStatus ?? 200, body: opts.saveStatus && opts.saveStatus >= 400 ? { message: 'x' } : SAVED } : { status: opts.listStatus ?? 200, body: opts.existing ?? [] }),
      });
      vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (url.startsWith('https://api.cloudinary.com') ? cloud(url, init) : f.fn(url, init)));
      const r = render(<PackingPage />);
      mounted.push(r);
      await flush();
      typeInto(r.container.querySelector('#packing-code'), 'TB123');
      click(byText(r.container, 'button', PACKING_COPY.lookup));
      await flush(8);
      return { r, f, cloud };
    }
    const pick = async (r: Rendered) => {
      const input = r.container.querySelector('input[type=file]') as HTMLInputElement;
      expect(input.getAttribute('capture')).toBe('environment');
      Object.defineProperty(input, 'files', { value: [new File(['a'], 'a.jpg', { type: 'image/jpeg' })], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await flush(15);
    };

    it('hiện ảnh đã lưu của đơn khi tra mã', async () => {
      const { r } = await openWith({ existing: [SAVED] });
      expect(r.container.querySelectorAll('img[alt="Ảnh đóng gói"]')).toHaveLength(1);
      expect(r.container.textContent).toContain(PACKING_COPY.photosNote);
    });

    it('chụp: xin chữ ký bằng mã chuẩn hoá, tải lên Cloudinary kèm chữ ký, lưu URL, hiện ảnh', async () => {
      const { r, f, cloud } = await openWith({});
      await pick(r);
      const sign = f.calls.find((c) => c.url.includes('/upload-signature'))!;
      expect(JSON.parse(String(sign.init?.body))).toEqual({ code: 'TB123' });
      const form = (cloud.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
      expect(form.get('signature')).toBe('sig');
      expect(form.get('public_id')).toBe(SIG.publicId);
      expect(form.get('upload_preset')).toBeNull();
      const save = f.calls.find((c) => c.url.includes('/staff/packing/photos') && c.init?.method === 'POST' && !c.url.includes('signature'))!;
      expect(JSON.parse(String(save.init?.body))).toEqual({ code: 'TB123', url: SAVED.url });
      expect(r.container.querySelectorAll('img[alt="Ảnh đóng gói"]')).toHaveLength(1);
      expect(r.container.textContent).toContain(PACKING_COPY.photoSaved);
    });

    it.each([
      ['thiếu khoá Cloudinary', { sign: { enabled: false } }, PACKING_COPY.photoFailUnconfigured],
      ['Cloudinary từ chối', { cloudOk: false }, PACKING_COPY.photoFailUpload],
      ['máy chủ không ghi được', { saveStatus: 500 }, PACKING_COPY.photoFailSave],
      ['đơn đủ ảnh (409)', { saveStatus: 409 }, PACKING_COPY.photoFailFull],
    ])('lỗi %s: báo đúng chữ, không thêm ảnh giả', async (_n, opts, text) => {
      const { r } = await openWith(opts as never);
      await pick(r);
      expect(r.container.querySelector('[role="alert"]')?.textContent).toBe(text);
      expect(r.container.querySelectorAll('img[alt="Ảnh đóng gói"]')).toHaveLength(0);
    });

    it('không tải được danh sách ảnh: báo lỗi nhưng vẫn chụp được', async () => {
      const { r } = await openWith({ listStatus: 500 });
      expect(r.container.querySelector('[role="alert"]')?.textContent).toBe(PACKING_COPY.photosLoadFailed);
      expect(r.container.querySelector('input[type=file]')).not.toBeNull();
    });

    it('đủ 10 ảnh: ẩn nút chụp', async () => {
      const ten = Array.from({ length: 10 }, (_, i) => ({ ...SAVED, id: `P${i}`, url: `${SAVED.url}${i}` }));
      const { r } = await openWith({ existing: ten });
      expect(r.container.querySelector('input[type=file]')).toBeNull();
    });
  });

  it('nhân viên không có nhóm KHO bị chặn; không đăng nhập thì mời đăng nhập', async () => {
    auth.value = { user: { role: 'CUSTOMER' }, status: 'authenticated', initialized: true };
    const r = render(<PackingPage />);
    mounted.push(r);
    await flush();
    expect(r.container.textContent).toContain('Chỉ quản trị viên và nhân viên kho');
    expect(r.container.querySelector('#packing-code')).toBeNull();
  });
});
