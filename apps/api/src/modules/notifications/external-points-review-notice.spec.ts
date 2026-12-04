import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { notificationCategory } from './notification-categories';
import { NOTIFICATION_DELIVERY } from './notification-delivery';
import { TEMPLATE_VARIABLES } from './notification-variables';

/** TB-55: mẫu EXTERNAL_POINTS_REVIEW: chữ gửi khách không hứa số ngày hay số điểm; migration chỉ THÊM. */
const API = join(__dirname, '..', '..', '..');
const MIGRATION = join(API, 'prisma', 'migrations', '20261205130000_tubu_w361_external_points_review_notice', 'migration.sql');
const seed = readFileSync(join(API, 'prisma', 'seed.ts'), 'utf8');

function seedBody(): string {
  const m = /code: 'EXTERNAL_POINTS_REVIEW', channel: 'INAPP', bodyTemplate: '((?:[^'\\]|\\.)*)'/.exec(seed);
  if (!m) throw new Error('seed thiếu EXTERNAL_POINTS_REVIEW');
  return m[1];
}

describe('EXTERNAL_POINTS_REVIEW', () => {
  it('chữ: chỉ biến {{code}}, không hứa số ngày/giờ, không nêu số điểm', () => {
    const body = seedBody();
    expect(body).toContain('{{code}}');
    expect([...body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1])).toEqual(['code']);
    expect(body.replace(/\{\{\w+\}\}/g, '')).not.toMatch(/\d/);
    expect(body).not.toMatch(/ngày|giờ|tiếng|phút|ngay lập tức|sớm|\bđiểm\b.*\bđã\b/i);
    expect(body).not.toMatch(/Điểm Xanh (đã|sẽ) (được )?cộng/i);
  });

  it('khai đủ: biến, loại gửi giao dịch (không bị trần), nhóm công tắc giao dịch', () => {
    expect(TEMPLATE_VARIABLES.EXTERNAL_POINTS_REVIEW).toEqual(['code']);
    expect(NOTIFICATION_DELIVERY.EXTERNAL_POINTS_REVIEW).toEqual({ kind: 'TRANSACTIONAL' });
    expect(notificationCategory('EXTERNAL_POINTS_REVIEW')).toBe('TRANSACTIONAL');
  });

  it('migration: chỉ INSERT ... ON CONFLICT DO NOTHING, cùng chữ với seed, cờ mặc định false', () => {
    const sql = readFileSync(MIGRATION, 'utf8');
    const statements = sql.split('\n').filter((l) => !l.startsWith('--')).join('\n');
    expect(statements).not.toMatch(/\b(UPDATE|DELETE|DROP|ALTER|TRUNCATE)\b/i);
    expect((statements.match(/INSERT INTO/g) ?? []).length).toBe(2);
    expect((statements.match(/ON CONFLICT/g) ?? []).length).toBe(2);
    expect(statements).toContain(seedBody());
    expect(statements).toMatch(/'notify\.review_notice_enabled', 'false'::jsonb/);
  });
});
