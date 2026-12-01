import { PANCAKE_STAFF_NOTE_ENABLED_KEY, pancakeStaffNoteEnabled, pancakeStaffNoteSegment } from './pancake-staff-note';

describe('pancakeStaffNoteSegment — đoạn "Ghi chú kho" của ghi chú Pancake', () => {
  it('chữ thường → "Ghi chú kho: <chữ>"', () => {
    expect(pancakeStaffNoteSegment('Gọi khách trước khi giao')).toBe('Ghi chú kho: Gọi khách trước khi giao');
  });

  it('che SĐT VN trong chữ, giữ 3 số cuối như phiếu soạn hàng', () => {
    const seg = pancakeStaffNoteSegment('Gọi chị Lan 0912345678 trước khi giao');
    expect(seg).toBe('Ghi chú kho: Gọi chị Lan *******678 trước khi giao');
    expect(seg).not.toContain('0912345678');
    expect(seg).not.toContain('0912');
  });

  it('ngoặc vuông thành ngoặc tròn, "|" thành "/", "Order code:" thành "Mã đơn:" (không mạo được dấu hệ thống)', () => {
    const seg = pancakeStaffNoteSegment('[ĐÃ XONG] gói kỹ | Order code: TUBU9');
    expect(seg).toBe('Ghi chú kho: (ĐÃ XONG) gói kỹ / Mã đơn: TUBU9');
    expect(seg).not.toMatch(/[[\]|]/);
    expect(seg).not.toMatch(/order\s*code\s*:/i);
  });

  it('xuống dòng và khoảng trắng thừa gộp thành một dòng', () => {
    expect(pancakeStaffNoteSegment('Dòng một\n\nDòng hai\r\n\tDòng   ba  ')).toBe('Ghi chú kho: Dòng một Dòng hai Dòng ba');
  });

  it('không có chỉ dẫn thu tiền: câu "không thu COD" của người nhập bị che như lời khách', () => {
    const seg = pancakeStaffNoteSegment('ĐÃ THANH TOÁN - KHÔNG THU COD');
    expect(seg).toMatch(/^Ghi chú kho: /);
    expect(seg).not.toMatch(/KHÔNG THU COD/i);
  });

  it('cắt ở 500 ký tự, dấu … ở cuối', () => {
    const seg = pancakeStaffNoteSegment('a'.repeat(800))!;
    const body = seg.slice('Ghi chú kho: '.length);
    expect(body).toHaveLength(500);
    expect(body.endsWith('…')).toBe(true);
    expect(pancakeStaffNoteSegment('b'.repeat(500))!.slice('Ghi chú kho: '.length)).toBe('b'.repeat(500));
  });

  it.each([['rỗng', ''], ['toàn khoảng trắng', '   '], ['toàn xuống dòng', '\n\n\t'], ['null', null], ['undefined', undefined]])('%s → null', (_name, input) => {
    expect(pancakeStaffNoteSegment(input)).toBeNull();
  });
});

describe('pancakeStaffNoteEnabled — cờ pancake.staff_note_enabled', () => {
  const cfg = (value: unknown) => ({ get: jest.fn().mockResolvedValue(value) });

  it('hỏi đúng khoá, mặc định false', async () => {
    const c = cfg(true);
    await pancakeStaffNoteEnabled(c as never);
    expect(PANCAKE_STAFF_NOTE_ENABLED_KEY).toBe('pancake.staff_note_enabled');
    expect(c.get).toHaveBeenCalledWith('pancake.staff_note_enabled', false);
  });

  it('chỉ đúng boolean true mới bật', async () => {
    await expect(pancakeStaffNoteEnabled(cfg(true) as never)).resolves.toBe(true);
    for (const v of ['true', 1, '1', 'on', {}, [], null, undefined, false, 0]) {
      await expect(pancakeStaffNoteEnabled(cfg(v) as never)).resolves.toBe(false);
    }
  });

  it('không có dịch vụ cấu hình → tắt', async () => {
    await expect(pancakeStaffNoteEnabled(undefined)).resolves.toBe(false);
  });

  it('đọc cấu hình lỗi (ném đồng bộ hay từ chối) → tắt, không ném ra ngoài', async () => {
    await expect(pancakeStaffNoteEnabled({ get: jest.fn().mockRejectedValue(new Error('db down')) } as never)).resolves.toBe(false);
    await expect(
      pancakeStaffNoteEnabled({
        get: jest.fn(() => {
          throw new Error('sync boom');
        }),
      } as never),
    ).resolves.toBe(false);
  });
});
