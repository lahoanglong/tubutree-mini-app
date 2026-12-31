// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';

// Chép ý recycle-rules.spec.tsx (Mini App, §14.2): thể lệ do admin soạn giữ xuống dòng, chưa có thì dòng chờ, lỗi có "Thử lại".
// Khác Mini App: trang công khai, thể lệ có sẵn từ server (ISR) thì không gọi API từ trình duyệt.

const state = vi.hoisted(() => ({ get: vi.fn(), phase: 'authenticated' as string }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => state.phase }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: state.get, post: vi.fn() } }));

import { ApiError } from '@/lib/client-api';
import { RecycleRulesView } from './recycle-rules-view';

let mounted: Rendered[] = [];
const mount = async (initialText?: string | null) => {
  const r = render(<RecycleRulesView initialText={initialText} />);
  mounted.push(r);
  await flush(6);
  return r.container;
};

beforeEach(() => {
  state.get.mockReset();
  state.phase = 'authenticated';
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/doi-rac/quy-dinh (§14.2)', () => {
  it('thể lệ có sẵn từ server: hiện ngay, giữ xuống dòng, không gọi API', async () => {
    const c = await mount('Điểm Xanh là ưu đãi cho khách.\nKhông đổi ra tiền.');
    const body = byText(c, 'div', 'Điểm Xanh là ưu đãi cho khách.')!;
    expect(body.className).toContain('whitespace-pre-line');
    expect(c.querySelectorAll('h1')).toHaveLength(1);
    expect(state.get).not.toHaveBeenCalledWith('/waste/rules');
  });

  const POINTS = [
    { id: 'p1', name: 'Kho thử', addressLine: '1 Đường Mẫu', communeName: 'Phường A', provinceName: 'TP.HCM' },
    { id: 'p2', name: 'Điểm thử', addressLine: '2 Đường Mẫu', communeName: 'Phường B', provinceName: 'TP.HCM' },
  ];

  it('nêu địa chỉ từng điểm nhận lấy từ /waste/points', async () => {
    state.get.mockImplementation(async (path: string) => (path === '/waste/points' ? POINTS : { text: 'Thể lệ.' }));
    const c = await mount('Thể lệ.');
    const box = c.querySelector('[data-testid="waste-point-addresses"]')!;
    expect(box.textContent).toContain('Kho thử');
    expect(box.textContent).toContain('1 Đường Mẫu, Phường A, TP.HCM');
    expect(box.textContent).toContain('2 Đường Mẫu, Phường B, TP.HCM');
  });

  it('khách chưa đăng nhập hoặc không đọc được điểm nhận: không có khối địa chỉ', async () => {
    state.phase = 'guest';
    state.get.mockResolvedValue(POINTS);
    const c = await mount('Thể lệ.');
    expect(state.get).not.toHaveBeenCalled();
    expect(c.querySelector('[data-testid="waste-point-addresses"]')).toBeNull();
  });

  it('chưa có thể lệ (null) → dòng "Thể lệ đang được cập nhật"', async () => {
    const c = await mount(null);
    expect(c.textContent).toContain('Thể lệ đang được cập nhật');
  });

  it('server không đọc được: tải từ trình duyệt qua /waste/rules', async () => {
    state.get.mockResolvedValue({ text: 'Từ trình duyệt' });
    const c = await mount();
    expect(state.get).toHaveBeenCalledWith('/waste/rules');
    expect(c.textContent).toContain('Từ trình duyệt');
  });

  it('lỗi → nút Thử lại gọi lại', async () => {
    state.get.mockRejectedValueOnce(new Error('mất mạng')).mockResolvedValue({ text: 'OK' });
    const c = await mount();
    expect(c.textContent).toContain('mất mạng');
    click(byText(c, 'button', 'Thử lại'));
    await flush(6);
    expect(c.textContent).toContain('OK');
  });

  it.each([
    [401, 'Unauthorized', 'Phiên đăng nhập đã hết hạn'],
    [403, 'Forbidden', 'không có quyền'],
  ])('lỗi %i: câu tiếng Việt, không in "%s" thô, không có Thử lại vô ích', async (status, raw, expected) => {
    state.get.mockRejectedValueOnce(new ApiError(raw, status));
    const c = await mount();
    expect(c.textContent).toContain(expected);
    expect(c.textContent).not.toContain(raw);
    expect(byText(c, 'button', 'Thử lại')).toBeNull();
  });
});

describe('/doi-rac/quy-dinh — khách chưa đăng nhập (công khai 100%)', () => {
  it('khách chưa đăng nhập vẫn xem được thể lệ công khai, không chặn cổng đăng nhập /dang-nhap', async () => {
    state.phase = 'guest';
    state.get.mockResolvedValueOnce({ text: 'Rửa sạch vỏ chai nhựa sạch và để khô trước khi gửi.' });
    const c = await mount();
    expect(c.textContent).toContain('Rửa sạch vỏ chai nhựa sạch và để khô trước khi gửi.');
    expect(c.querySelector('a[href^="/dang-nhap"]')).toBeNull();
  });
});

describe('/doi-rac/quy-dinh — diện mạo Mini App ở điện thoại', () => {
  it('đoạn thể lệ cỡ body-md như Mini App', async () => {
    const c = await mount('Thể lệ.');
    expect(byText(c, 'div', 'Thể lệ.')!.className).toContain('max-md:text-[length:var(--type-body-md-size)]');
  });
});
