// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLOWER_CARD_TEMPLATES, FLOWER_DELIVERY_SLOTS, validateFlowerOrder, type FlowerOrderInput } from '@tubutree/app-core/flower-zone';
import { FlowerOrderFields } from './flower-order-fields';

vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => ({}) }));

// 10:00 giờ VN ngày 2026-12-10 (03:00 UTC).
const NOW = new Date('2026-12-10T03:00:00Z');
const TODAY = '2026-12-10';
const TOMORROW = '2026-12-11';

let latest: FlowerOrderInput = {};
function Harness({ initial = {}, showErrors = false }: { initial?: FlowerOrderInput; showErrors?: boolean }) {
  const [v, setV] = useState<FlowerOrderInput>(initial);
  latest = v;
  return <FlowerOrderFields value={v} onChange={setV} showErrors={showErrors} />;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  latest = {};
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('FlowerOrderFields (Mini)', () => {
  it('hiện đủ sáu khung giao 2 giờ 08:00–20:00 và bốn câu chúc có sẵn', () => {
    render(<Harness initial={{ deliveryDate: TOMORROW }} />);
    expect(FLOWER_DELIVERY_SLOTS).toHaveLength(6);
    for (const s of FLOWER_DELIVERY_SLOTS) expect(screen.getByRole('button', { name: s.replace('-', ' – ') })).toBeTruthy();
    expect(FLOWER_CARD_TEMPLATES).toHaveLength(4);
    for (const t of FLOWER_CARD_TEMPLATES) expect(screen.getByRole('button', { name: t.label })).toBeTruthy();
  });

  it('chạm câu chúc điền thẳng vào lời chúc in thiệp', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Sinh nhật' }));
    expect(latest.cardMessage).toBe(FLOWER_CARD_TEMPLATES[0]!.text);
    expect(screen.getByRole('button', { name: 'Sinh nhật' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('chọn hôm nay lúc 10:00: khung bắt đầu trước 12:00 bị khoá, một dòng đếm ngược tới khung hoả tốc sớm nhất', () => {
    render(<Harness initial={{ deliveryDate: TODAY }} />);
    expect((screen.getByRole('button', { name: '08:00 – 10:00' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '10:00 – 12:00' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '12:00 – 14:00' }) as HTMLButtonElement).disabled).toBe(false);
    // Đúng 10:00 là hạn đặt khung 12:00 (máy chủ còn nhận tới hết phút này, làm biên), nên dòng mời khung 14:00.
    expect(screen.getByTestId('flower-express-hint').textContent).toBe('Đặt trong 2h00p nữa để giao hoả tốc khung 14:00 hôm nay');
  });

  it('chưa chọn ngày: không có dòng (lịch giao ở trang sản phẩm đã nói)', () => {
    vi.setSystemTime(new Date('2026-12-10T02:15:00Z'));
    render(<Harness />);
    expect(screen.queryByTestId('flower-express-hint')).toBeNull();
  });

  it('đổi ngày đọc giờ mới ngay, không dùng nhịp đồng hồ cũ: qua hạn 10:00 thì tự chọn khung 14:00', () => {
    vi.setSystemTime(new Date('2026-12-10T02:59:40Z')); // 09:59:40 giờ VN, lúc vẽ khung 12:00 còn kịp
    render(<Harness initial={{ deliveryDate: TOMORROW }} />);
    vi.setSystemTime(new Date('2026-12-10T03:00:10Z')); // 10:00:10, chưa tới nhịp vẽ lại
    fireEvent.change(screen.getByLabelText('Ngày giao'), { target: { value: TODAY } });
    expect(latest.deliverySlot).toBe('14:00-16:00');
  });

  it('đổi ngày sang hôm nay: tự chọn khung hoả tốc sớm nhất; khung đã chọn còn kịp thì giữ', () => {
    vi.setSystemTime(new Date('2026-12-10T02:15:00Z')); // 09:15 giờ VN
    const { unmount } = render(<Harness initial={{ deliveryDate: TOMORROW, deliverySlot: '08:00-10:00' }} />);
    fireEvent.change(screen.getByLabelText('Ngày giao'), { target: { value: TODAY } });
    expect(latest).toMatchObject({ deliveryDate: TODAY, deliverySlot: '12:00-14:00' });
    unmount();
    render(<Harness initial={{ deliveryDate: TOMORROW, deliverySlot: '16:00-18:00' }} />);
    fireEvent.change(screen.getByLabelText('Ngày giao'), { target: { value: TODAY } });
    expect(latest.deliverySlot).toBe('16:00-18:00');
  });

  it('chọn ngày mai: mọi khung mở, không có gợi ý hoả tốc', () => {
    render(<Harness initial={{ deliveryDate: TOMORROW }} />);
    for (const s of FLOWER_DELIVERY_SLOTS) expect((screen.getByRole('button', { name: s.replace('-', ' – ') }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByTestId('flower-express-hint')).toBeNull();
  });

  it('hết khung hôm nay (19:00) thì mời chọn ngày mai', () => {
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
    render(<Harness initial={{ deliveryDate: TODAY }} />);
    expect(screen.getByTestId('flower-express-hint').textContent).toContain('hết khung');
  });

  it('chưa bấm đặt thì không hiện lỗi; bấm đặt mà thiếu thì báo thiếu SĐT người nhận', () => {
    const { unmount } = render(<Harness />);
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    unmount();
    render(<Harness showErrors initial={{ recipientName: 'Lan', deliveryDate: TOMORROW, deliverySlot: '10:00-12:00' }} />);
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    expect(validateFlowerOrder(latest).ok).toBe(false);
  });

  it('nhập đủ tên, SĐT, ngày, khung thì hợp lệ', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Tên người nhận hoa'), { target: { value: 'Nguyễn Lan' } });
    fireEvent.change(screen.getByLabelText('Số điện thoại người nhận'), { target: { value: '0901234567' } });
    fireEvent.change(screen.getByLabelText('Ngày giao'), { target: { value: TOMORROW } });
    fireEvent.click(screen.getByRole('button', { name: '14:00 – 16:00' }));
    expect(latest.deliverySlot).toBe('14:00-16:00');
    expect(validateFlowerOrder(latest, NOW).ok).toBe(true);
  });
});
