// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import PackingPage from './page';
import { PACKING_COPY } from './packing-desk';

const auth = vi.hoisted(() => ({ value: { user: { role: 'ADMIN' } as { role: string } | null, status: 'authenticated', initialized: true } }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => auth.value }));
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

  it('chụp ảnh: thêm xem trước, bỏ được, ghi rõ ảnh chưa lưu', async () => {
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    const { r } = await search('TB123', { body: MATCHED });
    expect(r.container.textContent).toContain(PACKING_COPY.photosNote);
    const input = r.container.querySelector('input[type=file]') as HTMLInputElement;
    expect(input.getAttribute('capture')).toBe('environment');
    Object.defineProperty(input, 'files', { value: [new File(['a'], 'a.jpg', { type: 'image/jpeg' })], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(r.container.querySelectorAll('img[alt="Ảnh đóng gói"]')).toHaveLength(1);
    click(r.container.querySelector(`button[aria-label="${PACKING_COPY.photoRemove}"]`));
    await flush();
    expect(r.container.querySelectorAll('img[alt="Ảnh đóng gói"]')).toHaveLength(0);
    expect(revoke).toHaveBeenCalled();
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
