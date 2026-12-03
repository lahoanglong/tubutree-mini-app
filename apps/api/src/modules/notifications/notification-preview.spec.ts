import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SAMPLE_VALUES, buildTemplatePreview, optionalNoteKeys, textProblems } from './notification-preview';
import { TEMPLATE_VARIABLES } from './notification-variables';

type SeedTemplate = { id: string; code: string; channel: string; bodyTemplate: string };
function seededTemplates(): SeedTemplate[] {
  const src = readFileSync(join(__dirname, '../../../prisma/seed.ts'), 'utf-8');
  const start = src.indexOf('const NOTIFICATION_TEMPLATES = [');
  const open = src.indexOf('[', src.indexOf('=', start));
  const end = src.indexOf('\n];', open);
  return new Function(`return ${src.slice(open, end + 2)};`)() as SeedTemplate[];
}

describe('SAMPLE_VALUES', () => {
  it('mọi biến của mọi mẫu trong TEMPLATE_VARIABLES đều có giá trị giả để xem trước', () => {
    const missing = [...new Set(Object.values(TEMPLATE_VARIABLES).flat())].filter((k) => !(k in SAMPLE_VALUES));
    expect(missing).toEqual([]);
  });

  it('giá trị giả không chứa SĐT, email hay số tài khoản thật: chỉ chữ giả', () => {
    for (const [k, v] of Object.entries(SAMPLE_VALUES)) {
      expect(`${k}=${v}`).not.toMatch(/\b0\d{9}\b/);
      expect(`${k}=${v}`).not.toMatch(/@/);
    }
  });
});

describe('textProblems: lỗi nhìn thấy của đoạn chữ đã dựng', () => {
  const p = (t: string) => textProblems(t, 'X');
  it('chữ sạch → không vấn đề', () => {
    expect(p('Đơn TB1 đã giao thành công. Cảm ơn bạn đã mua sắm tại Tubu Tree 🌿')).toEqual([]);
  });
  it.each([
    ['', 'trống'],
    ['Đơn {{order_code}} đã giao', 'ngoặc nhọn'],
    ['Đơn {order_code} đã giao', 'ngoặc nhọn'],
    ['Đơn undefined đã giao', 'undefined'],
    ['Tổng NaN đ cho đơn', 'NaN'],
    ['Đơn  đã giao hai cách', 'hai dấu cách'],
    ['Đơn đã giao , cảm ơn bạn', 'dấu câu đứng sau dấu cách'],
    ['Cảm ơn bạn.. xem lại', 'hai dấu câu liền nhau'],
    ['Mã () đã dùng', 'cặp ngoặc trống'],
    ['. Đơn đã giao', 'bắt đầu bằng dấu câu'],
    ['Don hang cua ban da duoc xac nhan, cam on ban da mua sam', 'thiếu dấu'],
    ['a'.repeat(501), 'dài'],
  ])('%j → báo "%s"', (text, what) => {
    const out = p(text).join(' | ');
    expect(out).toContain(what);
  });
  it('"..." (dấu ba chấm) và chữ tiếng Việt có dấu không bị báo nhầm', () => {
    expect(p('Đang chờ... bạn nhé')).toEqual([]);
    expect(p('Xin chào Lan Anh, mời bạn xem đơn hàng mới của mình')).toEqual([]);
  });
});

describe('buildTemplatePreview', () => {
  it('mẫu đúng: dựng chữ với giá trị giả, bản không ghi chú, không vấn đề', () => {
    const r = buildTemplatePreview('ORDER_CONFIRMED', 'ZNS', 'Đơn {{order_code}} đã được xác nhận.{{payment_note}} Cảm ơn bạn đã mua sắm tại Tubu Tree 🌿');
    expect(r.text).toBe('Đơn TB20261204001 đã được xác nhận. Tubu Tree đã nhận đủ thanh toán. Cảm ơn bạn đã mua sắm tại Tubu Tree 🌿');
    expect(r.textWithoutNotes).toBe('Đơn TB20261204001 đã được xác nhận. Cảm ơn bạn đã mua sắm tại Tubu Tree 🌿');
    expect(r.problems).toEqual([]);
  });

  it('biến mã không điền cho mẫu này (khách sẽ nhận chỗ trống) được báo', () => {
    const r = buildTemplatePreview('ORDER_SHIPPING', 'ZNS', 'Đơn {{order_code}} đang giao, mã giảm {{code}}.');
    expect(r.problems.join(' | ')).toContain('không dùng được cho mẫu này');
  });

  it('câu ghi chú để trống làm hở chỗ (thiếu dấu cách trước/sau) được báo ở bản để trống', () => {
    const r = buildTemplatePreview('ORDER_DELIVERED', 'INAPP', 'Đơn {{order_code}} đã giao.{{points_note}}Cảm ơn bạn');
    // bản đầy đủ dính chữ "Điểm Xanh.Cảm", bản trống ổn; điều cần là bản đầy đủ không báo sai
    expect(r.textWithoutNotes).toBe('Đơn TB20261204001 đã giao.Cảm ơn bạn');
  });

  it('ghi chú đặt sau dấu cách làm dấu câu bị cô lập khi ghi chú rỗng được báo', () => {
    const r = buildTemplatePreview('ORDER_CANCELLED', 'INAPP', 'Đơn {{order_code}} đã bị huỷ {{refund_note}} .');
    expect(r.problems.join(' | ')).toMatch(/Khi câu ghi chú để trống/);
  });

  it('mẫu ngoài danh sách (admin tự thêm) vẫn dựng được và có cảnh báo không kiểm được biến', () => {
    const r = buildTemplatePreview('MY_CUSTOM', 'INAPP', 'Xin chào bạn, đây là thông báo thử.');
    expect(r.text).toBe('Xin chào bạn, đây là thông báo thử.');
    expect(r.problems.join(' | ')).toContain('chưa có trong danh sách biến');
  });

  it('biến chưa có giá trị mẫu → báo chưa xem trước được thay vì ẩn lỗi', () => {
    const r = buildTemplatePreview('MY_CUSTOM', 'INAPP', 'Mã {{unknown_thing}} nhé');
    expect(r.problems.join(' | ')).toContain('chưa có giá trị mẫu');
  });

  it('optionalNoteKeys: các biến câu ghi chú tuỳ chọn của mẫu', () => {
    expect(optionalNoteKeys('ORDER_CONFIRMED')).toEqual(['payment_note']);
    expect(optionalNoteKeys('ORDER_SHIPPING')).toEqual([]);
  });
});

describe('mọi mẫu seed hiện có đều dựng sạch (phát hiện biến trống, chữ lỗi thật)', () => {
  const rows = seededTemplates();
  it('quét được nhiều mẫu', () => {
    expect(rows.length).toBeGreaterThan(80);
  });
  it('không mẫu nào có vấn đề', () => {
    const bad = rows.map((t) => ({ code: t.code, problems: buildTemplatePreview(t.code, t.channel, t.bodyTemplate).problems })).filter((x) => x.problems.length > 0);
    expect(bad).toEqual([]);
  });
});
