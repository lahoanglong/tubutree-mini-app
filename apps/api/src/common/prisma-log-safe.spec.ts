import { Prisma } from '@prisma/client';
import { describeRejection, isPrismaError, safeErrorStack, safeErrorText, safePrismaLogText, safePrismaMessage } from './prisma-log-safe';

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

  it.each(['P2002', 'P2025', 'P2003', 'P2034', 'P2028', 'P2024'])('%s: mã an toàn giữ nguyên message để gỡ lỗi', (code) => {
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
