// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { click, flush, render } from '@/test-utils/dom';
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

  it('đếm ký tự lời chúc', async () => {
    const { container } = render(<FlowerOrderFields />);
    await act(async () => { setValue(container.querySelector('textarea')!, 'abc'); });
    expect(container.textContent).toContain('3/200');
  });
});

import { vi } from 'vitest';
import { readFlowerDraft } from './flower-order-fields';

describe('FlowerOrderFields — chế độ thanh toán', () => {
  it('không có nút lưu; báo giá trị lên cha mỗi lần đổi ô; lỗi chỉ hiện khi cha bật showErrors', async () => {
    const onInput = vi.fn();
    const { container } = render(<FlowerOrderFields mode="checkout" onInput={onInput} />);
    expect(container.querySelector('button[type="submit"]')).toBeNull();
    expect(container.querySelectorAll('[role="alert"]').length).toBe(0);
    await act(async () => { setValue(container.querySelector('input[type="tel"]')!, '0912345678'); });
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ recipientPhone: '0912345678' }));
    await act(async () => { click(container.querySelector('input[type="radio"][value="15:00-18:00"]')!); });
    expect(onInput).toHaveBeenLastCalledWith(expect.objectContaining({ recipientPhone: '0912345678', deliverySlot: '15:00-18:00' }));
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
    expect(byValue).toEqual({ '08:00-10:00': true, '10:00-12:00': true, '12:00-15:00': true, '15:00-18:00': false, '18:00-20:00': false });
  });
});
