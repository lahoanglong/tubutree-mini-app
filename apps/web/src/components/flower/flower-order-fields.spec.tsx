// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { click, flush, render } from '@/test-utils/dom';
import { FLOWER_CARD_TEMPLATES } from '@tubutree/app-core/flower-zone';
import { FLOWER_DRAFT_KEY, FlowerOrderFields } from './flower-order-fields';

const setValue = (el: Element, v: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
const tomorrow = () => new Date(Date.now() + 7 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);

beforeEach(() => window.sessionStorage.clear());
afterEach(() => vi.useRealTimers());

describe('FlowerOrderFields', () => {
  it('bỏ trống: báo lỗi từng ô, không lưu nháp', async () => {
    const { container } = render(<FlowerOrderFields />);
    await act(async () => { click(container.querySelector('button[type="submit"]')!); });
    await flush();
    expect(container.querySelectorAll('[role="alert"]').length).toBe(4);
    expect(window.sessionStorage.getItem(FLOWER_DRAFT_KEY)).toBeNull();
  });

  it('đủ ô: lưu nháp đã chuẩn hoá, lời chúc tuỳ chọn, hiện câu đã lưu', async () => {
    const { container } = render(<FlowerOrderFields />);
    await act(async () => {
      setValue(container.querySelector('textarea')!, 'Chúc mừng!');
      setValue(container.querySelector('input[autocomplete="off"]:not([type])')!, ' Lan  Nguyễn ');
      setValue(container.querySelector('input[type="tel"]')!, '+84912345678');
      setValue(container.querySelector('input[type="date"]')!, tomorrow());
      click(container.querySelector('input[type="radio"][value="10:00-12:00"]')!);
      click(container.querySelector('input[type="checkbox"]')!);
    });
    await act(async () => { click(container.querySelector('button[type="submit"]')!); });
    await flush();
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Đã lưu');
    expect(JSON.parse(window.sessionStorage.getItem(FLOWER_DRAFT_KEY)!)).toMatchObject({ cardMessage: 'Chúc mừng!', recipientName: 'Lan Nguyễn', recipientPhone: '0912345678', deliverySlot: '10:00-12:00', photoBeforeDelivery: true });
  });

  it('xem trước thiệp ngay dưới ô lời chúc: theo từng chữ khách gõ, theo tên người nhận, và khi bấm câu chúc có sẵn; chưa gõ thì ghi thiệp để trống', async () => {
    const { container } = render(<FlowerOrderFields />);
    const preview = () => container.querySelector('[data-testid="flower-card-preview"]')!;
    expect(preview().textContent).toContain('Thiệp để trống');
    await act(async () => {
      setValue(container.querySelector('textarea')!, 'Chúc mừng khai trương');
      setValue(container.querySelector('input[autocomplete="off"]:not([type])')!, 'Mai');
    });
    expect(preview().querySelector('.fz-card-body')!.textContent).toBe('Chúc mừng khai trương');
    expect(preview().querySelector('.fz-card-to')!.textContent).toBe('Gửi Mai');
    const chip = container.querySelector<HTMLButtonElement>('.fz-chips button')!;
    await act(async () => { click(chip); });
    expect(preview().querySelector('.fz-card-body')!.textContent).toBe((container.querySelector('textarea') as HTMLTextAreaElement).value);
    // preview đứng ngay sau bộ đếm ký tự (cùng nhóm ô lời chúc), trước ô tên người nhận
    const count = container.querySelector('.fz-count')!;
    expect(count.nextElementSibling).toBe(preview());
  });

  it('đếm ký tự lời chúc', async () => {
    const { container } = render(<FlowerOrderFields />);
    await act(async () => { setValue(container.querySelector('textarea')!, 'abc'); });
    expect(container.textContent).toContain('3/200');
  });
});

import { readFlowerDraft } from './flower-order-fields';

describe('FlowerOrderFields — chế độ thanh toán', () => {
  it('không có nút lưu; báo giá trị lên cha mỗi lần đổi ô; lỗi chỉ hiện khi cha bật showErrors', async () => {
    const onInput = vi.fn();
    const { container } = render(<FlowerOrderFields mode="checkout" onInput={onInput} />);
    expect(container.querySelector('button[type="submit"]')).toBeNull();
    expect(container.querySelectorAll('[role="alert"]').length).toBe(0);
    await act(async () => { setValue(container.querySelector('input[type="tel"]')!, '0912345678'); });
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ recipientPhone: '0912345678' }));
    await act(async () => { click(container.querySelector('input[type="radio"][value="16:00-18:00"]')!); });
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ recipientPhone: '0912345678', deliverySlot: '16:00-18:00' }));
    const shown = render(<FlowerOrderFields mode="checkout" onInput={onInput} showErrors />);
    expect(shown.container.querySelectorAll('[role="alert"]').length).toBeGreaterThan(0);
  });

  it('điền sẵn từ nháp; readFlowerDraft đọc nháp đã lưu, hỏng thì rỗng', () => {
    window.sessionStorage.setItem(FLOWER_DRAFT_KEY, JSON.stringify({ recipientName: 'Lan', deliverySlot: '10:00-12:00', photoBeforeDelivery: true }));
    expect(readFlowerDraft()).toMatchObject({ recipientName: 'Lan', deliverySlot: '10:00-12:00', photoBeforeDelivery: true });
    window.sessionStorage.setItem(FLOWER_DRAFT_KEY, '{not json');
    expect(readFlowerDraft()).toEqual({});
    const { container } = render(<FlowerOrderFields mode="checkout" initial={{ recipientName: 'Hoa', deliverySlot: '08:00-10:00' }} />);
    expect((container.querySelector('input[autocomplete="off"]:not([type])') as HTMLInputElement).value).toBe('Hoa');
    expect((container.querySelector('input[type="radio"][value="08:00-10:00"]') as HTMLInputElement).checked).toBe(true);
  });

  it('ô ngày giao có giới hạn hôm nay..+30 ngày; ngày mai thì mọi khung giờ chọn được', async () => {
    const { container } = render(<FlowerOrderFields />);
    const date = container.querySelector('input[type="date"]') as HTMLInputElement;
    const vn = (n: number) => new Date(Date.now() + 7 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
    expect(date.min).toBe(vn(0));
    expect(date.max).toBe(vn(30));
    await act(async () => { setValue(date, tomorrow()); });
    const radios = [...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.length).toBeGreaterThan(0);
    expect(radios.every((r) => !r.disabled)).toBe(true);
  });

  it('chọn hôm nay: khung giờ đã qua hoặc chưa đủ thời gian chuẩn bị bị khoá (cùng luật máy chủ)', async () => {
    // 11:00 giờ Việt Nam cố định: không phụ thuộc giờ chạy test; khung bắt đầu từ 13:00 trở đi mới còn mở (chuẩn bị 120 phút).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-07T04:00:00Z'));
    const { container } = render(<FlowerOrderFields />);
    const today = '2026-12-07';
    await act(async () => { setValue(container.querySelector('input[type="date"]')!, today); });
    const radios = [...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    const byValue = Object.fromEntries(radios.map((r) => [r.value, r.disabled]));
    expect(byValue).toEqual({ '08:00-10:00': true, '10:00-12:00': true, '12:00-14:00': true, '14:00-16:00': false, '16:00-18:00': false, '18:00-20:00': false });
  });

  it('hôm nay: dòng gợi ý hoả tốc; hết khung thì mời chọn ngày mai; ngày khác: không có dòng', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-07T04:00:00Z')); // 11:00 giờ VN
    const { container } = render(<FlowerOrderFields />);
    await act(async () => { setValue(container.querySelector('input[type="date"]')!, '2026-12-07'); });
    expect(container.querySelector('[data-testid="flower-express-hint"]')!.textContent).toContain('ít nhất 2 giờ');
    await act(async () => { setValue(container.querySelector('input[type="date"]')!, '2026-12-08'); });
    expect(container.querySelector('[data-testid="flower-express-hint"]')).toBeNull();
    vi.setSystemTime(new Date('2026-12-07T13:30:00Z')); // 20:30 giờ VN: hết khung
    const late = render(<FlowerOrderFields />);
    await act(async () => { setValue(late.container.querySelector('input[type="date"]')!, '2026-12-07'); });
    expect(late.container.querySelector('[data-testid="flower-express-hint"]')!.textContent).toContain('chọn ngày mai');
  });

  it('bốn câu chúc nhanh: chạm một câu điền vào ô lời chúc và báo lên cha; chạm lại câu khác thì thay', async () => {
    const onInput = vi.fn();
    const { container } = render(<FlowerOrderFields mode="checkout" onInput={onInput} />);
    const chips = [...container.querySelectorAll<HTMLButtonElement>('.fz-chip')];
    expect(chips.map((c) => c.textContent)).toEqual(['Sinh nhật', 'Khai trương', 'Cảm ơn', 'Chúc sức khoẻ']);
    await act(async () => { click(chips[0]!); });
    expect(container.querySelector<HTMLTextAreaElement>('textarea')!.value).toContain('sinh nhật');
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ cardMessage: expect.stringContaining('sinh nhật') }));
    expect(chips[0]!.getAttribute('aria-pressed')).toBe('true');
    await act(async () => { click(chips[1]!); });
    expect(container.querySelector<HTMLTextAreaElement>('textarea')!.value).toContain('khai trương');
  });

  it('mẫu lời chúc: bấm chip điền vào thiệp, vẫn sửa được, đếm ký tự theo mẫu', async () => {
    const { container } = render(<FlowerOrderFields />);
    const chips = container.querySelectorAll('button[data-card-template]');
    expect(chips.length).toBeGreaterThanOrEqual(4);
    await act(async () => { click(chips[0]!); });
    const ta = container.querySelector('textarea')!;
    expect(ta.value).toBe(FLOWER_CARD_TEMPLATES[0].text);
    expect(container.textContent).toContain(`${[...FLOWER_CARD_TEMPLATES[0].text].length}/200`);
    await act(async () => { setValue(ta, 'Sửa lại'); });
    expect(ta.value).toBe('Sửa lại');
  });

  it('ẩn người tặng: ô thứ hai, mặc định tắt, bật thì lưu nháp và báo lên cha', async () => {
    const onInput = vi.fn();
    const { container } = render(<FlowerOrderFields mode="checkout" onInput={onInput} />);
    const boxes = container.querySelectorAll('input[type="checkbox"]');
    expect(boxes.length).toBe(2);
    expect((boxes[1] as HTMLInputElement).checked).toBe(false);
    await act(async () => { click(boxes[1]!); });
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ hideSender: true, photoBeforeDelivery: false }));
  });

  it('nháp cũ có hideSender được đọc lại', () => {
    window.sessionStorage.setItem(FLOWER_DRAFT_KEY, JSON.stringify({ recipientName: 'Lan', hideSender: true }));
    expect(readFlowerDraft()).toMatchObject({ hideSender: true });
  });
});
