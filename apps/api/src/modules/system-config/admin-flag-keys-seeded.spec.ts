import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SYSTEM_CONFIGS } from '../../../prisma/seed';
import { hasAdminConfigRule } from '../admin/admin-config-rules';
import { SystemConfigService } from './system-config.service';
import { selectBusinessConfigs, selectReferenceConfigs } from '../../../prisma/reference-data/config-selection';

/**
 * Công tắc ở /admin báo "Không có khoá cấu hình" khi khoá chưa có dòng trong system_configs trên DB thật.
 * AdminService.setConfig chỉ nhận khoá đã có dòng hoặc có luật ghi riêng. DB thật chỉ nhận dòng từ migration hoặc seed-reference,
 * nên mọi khoá trong admin-feature-flags.ts phải có luật ghi hoặc nằm ở một trong hai nơi đó.
 */
const WEB_FLAGS = join(__dirname, '../../../../web/src/lib/admin-feature-flags.ts');
const MIGRATIONS = join(__dirname, '../../../prisma/migrations');

const flagKeys = [...readFileSync(WEB_FLAGS, 'utf8').matchAll(/^ {4}key: '([^']+)'/gm)].map((m) => m[1]!);

const migrationSql = readdirSync(MIGRATIONS, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => readFileSync(join(MIGRATIONS, d.name, 'migration.sql'), 'utf8'))
  .flatMap((sql) => sql.match(/INSERT\s+INTO\s+"?system_configs"?[\s\S]*?(?:ON\s+CONFLICT[^;]*;|\)\s*;[ \t]*(?:\r?\n|$))/gi) ?? [])
  .join('\n');

const referenceKeys = new Set(
  [...selectReferenceConfigs(SYSTEM_CONFIGS), ...selectBusinessConfigs(SYSTEM_CONFIGS)].map((c) => c.key),
);

const isWritable = (key: string) =>
  referenceKeys.has(key) || migrationSql.includes(`'${key}'`) || hasAdminConfigRule(key) || SystemConfigService.hasWriteRule(key);

describe('khoá cờ ở /admin đều có dòng system_configs trên DB thật', () => {
  it('đọc được danh sách cờ', () => {
    expect(flagKeys.length).toBeGreaterThan(50);
  });

  it('mọi khoá trong admin-feature-flags.ts có dòng DB thật hoặc luật ghi',() => {
    expect(flagKeys.filter((k) => !isWritable(k))).toEqual([]);
  });

  it('chống tự mời đơn thứ hai: migration đặt cờ TẮT và trần tháng 0 (không giới hạn tới khi chủ chọn số)', () => {
    expect(migrationSql).toMatch(/\('referral\.order2_guard_enabled',\s*'false'::jsonb/);
    expect(migrationSql).toMatch(/\('referral\.order2_monthly_cap',\s*'0'::jsonb/);
  });

  it('cờ lối vào vòng quay: có công tắc ở /admin, dòng seed TẮT và luật chỉ nhận boolean', () => {
    expect(flagKeys).toContain('event_wheel.entry_enabled');
    expect(SYSTEM_CONFIGS.find((c) => c.key === 'event_wheel.entry_enabled')).toMatchObject({ value: false, createOnly: true });
    expect(hasAdminConfigRule('event_wheel.entry_enabled')).toBe(true);
  });

  it('các khoá vòng quay được migration đặt giá trị false', () => {
    for (const key of ['event_wheel.enabled', 'event_quests.enabled', 'event_wheel.entry_enabled']) {
      expect(migrationSql).toMatch(new RegExp(`\\('${key.replace('.', '\\.')}',\\s*'false'::jsonb`));
    }
  });
});
