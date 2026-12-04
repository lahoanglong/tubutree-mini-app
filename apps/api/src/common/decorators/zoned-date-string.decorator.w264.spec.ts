import 'reflect-metadata';
import { validate } from 'class-validator';
import { IsZonedDateString } from './zoned-date-string.decorator';

class Probe {
  @IsZonedDateString() startAt: unknown;
  constructor(startAt: unknown) {
    this.startAt = startAt;
  }
}
const ok = async (v: unknown) => (await validate(new Probe(v))).length === 0;

describe('IsZonedDateString', () => {
  it.each(['2026-12-12T16:59:59.999Z', '2026-12-12T16:59:59z', '2026-12-12T23:59:59.999+07:00', '2026-12-12T23:59:59+0700', '2026-12-12T23:59+07', '2026-12-12T10:00:00-05:30', '2026-12-12 23:59:59+07:00'])('nhận %s', async (v) => {
    expect(await ok(v)).toBe(true);
  });

  it.each(['2026-12-12', '2026-12-12T23:59', '2026-12-12T23:59:59', '2026-12-12T23:59:59.999', '2026-12-12 23:59:59'])('từ chối %s: không có múi giờ (ngày trần kết thúc bằng "-12" không phải độ lệch)', async (v) => {
    expect(await ok(v)).toBe(false);
  });

  it('không phải chuỗi ngày thì để @IsDateString báo, không báo thêm câu múi giờ', async () => {
    for (const v of ['abc', '', 123, null, undefined]) expect(await ok(v)).toBe(true);
  });
});
