// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfigRow } from '@/lib/admin-client';
import { click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { StaffOrderAlertCard, normalizeAlertRecipient } from './staff-order-alert-card';

const setConfig = vi.hoisted(() => vi.fn());
vi.mock('@/lib/admin-client', async (load) => ({ ...(await load<typeof import('@/lib/admin-client')>()), setConfig }));

const ON = 'mss.staff_order_zalo_enabled';
const TO = 'mss.staff_order_zalo_recipient';
const GROUP = '1234567890123456789';
const PHONE = '0900000123';
const rows = (on: unknown, to: unknown): ConfigRow[] => [
  { key: ON, value: on, description: null, category: 'mss' },
  { key: TO, value: to, description: null, category: 'mss' },
];

let mounted: Rendered | null = null;
const mount = (r: ConfigRow[] | undefined) => (mounted = render(<StaffOrderAlertCard rows={r} />)).container;
const input = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input:not([type="checkbox"])')!;
const toggle = (c: HTMLElement) => c.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label) ?? null;
const save = async () => {
  click(button('Lưu'));
  await flush();
  if (button('Lưu thay đổi')) click(button('Lưu thay đổi'));
  await flush();
};

beforeEach(() => {
  setConfig.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('normalizeAlertRecipient', () => {
  it.each([
    [' 0900 000 123 ', PHONE],
    ['+84 900.000.123', PHONE],
    ['84900000123', PHONE],
    [GROUP, GROUP],
    ['', ''],
    ['nhóm kho', null],
    ['0123456789', null],
    ['12345', null],
  ])('%j → %j', (raw, out) => {
    expect(normalizeAlertRecipient(raw)).toBe(out);
  });
});

describe('thẻ Báo đơn mới qua Zalo', () => {
  it('hiện đang bật hay tắt và nơi nhận', () => {
    const c = mount(rows(true, GROUP));
    expect(c.textContent).toContain('Đang bật');
    expect(input(c).value).toBe(GROUP);
    mounted!.unmount();
    expect(mount(rows(false, '')).textContent).toContain('Đang tắt');
  });

  it('bật mà chưa có nơi nhận: nói rõ là chưa gửi được', () => {
    expect(mount(rows(true, '')).textContent).toContain('Chưa có nơi nhận');
  });

  it('chưa tải được cấu hình: không đoán trạng thái, không cho sửa', () => {
    const c = mount(undefined);
    expect(c.textContent).not.toContain('Đang tắt');
    expect(input(c).disabled).toBe(true);
    expect((button('Lưu') as HTMLButtonElement).disabled).toBe(true);
  });

  it('đổi nơi nhận: hỏi lại kèm nơi nhận mới rồi chỉ ghi khoá đã đổi', async () => {
    const c = mount(rows(true, GROUP));
    typeInto(input(c), '0900 000 123');
    click(button('Lưu'));
    await flush();
    expect(setConfig).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain(PHONE);
    click(button('Lưu thay đổi'));
    await flush();
    expect(setConfig.mock.calls).toEqual([[TO, PHONE]]);
    expect(document.body.textContent).toContain('Đã lưu');
  });

  it('bật: ghi nơi nhận trước, cờ sau; tắt kèm xoá nơi nhận: ghi cờ trước', async () => {
    let c = mount(rows(false, ''));
    click(toggle(c));
    typeInto(input(c), GROUP);
    await save();
    expect(setConfig.mock.calls).toEqual([[TO, GROUP], [ON, true]]);
    mounted!.unmount();
    setConfig.mockClear();
    c = mount(rows(true, GROUP));
    click(toggle(c));
    typeInto(input(c), '');
    await save();
    expect(setConfig.mock.calls).toEqual([[ON, false], [TO, '']]);
  });

  it('bật mà không đổi nơi nhận: vẫn ghi nơi nhận đã xác nhận, phòng người khác vừa đổi', async () => {
    const c = mount(rows(false, GROUP));
    click(toggle(c));
    await save();
    expect(setConfig.mock.calls).toEqual([[TO, GROUP], [ON, true]]);
  });

  it.each([
    ['', 'Nhập nơi nhận'],
    ['nhóm kho', 'Nơi nhận chưa đúng'],
  ])('đang bật mà nơi nhận là %j: báo lỗi tại ô, không ghi', async (value, error) => {
    const c = mount(rows(true, GROUP));
    typeInto(input(c), value);
    await save();
    expect(setConfig).not.toHaveBeenCalled();
    expect(input(c).getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input(c).getAttribute('aria-describedby')!)!.textContent).toContain(error);
  });

  it('không đổi gì: không hỏi, không ghi; bấm Huỷ ở hộp hỏi lại: không ghi', async () => {
    const c = mount(rows(true, GROUP));
    await save();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    typeInto(input(c), PHONE);
    click(button('Lưu'));
    await flush();
    click(button('Huỷ'));
    await flush();
    expect(setConfig).not.toHaveBeenCalled();
  });

  it('ghi khoá thứ hai lỗi: nói đã lưu gì, chưa lưu gì', async () => {
    const c = mount(rows(false, ''));
    setConfig.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new Error('hỏng'));
    click(toggle(c));
    typeInto(input(c), GROUP);
    await save();
    expect(document.body.textContent).toContain('Đã lưu nơi nhận, chưa lưu được bật/tắt');
  });
});
