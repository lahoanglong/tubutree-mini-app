// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { NotificationPreviewPanel, sortPreview } from './notification-preview-panel';
import { byText, click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import type { NotificationPreviewItem, NotificationPreviewReport } from '@/lib/admin-client';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
});

const ok = (code: string): NotificationPreviewItem => ({ kind: 'template', code, channel: 'INAPP', subject: null, text: `Nội dung ${code}`, textWithoutNotes: null, problems: [] });
const bad = (code: string): NotificationPreviewItem => ({ ...ok(code), problems: ['Bản đầy đủ: có hai dấu cách liền nhau (biến rỗng làm hở chỗ)'] });
const REPORT: NotificationPreviewReport = {
  items: [ok('A_OK'), bad('Z_BAD'), { ...ok('M_NOTE'), textWithoutNotes: 'Nội dung M_NOTE khi để trống' }, { kind: 'email', code: 'EMAIL_OTP', channel: 'EMAIL', subject: '123456 là mã', text: 'Chào bạn', textWithoutNotes: null, problems: [] }],
  summary: { total: 4, withProblems: 1 },
};

function setup(report: NotificationPreviewReport | { status: number }, props: { defaultOpen?: boolean } = {}) {
  const api = mockFetch({ '/admin/notification-templates/preview': 'status' in report ? { status: report.status, body: { message: 'lỗi' } } : { body: report } });
  vi.stubGlobal('fetch', vi.fn(api.fn));
  const r = render(<NotificationPreviewPanel {...props} />);
  mounted.push(r);
  return { ...r, calls: api.calls };
}

describe('sortPreview', () => {
  it('chỉ tin có vấn đề, hoặc tất cả với tin có vấn đề lên đầu rồi theo mã', () => {
    expect(sortPreview(REPORT.items, true).map((i) => i.code)).toEqual(['Z_BAD']);
    expect(sortPreview(REPORT.items, false).map((i) => i.code)).toEqual(['Z_BAD', 'A_OK', 'EMAIL_OTP', 'M_NOTE']);
  });
});

describe('NotificationPreviewPanel', () => {
  it('đóng mặc định và KHÔNG gọi API; bấm mở mới tải', async () => {
    const { container, calls } = setup(REPORT);
    await flush();
    expect(calls).toHaveLength(0);
    expect(container.querySelector('li[data-preview-code]')).toBeNull();
    click(byText(container, 'button', 'Xem trước & kiểm tra mọi tin gửi khách'));
    await flush(6);
    expect(calls).toHaveLength(1);
    expect(container.textContent).toContain('1 / 4 tin có vấn đề');
    expect(container.textContent).toContain('dữ liệu giả');
  });

  it('mặc định chỉ hiện tin có vấn đề, kèm lý do; "Tất cả" hiện đủ và có bản "khi câu ghi chú để trống" và tiêu đề email', async () => {
    const { container } = setup(REPORT);
    click(byText(container, 'button', 'Xem trước & kiểm tra mọi tin gửi khách'));
    await flush(6);
    const codes = () => [...container.querySelectorAll('li[data-preview-code]')].map((li) => li.getAttribute('data-preview-code'));
    expect(codes()).toEqual(['Z_BAD']);
    expect(container.textContent).toContain('hai dấu cách liền nhau');
    click(byText(container, 'button', 'Tất cả'));
    await flush();
    expect(codes()).toEqual(['Z_BAD', 'A_OK', 'EMAIL_OTP', 'M_NOTE']);
    expect(container.textContent).toContain('Khi câu ghi chú để trống: Nội dung M_NOTE khi để trống');
    expect(container.textContent).toContain('Tiêu đề: 123456 là mã');
  });

  it('dòng tin gọi bằng tên thường ngày, không in mã; `defaultOpen` thì mở sẵn và tải ngay', async () => {
    const { container, calls } = setup({ items: [bad('ORDER_CONFIRMED'), { ...bad('EMAIL_OTP (mã đăng nhập)'), kind: 'email' }], summary: { total: 2, withProblems: 2 } }, { defaultOpen: true });
    await flush(6);
    expect(calls).toHaveLength(1);
    const names = [...container.querySelectorAll('li[data-preview-code] [data-name]')].map((e) => e.textContent);
    expect(names).toEqual(['Thư mã đăng nhập', 'Đã nhận đơn']);
  });

  it('không có vấn đề: nói rõ, không liệt kê tin nào ở chế độ "chỉ vấn đề"', async () => {
    const { container } = setup({ items: [ok('A')], summary: { total: 1, withProblems: 0 } });
    click(byText(container, 'button', 'Xem trước & kiểm tra mọi tin gửi khách'));
    await flush(6);
    expect(container.textContent).toContain('1 tin, không thấy vấn đề');
    expect(container.textContent).toContain('Không có tin nào có vấn đề.');
  });

  it('lỗi tải: báo trong khối, không sập trang', async () => {
    const { container } = setup({ status: 500 });
    click(byText(container, 'button', 'Xem trước & kiểm tra mọi tin gửi khách'));
    await flush(6);
    expect(container.textContent).toContain('Không tải được bản xem trước.');
  });
});
