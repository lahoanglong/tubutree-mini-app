import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NOTIFY_CONSENT_SOURCES } from './notifications.service';

/**
 * Giá trị `source` mà API nhận và ghi vào users.notify*Source phải được CHECK `users_notify_consent_source_check` cho phép.
 * Spec của dịch vụ mock Prisma nên không bắt được lệch này (ô "Đăng ký nhận tin" từng lỗi lưu vì ràng buộc chỉ có 3 giá trị).
 * Đối chiếu bản ĐỊNH NGHĨA MỚI NHẤT của ràng buộc trong thư mục migration.
 */
const MIGRATIONS = join(__dirname, '../../../prisma/migrations');
const CHECK = 'users_notify_consent_source_check';
/** Giá trị DB cho phép trước khi app dùng (thẻ mời ở trang Cá nhân); có mặt trong SQL nhưng chưa có trong NOTIFY_CONSENT_SOURCES. */
const RESERVED_IN_DB = ['account_card'];

function latestDefinition(): { dir: string; byColumn: Record<string, string[]> } {
  const dirs = readdirSync(MIGRATIONS).filter((d) => /^\d{14}_/.test(d)).sort();
  for (const dir of [...dirs].reverse()) {
    const sql = readFileSync(join(MIGRATIONS, dir, 'migration.sql'), 'utf8');
    if (!sql.includes(`ADD CONSTRAINT "${CHECK}"`)) continue;
    const block = sql.slice(sql.lastIndexOf(`ADD CONSTRAINT "${CHECK}"`));
    const byColumn: Record<string, string[]> = {};
    for (const m of block.matchAll(/"(notify\w+Source)" IN \(([^)]*)\)/g)) {
      byColumn[m[1]!] = [...m[2]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!);
    }
    return { dir, byColumn };
  }
  throw new Error(`Không migration nào định nghĩa ${CHECK}`);
}

describe('users_notify_consent_source_check khớp NOTIFY_CONSENT_SOURCES', () => {
  const { dir, byColumn } = latestDefinition();

  it('định nghĩa mới nhất phủ cả ba cột nguồn', () => {
    expect(Object.keys(byColumn).sort()).toEqual(['notifyGardenSource', 'notifyPromoSource', 'notifySocialSource']);
  });

  it.each(['notifyPromoSource', 'notifyGardenSource', 'notifySocialSource'])('%s cho phép mọi giá trị API nhận', (col) => {
    for (const source of NOTIFY_CONSENT_SOURCES) {
      if (!byColumn[col]!.includes(source)) throw new Error(`${col}: thiếu '${source}' trong ${dir}`);
    }
  });

  it('SQL không cho thêm giá trị lạ ngoài hằng số và danh sách dành sẵn', () => {
    const allowed = new Set<string>([...NOTIFY_CONSENT_SOURCES, ...RESERVED_IN_DB]);
    for (const [col, values] of Object.entries(byColumn)) {
      const extra = values.filter((v) => !allowed.has(v));
      if (extra.length) throw new Error(`${col}: giá trị thừa ${extra.join(', ')} trong ${dir}`);
    }
  });

  it('ba cột có cùng danh sách', () => {
    const lists = Object.values(byColumn).map((v) => [...v].sort().join('|'));
    expect(new Set(lists).size).toBe(1);
  });

  it('migration mới là chỉ đổi ràng buộc: không UPDATE/DELETE/INSERT dữ liệu', () => {
    const sql = readFileSync(join(MIGRATIONS, '20261205000100_tubu_w302_notify_consent_source', 'migration.sql'), 'utf8').replace(/--.*$/gm, '');
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|INSERT)\b/i);
    expect(sql).toMatch(/NOT VALID/);
    expect(sql).toMatch(/VALIDATE CONSTRAINT "users_notify_consent_source_check"/);
  });
});
