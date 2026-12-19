import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { composeDescriptionSections } from '@tubutree/shared-types';
import { PdpDescription } from './pdp-info-blocks';

const SECTIONED = composeDescriptionSections({
  highlights: 'Không mùi hắc, an toàn cho bé.',
  usage: 'Pha 10ml với 1 lít nước.',
  faq: [{ q: 'Dùng cho máy rửa chén được không?', a: 'Được, dùng nửa liều.' }],
});

describe('PdpDescription (Mini)', () => {
  it('mô tả 5 mục: mỗi đề mục là tiêu đề, cặp Hỏi/Đáp thành câu hỏi đậm và câu đáp, không hiện "##", "Hỏi:", "Đáp:"', () => {
    const { container } = render(<PdpDescription text={SECTIONED} lead="Đoạn mở đầu" />);
    for (const t of ['Điểm nổi bật', 'Hướng dẫn sử dụng', 'Câu hỏi thường gặp']) expect(screen.getByRole('heading', { name: t })).toBeInTheDocument();
    expect(screen.getByText('Dùng cho máy rửa chén được không?').tagName).toBe('STRONG');
    const body = screen.getByTestId('pdp-description-body').textContent ?? '';
    expect(body).toContain('Được, dùng nửa liều.');
    expect(body).not.toMatch(/##|Hỏi\s*:|Đáp\s*:/);
    // Mô tả 5 mục đã có Điểm nổi bật riêng: không chèn đoạn mở đầu.
    expect(container.textContent).not.toContain('Đoạn mở đầu');
  });

  it('mô tả thường: đoạn mở đầu đứng trước, câu "Hỏi:" lẻ không có "Đáp:" giữ nguyên chữ', () => {
    render(<PdpDescription text={'Hỏi: chữ thường của chủ hàng'} lead="Đoạn mở đầu" />);
    const body = screen.getByTestId('pdp-description-body').textContent ?? '';
    expect(body.indexOf('Đoạn mở đầu')).toBe(0);
    expect(body).toContain('Hỏi: chữ thường của chủ hàng');
  });

  it('chỉ một dòng "## …": chưa phải mô tả 5 mục (như web), đoạn mở đầu vẫn hiện', () => {
    render(<PdpDescription text={'## Điểm nổi bật\nKhông mùi hắc.'} lead="Đoạn mở đầu" />);
    expect((screen.getByTestId('pdp-description-body').textContent ?? '').indexOf('Đoạn mở đầu')).toBe(0);
  });
});
