import { PANCAKE_STAFF_NOTE_ENABLED_KEY, pancakeStaffNoteEnabled, pancakeStaffNoteSegment, staffNoteCustomerOf } from './pancake-staff-note';
import { enqueuePancakeStaffNote } from './pancake-queue';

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

describe('pancakeStaffNoteSegment — che tên, SĐT, địa chỉ của khách trên đơn (w81-06)', () => {
  const customer = {
    names: ['Trần Thị Lan', 'Nguyễn Văn Bình'],
    phones: ['0912345678', '+84987654321'],
    addresses: ['12 Lê Lợi'],
  };

  it('họ tên đầy đủ, tên gọi viết hoa, địa chỉ giao và SĐT (kể cả viết thiếu số 0 đầu) đều bị che', () => {
    const seg = pancakeStaffNoteSegment('Giao cho Trần Thị Lan ở 12 Lê Lợi, gọi 912 345 678 hoặc anh Bình 987654321', customer);
    expect(seg).toBe('Ghi chú kho: Giao cho T*** T*** L*** ở (địa chỉ khách), gọi *** *** 678 hoặc anh B*** ******321');
    for (const leak of ['Trần', 'Lan', 'Bình', 'Lê Lợi', '912', '987']) expect(seg).not.toContain(leak);
  });

  it('không phân biệt dấu, hoa thường, dấu câu giữa các chữ khi so họ tên và địa chỉ', () => {
    expect(pancakeStaffNoteSegment('giao tran thi lan, 12 le loi', customer)).toBe('Ghi chú kho: giao t*** t*** l***, (địa chỉ khách)');
    expect(pancakeStaffNoteSegment('Khách TRẦN THỊ LAN - 12, Lê Lợi', customer)).toBe('Ghi chú kho: Khách T*** T*** L*** - (địa chỉ khách)');
  });

  it('tên gọi đứng riêng chỉ che khi viết hoa chữ đầu: "anh" thường là cách gọi, không phải tên', () => {
    const anh = { names: ['Trần Minh Anh'], phones: [], addresses: [] };
    expect(pancakeStaffNoteSegment('anh shipper gọi Anh trước', anh)).toBe('Ghi chú kho: anh shipper gọi A*** trước');
  });

  it('tên gọi đứng riêng chỉ che sau cách gọi (chị, anh, khách, gọi, cho...): địa danh và chữ thường ngày trùng tên giữ nguyên', () => {
    const ha = { names: ['Nguyễn Thu Hà'], phones: [], addresses: [] };
    expect(pancakeStaffNoteSegment('giao Hà Nội, Hà Đông giao chiều; chị Hà nhận', ha)).toBe('Ghi chú kho: giao Hà Nội, Hà Đông giao chiều; chị H*** nhận');
    const mai = { names: ['Nguyễn Thị Mai'], phones: [], addresses: [] };
    expect(pancakeStaffNoteSegment('Mai giao sớm, giao cho Mai', mai)).toBe('Ghi chú kho: Mai giao sớm, giao cho M***');
    const thu = { names: ['Lê Thu'], phones: [], addresses: [] };
    expect(pancakeStaffNoteSegment('Thu xếp giao chiều, khách Thu dặn', thu)).toBe('Ghi chú kho: Thu xếp giao chiều, khách T*** dặn');
  });

  it('SĐT người khác viết dính chữ thường hay cách gọi cũng bị che; ký tự điều khiển, ký tự ẩn giữa các số không giúp lọt', () => {
    expect(pancakeStaffNoteSegment('gọi chồng0912345679 hoặc lan0987654321')).toBe('Ghi chú kho: gọi chồng*******679 hoặc lan*******321');
    const ctl = pancakeStaffNoteSegment('gọi chồng 0912\u0001345\u0001679, em 0987\u200B654\u200B321');
    expect(ctl).not.toMatch(/0912|345|0987|654/);
    expect(ctl).toContain('679');
  });

  it('địa chỉ không có chữ cái (chỉ số nhà) thì không dùng để so: số khác trong ghi chú giữ nguyên', () => {
    expect(pancakeStaffNoteSegment('tầng 12, gói 12 hộp', { names: [], phones: [], addresses: ['12'] })).toBe('Ghi chú kho: tầng 12, gói 12 hộp');
  });

  it('chỉ che cả từ: tên nằm trong từ khác giữ nguyên', () => {
    expect(pancakeStaffNoteSegment('Tặng kèm cây Lantana', { names: ['Lan'], phones: [], addresses: [] })).toBe('Ghi chú kho: Tặng kèm cây Lantana');
  });

  it('tên, địa chỉ quá ngắn hay trống thì bỏ qua; phần trong ngoặc của tên không dùng để so', () => {
    const weak = { names: ['A', '', null, 'Lan (Shop cây)'], phones: [null, ''], addresses: ['', '1', undefined] };
    expect(pancakeStaffNoteSegment('Gói 1 hộp, Shop cây dặn gọi chị Lan', weak)).toBe('Ghi chú kho: Gói 1 hộp, Shop cây dặn gọi chị L***');
  });

  it('không truyền thông tin khách thì như trước: chỉ che SĐT', () => {
    expect(pancakeStaffNoteSegment('Gọi chị Lan 0912345678')).toBe('Ghi chú kho: Gọi chị Lan *******678');
  });
});

describe('staffNoteCustomerOf — lấy tên, SĐT, địa chỉ từ đơn để che (w81-06)', () => {
  it('người nhận trên đơn và chủ tài khoản đặt hàng', () => {
    const c = staffNoteCustomerOf({
      shippingAddress: { recipient: 'Trần Thị Lan', phone: '0912345678', street: '12 Lê Lợi', ward: 'Phường Bến Thành' },
      user: { fullName: 'Nguyễn Văn Bình', phone: '0987654321' },
    });
    expect(c).toEqual({ names: ['Trần Thị Lan', 'Nguyễn Văn Bình'], phones: ['0912345678', '0987654321'], addresses: ['12 Lê Lợi'] });
  });

  it('địa chỉ lạ kiểu hay thiếu: bỏ trường không phải chữ, không ném', () => {
    expect(staffNoteCustomerOf({ shippingAddress: { recipient: 7, street: null }, user: null })).toEqual({ names: [], phones: [], addresses: [] });
    expect(staffNoteCustomerOf(null)).toEqual({ names: [], phones: [], addresses: [] });
    expect(staffNoteCustomerOf({ shippingAddress: 'chuỗi', user: undefined })).toEqual({ names: [], phones: [], addresses: [] });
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

describe('enqueuePancakeStaffNote — job ghi chú kho đang chạy thì không mất lần gửi lại (w81-01)', () => {
  const queueWith = (state: string | null) => {
    const job = state ? { getState: jest.fn().mockResolvedValue(state), remove: jest.fn().mockResolvedValue(undefined) } : null;
    return { job, queue: { name: 'pancake-push', getJob: jest.fn().mockResolvedValue(job), add: jest.fn().mockResolvedValue({}) } };
  };

  it('chưa có job → thêm đúng id staff-note-<id>', async () => {
    const { queue } = queueWith(null);
    await enqueuePancakeStaffNote(queue as never, 'o1');
    expect(queue.add).toHaveBeenCalledWith('staff-note', { orderId: 'o1' }, { jobId: 'staff-note-o1' });
  });

  it('job đang chạy (có thể đã PUT xong và qua bước đọc lại) → thêm job nối tiếp id riêng, hoãn một nhịp', async () => {
    const { queue, job } = queueWith('active');
    await enqueuePancakeStaffNote(queue as never, 'o1');
    expect(job!.remove).not.toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledWith('staff-note', { orderId: 'o1' }, { jobId: expect.stringMatching(/^staff-note-o1-\d+$/), delay: 5_000 });
  });

  it('job đã xong → gỡ rồi thêm lại đúng id; job đang chờ → để BullMQ tự bỏ lần thêm trùng', async () => {
    const done = queueWith('completed');
    await enqueuePancakeStaffNote(done.queue as never, 'o1');
    expect(done.job!.remove).toHaveBeenCalledTimes(1);
    expect(done.queue.add).toHaveBeenCalledWith('staff-note', { orderId: 'o1' }, { jobId: 'staff-note-o1' });

    const waiting = queueWith('waiting');
    await enqueuePancakeStaffNote(waiting.queue as never, 'o1');
    expect(waiting.job!.remove).not.toHaveBeenCalled();
    expect(waiting.queue.add).toHaveBeenCalledWith('staff-note', { orderId: 'o1' }, { jobId: 'staff-note-o1' });
  });
});
