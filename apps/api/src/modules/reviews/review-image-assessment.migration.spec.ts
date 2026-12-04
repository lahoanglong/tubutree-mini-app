import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SQL = readFileSync(join(__dirname, '../../../prisma/migrations/20261205030000_tubu_w355_review_image_assessments/migration.sql'), 'utf8');
const statements = SQL.replace(/--[^\n]*/g, '').split(';').map((s) => s.trim()).filter(Boolean);

describe('migration 20261205030000_tubu_w355_review_image_assessments: chỉ thêm', () => {
  it('chỉ có CREATE TYPE, CREATE TABLE, CREATE INDEX và một ALTER TABLE ADD CONSTRAINT FK trên bảng mới', () => {
    for (const s of statements) {
      expect(/^(SET LOCAL lock_timeout = '5s'|CREATE TYPE|CREATE TABLE|CREATE (UNIQUE )?INDEX|ALTER TABLE "review_image_assessments" ADD CONSTRAINT)/.test(`${s}`)).toBe(true);
    }
  });
  it('không có câu phá hay đổi dữ liệu cũ và không đụng bảng cũ (chỉ tham chiếu reviews qua khoá ngoại)', () => {
    const banned = ['DR' + 'OP', 'UPD' + 'ATE', 'DEL' + 'ETE', 'INS' + 'ERT', 'TRUN' + 'CATE', 'REN' + 'AME', 'ALTER COLUMN'];
    // ON DELETE / ON UPDATE CASCADE của khoá ngoại là khai báo, không phải câu lệnh.
    const body = SQL.replace(/ON (DELETE|UPDATE) CASCADE/g, '');
    for (const w of banned) expect(new RegExp(`\\b${w}\\b`, 'i').test(body)).toBe(false);
    expect(/ALTER TABLE "(?!review_image_assessments")/.test(SQL)).toBe(false);
  });
  it('unique (reviewId, imageKey), khoá ngoại theo đánh giá, CHECK quyết định đi cùng người quyết', () => {
    expect(SQL).toContain('CREATE UNIQUE INDEX "review_image_assessments_reviewId_imageKey_key" ON "review_image_assessments"("reviewId", "imageKey")');
    expect(SQL).toContain('REFERENCES "reviews"("id")');
    expect(SQL).toContain('"review_image_assessments_decision_chk"');
    expect(/"decidedBy"[^,]*REFERENCES/.test(SQL)).toBe(false);
  });
  it('câu đầu tiên đặt lock_timeout 5 giây (khoá ngoại lên reviews phải hỏng sớm thay vì xếp hàng sau ghi đang chạy)', () => {
    expect(statements[0]).toBe("SET LOCAL lock_timeout = '5s'");
  });
});
