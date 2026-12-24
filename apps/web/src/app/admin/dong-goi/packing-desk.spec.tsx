// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import PackingPage from './page';
import { PACKING_COPY } from './packing-desk';

const auth = vi.hoisted(() => ({ value: { user: { role: 'ADMIN' } as { role: string } | null, status: 'authenticated', initialized: true } }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => auth.value }));
vi.mock('@/lib/image-compress', () => ({ readAndCompressImage: async () => 'data:image/jpeg;base64,QUJD' }));
const camera = vi.hoisted(() => ({ onValues: (_values: string[]): boolean => false }));
vi.mock('@/lib/code-scan', () => ({
  useCameraAvailable: () => false,
  useCameraScan: (o: { onValues: (values: string[]) => boolean }) => {
    camera.onValues = o.onValues;
  },
}));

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

  describe('món cần đóng và nút "Đã đóng gói"', () => {
    const READY = {
      ...MATCHED,
      status: 'CONFIRMED',
      canPack: true,
      blockReason: null,
      items: [
        { name: 'Nước rửa chén bồ hòn', variant: 'Chai 500ml', quantity: 2, gift: false },
        { name: 'Túi vải', variant: null, quantity: 1, gift: true },
      ],
    };
    const packBtn = (r: Rendered) => byText(r.container, 'button', PACKING_COPY.packDone);
    const puts = (f: { calls: { url: string; init?: RequestInit }[] }) => f.calls.filter((c) => c.init?.method === 'PUT');

    async function open(status: Parameters<typeof mockFetch>[0][string], lookup: Parameters<typeof mockFetch>[0][string] = { body: READY }) {
      const f = mockFetch({ '/staff/packing/lookup': lookup, '/staff/packing/photos': { body: [] }, '/status': status });
      vi.stubGlobal('fetch', f.fn);
      const r = render(<PackingPage />);
      mounted.push(r);
      await flush();
      typeInto(r.container.querySelector('#packing-code'), 'TB123');
      click(byText(r.container, 'button', PACKING_COPY.lookup));
      await flush();
      return { r, f };
    }

    it('quét xong hiện từng món kèm số lượng và tổng, quà có nhãn, nút nằm ngay đó', async () => {
      const { r } = await open({ body: {} });
      const rows = [...r.container.querySelectorAll('[data-packing-items] li')].map((li) => li.textContent);
      expect(rows).toEqual(['2×Nước rửa chén bồ hònChai 500ml', '1×Túi vảiQuà tặng']);
      expect(r.container.textContent).toContain('Món trong đơn (3)');
      expect(packBtn(r)).not.toBeNull();
    });

    it('bấm hai lần liền: chỉ một lệnh PUT sang PACKED; xong thì báo đã đóng gói, mất nút, ô mã trống để quét đơn kế', async () => {
      const { r, f } = await open({ body: { code: 'TB123', status: 'PACKED' } });
      const b = packBtn(r);
      click(b);
      click(b);
      await flush();
      expect(puts(f)).toHaveLength(1);
      expect(puts(f)[0]!.url).toContain('/admin/orders/TB123/status');
      expect(JSON.parse(String(puts(f)[0]!.init?.body))).toEqual({ status: 'PACKED' });
      expect(r.container.querySelector('[data-packing-order] [role="status"]')!.textContent).toContain('Đã đóng gói đơn TB123');
      expect(packBtn(r)).toBeNull();
      expect(r.container.querySelector<HTMLInputElement>('#packing-code')!.value).toBe('');
    });

    it('đơn không đóng gói được: hiện lý do máy chủ trả, không có nút', async () => {
      const { r } = await open({ body: {} }, { body: { ...READY, status: 'CANCELLED', canPack: false, blockReason: 'Đơn TB123 đã huỷ: không soạn, không đóng gói.' } });
      expect(r.container.querySelector('[data-packing-order] [role="alert"]')!.textContent).toContain('Đơn TB123 đã huỷ');
      expect(packBtn(r)).toBeNull();
    });

    it('đơn vừa bị huỷ ở nơi khác (400): hiện lời máy chủ, tra lại đơn và bỏ nút', async () => {
      let n = 0;
      const { r } = await open({ status: 400, body: { message: 'Đơn đang ở «Đã huỷ», không chuyển sang «Đang đóng gói» được.' } }, () => {
        n += 1;
        return { body: n === 1 ? READY : { ...READY, status: 'CANCELLED', canPack: false, blockReason: 'Đơn TB123 đã huỷ.' } };
      });
      click(packBtn(r));
      await flush(8);
      expect(r.container.textContent).toContain('Đơn đang ở «Đã huỷ»');
      expect(n).toBe(2);
      expect(packBtn(r)).toBeNull();
    });

    it('mất mạng hoặc lỗi máy chủ: báo lỗi, nút còn đó và bấm lại được', async () => {
      let n = 0;
      const { r, f } = await open(() => ((n += 1) === 1 ? { status: 500, body: { message: 'x' } } : { body: { code: 'TB123', status: 'PACKED' } }));
      click(packBtn(r));
      await flush();
      expect(r.container.querySelector('[data-packing-order] [role="alert"]')).not.toBeNull();
      click(packBtn(r));
      await flush();
      expect(puts(f)).toHaveLength(2);
      expect(r.container.textContent).toContain('Đã đóng gói đơn TB123');
      expect(r.container.querySelector('[data-packing-order] [role="alert"]')).toBeNull();
    });

    it('quét đơn khác khi lệnh trước chưa xong: kết quả đơn trước không đè lên đơn đang xem', async () => {
      const f = mockFetch({ '/staff/packing/photos': { body: [] } });
      let finish: (r: Response) => void = () => undefined;
      vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
        const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
        if (init?.method === 'PUT') return new Promise<Response>((res) => (finish = res));
        if (url.includes('/lookup')) return Promise.resolve(json(url.includes('TB999') ? { ...READY, code: 'TB999' } : READY));
        return f.fn(url, init);
      });
      const r = render(<PackingPage />);
      mounted.push(r);
      await flush();
      const go = async (code: string) => {
        typeInto(r.container.querySelector('#packing-code'), code);
        click(byText(r.container, 'button', PACKING_COPY.lookup));
        await flush();
      };
      await go('TB123');
      click(packBtn(r));
      await go('TB999');
      finish(new Response(JSON.stringify({ code: 'TB123', status: 'PACKED' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      await flush();
      const card = r.container.querySelector('[data-packing-order]')!;
      expect(card.textContent).toContain('TB999');
      expect(card.textContent).not.toContain('Đã đóng gói đơn');
      expect(packBtn(r)).not.toBeNull();
    });

    const A = 'TB2612150001';
    const B = 'TB2612150002';
    /** Mỗi lượt tra và mỗi lệnh PUT treo lại tới khi test trả lời, để dựng đúng thứ tự về muộn. */
    async function openHeld() {
      const lookups: Record<string, (r: Response) => void> = {};
      const packs: Record<string, (r: Response) => void> = {};
      vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
        if (init?.method === 'PUT') return new Promise<Response>((res) => (packs[/orders\/([^/]+)\/status/.exec(url)![1]!] = res));
        if (url.includes('/lookup')) return new Promise<Response>((res) => (lookups[/code=([^&]+)/.exec(url)![1]!] = res));
        return Promise.resolve(reply([]));
      });
      const r = render(<PackingPage />);
      mounted.push(r);
      await flush();
      const scan = async (code: string) => {
        await act(async () => {
          camera.onValues([code]);
        });
        await flush();
      };
      const answer = async (send: (r: Response) => void, res: Response) => {
        send(res);
        await flush(8);
      };
      return { r, lookups, packs, scan, answer };
    }
    const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

    it('đã quét sang đơn khác mà lệnh của đơn trước bị từ chối: báo rõ mã đơn chưa đóng gói được, đơn đang xem giữ nguyên', async () => {
      const { r, lookups, packs, scan, answer } = await openHeld();
      await scan(A);
      await answer(lookups[A]!, reply({ ...READY, code: A }));
      click(packBtn(r));
      await flush();
      await scan(B);
      await answer(lookups[B]!, reply({ ...READY, code: B }));
      await answer(packs[A]!, reply({ message: 'Đơn đang ở «Đã huỷ».' }, 400));
      const alert = r.container.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain(`Đơn ${A} chưa đóng gói được`);
      expect(alert?.textContent).toContain('Đơn đang ở «Đã huỷ»');
      expect(r.container.querySelector('[data-packing-order]')!.textContent).toContain(B);
      expect(packBtn(r)).not.toBeNull();

      await scan(A);
      await answer(lookups[A]!, reply({ ...READY, code: A, status: 'CANCELLED', canPack: false, blockReason: `Đơn ${A} đã huỷ.` }));
      expect(r.container.textContent).not.toContain('chưa đóng gói được');
    });

    it.each([
      ['khớp đơn', () => reply({ ...READY, code: A })],
      ['lỗi', () => reply({ message: 'x' }, 500)],
    ])('quét đơn B khi đơn A còn đang tra, A về sau (%s): màn vẫn là đơn B', async (_n, late) => {
      const { r, lookups, scan, answer } = await openHeld();
      await scan(A);
      await scan(B);
      await answer(lookups[B]!, reply({ ...READY, code: B }));
      await answer(lookups[A]!, late());
      expect(r.container.querySelector('[data-packing-order]')?.textContent).toContain(B);
      expect(r.container.textContent).not.toContain(PACKING_COPY.failed);
    });

    it('API cũ chưa trả món và quyền đóng gói: vẫn hiện số dòng hàng, không có nút', async () => {
      const { r } = await open({ body: {} }, { body: { ...MATCHED, status: 'CONFIRMED' } });
      expect(r.container.querySelector('[data-packing-order]')!.textContent).toContain('Số dòng hàng');
      expect(packBtn(r)).toBeNull();
    });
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
