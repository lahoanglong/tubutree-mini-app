import { MssAdminCommandParseError, mssCommandBodySha256, parseMssAdminCommand } from './mss-admin-command.parse';

const TS = 1_764_900_000;
const base = {
  order_code: 'TUBU2026111912345',
  idempotency_key: 'k_0123456789abcdef',
  actor: { mss_user_id: 'u1', mss_username: 'lan', mss_role: 'SALE', tubu_user_id: 'tubu-u1' },
  issued_at: TS,
};
const status = (over: Record<string, unknown> = {}, params: Record<string, unknown> = { status: 'PACKED' }) => ({ command: 'order.status', ...base, params, ...over });
const note = (params: Record<string, unknown> = { note: 'gọi khách trước', base_updated_at: null }, over: Record<string, unknown> = {}) => ({ command: 'order.staff_note', ...base, params, ...over });
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof MssAdminCommandParseError ? e.code : 'other';
  }
  return 'none';
};

describe('parseMssAdminCommand', () => {
  it('đọc lệnh order.status hợp lệ', () => {
    const p = parseMssAdminCommand('order.status', status(), String(TS));
    expect(p).toMatchObject({ command: 'order.status', orderCode: 'TUBU2026111912345', status: 'PACKED', note: undefined, actor: { tubuUserId: 'tubu-u1', mssUserId: 'u1' } });
  });

  it('đọc order.staff_note: base_updated_at bắt buộc (chuỗi giờ hoặc null)', () => {
    expect(parseMssAdminCommand('order.staff_note', note(), String(TS))).toMatchObject({ command: 'order.staff_note', note: 'gọi khách trước', baseUpdatedAt: null });
    expect(parseMssAdminCommand('order.staff_note', note({ note: '', base_updated_at: '2026-12-05T01:00:00.000Z' }), String(TS))).toMatchObject({ note: '', baseUpdatedAt: '2026-12-05T01:00:00.000Z' });
  });

  it('base_updated_at: múi giờ khác và độ chính xác khác của CÙNG một thời điểm được đưa về dạng ISO của Tubu (so khớp đúng)', () => {
    for (const v of ['2026-12-05T08:00:00.123+07:00', '2026-12-05T01:00:00.123000Z', '2026-12-05T01:00:00.123Z']) {
      expect(parseMssAdminCommand('order.staff_note', note({ note: 'x', base_updated_at: v }), String(TS))).toMatchObject({ baseUpdatedAt: '2026-12-05T01:00:00.123Z' });
    }
    expect(parseMssAdminCommand('order.staff_note', note({ note: 'x', base_updated_at: '2026-12-05T01:00:00Z' }), String(TS))).toMatchObject({ baseUpdatedAt: '2026-12-05T01:00:00.000Z' });
  });

  it('ghi chú thiếu base_updated_at: 400 invalid_body', () => {
    expect(code(() => parseMssAdminCommand('order.staff_note', note({ note: 'x' }), String(TS)))).toBe('invalid_body');
  });

  it('ghi chú rỗng (xoá) mà base_updated_at = null hoặc chỉ khoảng trắng: 400 empty_note_without_base', () => {
    expect(code(() => parseMssAdminCommand('order.staff_note', note({ note: '', base_updated_at: null }), String(TS)))).toBe('empty_note_without_base');
    expect(code(() => parseMssAdminCommand('order.staff_note', note({ note: '   ', base_updated_at: null }), String(TS)))).toBe('empty_note_without_base');
  });

  it('lệnh trong thân khác đường dẫn: command_mismatch', () => {
    expect(code(() => parseMssAdminCommand('order.staff_note', status(), String(TS)))).toBe('command_mismatch');
    expect(code(() => parseMssAdminCommand('order.status', note(), String(TS)))).toBe('command_mismatch');
    expect(code(() => parseMssAdminCommand('order.status', status({ command: 'order.confirm_payment' }), String(TS)))).toBe('command_mismatch');
  });

  it('issued_at lệch X-Mss-Timestamp hoặc thiếu header: issued_at_mismatch', () => {
    expect(code(() => parseMssAdminCommand('order.status', status(), String(TS + 1)))).toBe('issued_at_mismatch');
    expect(code(() => parseMssAdminCommand('order.status', status(), undefined))).toBe('issued_at_mismatch');
    expect(code(() => parseMssAdminCommand('order.status', status(), `${TS}abc`))).toBe('issued_at_mismatch');
  });

  it.each([
    ['không phải object', null],
    ['mảng', []],
    ['mã đơn lạ', status({ order_code: 'ABC' })],
    ['khoá idempotency ngắn', status({ idempotency_key: 'short' })],
    ['khoá idempotency ký tự lạ', status({ idempotency_key: 'k_0123456789abcd!!' })],
    ['thiếu actor', status({ actor: undefined })],
    ['actor thiếu tubu_user_id', status({ actor: { mss_user_id: 'u', mss_username: 'a', mss_role: 'SALE' } })],
    ['khoá lạ ở thân', status({ extra: 1 })],
    ['khoá lạ ở params', status({}, { status: 'PACKED', x: 1 })],
    ['note quá 500', status({}, { status: 'PACKED', note: 'a'.repeat(501) })],
    ['ghi chú nội bộ quá 500', note({ note: 'a'.repeat(501), base_updated_at: null })],
    ['base_updated_at sai dạng', note({ note: 'x', base_updated_at: 'hôm qua' })],
    ['issued_at là chuỗi', status({ issued_at: String(TS) })],
  ])('400 invalid_body: %s', (_n, body) => {
    expect(code(() => parseMssAdminCommand(body && !Array.isArray(body) && (body as any).command === 'order.staff_note' ? 'order.staff_note' : 'order.status', body, String(TS)))).toBe('invalid_body');
  });

  it.each(['CANCELLED', 'RETURNED', 'PENDING_PAYMENT', 'EXPIRED', 'packed', ''])('trạng thái %p: status_not_allowed', (s) => {
    expect(code(() => parseMssAdminCommand('order.status', status({}, { status: s }), String(TS)))).toBe('status_not_allowed');
  });

  it.each(['CONFIRMED', 'PACKED', 'SHIPPING', 'DELIVERED'])('cho phép %s', (s) => {
    expect(code(() => parseMssAdminCommand('order.status', status({}, { status: s }), String(TS)))).toBe('none');
  });
});

describe('order.confirm_payment', () => {
  const pay = (params: Record<string, unknown> = { amount: 250000 }, over: Record<string, unknown> = {}) => ({ command: 'order.confirm_payment', ...base, params, ...over });
  const run = (b: unknown) => parseMssAdminCommand('order.confirm_payment', b, String(TS));

  it('đọc số tiền, mã GD, ghi chú', () => {
    expect(run(pay({ amount: 250000, bank_ref: ' FT123 ', note: ' ok ' }))).toMatchObject({ command: 'order.confirm_payment', amount: 250000, bankRef: 'FT123', note: 'ok' });
    expect(run(pay())).toMatchObject({ amount: 250000, bankRef: undefined, note: undefined });
  });

  it.each([
    ['thiếu amount', {}],
    ['amount 0', { amount: 0 }],
    ['amount âm', { amount: -5 }],
    ['amount lẻ', { amount: 12499.5 }],
    ['amount chuỗi', { amount: '250000' }],
    ['amount NaN', { amount: Number.NaN }],
    ['amount quá lớn', { amount: 1_000_000_001 }],
    ['bank_ref có dấu phân cách và chữ giả mã GD', { amount: 1, bank_ref: '1 · Mã GD 999 (khoá mss-cmd-x)' }],
    ['bank_ref quá 100', { amount: 1, bank_ref: 'a'.repeat(101) }],
    ['khoá lạ', { amount: 1, extra: 1 }],
  ])('400 invalid_body: %s', (_n, params) => {
    expect(code(() => run(pay(params)))).toBe('invalid_body');
  });

  it('thân confirm_payment gửi vào đường khác: command_mismatch', () => {
    expect(code(() => parseMssAdminCommand('order.status', pay(), String(TS)))).toBe('command_mismatch');
    expect(code(() => parseMssAdminCommand('order.confirm_payment', status(), String(TS)))).toBe('command_mismatch');
  });

  it('băm khác khi số tiền khác (cùng khoá khác số tiền = 409 ở service)', () => {
    expect(mssCommandBodySha256(pay({ amount: 1 }))).not.toBe(mssCommandBodySha256(pay({ amount: 2 })));
  });
});

describe('mssCommandBodySha256', () => {
  it('bỏ issued_at và không phụ thuộc thứ tự khoá', () => {
    const a = mssCommandBodySha256(status());
    expect(mssCommandBodySha256({ ...status(), issued_at: TS + 99 })).toBe(a);
    const { command, ...rest } = status();
    expect(mssCommandBodySha256({ ...[...Object.entries(rest)].reverse().reduce((o, [k, v]) => ({ ...o, [k]: v }), {}), command })).toBe(a);
  });

  it('đổi nội dung thì đổi băm', () => {
    expect(mssCommandBodySha256(status({}, { status: 'SHIPPING' }))).not.toBe(mssCommandBodySha256(status()));
    expect(mssCommandBodySha256(status({}, { status: 'PACKED', note: 'a' }))).not.toBe(mssCommandBodySha256(status()));
  });
});
