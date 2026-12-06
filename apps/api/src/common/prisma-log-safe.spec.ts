import { Prisma } from '@prisma/client';
import { describeRejection, isPrismaError, safeErrorStack, safeErrorText, safePrismaLogText, safePrismaMessage, staffErrorNote } from './prisma-log-safe';

const PHONE = '0912345678';

const known = (code: string, message: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError(message, { code, clientVersion: 'test', ...(meta ? { meta } : {}) });

describe('safePrismaLogText / safePrismaMessage: không đưa giá trị cột vào log', () => {
  it('P2010 (raw query) có "Key (phone)=(...)": chỉ còn mã, model, target, mã Postgres; không có SĐT', () => {
    const err = known('P2010', `Raw query failed. Code: \`23505\`. Message: \`ERROR: duplicate key value violates unique constraint\nDETAIL: Key (phone)=(${PHONE}) already exists.\``, {
      modelName: 'User',
      target: ['phone'],
    });
    const text = safePrismaLogText(err).summary;
    expect(text).not.toContain(PHONE);
    expect(text).toContain('P2010');
    expect(text).toContain('model=User');
    expect(text).toContain('target=phone');
    expect(safePrismaMessage(err)).not.toContain(PHONE);
  });

  it('mã PG lấy được từ dạng code: "23505"', () => {
    const err = known('P2010', 'Raw query failed. code: "23505" value 0912345678', { modelName: 'User' });
    expect(safePrismaLogText(err).summary).toContain('pg=23505');
  });

  it.each(['P2005', 'P2006', 'P2007', 'P2023'])('%s: message thô (có thể chứa giá trị) bị thay bằng bản an toàn', (code) => {
    const err = known(code, `Invalid value ${PHONE} provided for field`, { modelName: 'Address' });
    expect(safePrismaMessage(err)).not.toContain(PHONE);
    expect(safePrismaMessage(err)).toContain(code);
  });

  it.each(['P2002', 'P2025', 'P2003', 'P2034', 'P2024'])('%s: mã an toàn giữ nguyên message để gỡ lỗi', (code) => {
    const err = known(code, `thông điệp gốc ${code}`);
    expect(safePrismaMessage(err)).toBe(`thông điệp gốc ${code}`);
  });

  it('Validation: tên trường lấy theo cả Argument và argument/field; vẫn không có giá trị', () => {
    const msg = ['Invalid `prisma.user.update()` invocation:', `  data: { phone: "${PHONE}" }`, 'Argument `phone`: Invalid value.', 'Unknown argument `nick`.', 'field `address` is missing'].join('\n');
    const err = new Prisma.PrismaClientValidationError(msg, { clientVersion: 'test' });
    const { summary } = safePrismaLogText(err);
    expect(summary).not.toContain(PHONE);
    expect(summary).toContain('model=user');
    expect(summary).toContain('phone');
    expect(summary).toContain('nick');
    expect(summary).toContain('address');
  });
});

describe('safeErrorText / describeRejection / isPrismaError', () => {
  it('lỗi Prisma: không in message thô; lỗi thường: giữ message', () => {
    const p = new Prisma.PrismaClientValidationError(`Argument \`phone\`: ${PHONE}`, { clientVersion: 'test' });
    expect(isPrismaError(p)).toBe(true);
    expect(safeErrorText(p)).not.toContain(PHONE);
    expect(isPrismaError(new Error('x'))).toBe(false);
    expect(safeErrorText(new Error('boom'))).toBe('boom');
    expect(safeErrorText('chuỗi trần')).toBe('chuỗi trần');
  });

  it('describeRejection: lỗi Prisma chỉ ra tóm tắt + frame, lỗi thường ra stack, giá trị khác ra chuỗi', () => {
    const p = known('P2010', `Key (phone)=(${PHONE})`, { modelName: 'User' });
    expect(describeRejection(p)).not.toContain(PHONE);
    const e = new Error('lỗi thường');
    expect(describeRejection(e)).toContain('lỗi thường');
    expect(describeRejection(42)).toBe('42');
  });
});

describe('isPrismaError: dự phòng theo tên lớp (P-T-302c)', () => {
  it('lỗi mang tên lớp PrismaClient*Error nhưng không phải instanceof (bản @prisma/client khác) vẫn bị coi là lỗi Prisma và không in message thô', () => {
    class PrismaClientKnownRequestError extends Error {
      code = 'P2010';
      meta = { modelName: 'User' };
    }
    const foreign = new PrismaClientKnownRequestError(`Key (phone)=(${PHONE}) đã có`);
    expect(foreign instanceof Prisma.PrismaClientKnownRequestError).toBe(false);
    expect(isPrismaError(foreign)).toBe(true);
    expect(safeErrorText(foreign)).not.toContain(PHONE);
  });

  it('lỗi thường tên giống nhưng không đúng dạng PrismaClient*Error, hoặc không phải Error: không bị coi là Prisma', () => {
    class PrismaClientLike extends Error {}
    expect(isPrismaError(new PrismaClientLike('x'))).toBe(false);
    expect(isPrismaError({ constructor: { name: 'PrismaClientKnownRequestError' }, message: 'x' })).toBe(false);
    expect(isPrismaError(new TypeError('x'))).toBe(false);
  });
});

describe('dòng đầu message lỗi Prisma không mã chỉ giữ khi là đầu mục chung (P-T-302c-PORT)', () => {
  it('đầu mục chung "Invalid `prisma.x.y()` invocation" được giữ', () => {
    const header = new Prisma.PrismaClientValidationError('Invalid `prisma.user.update()` invocation:\n  data: { phone: "x" }', { clientVersion: 'test' });
    expect(safePrismaLogText(header).summary).toContain('Invalid `prisma.user.update()` invocation');
  });

  it('dòng đầu khác (có thể kèm giá trị): ẩn, chỉ còn tên lớp', () => {
    const odd = new Prisma.PrismaClientValidationError(`Argument phone: giá trị ${PHONE} sai kiểu`, { clientVersion: 'test' });
    const text = safePrismaLogText(odd).summary;
    expect(text).not.toContain(PHONE);
    expect(text).not.toContain('giá trị');
    expect(text).toContain('PrismaClientValidationError (message đã ẩn)');
  });

  it.each([
    ["Can't reach database server at `db.internal:5432`", /Can't reach database server/],
    ['Timed out fetching a new connection from the connection pool. More info', /Timed out fetching/],
    ['Error querying the database: connection reset', /Error querying the database/],
  ])('lỗi hạ tầng quen thuộc %s: giữ dòng đầu', (msg, re) => {
    expect(safePrismaLogText(new Prisma.PrismaClientUnknownRequestError(msg, { clientVersion: 'test' })).summary).toMatch(re);
  });

  it('dòng đầu trùng đầu mục nhưng kèm đuôi lạ ("invocation: phone=...") bị ẩn', () => {
    const e = new Prisma.PrismaClientValidationError(`Invalid \`prisma.user.update()\` invocation: phone ${PHONE}`, { clientVersion: 'test' });
    const text = safePrismaLogText(e).summary;
    expect(text).not.toContain(PHONE);
    expect(text).toContain('message đã ẩn');
  });
});

describe('safeErrorText giữ chữ đọc được cho mã có message an toàn (P-T-C01)', () => {
  it.each([
    ['P2034', 'Transaction failed due to a write conflict or a deadlock. Please retry your transaction'],
    ['P2025', 'An operation failed because it depends on one or more records that were required but not found.'],
    ['P2002', 'Unique constraint failed on the fields: (`phone`)'],
    ['P2003', 'Foreign key constraint failed on the field: `orders_userId_fkey (index)`'],
  ])('%s: log giữ nguyên chữ, không chỉ còn tên lớp', (code, msg) => {
    const text = safeErrorText(known(code, msg));
    expect(text).toBe(msg);
    expect(text).not.toContain('PrismaClientKnownRequestError');
  });

  it.each(['P2010', 'P2005', 'P2023'])('%s (mã không nằm trong danh sách an toàn): vẫn ẩn message có SĐT', (code) => {
    const text = safeErrorText(known(code, `Invalid value ${PHONE} provided`, { modelName: 'User' }));
    expect(text).not.toContain(PHONE);
    expect(text).toContain(code);
  });

  it('lỗi không mã (Validation) vẫn ẩn; lỗi thường giữ message', () => {
    const v = new Prisma.PrismaClientValidationError(`Argument phone: ${PHONE}`, { clientVersion: 'test' });
    expect(safeErrorText(v)).not.toContain(PHONE);
    expect(safeErrorText(new Error('boom'))).toBe('boom');
  });
});

describe('staffErrorNote: câu cho ghi chú nhân viên đọc', () => {
  it('lỗi Prisma có mã: "lỗi hệ thống (P2034)", không tên lớp, không message', () => {
    const note = staffErrorNote(known('P2034', `conflict for ${PHONE}`));
    expect(note).toBe('lỗi hệ thống (P2034)');
  });

  it('lỗi Prisma không mã: "lỗi hệ thống"; lỗi thường giữ message; giá trị không phải Error ra chuỗi', () => {
    expect(staffErrorNote(new Prisma.PrismaClientValidationError(`x ${PHONE}`, { clientVersion: 'test' }))).toBe('lỗi hệ thống');
    expect(staffErrorNote(new Error('hết hàng'))).toBe('hết hàng');
    expect(staffErrorNote(42)).toBe('42');
  });
});

describe('mã an toàn chỉ trả dòng cuối của message (C-T4-SAFECODES-LINE)', () => {
  const HEADER = 'Invalid `prisma.user.create()` invocation in\n/app/dist/users.service.js:42:30\n\n  39 const u = await prisma.user.create({\n  40   data: { phone: "' + PHONE + '" }\n  41 })\n\n';

  it('header nhiều dòng + đường dẫn + khung mã (có SĐT) bị bỏ, chỉ còn lý do ở dòng cuối', () => {
    const err = known('P2002', HEADER + 'Unique constraint failed on the fields: (`phone`)');
    const text = safeErrorText(err);
    expect(text).toBe('Unique constraint failed on the fields: (`phone`)');
    expect(safePrismaMessage(err)).toBe(text);
    expect(text).not.toContain(PHONE);
    expect(text).not.toContain('invocation');
    expect(text).not.toContain('/app/dist');
  });

  it('dòng cuối trống và khoảng trắng thừa: lấy dòng cuối không rỗng, đã cắt', () => {
    expect(safeErrorText(known('P2025', 'Invalid `prisma.x.update()` invocation:\n\n  An operation failed because it depends on one or more records.  \n\n'))).toBe('An operation failed because it depends on one or more records.');
  });

  it('message rỗng ở mã an toàn: về bản tóm tắt, không trả chuỗi rỗng', () => {
    expect(safeErrorText(known('P2034', ''))).toContain('P2034');
  });

  it.each([
    'Transaction API error: Transaction already closed: A query cannot be executed on an expired transaction.',
    'Transaction API error: Unable to start a transaction in the given time.',
    'Transaction API error: Transaction not found. Transaction ID is invalid, refers to an old closed transaction.',
  ])('P2028 ba lý do quen được giữ: %s', (line) => {
    expect(safeErrorText(known('P2028', 'Invalid `prisma.$transaction()` invocation:\n\n' + line))).toBe(line);
  });

  it('P2028 lý do lạ (có thể chứa chữ tự do) về bản tóm tắt, không in chữ đó', () => {
    const text = safeErrorText(known('P2028', `Transaction API error: custom detail for ${PHONE}`));
    expect(text).not.toContain(PHONE);
    expect(text).toContain('P2028');
  });
});

describe('safeErrorStack (C-T4-RATCHET-2WAY 4): ngăn xếp cho tham số thứ hai của logger.error', () => {
  it('lỗi Prisma: chỉ các dòng "at ..." (giữ frame để gỡ lỗi), KHÔNG có message mang giá trị cột', () => {
    const err = new Prisma.PrismaClientValidationError(`Argument \`phone\`: ${PHONE}`, { clientVersion: 'test' });
    err.stack = `PrismaClientValidationError: Argument \`phone\`: ${PHONE}\n    at DealerService.pay (/app/dist/dealer.js:1:1)\n    at runCron (/app/dist/cron.js:2:2)`;
    const out = safeErrorStack(err)!;
    expect(out).toContain('at DealerService.pay');
    expect(out).toContain('at runCron');
    expect(out).not.toContain(PHONE);
    expect(out).not.toContain('PrismaClientValidationError');
  });

  it('lỗi thường: nguyên stack; giá trị không phải Error: undefined', () => {
    const e = new Error('boom');
    expect(safeErrorStack(e)).toBe(e.stack);
    expect(safeErrorStack('chuỗi')).toBeUndefined();
    expect(safeErrorStack(undefined)).toBeUndefined();
  });
});
