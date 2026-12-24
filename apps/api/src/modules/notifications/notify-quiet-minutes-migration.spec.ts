import { readFileSync } from 'fs';
import { join } from 'path';
import { SYSTEM_CONFIGS } from '../../../prisma/seed';

/**
 * Luật migration: chỉ thêm dòng mới (INSERT ... ON CONFLICT DO NOTHING), không sửa hay xoá dòng có sẵn, cờ mới TẮT. Deploy xong
 * `notify.proactive_cap_enabled` phải còn nguyên giá trị đang có (PROD: false) và `notify.proactive_per_day` không đổi. Hành vi SQL thật
 * trên Postgres ở `test/integration-race/notify-quiet-minutes-migration.race-spec.ts`.
 */
const NAME = '20261221220000_notify_quiet_minutes';
const SQL = readFileSync(join(__dirname, `../../../prisma/migrations/${NAME}/migration.sql`), 'utf8');
const CODE = SQL.split('\n')
  .filter((l) => !l.trim().startsWith('--'))
  .join('\n');

describe(`migration ${NAME}`, () => {
  it('không UPDATE, DELETE, TRUNCATE hay đổi cấu trúc', () => {
    expect(CODE).not.toMatch(/\b(UPDATE|DELETE|TRUNCATE|ALTER|DROP)\b/i);
  });

  it('mọi INSERT đều ON CONFLICT DO NOTHING', () => {
    const inserts = CODE.match(/\bINSERT\s+INTO\b/gi) ?? [];
    const guarded = CODE.match(/\bON\s+CONFLICT\b[^;]*\bDO\s+NOTHING\b/gi) ?? [];
    expect(inserts.length).toBeGreaterThan(0);
    expect(guarded).toHaveLength(inserts.length);
  });

  it('không chạm khoá trần tin chủ động, không ghi lịch sử cấu hình', () => {
    expect(CODE).not.toMatch(/notify\.proactive_/);
    expect(CODE).not.toMatch(/system_config_history/);
  });
});

describe('seed: cờ trần tin chủ động TẮT', () => {
  it('notify.proactive_cap_enabled = false, createOnly', () => {
    const row = SYSTEM_CONFIGS.find((c) => c.key === 'notify.proactive_cap_enabled');
    expect(row).toMatchObject({ value: false, createOnly: true });
  });
});
