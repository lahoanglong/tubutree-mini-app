import { moveEventWheelRows } from './account-merge-event-wheel';
import { lockMergeRows } from './account-merge-core';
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

  it('lượt chào mừng của nguồn khi đích đã có: chỉ bỏ phần CHƯA dùng, phần đã quay vẫn tính, rồi mới chuyển sổ lượt, lần quay và quà', async () => {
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
    expect(sql).toHaveLength(5);
    expect(sql[0]).toMatch(/^UPDATE "seasonal_event_ticket_ledger" g SET delta = g\.delta - LEAST\(g\.delta, GREATEST\(/);
    expect(sql[0]).toContain("reason = 'LOGIN_BONUS'");
    expect(sql[0]).toContain('EXISTS');
    expect(sql[0]).toContain('SUM(delta)');
    expect(sql[0]).not.toMatch(/DELETE/);
    expect(sql[1]).toMatch(/^DELETE FROM "seasonal_event_ticket_ledger"/);
    expect(sql[1]).toContain('delta = 0');
    expect(sql[2]).toMatch(/^UPDATE "seasonal_event_ticket_ledger" SET "userId" = \?/);
    expect(sql[3]).toMatch(/^UPDATE "seasonal_event_spins"/);
    expect(sql[3]).toContain('NOT (g."milestoneAt" IS NOT NULL AND EXISTS');
    expect(sql[4]).toMatch(/^UPDATE "seasonal_event_gift_claims" SET "userId" = \?/);
    expect(values[2]).toEqual(['dst', 'src']);
  });

  it('gộp khoá người dùng của vòng quay (theo thứ tự id) trước mọi khoá dòng users', async () => {
    const log: string[] = [];
    const fmt = (strings: TemplateStringsArray, v: unknown[]) => strings.reduce((a, c, i) => a + c + (i < v.length ? `<${String(v[i])}>` : ''), '').replace(/\s+/g, ' ').trim();
    const tx: any = {
      $executeRaw: async (strings: TemplateStringsArray, ...v: unknown[]) => (log.push(fmt(strings, v)), 0),
      $queryRaw: async (strings: TemplateStringsArray, ...v: unknown[]) => {
        const q = fmt(strings, v);
        log.push(q);
        return q.includes('u."referredById"') ? [{ id: 'zzz-guest', referredById: null }, { id: 'aaa-target', referredById: null }] : [];
      },
    };
    await lockMergeRows(tx, 'zzz-guest', 'aaa-target').catch(() => undefined);
    const wheel = log.map((l, i) => (l.includes('<event-wheel:user:') ? i : -1)).filter((i) => i >= 0);
    expect(wheel).toHaveLength(2);
    expect(log[wheel[0]!]).toContain('<event-wheel:user:aaa-target>');
    expect(log[wheel[1]!]).toContain('<event-wheel:user:zzz-guest>');
    const firstUsers = log.findIndex((l) => /FROM "users"[^;]*FOR (NO KEY )?UPDATE/.test(l));
    expect(firstUsers).toBeGreaterThan(wheel[1]!);
  });

  it('nguồn đã gộp xong (lần gộp trùng xếp hàng sau lần đầu): không lấy khoá vòng quay của nguồn, chỉ của đích, đọc sau khoá chung', async () => {
    const log: string[] = [];
    const fmt = (strings: TemplateStringsArray, v: unknown[]) => strings.reduce((a, c, i) => a + c + (i < v.length ? `<${String(v[i])}>` : ''), '').replace(/\s+/g, ' ').trim();
    const tx: any = {
      $executeRaw: async (strings: TemplateStringsArray, ...v: unknown[]) => (log.push(fmt(strings, v)), 0),
      $queryRaw: async (strings: TemplateStringsArray, ...v: unknown[]) => {
        const q = fmt(strings, v);
        log.push(q);
        if (q.includes('"mergedIntoId" IS NOT NULL')) return [{ id: 'zzz-guest' }];
        return q.includes('u."referredById"') ? [{ id: 'zzz-guest', referredById: null }, { id: 'aaa-target', referredById: null }] : [];
      },
    };
    await lockMergeRows(tx, 'zzz-guest', 'aaa-target').catch(() => undefined);
    const wheel = log.filter((l) => l.includes('<event-wheel:user:'));
    expect(wheel).toEqual([expect.stringContaining('<event-wheel:user:aaa-target>')]);
    const global = log.findIndex((l) => l.includes('<auth.merge_guest>'));
    const retiredRead = log.findIndex((l) => l.includes('"mergedIntoId" IS NOT NULL'));
    expect(global).toBeGreaterThanOrEqual(0);
    expect(retiredRead).toBeGreaterThan(global);
  });
});
