import { Prisma } from '@prisma/client';
import { KEPT_TABLES, MOVED_TABLES, diffSnapshots, planHash, type AccountBalances, type SnapshotRow } from './account-merge.registry';
import { normalizeConfirm } from './account-merge.service';
import { lockMergeRows } from '../../auth/account-merge-core';

const S = 'src';
const T = 'dst';
const zero: AccountBalances = { pointsBalance: 0, pointsConvertedBalance: 0, pointsMarketplaceBalance: 0, walletBalance: 0, cashbackPending: 0, coinsBalance: 0 };
const row = (t: string, k: string, o: string, h = 'h'): SnapshotRow => ({ t, k, o, h });

describe('sổ bảng gộp tài khoản', () => {
  it('mọi bảng có cột userId trong schema được xếp đúng một chỗ: chuyển, hoặc ở lại', () => {
    const userTables = Prisma.dmmf.datamodel.models
      .filter((m) => m.fields.some((f) => f.name === 'userId' && f.kind === 'scalar'))
      .map((m) => m.dbName ?? m.name)
      .sort();
    const moved = MOVED_TABLES.map((m) => m.table).filter((t) => !t.includes(':'));
    const kept = KEPT_TABLES.map((k) => k.table);
    expect(moved.filter((t) => kept.includes(t))).toEqual([]);
    // cart_items không có userId (đi theo giỏ) và coupons giữ chủ trong scopeMeta: có ở MOVED_TABLES dù không nằm trong danh sách schema.
    // Bảng chết C-108: không code nào được gọi tới (schema-deprecated.spec), nên sổ không chuyển cũng không đếm.
    const dead = ['beta_feedbacks', 'beta_testers', 'bottle_returns'];
    expect([...moved, ...kept].filter((t) => dead.includes(t))).toEqual([]);
    const listed = [...moved.filter((t) => t !== 'cart_items' && t !== 'coupons'), ...kept, ...dead].sort();
    expect(listed).toEqual(userTables);
  });

  it('khoản hoàn tiền đi theo đơn sang đích, không ở lại nguồn (khách phải chọn được nơi nhận sau khi đăng nhập)', () => {
    expect(MOVED_TABLES.map((m) => m.table)).toContain('order_customer_refunds');
    expect(KEPT_TABLES.map((k) => k.table)).not.toContain('order_customer_refunds');
  });

  it('gộp khoá khoản hoàn sau đơn và trước giỏ, users: cùng chiều với lần khách chọn nhận về Ví (khoản hoàn rồi users)', async () => {
    const log: string[] = [];
    const tx = {
      $executeRaw: async () => 0,
      $queryRaw: async (strings: TemplateStringsArray) => (log.push(strings.join('?').replace(/\s+/g, ' ').trim()), []),
    };
    await lockMergeRows(tx as never, 'src', 'dst');
    const at = (re: RegExp) => log.findIndex((q) => re.test(q));
    const refunds = at(/FROM "order_customer_refunds".*ORDER BY "id" FOR NO KEY UPDATE/);
    expect(refunds).toBeGreaterThan(at(/FROM "orders".*FOR NO KEY UPDATE/));
    expect(refunds).toBeLessThan(at(/FROM "carts".*FOR UPDATE/));
  });

  it('phân nhóm dòng: chuyển, gộp vào dòng của đích, ở lại, đích đổi/xoá, tạo mới', () => {
    const before = [
      row('orders', 'o1', S),
      row('orders', 'o2', T),
      row('flash_sale_purchases', 'f1', S),
      row('flash_sale_purchases', 'f2', T, 'q1'),
      row('refresh_tokens', 'r1', S, 'live'),
      row('coupons', 'w1', S),
      row('game_profiles', 'g1', T),
    ];
    const after = [
      row('orders', 'o1', T, 'moved'),
      row('orders', 'o2', T),
      row('flash_sale_purchases', 'f2', T, 'q2'),
      row('refresh_tokens', 'r1', S, 'revoked'),
      row('coupons', 'w1', S),
      row('wallet_transactions', 'n1', T),
    ];
    const d = Object.fromEntries(diffSnapshots(before, after, S, T).map((x) => [x.table, x]));
    expect(d.orders).toMatchObject({ moved: ['o1'], folded: [], targetChanged: [] });
    expect(d.flash_sale_purchases).toMatchObject({ folded: ['f1'], targetChanged: ['f2'] });
    expect(d.refresh_tokens).toMatchObject({ stayed: ['r1'], stayedChanged: ['r1'], inPlan: false });
    expect(d.coupons).toMatchObject({ stayed: ['w1'], stayedChanged: [] });
    expect(d.game_profiles).toMatchObject({ targetRemoved: ['g1'] });
    expect(d.wallet_transactions).toMatchObject({ created: ['n1'] });
    expect(Object.keys(d)).not.toContain('addresses');
  });

  it('mã xem trước: cùng dữ liệu thì cùng mã; đổi dòng chuyển, số dư hay dòng ở lại thì đổi mã; id dòng tạo mới không tính', () => {
    const before = [row('orders', 'o1', S), row('coupons', 'w1', S)];
    const after = [row('orders', 'o1', T), row('coupons', 'w1', S), row('wallet_transactions', 'n1', T)];
    const bal = { source: zero, target: { ...zero, pointsBalance: 10 } };
    const base = planHash(diffSnapshots(before, after, S, T), bal);

    expect(planHash(diffSnapshots(before, after, S, T), bal)).toBe(base);
    expect(planHash(diffSnapshots(before, [...after.slice(0, 2), row('wallet_transactions', 'n2', T)], S, T), bal)).toBe(base);
    expect(planHash(diffSnapshots([...before, row('orders', 'o3', S)], [...after, row('orders', 'o3', T)], S, T), bal)).not.toBe(base);
    expect(planHash(diffSnapshots(before, after, S, T), { ...bal, target: { ...zero, pointsBalance: 11 } })).not.toBe(base);
    expect(planHash(diffSnapshots(before, [row('orders', 'o1', T), row('coupons', 'w1', T)], S, T), bal)).not.toBe(base);
    // Số điểm mã đơn sàn bị bớt đổi sau lúc xem thì mã phải đổi, dù danh sách dòng y nguyên.
    const cut = planHash(diffSnapshots(before, after, S, T), bal, [{ id: 'c1', from: 100, to: 40 }]);
    expect(cut).not.toBe(base);
    expect(planHash(diffSnapshots(before, after, S, T), bal, [{ id: 'c1', from: 100, to: 30 }])).not.toBe(cut);
    // Phiên đăng nhập mới của khách giữa lúc xem và lúc gộp không làm hỏng mã.
    expect(planHash(diffSnapshots([...before, row('refresh_tokens', 'r9', S)], [...after, row('refresh_tokens', 'r9', S, 'x')], S, T), bal)).toBe(base);
  });

  it('chữ xác nhận bỏ dấu, khoảng trắng, hoa thường', () => {
    expect(['gộp', 'GỘP', ' Gop ', 'GOP'].map(normalizeConfirm)).toEqual(['GOP', 'GOP', 'GOP', 'GOP']);
    expect(normalizeConfirm('gộp đi')).not.toBe('GOP');
  });
});
