// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';
import { FlowerCardPreview } from './flower-card-preview';

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});
const mount = (props: { message: string; recipientName?: string }) => {
  mounted = render(<FlowerCardPreview {...props} />);
  return mounted.container;
};

describe('FlowerCardPreview (xem trước thiệp, chỉ hiển thị)', () => {
  it('hiện đúng lời chúc khách gõ (cắt trắng đầu cuối, giữ xuống dòng), người nhận và tên tiệm', () => {
    const c = mount({ message: '  Chúc mừng sinh nhật!\nThật nhiều niềm vui.  ', recipientName: ' Lan ' });
    expect(c.querySelector('.fz-card-body')!.textContent).toBe('Chúc mừng sinh nhật!\nThật nhiều niềm vui.');
    expect(c.querySelector('.fz-card-to')!.textContent).toBe('Gửi Lan');
    expect(c.querySelector('.fz-card-from')!.textContent).toBe('La Vie Est Belle');
    expect(c.querySelector('.fz-card-sheet')!.getAttribute('data-empty')).toBeNull();
  });
  it('chưa nhập lời chúc: nói rõ thiệp để trống, không bịa lời mẫu; không có tên người nhận thì bỏ dòng "Gửi"', () => {
    const c = mount({ message: '   ' });
    expect(c.querySelector('.fz-card-body')!.textContent).toContain('Thiệp để trống');
    expect(c.querySelector('.fz-card-sheet')!.getAttribute('data-empty')).toBe('true');
    expect(c.querySelector('.fz-card-to')).toBeNull();
  });
  it('lời chúc là chữ thường, không chèn HTML (tránh XSS)', () => {
    const c = mount({ message: '<img src=x onerror=alert(1)>' });
    expect(c.querySelector('img')).toBeNull();
    expect(c.querySelector('.fz-card-body')!.textContent).toBe('<img src=x onerror=alert(1)>');
  });
  it('có tên vùng cho trình đọc màn hình (figure có nhãn) và không có điều khiển nào (không nút, ô nhập)', () => {
    const c = mount({ message: 'Cảm ơn' });
    expect(c.querySelector('figure')!.getAttribute('aria-label')).toBe('Xem trước tấm thiệp');
    expect(c.querySelectorAll('button, input, textarea, a')).toHaveLength(0);
  });
});
