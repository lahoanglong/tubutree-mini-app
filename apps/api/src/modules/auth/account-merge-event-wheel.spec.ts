import { moveEventWheelRows } from './account-merge-event-wheel';
import { KEPT_TABLES, MOVED_TABLES } from '../admin/account-merge/account-merge.registry';

describe('gộp tài khoản: vòng quay sự kiện', () => {
  it('lượt, lần quay và quà trúng nằm ở danh sách chuyển, không còn ở lại nguồn', () => {
    const moved = MOVED_TABLES.map((m) => m.table);
    const kept = KEPT_TABLES.map((k) => k.table);
    for (const t of ['seasonal_event_ticket_ledger', 'seasonal_event_spins', 'seasonal_event_gift_claims']) {
      expect(moved).toContain(t);
      expect(kept).not.toContain(t);
    }
  });

  it('bỏ lượt chào mừng của nguồn khi đích đã có, rồi mới chuyển sổ lượt, lần quay và quà', async () => {
    const sql: string[] = [];
    const values: unknown[][] = [];
    const tx: any = {
      $executeRaw: async (strings: TemplateStringsArray, ...v: unknown[]) => {
        sql.push(strings.join('?').replace(/\s+/g, ' ').trim());
        values.push(v);
        return 0;
      },
    };
    await moveEventWheelRows(tx, 'src', 'dst');
    expect(sql).toHaveLength(4);
    expect(sql[0]).toMatch(/^DELETE FROM "seasonal_event_ticket_ledger"/);
    expect(sql[0]).toContain("reason = 'LOGIN_BONUS'");
    expect(sql[0]).toContain('EXISTS');
    expect(sql[1]).toMatch(/^UPDATE "seasonal_event_ticket_ledger" SET "userId" = \?/);
    expect(sql[2]).toMatch(/^UPDATE "seasonal_event_spins"/);
    expect(sql[2]).toContain('NOT (g."milestoneAt" IS NOT NULL AND EXISTS');
    expect(sql[3]).toMatch(/^UPDATE "seasonal_event_gift_claims" SET "userId" = \?/);
    expect(values[0]).toEqual(['src', 'dst']);
    expect(values[1]).toEqual(['dst', 'src']);
  });
});
