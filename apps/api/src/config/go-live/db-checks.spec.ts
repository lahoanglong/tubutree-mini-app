import { estimateOrdersLockSeconds, evaluateDb, HEAVY_MIGRATIONS, IMAGE_COMPATIBLE_MIGRATIONS, recommendedWindowSeconds, REQUIRED_MIGRATIONS } from './db-checks';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GOOD_DB, GOOD_ENV, byId, dbWith, envWith } from './go-live.fixtures';
import type { DbSnapshot } from './db-checks';
import type { Env, GoLivePhase } from './types';

const run = (s: DbSnapshot, phase: GoLivePhase = 'post-deploy', env: Env = GOOD_ENV) => evaluateDb(s, { phase, env });
const status = (s: DbSnapshot, id: string, phase: GoLivePhase = 'post-deploy', env: Env = GOOD_ENV) => byId(run(s, phase, env), id).status;

describe('evaluateDb', () => {
  it('DB tốt: mọi dòng PASS', () => {
    expect(run(GOOD_DB).filter((r) => r.status !== 'PASS')).toEqual([]);
    expect(run(GOOD_DB, 'pre-deploy').filter((r) => r.status !== 'PASS')).toEqual([]);
  });

  it('mọi WARN/FAIL đều có cách sửa, PASS thì không', () => {
    const worst = dbWith({ adminCount: 0, unfinishedMigrations: ['x'], waste: { tableExists: true, totalPoints: 0, activeWarehouses: 0, activeWarehousesWithPhone: 0 }, configs: { 'waste.enabled': true }, znsTemplates: [] });
    for (const r of run(worst)) {
      if (r.status === 'PASS') expect(r.hint).toBe('');
      else expect(r.hint.length).toBeGreaterThan(10);
    }
  });

  describe('migration', () => {
    it('chạy dở thì FAIL ở cả hai giai đoạn', () => {
      const s = dbWith({ unfinishedMigrations: ['20261015150000_r8_multi_reviews_unique_per_order'] });
      expect(status(s, 'db.migrations_failed')).toBe('FAIL');
      expect(status(s, 'db.migrations_failed', 'pre-deploy')).toBe('FAIL');
    });

    it('thiếu migration: FAIL sau deploy, WARN trước deploy', () => {
      const s = dbWith({ appliedMigrations: GOOD_DB.appliedMigrations.slice(0, 2) });
      expect(status(s, 'db.migrations_pending')).toBe('FAIL');
      expect(status(s, 'db.migrations_pending', 'pre-deploy')).toBe('WARN');
      expect(byId(run(s), 'db.migrations_pending').detail).toContain('thiếu 3');
    });

    it('nêu bớt khi quá nhiều tên', () => {
      const many = Array.from({ length: 9 }, (_, i) => `2026${i}_m`);
      const s = dbWith({ appliedMigrations: [], expectedMigrations: many });
      expect(byId(run(s), 'db.migrations_pending').detail).toContain('và 5 cái nữa');
    });

    it('DB đi trước mã thì WARN', () => {
      const s = dbWith({ appliedMigrations: [...GOOD_DB.appliedMigrations, '20261201000000_future'] });
      const r = byId(run(s), 'db.migrations_ahead');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('20261201000000_future');
    });

    it('ba migration của đợt: image thiếu thì FAIL kể cả trước deploy', () => {
      const without = GOOD_DB.expectedMigrations.filter((m) => m !== REQUIRED_MIGRATIONS[1]);
      const s = dbWith({ expectedMigrations: without });
      expect(status(s, 'db.required_migrations')).toBe('FAIL');
      expect(status(s, 'db.required_migrations', 'pre-deploy')).toBe('FAIL');
    });

    it('ba migration của đợt: chưa áp thì FAIL sau deploy, WARN trước deploy', () => {
      const s = dbWith({ appliedMigrations: GOOD_DB.appliedMigrations.filter((m) => m !== REQUIRED_MIGRATIONS[2]) });
      expect(status(s, 'db.required_migrations')).toBe('FAIL');
      expect(status(s, 'db.required_migrations', 'pre-deploy')).toBe('WARN');
    });
  });

  describe('khoá bảng orders', () => {
    const unapplied = (orderCount: number) => dbWith({ orderCount, appliedMigrations: GOOD_DB.appliedMigrations.filter((m) => m !== REQUIRED_MIGRATIONS[0]) });

    it.each([
      [0, 2],
      [49_999, 2],
      [50_000, 3],
      [300_000, 14],
      [600_000, 28],
      [1_000_000, 47],
    ])('%i đơn thì ước tính %i giây', (n, seconds) => {
      expect(estimateOrdersLockSeconds(n)).toBe(seconds);
    });

    it('cửa sổ nên xin: gấp 5 lần, tối thiểu 2 phút', () => {
      expect(recommendedWindowSeconds(1_000)).toBe(120);
      expect(recommendedWindowSeconds(300_000)).toBe(120);
      expect(recommendedWindowSeconds(1_000_000)).toBe(235);
    });

    it('dưới 50 nghìn đơn: PASS và nêu cửa sổ', () => {
      const r = byId(run(unapplied(20_000)), 'db.orders_lock');
      expect(r.status).toBe('PASS');
      expect(r.detail).toContain('~2 giây');
      expect(r.detail).toContain('≥ 2 phút');
    });

    it('từ 50 nghìn đơn: WARN kèm số liệu', () => {
      const r = byId(run(unapplied(300_000)), 'db.orders_lock');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('~14 giây');
    });

    it('migration đã áp: PASS dù nhiều đơn', () => {
      const r = byId(run(dbWith({ orderCount: 900_000 })), 'db.orders_lock');
      expect(r.status).toBe('PASS');
      expect(r.detail).toContain('không còn rủi ro');
    });
  });

  describe('PROD cũ hơn: nhiều migration chờ áp', () => {
    const [R6] = REQUIRED_MIGRATIONS;
    const P1 = '20261014003644_p1_pancake_outbound_sync_state';
    const P4 = '20261014150000_p4_admin_ops_search';
    const P8 = '20261014003831_p8_seller_merchant_fulfilment';
    const PD3 = '20261012110000_pd3_xu_to_points';
    const required: readonly string[] = REQUIRED_MIGRATIONS;
    const behind = (orderCount: number, extra: string[]) => {
      const expectedMigrations = [...extra, ...GOOD_DB.expectedMigrations];
      const appliedMigrations = GOOD_DB.appliedMigrations.filter((m) => !required.includes(m));
      return dbWith({ orderCount, expectedMigrations, appliedMigrations });
    };

    it('mọi tên migration nặng và migration tương thích image đều có thật trong thư mục prisma/migrations', () => {
      const dirs = new Set(readdirSync(join(__dirname, '../../../prisma/migrations')));
      for (const h of HEAVY_MIGRATIONS) expect(dirs.has(h.name)).toBe(true);
      for (const name of IMAGE_COMPATIBLE_MIGRATIONS) expect(dirs.has(name)).toBe(true);
    });

    it('mọi migration sau mốc W302 (đợt deploy r14) đều khai trong IMAGE_COMPATIBLE_MIGRATIONS hoặc HEAVY_MIGRATIONS: thiếu thì db.pending_scope chặn deploy', () => {
      const lastDeclared = '20261205000100_tubu_w302_notify_consent_source';
      const dirs = readdirSync(join(__dirname, '../../../prisma/migrations')).filter((n) => /^\d/.test(n) && n > lastDeclared);
      const declared = new Set<string>([...IMAGE_COMPATIBLE_MIGRATIONS, ...HEAVY_MIGRATIONS.map((h) => h.name)]);
      expect(dirs.filter((n) => !declared.has(n))).toEqual([]);
      expect(dirs).toContain('20261207090000_tubu_game_action_keys');
    });

    it('ước tính nhân theo số migration nặng trên orders', () => {
      expect(estimateOrdersLockSeconds(300_000, 1)).toBe(14);
      expect(estimateOrdersLockSeconds(300_000, 4)).toBe(56);
      expect(estimateOrdersLockSeconds(300_000, 0)).toBe(14);
      expect(recommendedWindowSeconds(300_000, 4)).toBe(280);
    });

    it('chỉ ba migration của đợt chờ áp: db.pending_scope PASS, ước tính như cũ', () => {
      const s = dbWith({ appliedMigrations: GOOD_DB.appliedMigrations.filter((m) => !required.includes(m)), orderCount: 300_000 });
      expect(status(s, 'db.pending_scope', 'pre-deploy')).toBe('PASS');
      expect(byId(run(s, 'pre-deploy'), 'db.orders_lock').detail).toContain('~14 giây');
    });

    it('mọi migration trong danh sách tương thích image (đợt đầu và đợt hardening 05/11) chờ áp: db.pending_scope vẫn PASS', () => {
      const extraSmall = IMAGE_COMPATIBLE_MIGRATIONS.filter((m) => !required.includes(m));
      for (const m of ['20261015160000_r9_sync_stock_same_clock_markers', '20261015170000_r10_legacy_returns_received', '20261020000000_waste_exchange']) {
        expect(extraSmall).toContain(m);
      }
      const s = behind(1_000, extraSmall);
      const r = byId(run(s, 'pre-deploy'), 'db.pending_scope');
      expect(r.status).toBe('PASS');
      expect(r.detail).toContain(`(${required.length + extraSmall.length})`);
    });

    it('nhánh PASS cũng nêu migration nặng chờ áp (130100, 130200, 130300 không được biến mất khỏi kết quả)', () => {
      const phase2 = IMAGE_COMPATIBLE_MIGRATIONS.filter((m) => m.startsWith('20261105'));
      const r = byId(run(behind(1_000, phase2), 'pre-deploy'), 'db.pending_scope');
      expect(r.status).toBe('PASS');
      expect(r.detail).toContain('; nặng:');
      for (const n of ['20261105130100_hd1_users_guest_partial_idx', '20261105130200_hd1_notification_inapp_indexes', '20261105130300_hd1_points_history_index']) {
        expect(r.detail).toContain(n);
      }
    });

    it('nhánh PASS nói rõ bước đếm đánh giá trùng và chỉ mục cũ chỉ áp khi r8 còn chờ', () => {
      const R8 = '20261015150000_r8_multi_reviews_unique_per_order';
      const without = byId(run(dbWith({ expectedMigrations: ['20261105140000_payouts_status_index', ...GOOD_DB.expectedMigrations], orderCount: 1_000 }), 'pre-deploy'), 'db.pending_scope');
      expect(without.status).toBe('PASS');
      expect(without.detail).toContain('r8 đã áp');
      expect(without.detail).toContain('bỏ qua');
      const withR8 = byId(run(dbWith({ appliedMigrations: GOOD_DB.appliedMigrations.filter((m) => m !== R8), orderCount: 1_000 }), 'pre-deploy'), 'db.pending_scope');
      expect(withR8.status).toBe('PASS');
      expect(withR8.detail).toContain('r8 còn chờ');
      expect(withR8.detail).toContain('đánh giá trùng');
    });

    it('tám migration chỉ thêm chỉ mục của đợt hardening 05/11 nằm trong danh sách tương thích image', () => {
      const phase2 = [
        '20261105130000_hd1_coupon_milestone_period_idx',
        '20261105130100_hd1_users_guest_partial_idx',
        '20261105130200_hd1_notification_inapp_indexes',
        '20261105130300_hd1_points_history_index',
        '20261105130400_hd1_feed_new_order_index',
        '20261105130500_hd1_reviews_public_list_index',
        '20261105140000_payouts_status_index',
        '20261105180000_hg_zns_stuck_logs_index',
      ];
      for (const m of phase2) expect(IMAGE_COMPATIBLE_MIGRATIONS).toContain(m);
      const r = byId(run(behind(1_000, phase2), 'pre-deploy'), 'db.pending_scope');
      expect(r.status).toBe('PASS');
    });

    it('w355: migration dấu chấm ảnh đánh giá (bảng mới rỗng, FK CASCADE, cờ tắt) nằm trong danh sách tương thích image, không nặng, quay lại bằng image cũ hợp lệ', () => {
      const name = '20261207150000_tubu_w355_review_image_assessments';
      expect(IMAGE_COMPATIBLE_MIGRATIONS).toContain(name);
      expect(HEAVY_MIGRATIONS.map((h) => h.name)).not.toContain(name);
      expect(byId(run(behind(1_000, [name]), 'pre-deploy'), 'db.pending_scope').status).toBe('PASS');
    });

    it('hg: migration chỉ mục quét log ZNS kẹt nằm trong danh sách tương thích image và danh sách nặng (không khoá orders)', () => {
      const name = '20261105180000_hg_zns_stuck_logs_index';
      expect(IMAGE_COMPATIBLE_MIGRATIONS).toContain(name);
      expect(HEAVY_MIGRATIONS).toContainEqual({ name, ordersLock: false });
      expect(byId(run(behind(1_000, [name]), 'pre-deploy'), 'db.pending_scope').status).toBe('PASS');
    });

    it('hi: migration thêm cột loại lỗi đẩy Pancake nằm trong danh sách tương thích image, không phải migration nặng', () => {
      const name = '20261105190000_hi_order_pancake_error_kind';
      expect(IMAGE_COMPATIBLE_MIGRATIONS).toContain(name);
      expect(HEAVY_MIGRATIONS.map((m) => m.name)).not.toContain(name);
      expect(byId(run(behind(1_000, [name]), 'pre-deploy'), 'db.pending_scope').status).toBe('PASS');
    });

    it('câu chuyện sản phẩm: migration thêm cột JSONB NULL trên products nằm trong danh sách tương thích image, không phải migration nặng', () => {
      const name = '20261105200000_product_story_config';
      expect(IMAGE_COMPATIBLE_MIGRATIONS).toContain(name);
      expect(HEAVY_MIGRATIONS.map((m) => m.name)).not.toContain(name);
      expect(byId(run(behind(1_000, [name]), 'pre-deploy'), 'db.pending_scope').status).toBe('PASS');
    });

    it('w5: migration dữ liệu sửa tên biến thể nằm trong danh sách tương thích image, không phải migration nặng', () => {
      const name = '20261105230000_w5_variation_name_repair';
      expect(IMAGE_COMPATIBLE_MIGRATIONS).toContain(name);
      expect(HEAVY_MIGRATIONS.map((m) => m.name)).not.toContain(name);
      expect(byId(run(behind(1_000, [name]), 'pre-deploy'), 'db.pending_scope').status).toBe('PASS');
    });

    it('mss_order_events: cột có mặc định và bảng outbox mới nằm trong danh sách tương thích image, không phải migration nặng', () => {
      const name = '20261117060000_mss_order_events';
      expect(IMAGE_COMPATIBLE_MIGRATIONS).toContain(name);
      expect(HEAVY_MIGRATIONS.map((m) => m.name)).not.toContain(name);
      expect(byId(run(behind(1_000, [name]), 'pre-deploy'), 'db.pending_scope').status).toBe('PASS');
    });

    it('pdp_compare_flag: chỉ thêm dòng cờ tắt vào system_configs, nằm trong danh sách tương thích image, không phải migration nặng', () => {
      const name = '20261117070000_pdp_compare_flag';
      expect(IMAGE_COMPATIBLE_MIGRATIONS).toContain(name);
      expect(HEAVY_MIGRATIONS.map((m) => m.name)).not.toContain(name);
      expect(byId(run(behind(1_000, [name]), 'pre-deploy'), 'db.pending_scope').status).toBe('PASS');
    });

    it('w16-03: chỉ mục trigram một phần trên products (đúng điều kiện bước chịu gõ sai) nằm trong danh sách tương thích image, không phải migration nặng', () => {
      const name = '20261122090000_w16_03_products_active_approved_trgm_idx';
      expect(IMAGE_COMPATIBLE_MIGRATIONS).toContain(name);
      expect(HEAVY_MIGRATIONS.map((m) => m.name)).not.toContain(name);
      expect(byId(run(behind(1_000, [name]), 'pre-deploy'), 'db.pending_scope').status).toBe('PASS');
      const sql = readFileSync(join(__dirname, '../../../prisma/migrations', name, 'migration.sql'), 'utf8').replace(/--[^\n]*/g, '');
      // Chỉ thêm chỉ mục: không UPDATE/DELETE/ALTER/DROP.
      expect(sql).not.toMatch(/\b(?:UPDATE|DELETE|ALTER|DROP|INSERT)\b/i);
      expect(sql).toMatch(/CREATE INDEX IF NOT EXISTS "products_active_approved_nameSearch_trgm_idx"/);
      // Predicate phải khớp literal của fuzzyMatchSql thì planner mới chứng minh được và dùng chỉ mục.
      expect(sql).toMatch(/WHERE "isActive" = true AND "approvalStatus" = 'APPROVED'/);
    });

    it('mss_catalog_enrichment: hai bảng mới nằm trong danh sách tương thích image, không phải migration nặng', () => {
      const name = '20261117100000_mss_catalog_enrichment';
      expect(IMAGE_COMPATIBLE_MIGRATIONS).toContain(name);
      expect(HEAVY_MIGRATIONS.map((m) => m.name)).not.toContain(name);
      expect(byId(run(behind(1_000, [name]), 'pre-deploy'), 'db.pending_scope').status).toBe('PASS');
    });

    it('game_mini_core: bảng mới và chỉ mục một phần GAME_MINI nằm trong danh sách tương thích image, nặng vì dựng chỉ mục trên points_transactions (không khoá orders)', () => {
      const name = '20261117083000_game_mini_core';
      expect(IMAGE_COMPATIBLE_MIGRATIONS).toContain(name);
      expect(HEAVY_MIGRATIONS).toContainEqual({ name, ordersLock: false });
      const r = byId(run(behind(1_000, [name]), 'pre-deploy'), 'db.pending_scope');
      expect(r.status).toBe('PASS');
      expect(r.detail).toContain('; nặng:');
    });

    it('notify_cap_restock: cột/bảng mới tương thích image cũ; điền notifySocial và ràng buộc nguồn trên users là migration nặng không khoá orders', () => {
      const name = '20261117090000_notify_cap_restock';
      expect(IMAGE_COMPATIBLE_MIGRATIONS).toContain(name);
      expect(HEAVY_MIGRATIONS).toContainEqual({ name, ordersLock: false });
      expect(byId(run(behind(1_000, [name]), 'pre-deploy'), 'db.pending_scope').status).toBe('PASS');
    });

    it('w7: migration gỡ chỉ mục một phần của log ZNS FAILED nằm trong danh sách tương thích image, không phải migration nặng', () => {
      const name = '20261106010000_w7_drop_zns_failed_sentat_index';
      expect(IMAGE_COMPATIBLE_MIGRATIONS).toContain(name);
      expect(HEAVY_MIGRATIONS.map((m) => m.name)).not.toContain(name);
      expect(byId(run(behind(1_000, [name]), 'pre-deploy'), 'db.pending_scope').status).toBe('PASS');
    });

    it('migration tương thích image cộng một migration khác: db.pending_scope WARN, đếm đúng phần ngoài danh sách', () => {
      const extraSmall = IMAGE_COMPATIBLE_MIGRATIONS.filter((m) => !required.includes(m));
      const s = behind(1_000, [...extraSmall, P1]);
      const r = byId(run(s, 'pre-deploy'), 'db.pending_scope');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain(`${required.length + extraSmall.length + 1} migration chờ áp, 1 cái nằm ngoài`);
    });

    it('thêm p1, p4, p8, pd3: db.pending_scope WARN, nêu tên migration nặng và chỉ đường 7.3', () => {
      const s = behind(300_000, [PD3, P1, P8, P4]);
      const r = byId(run(s, 'pre-deploy'), 'db.pending_scope');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('7 migration chờ áp, 4 cái nằm ngoài');
      for (const n of [PD3, P1, P8, P4, R6]) expect(r.detail).toContain(n);
      expect(r.hint).toContain('7.3');
    });

    it.each([
      '20261016210000_r11_delivered_effects_marker',
      '20261018140000_lr_reports_source_indexes',
      '20261018170100_lr_orders_filter_indexes',
      '20261010170000_orders_invoice_open_index',
      '20261013172522_p2_pancake_inbound_attention',
      '20261013173621_p3_gomdon_order_note_cleanup',
      '20261018210000_points_1d',
    ])('%s khoá bảng orders: db.pending_scope nêu tên nó ở danh sách nặng và db.orders_lock tính nó', (name) => {
      const s = behind(300_000, [name]);
      const scope = byId(run(s, 'pre-deploy'), 'db.pending_scope');
      expect(scope.status).toBe('WARN');
      expect(scope.detail).toMatch(new RegExp(`nặng: [^;]*${name}`));
      const lock = byId(run(s, 'pre-deploy'), 'db.orders_lock');
      expect(lock.detail).toContain('~28 giây');
      expect(lock.detail).toContain(name);
    });

    it.each([
      '20261012100000_pd3_points_lot_schema',
      '20261014090000_p5_refunds_returns_queue',
      '20261018000100_n1_indexes',
      '20261019100000_external_orders',
      '20261019170000_chat_review1',
      '20261020000000_waste_exchange',
      '20261020100000_review_return_reversal',
    ])('%s nặng trên users/points_transactions: db.pending_scope nêu tên, db.orders_lock không tính nó', (name) => {
      // migration không nặng đi kèm để chắc chắn vào nhánh WARN (waste_exchange tự nó thuộc danh sách tương thích image nên một mình sẽ PASS)
      const s = behind(300_000, [name, '20261013172011_p6_promo_abuse_coupon_active_code']);
      const scope = byId(run(s, 'pre-deploy'), 'db.pending_scope');
      expect(scope.detail).toMatch(new RegExp(`nặng: [^;]*${name}`));
      const lock = byId(run(s, 'pre-deploy'), 'db.orders_lock');
      expect(lock.detail).toContain('~14 giây');
      expect(lock.detail).not.toContain(name);
    });

    describe('quét thư mục migrations', () => {
      const dir = join(__dirname, '../../../prisma/migrations');
      const inProd = '20261010080000_dealer_volume_bigint';
      const tables = '(?:orders|order_items|users|points_transactions|notification_logs)';
      const heavySql = [
        new RegExp(`UPDATE "${tables}"`, 'i'),
        new RegExp(`DELETE FROM "${tables}"`, 'i'),
        new RegExp(`INSERT INTO "${tables}"[^;]*SELECT`, 'is'),
        new RegExp(`CREATE (?:UNIQUE )?INDEX (?:IF NOT EXISTS )?"[^"]+"\\s+ON "${tables}"`, 'i'),
        new RegExp(`ALTER TABLE "${tables}"\\s+ADD CONSTRAINT`, 'i'),
        new RegExp(`ALTER TABLE "${tables}"[^;]*ALTER COLUMN`, 'i'),
        new RegExp(`LOCK TABLE[^;]*"${tables}"`, 'i'),
      ];
      // SQL động: EXECUTE format('UPDATE %I ...') với bảng nằm trong bộ giá trị ('orders', 'cột', ...), tên bảng không viết liền ở câu lệnh.
      const dynamicTable = new RegExp(`\\(\\s*'${tables}'\\s*,`, 'i');
      const scan = (name: string) => {
        const sql = readFileSync(join(dir, name, 'migration.sql'), 'utf8').replace(/--[^\n]*/g, '');
        const stmts = sql.split(/;\s*\n/).filter((st) => !/CONCURRENTLY/i.test(st));
        const heavyStmts = stmts.filter((st) => heavySql.some((re) => re.test(st)));
        const dynamic = /EXECUTE\s+format/i.test(sql) && dynamicTable.test(sql);
        const dynamicOrders = dynamic && /\(\s*'orders'\s*,/i.test(sql);
        const touchesOrders = dynamicOrders || heavyStmts.some((st) => /["']orders["']/i.test(st));
        return { heavy: heavyStmts.length > 0 || dynamic, touchesOrders };
      };
      // Đã chạy trên PROD từ trước khi bộ quét xét notification_logs; INSERT ... SELECT chỉ thêm dòng nên không cần cửa sổ deploy riêng.
      const preDatedNotificationLogs = ['20261012160000_pd3_xu_converted_notice'];
      // UPDATE "orders" nằm trong thân trigger, không chạy lúc migrate; migrate chỉ thêm cột rỗng và tạo trigger.
      const triggerBodyOnly = ['20261231100000_order_soft_delete'];
      const scanned = readdirSync(dir)
        .filter((n) => /^\d/.test(n) && n > inProd && !preDatedNotificationLogs.includes(n) && !triggerBodyOnly.includes(n))
        .map((n) => ({ n, ...scan(n) }));
      const listed = new Map(HEAVY_MIGRATIONS.map((h) => [h.name, h.ordersLock]));

      it('mọi migration sau bản PROD có câu lệnh nặng trên orders, order_items, users, points_transactions, notification_logs đều nằm trong HEAVY_MIGRATIONS', () => {
        expect(scanned.filter((m) => m.heavy && !listed.has(m.n)).map((m) => m.n)).toEqual([]);
      });

      it('migration nặng mà đụng bảng orders (UPDATE, chỉ mục, ràng buộc, LOCK TABLE, SQL động) phải đặt ordersLock = true', () => {
        expect(scanned.filter((m) => m.touchesOrders && listed.get(m.n) === false).map((m) => m.n)).toEqual([]);
      });
    });

    it('db.pending_scope và db.orders_lock nêu đủ tên migration nặng, không rút gọn', () => {
      const all = HEAVY_MIGRATIONS.map((h) => h.name);
      const s = dbWith({ orderCount: 300_000, expectedMigrations: [...all, ...GOOD_DB.expectedMigrations], appliedMigrations: GOOD_DB.appliedMigrations.filter((m) => !all.includes(m)) });
      const scope = byId(run(s, 'pre-deploy'), 'db.pending_scope');
      const lock = byId(run(s, 'pre-deploy'), 'db.orders_lock');
      for (const n of all) expect(scope.detail).toContain(n);
      for (const n of HEAVY_MIGRATIONS.filter((h) => h.ordersLock).map((h) => h.name)) expect(lock.detail).toContain(n);
    });

    it('r6 đã áp nhưng lr_orders_filter_indexes còn chờ: db.orders_lock vẫn WARN, không PASS "hết rủi ro"', () => {
      const LR = '20261018170100_lr_orders_filter_indexes';
      const s = dbWith({ orderCount: 300_000, expectedMigrations: [LR, ...GOOD_DB.expectedMigrations], appliedMigrations: GOOD_DB.appliedMigrations });
      const r = byId(run(s, 'pre-deploy'), 'db.orders_lock');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain(LR);
    });

    it('thêm migration không nặng: WARN, không nêu danh sách nặng thừa', () => {
      const extra = '20261013172011_p6_promo_abuse_coupon_active_code';
      const s = dbWith({ orderCount: 1_000, expectedMigrations: [extra, ...GOOD_DB.expectedMigrations] });
      const r = byId(run(s, 'pre-deploy'), 'db.pending_scope');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('1 migration chờ áp, 1 cái nằm ngoài');
      expect(r.detail).not.toContain('nặng:');
    });

    it('db.orders_lock cộng các migration nặng trên orders, không cộng pd3', () => {
      const s = behind(300_000, [PD3, P1, P8, P4]);
      const r = byId(run(s, 'pre-deploy'), 'db.orders_lock');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('~56 giây');
      expect(r.detail).toContain('4 migration nặng trên orders');
      expect(r.detail).not.toContain(PD3);
      expect(r.detail).toContain('≥ 5 phút');
    });

    it('sau deploy không có dòng db.pending_scope', () => {
      expect(run(GOOD_DB).some((r) => r.id === 'db.pending_scope')).toBe(false);
      expect(run(behind(1_000, [P1]), 'post-deploy').some((r) => r.id === 'db.pending_scope')).toBe(false);
    });
  });

  describe('điểm đổi rác (db.waste_point)', () => {
    const noCreds = envWith({ GOMDON_PHONE: '', GOMDON_PASSWORD: '' });
    const W = (waste: Partial<DbSnapshot['waste']>, configs: Record<string, unknown> = {}, phase: GoLivePhase = 'post-deploy', env: Env = GOOD_ENV) =>
      byId(run(dbWith({ waste: { ...GOOD_DB.waste, ...waste }, configs }), phase, env), 'db.waste_point');

    it('chương trình tắt (khoá vắng): PASS dù chưa có kho, cả khi bảng chưa có trước deploy', () => {
      expect(W({ totalPoints: 0, activeWarehouses: 0 }).status).toBe('PASS');
      expect(W({ tableExists: false, totalPoints: 0, activeWarehouses: 0 }, {}, 'pre-deploy').status).toBe('PASS');
      expect(W({ totalPoints: 0, activeWarehouses: 0 }, { 'waste.enabled': false }).status).toBe('PASS');
    });
    it('waste.enabled bật mà không có kho WAREHOUSE đang ACTIVE: FAIL ở cả hai giai đoạn, có cách sửa', () => {
      for (const phase of ['pre-deploy', 'post-deploy'] as const) {
        const r = W({ totalPoints: 3, activeWarehouses: 0 }, { 'waste.enabled': true }, phase);
        expect(r.status).toBe('FAIL');
        expect(r.detail).toContain('chưa có kho');
        expect(r.hint).toContain('Quản trị, Đổi rác và game, Đổi rác, Điểm nhận');
      }
    });
    it('waste.enabled bật mà thể lệ trống hoặc chưa có: FAIL', () => {
      expect(W({}, { 'waste.enabled': true, 'waste.rules_text': '  ' }).status).toBe('FAIL');
      const r = byId(run(dbWith({ configs: { 'waste.enabled': true }, dropConfigs: ['waste.rules_text'] })), 'db.waste_point');
      expect(r.status).toBe('FAIL');
      expect(r.detail).toContain('waste.rules_text');
    });
    it('waste.enabled bật mà có điểm chưa có giờ mở cửa: FAIL', () => {
      const r = W({ activePointsWithoutHours: 2 }, { 'waste.enabled': true });
      expect(r.status).toBe('FAIL');
      expect(r.detail).toContain('giờ mở cửa');
    });
    it('waste.enabled bật, Gửi về kho bật mà bảng vùng phí rỗng: FAIL; tắt Gửi về kho thì không đòi', () => {
      const empty = { zones: [], defaultZone: { name: 'Toàn quốc', low: 30_000, high: 85_000 } };
      const r = W({}, { 'waste.enabled': true, 'waste.mailin_fee_table': empty });
      expect(r.status).toBe('FAIL');
      expect(r.detail).toContain('waste.mailin_fee_table');
      expect(W({}, { 'waste.enabled': true, 'waste.mailin_fee_table': empty, 'waste.lane_mailin_enabled': false }).status).toBe('PASS');
    });
    it('Gửi về kho bật mà không vùng phí nào chứa tỉnh của kho: FAIL; "79" và "84_VN79" coi là một', () => {
      const zones = (code: string) => ({ zones: [{ name: 'Miền Bắc', provinceCodes: [code], low: 1, high: 2 }], defaultZone: { name: 'Toàn quốc', low: 3, high: 4 } });
      const cfg = (code: string) => ({ 'waste.enabled': true, 'waste.mailin_fee_table': zones(code) });
      const wh = { activeWarehouseProvinceCodes: ['84_VN79'] };
      const miss = W(wh, cfg('01'));
      expect(miss.status).toBe('FAIL');
      expect(miss.detail).toContain('84_VN79');
      expect(W(wh, cfg('79')).status).toBe('PASS');
      expect(W(wh, cfg('84_VN79')).status).toBe('PASS');
    });
    it('chương trình tắt thì không đòi thể lệ, giờ mở cửa, vùng phí', () => {
      expect(W({ activePointsWithoutHours: 2 }, { 'waste.rules_text': '' }).status).toBe('PASS');
    });
    it('waste.enabled bật và có một kho ACTIVE: PASS, nêu số kho và số điểm', () => {
      const r = W({ totalPoints: 4, activeWarehouses: 1 }, { 'waste.enabled': true });
      expect(r.status).toBe('PASS');
      expect(r.detail).toContain('1 kho');
      expect(r.detail).toContain('4 điểm');
    });
    it('waste.enabled bật, Gửi về kho bật, kho ACTIVE chưa có số điện thoại: FAIL, hint nêu màn hình và ô', () => {
      const r = W({ activeWarehouses: 1, activeWarehousesWithPhone: 0 }, { 'waste.enabled': true });
      expect(r.status).toBe('FAIL');
      expect(r.detail).toContain('số điện thoại');
      expect(r.hint).toContain('Quản trị, Đổi rác và game, Đổi rác, Điểm nhận');
      expect(r.hint).toContain('Số điện thoại');
      expect(W({ activeWarehouses: 1, activeWarehousesWithPhone: 0 }, { 'waste.enabled': true, 'waste.lane_mailin_enabled': true }).status).toBe('FAIL');
    });
    it('thiếu số điện thoại kho nhưng Gửi về kho tắt rõ ràng hoặc chương trình tắt: không FAIL', () => {
      expect(W({ activeWarehouses: 1, activeWarehousesWithPhone: 0 }, { 'waste.enabled': true, 'waste.lane_mailin_enabled': false }).status).toBe('PASS');
      expect(W({ activeWarehouses: 1, activeWarehousesWithPhone: 0 }, { 'waste.enabled': false }).status).toBe('PASS');
    });
    it('kho có số điện thoại: PASS', () => {
      expect(W({ activeWarehouses: 2, activeWarehousesWithPhone: 1 }, { 'waste.enabled': true }).status).toBe('PASS');
    });
    it('waste.enabled là chuỗi "true" không tính là bật: không FAIL', () => {
      expect(W({ totalPoints: 0, activeWarehouses: 0 }, { 'waste.enabled': 'true' }).status).toBe('PASS');
    });
    it('waste.lane_pickup_enabled bật mà công tắc Gomdon tắt: WARN', () => {
      const r = W({}, { 'waste.enabled': true, 'waste.lane_pickup_enabled': true, 'shipping.gomdon.recycling_enabled': false });
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('Gomdon');
      expect(r.hint.length).toBeGreaterThan(10);
      expect(r.hint).toContain('chạy đơn thử trên bản chưa mở cho khách thật');
      expect(r.hint).toContain('cờ toàn cục');
    });
    it('waste.lane_pickup_enabled bật mà thiếu tài khoản Gomdon: WARN', () => {
      expect(W({}, { 'waste.enabled': true, 'waste.lane_pickup_enabled': true }, 'post-deploy', noCreds).status).toBe('WARN');
    });
    it('waste.lane_pickup_enabled bật, Gomdon bật và có tài khoản: PASS', () => {
      expect(W({}, { 'waste.enabled': true, 'waste.lane_pickup_enabled': true }).status).toBe('PASS');
    });
    it('waste.mailin_min_points lớn hơn trần tháng: WARN, nêu cả hai số', () => {
      const r = W({}, { 'waste.mailin_min_points': 61_000, 'waste.customer_monthly_cap_points': 60_000 });
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('waste.mailin_min_points (61000)');
      expect(r.detail).toContain('(60000)');
    });
    it('waste.pickup_min_points lớn hơn trần tháng: WARN, nêu cả hai số', () => {
      const r = W({}, { 'waste.pickup_min_points': 61_000, 'waste.customer_monthly_cap_points': 60_000 });
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('waste.pickup_min_points (61000)');
    });
    it('ngưỡng bằng trần: PASS', () => {
      expect(W({}, { 'waste.mailin_min_points': 60_000, 'waste.pickup_min_points': 60_000, 'waste.customer_monthly_cap_points': 60_000 }).status).toBe('PASS');
    });
    it('khoá vắng thì dùng mặc định 15000 / 3000 / 60000', () => {
      expect(W({}, { 'waste.customer_monthly_cap_points': 12_000 }).detail).toContain('waste.mailin_min_points (15000)');
      expect(W({}, { 'waste.customer_monthly_cap_points': 12_000 }).detail).not.toContain('waste.pickup_min_points');
      expect(W({}, { 'waste.customer_monthly_cap_points': 2_000 }).detail).toContain('waste.pickup_min_points (3000)');
      expect(W({}, { 'waste.mailin_min_points': 61_000 }).detail).toContain('(60000)');
    });
    it('hai WARN cùng lúc gộp vào một dòng; FAIL thắng WARN', () => {
      const both = W({}, { 'waste.mailin_min_points': 61_000, 'waste.pickup_min_points': 70_000, 'waste.customer_monthly_cap_points': 60_000 });
      expect(both.status).toBe('WARN');
      expect(both.detail).toContain('waste.mailin_min_points (61000)');
      expect(both.detail).toContain('waste.pickup_min_points (70000)');
      expect(W({ activeWarehouses: 0, activeWarehousesWithPhone: 0 }, { 'waste.enabled': true, 'waste.mailin_min_points': 61_000 }).status).toBe('FAIL');
    });
    it('không còn dòng db.refill_location', () => {
      expect(run(GOOD_DB).some((r) => r.id === 'db.refill_location')).toBe(false);
    });
  });

  describe('ngưỡng ops.*', () => {
    it('thiếu khoá thì WARN và nêu mặc định', () => {
      const r = byId(run(dbWith({ dropConfigs: ['ops.alert_unsynced_minutes'] })), 'db.ops_thresholds');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('ops.alert_unsynced_minutes chưa có (dùng mặc định 30)');
    });
    it.each([['không phải số', 'abc'], ['bằng 0', 0], ['âm', -3], ['null', null]])('giá trị %s thì WARN', (_l, v) => {
      expect(status(dbWith({ configs: { 'ops.alert_stuck_orders': v } }), 'db.ops_thresholds')).toBe('WARN');
    });
    it('quá lỏng hoặc quá chặt thì WARN', () => {
      expect(status(dbWith({ configs: { 'ops.alert_unsynced_minutes': 1000 } }), 'db.ops_thresholds')).toBe('WARN');
      expect(status(dbWith({ configs: { 'ops.alert_unsynced_minutes': 1 } }), 'db.ops_thresholds')).toBe('WARN');
    });
    it('đủ và hợp lý thì PASS', () => expect(status(GOOD_DB, 'db.ops_thresholds')).toBe('PASS'));
  });

  describe('phí vận chuyển', () => {
    it('sai kiểu hoặc âm thì FAIL', () => {
      expect(status(dbWith({ configs: { 'shipping.free_threshold': '200000' } }), 'db.shipping_rates')).toBe('FAIL');
      expect(status(dbWith({ configs: { 'shipping.flat_fee_below_threshold': -1 } }), 'db.shipping_rates')).toBe('FAIL');
    });
    it('thiếu thì WARN', () => expect(status(dbWith({ dropConfigs: ['shipping.free_threshold'] }), 'db.shipping_rates')).toBe('WARN'));
    it('đủ thì PASS', () => expect(byId(run(GOOD_DB), 'db.shipping_rates').detail).toContain('freeship từ'));
  });

  describe('ngày giao dự kiến (db.shipping_eta)', () => {
    const eta = (configs: Record<string, unknown>) => dbWith({ configs });
    it('đủ khoảng hợp lệ thì PASS', () => {
      const r = byId(run(GOOD_DB), 'db.shipping_eta');
      expect(r.status).toBe('PASS');
      expect(r.detail).toContain('2 đến 4 ngày');
    });
    it('khoá chưa có hoặc null (seed) thì WARN: khách không thấy dòng Giao dự kiến', () => {
      expect(status(dbWith({ dropConfigs: ['shipping.eta_min_days', 'shipping.eta_max_days'] }), 'db.shipping_eta')).toBe('WARN');
      const r = byId(run(eta({ 'shipping.eta_min_days': null, 'shipping.eta_max_days': null })), 'db.shipping_eta');
      expect(r.status).toBe('WARN');
      expect(r.hint).toContain('shipping.eta_min_days');
    });
    it('chỉ đặt một trong hai thì WARN', () => {
      expect(status(eta({ 'shipping.eta_max_days': null }), 'db.shipping_eta')).toBe('WARN');
    });
    it('khoảng sai (max < min, âm, quá 60, không nguyên) thì WARN vì phía đọc cũng ẩn', () => {
      expect(status(eta({ 'shipping.eta_min_days': 5, 'shipping.eta_max_days': 3 }), 'db.shipping_eta')).toBe('WARN');
      expect(status(eta({ 'shipping.eta_min_days': 1, 'shipping.eta_max_days': 61 }), 'db.shipping_eta')).toBe('WARN');
      expect(status(eta({ 'shipping.eta_min_days': '2', 'shipping.eta_max_days': 4 }), 'db.shipping_eta')).toBe('WARN');
    });
  });

  describe('phí sàn đối tác', () => {
    it.each([['15 thay vì 0.15', 15], ['bằng 1', 1], ['âm', -0.1], ['chuỗi', '0.15']])('%s thì FAIL', (_l, v) => {
      expect(status(dbWith({ configs: { 'merchant.commission_pct': v } }), 'db.merchant_terms')).toBe('FAIL');
    });
    it('phí ship đối tác âm thì FAIL', () => expect(status(dbWith({ configs: { 'merchant.default_shipping_fee': -5 } }), 'db.merchant_terms')).toBe('FAIL'));
    it('thiếu phí sàn thì WARN', () => expect(status(dbWith({ dropConfigs: ['merchant.commission_pct'] }), 'db.merchant_terms')).toBe('WARN'));
    it('0% thì WARN', () => expect(status(dbWith({ configs: { 'merchant.commission_pct': 0 } }), 'db.merchant_terms')).toBe('WARN'));
    it('0.15 thì PASS và hiện 15%', () => {
      const r = byId(run(GOOD_DB), 'db.merchant_terms');
      expect(r.status).toBe('PASS');
      expect(r.detail).toContain('phí sàn 15%');
    });
    it('chưa ghi phí ship đối tác thì hiện "mặc định"', () => {
      expect(byId(run(dbWith({ dropConfigs: ['merchant.default_shipping_fee'] })), 'db.merchant_terms').detail).toContain('mặc định');
    });
    it('hiện đúng phần thập phân', () => expect(byId(run(dbWith({ configs: { 'merchant.commission_pct': 0.125 } })), 'db.merchant_terms').detail).toContain('12.5%'));
  });

  describe('số ngày giữ tiền', () => {
    it('chưa ghi thì PASS (mặc định 7)', () => expect(status(dbWith({ dropConfigs: ['merchant.settlement_hold_days'] }), 'db.settlement_hold')).toBe('PASS'));
    it('sai kiểu, âm, hoặc không nguyên thì FAIL', () => {
      for (const v of ['7', -1, 3.5]) expect(status(dbWith({ configs: { 'merchant.settlement_hold_days': v } }), 'db.settlement_hold')).toBe('FAIL');
    });
    it('khác 7 thì WARN', () => expect(status(dbWith({ configs: { 'merchant.settlement_hold_days': 3 } }), 'db.settlement_hold')).toBe('WARN'));
    it('đúng 7 thì PASS', () => expect(status(GOOD_DB, 'db.settlement_hold')).toBe('PASS'));
  });

  describe('mốc đối soát giao hộ', () => {
    it('thiếu thì WARN', () => expect(status(dbWith({ dropConfigs: ['merchant.consignment_settle_from'] }), 'db.consignment_from')).toBe('WARN'));
    it('không phải ISO 8601 có thật thì WARN', () => {
      expect(status(dbWith({ configs: { 'merchant.consignment_settle_from': '2026-13-01' } }), 'db.consignment_from')).toBe('WARN');
      expect(status(dbWith({ configs: { 'merchant.consignment_settle_from': 20261020 } }), 'db.consignment_from')).toBe('WARN');
    });
    it('hợp lệ thì PASS', () => expect(byId(run(GOOD_DB), 'db.consignment_from').detail).toBe('từ 2026-10-20T00:00:00.000Z'));
  });

  describe('tài khoản ngân hàng', () => {
    it.each([
      ['thiếu BIN', { 'payment.bank_bin': '' }],
      ['BIN sai độ dài', { 'payment.bank_bin': '9704' }],
      ['số tài khoản có chữ', { 'payment.bank_account_no': '12ab34' }],
      ['thiếu tên chủ tài khoản', { 'payment.bank_account_name': '  ' }],
    ])('%s thì FAIL', (_l, configs) => {
      expect(status(dbWith({ configs }), 'db.bank_account')).toBe('FAIL');
    });
    it('chưa có khoá nào thì FAIL', () => {
      expect(status(dbWith({ dropConfigs: ['payment.bank_bin', 'payment.bank_account_no', 'payment.bank_account_name'] }), 'db.bank_account')).toBe('FAIL');
    });
    it('còn số mẫu cũ thì WARN, chỉ in 4 số cuối', () => {
      const r = byId(run(dbWith({ configs: { 'payment.bank_account_no': '9984606774' } })), 'db.bank_account');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('6774');
      expect(r.detail).not.toContain('9984606774');
    });
    it('tài khoản thật đã chốt (8386790906) thì PASS, chỉ in 4 số cuối', () => {
      const r = byId(run(dbWith({ configs: { 'payment.bank_account_no': '8386790906' } })), 'db.bank_account');
      expect(r.status).toBe('PASS');
      expect(r.detail).toContain('0906');
      expect(r.detail).not.toContain('8386790906');
    });
    it('đủ thì PASS và không in đầy đủ số tài khoản', () => {
      const r = byId(run(GOOD_DB), 'db.bank_account');
      expect(r.status).toBe('PASS');
      expect(r.detail).toContain('9012');
      expect(r.detail).not.toContain('0123456789012');
    });
  });

  describe('đơn vị vận hành (company.*)', () => {
    it('đủ tên, MST, địa chỉ thì PASS', () => expect(status(GOOD_DB, 'db.company_identity')).toBe('PASS'));
    it.each([
      ['thiếu tên', { 'company.legal_name': '' }],
      ['thiếu MST', { 'company.tax_code': '  ' }],
      ['thiếu địa chỉ', { 'company.address': 5 }],
    ])('%s thì FAIL', (_l, configs) => {
      expect(status(dbWith({ configs }), 'db.company_identity')).toBe('FAIL');
    });
    it.each([
      ['tên toàn ký tự rộng 0', { 'company.legal_name': '\u200b\u200d \u2060' }],
      ['MST toàn ký tự nối từ', { 'company.tax_code': '\u2060\u2060' }],
      ['địa chỉ toàn ký tự đánh dấu hướng', { 'company.address': '\u200e \u200f' }],
    ])('%s hiển thị ra rỗng nên vẫn FAIL như để trống', (_l, configs) => {
      expect(status(dbWith({ configs }), 'db.company_identity')).toBe('FAIL');
    });
    it('trước deploy (DB mới chưa seed-reference) thì chỉ WARN, không FAIL', () => {
      const configs = { 'company.legal_name': '' };
      expect(status(dbWith({ configs }), 'db.company_identity', 'pre-deploy')).toBe('WARN');
      expect(status(dbWith({ dropConfigs: ['company.legal_name', 'company.tax_code', 'company.address'] }), 'db.company_identity', 'pre-deploy')).toBe('WARN');
      expect(status(GOOD_DB, 'db.company_identity', 'pre-deploy')).toBe('PASS');
    });
    it('chưa có khoá nào thì FAIL, nêu đủ ba khoá', () => {
      const r = byId(run(dbWith({ dropConfigs: ['company.legal_name', 'company.tax_code', 'company.address'] })), 'db.company_identity');
      expect(r.status).toBe('FAIL');
      expect(r.detail).toContain('company.legal_name');
      expect(r.detail).toContain('company.tax_code');
      expect(r.detail).toContain('company.address');
    });
  });

  describe('chính sách (legal.*)', () => {
    it('đủ 8 bản đã lưu thì PASS', () => expect(status(GOOD_DB, 'db.legal_policies')).toBe('PASS'));
    it('còn bản nháp (chưa lưu hoặc trống) thì FAIL, nêu tên bản', () => {
      const r = byId(run(dbWith({ configs: { 'legal.doi-tra': '  ' }, dropConfigs: ['legal.bao-mat'] })), 'db.legal_policies');
      expect(r.status).toBe('FAIL');
      expect(r.detail).toContain('bảo mật');
      expect(r.detail).toContain('đổi trả');
      expect(r.detail).not.toContain('vận chuyển');
    });
    it('thiếu chính sách thanh toán thì FAIL và nêu đúng tên bản', () => {
      const r = byId(run(dbWith({ dropConfigs: ['legal.thanh-toan'] })), 'db.legal_policies');
      expect(r.status).toBe('FAIL');
      expect(r.detail).toContain('thanh toán');
      expect(r.detail).not.toContain('vận chuyển');
    });
    it('bản chỉ có ký tự vô hình hiển thị ra rỗng nên vẫn tính là bản nháp', () => {
      const r = byId(run(dbWith({ configs: { 'legal.van-chuyen': '\u200b\u200c\u2060' } })), 'db.legal_policies');
      expect(r.status).toBe('FAIL');
      expect(r.detail).toContain('vận chuyển');
    });
    it('trước deploy chỉ WARN', () => {
      expect(status(dbWith({ dropConfigs: ['legal.dieu-khoan'] }), 'db.legal_policies', 'pre-deploy')).toBe('WARN');
    });
  });

  describe('trần COD', () => {
    it('mã khác 5.000.000đ thì FAIL', () => expect(status(dbWith({ codMaxPerOrder: 3_000_000 }), 'db.cod_cap')).toBe('FAIL'));
    it('đúng 5.000.000đ thì PASS và nói rõ là hằng số trong mã', () => {
      const r = byId(run(GOOD_DB), 'db.cod_cap');
      expect(r.status).toBe('PASS');
      expect(r.detail).toContain('hằng số trong mã');
    });
  });

  describe('hạn chờ Postgres của API (db.session_timeouts)', () => {
    const noOpts = envWith({ DB_SESSION_OPTIONS: undefined });
    it('đặt đúng và kết nối đọc ra khớp thì PASS', () => expect(status(GOOD_DB, 'db.session_timeouts')).toBe('PASS'));
    it('Postgres in 1min cho 60s vẫn khớp (so theo mili giây)', () => {
      const env = envWith({ DB_SESSION_OPTIONS: '-c statement_timeout=60s -c lock_timeout=10000ms' });
      const db = dbWith({ sessionTimeouts: { statement_timeout: '1min', lock_timeout: '10s', idle_in_transaction_session_timeout: '0' } });
      expect(status(db, 'db.session_timeouts', 'post-deploy', env)).toBe('PASS');
    });
    it('đã đặt mà kết nối đọc ra khác thì FAIL, nêu khoá lệch', () => {
      const db = dbWith({ sessionTimeouts: { statement_timeout: '0', lock_timeout: '10s', idle_in_transaction_session_timeout: '30s' } });
      const r = byId(run(db), 'db.session_timeouts');
      expect(r.status).toBe('FAIL');
      expect(r.detail).toContain('statement_timeout');
      expect(r.detail).not.toContain('lock_timeout');
    });
    it('chưa đặt thì WARN, trỏ runbook 1.19', () => {
      const r = byId(run(GOOD_DB, 'post-deploy', noOpts), 'db.session_timeouts');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('chưa đặt hạn chờ Postgres (runbook 1.19)');
    });
    it('chưa đặt: WARN kể cả khi kết nối đọc ra 0', () => {
      const db = dbWith({ sessionTimeouts: { statement_timeout: '0', lock_timeout: '0', idle_in_transaction_session_timeout: '0' } });
      expect(status(db, 'db.session_timeouts', 'pre-deploy', noOpts)).toBe('WARN');
    });
    it('chuỗi sai định dạng thì FAIL (API sẽ không khởi động)', () => {
      expect(status(GOOD_DB, 'db.session_timeouts', 'post-deploy', envWith({ DB_SESSION_OPTIONS: '-c work_mem=1GB' }))).toBe('FAIL');
    });
  });

  describe('công tắc thu gom Gomdon', () => {
    const noCreds = envWith({ GOMDON_PHONE: '', GOMDON_PASSWORD: '' });
    it('bật và có tài khoản thì PASS', () => expect(status(GOOD_DB, 'db.gomdon_toggle')).toBe('PASS'));
    it('tiêu đề công tắc Gomdon nói đúng đường Thu kèm đơn', () => {
      expect(byId(run(GOOD_DB), 'db.gomdon_toggle').title).toBe('Công tắc Gomdon (Thu kèm đơn)');
    });
    it('bật mà chưa có tài khoản thì WARN', () => expect(status(GOOD_DB, 'db.gomdon_toggle', 'post-deploy', noCreds)).toBe('WARN'));
    it('tắt mà đã có tài khoản thì WARN', () => {
      expect(status(dbWith({ configs: { 'shipping.gomdon.recycling_enabled': false } }), 'db.gomdon_toggle')).toBe('WARN');
    });
    it('tắt và chưa có tài khoản thì PASS', () => {
      expect(status(dbWith({ configs: { 'shipping.gomdon.recycling_enabled': false } }), 'db.gomdon_toggle', 'post-deploy', noCreds)).toBe('PASS');
      expect(status(dbWith({ dropConfigs: ['shipping.gomdon.recycling_enabled'] }), 'db.gomdon_toggle', 'post-deploy', noCreds)).toBe('PASS');
    });
    it('chuỗi "true" không phải boolean nên WARN', () => {
      expect(status(dbWith({ configs: { 'shipping.gomdon.recycling_enabled': 'true' } }), 'db.gomdon_toggle')).toBe('WARN');
    });
  });

  describe('kho lấy hàng Gomdon', () => {
    it('không xét khi thu gom tắt và chưa có tài khoản', () => {
      const s = dbWith({ configs: { 'shipping.gomdon.recycling_enabled': false } });
      expect(run(s, 'post-deploy', envWith({ GOMDON_PHONE: '', GOMDON_PASSWORD: '' })).some((r) => r.id === 'db.gomdon_warehouse')).toBe(false);
    });
    it('thiếu khoá cấu hình thì WARN', () => expect(status(dbWith({ dropConfigs: ['shipping.gomdon.config'] }), 'db.gomdon_warehouse')).toBe('WARN'));
    it('thiếu trường thì FAIL', () => {
      const cfg = { defaultWarehouse: { name: 'Kho', phone: '0899149229', address: '1 A', ward: '', district: 'Q', province: 'T' } };
      const r = byId(run(dbWith({ configs: { 'shipping.gomdon.config': cfg } })), 'db.gomdon_warehouse');
      expect(r.status).toBe('FAIL');
      expect(r.detail).toContain('ward');
    });
    it('cấu hình không phải object thì FAIL', () => expect(status(dbWith({ configs: { 'shipping.gomdon.config': 'abc' } }), 'db.gomdon_warehouse')).toBe('FAIL'));
    it('còn kho mặc định của seed thì WARN', () => {
      const cfg = { defaultWarehouse: { name: 'Fuwa3e Tubu HCM', phone: '0899149229', address: 'Golf Park', ward: 'Phường Long Bình', district: 'Thành phố Thủ Đức', province: 'Thành phố Hồ Chí Minh' } };
      expect(status(dbWith({ configs: { 'shipping.gomdon.config': cfg } }), 'db.gomdon_warehouse')).toBe('WARN');
    });
    it('đủ thì PASS', () => expect(status(GOOD_DB, 'db.gomdon_warehouse')).toBe('PASS'));
    it('địa chỉ 2 cấp (district rỗng) vẫn PASS', () => {
      const cfg = { defaultWarehouse: { name: 'Fuwa3e Tubu HCM', phone: '0899149229', address: 'Số 33, đường 1B', ward: 'Phường Long Bình', district: '', province: 'Thành phố Hồ Chí Minh' } };
      expect(status(dbWith({ configs: { 'shipping.gomdon.config': cfg } }), 'db.gomdon_warehouse')).toBe('PASS');
    });
  });

  describe('hạng thành viên và bậc đại lý (db.membership_tiers, db.dealer_tiers)', () => {
    it('hạng đủ hệ số 1, 1,2, 1,5, 2 và có bậc đại lý: PASS', () => {
      expect(status(GOOD_DB, 'db.membership_tiers')).toBe('PASS');
      expect(status(GOOD_DB, 'db.dealer_tiers')).toBe('PASS');
    });

    it('bảng hạng trống sau deploy: FAIL, chỉ cách chạy seed-reference có cờ (mọi khách hệ số x1)', () => {
      const r = byId(run(dbWith({ membershipTiers: [] })), 'db.membership_tiers');
      expect(r.status).toBe('FAIL');
      expect(r.detail).toMatch(/chưa có hạng nào/);
      expect(r.hint).toContain('--with-business-defaults');
    });

    it('bảng hạng trống trước deploy: chỉ WARN (seed-reference chạy ở bước deploy)', () => {
      expect(status(dbWith({ membershipTiers: [] }), 'db.membership_tiers', 'pre-deploy')).toBe('WARN');
    });

    it('thiếu một hệ số đã chốt (thiếu 1,5): FAIL và nêu hệ số thiếu', () => {
      const r = byId(run(dbWith({ membershipTiers: [1, 1.2, 2] })), 'db.membership_tiers');
      expect(r.status).toBe('FAIL');
      expect(r.detail).toContain('1,5');
    });

    it('hệ số lệch (1,5 thành 15, kiểu nhầm đơn vị): FAIL', () => {
      expect(status(dbWith({ membershipTiers: [1, 1.2, 15, 2] }), 'db.membership_tiers')).toBe('FAIL');
    });

    it('chưa có bậc đại lý: WARN (không chặn mở bán khách lẻ)', () => {
      const r = byId(run(dbWith({ dealerTierCount: 0 })), 'db.dealer_tiers');
      expect(r.status).toBe('WARN');
      expect(r.hint).toContain('--with-business-defaults');
    });
  });

  describe('tài khoản admin', () => {
    it('có ADMIN thì PASS', () => expect(status(GOOD_DB, 'db.admin_user')).toBe('PASS'));
    it('chưa có nhưng có quyền cấp theo SĐT chờ thì WARN', () => expect(status(dbWith({ adminCount: 0, pendingAdminGrants: 1 }), 'db.admin_user')).toBe('WARN'));
    it('không có gì thì FAIL, hint nêu grant-admin', () => {
      const r = byId(run(dbWith({ adminCount: 0 })), 'db.admin_user');
      expect(r.status).toBe('FAIL');
      expect(r.hint).toContain('grant-admin');
    });
  });

  describe('mẫu ZNS', () => {
    it('không có mẫu ZNS nào thì WARN', () => expect(status(dbWith({ znsTemplates: [] }), 'db.zns_templates')).toBe('WARN'));
    it('mã sai dạng thì FAIL', () => {
      const s = dbWith({ znsTemplates: [{ code: 'ORDER_CONFIRMED', channel: 'ZNS', zaloTemplateId: 'abc-12' }] });
      expect(status(s, 'db.zns_templates')).toBe('FAIL');
    });
    it('thiếu mã thì WARN và nêu mã mẫu', () => {
      const s = dbWith({
        znsTemplates: [
          { code: 'ORDER_CONFIRMED', channel: 'ZNS', zaloTemplateId: null },
          { code: 'ORDER_SHIPPING', channel: 'ZNS', zaloTemplateId: '  ' },
          { code: 'WELCOME', channel: 'ZNS', zaloTemplateId: '555' },
        ],
      });
      const r = byId(run(s), 'db.zns_templates');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('2/3');
      expect(r.detail).toContain('ORDER_CONFIRMED');
    });
    it('log ZNS chờ đối soát tay: 0 thì PASS (cả khi chưa đo), > 0 thì WARN nêu số log và cách đối soát', () => {
      expect(byId(run(dbWith({ znsReviewPending: 0 })), 'db.zns_review_pending').status).toBe('PASS');
      expect(byId(run(dbWith({})), 'db.zns_review_pending').status).toBe('PASS');
      const r = byId(run(dbWith({ znsReviewPending: 3 })), 'db.zns_review_pending');
      expect(r.status).toBe('WARN');
      expect(r.detail).toContain('3');
      expect(r.hint).toContain('Chờ đối soát tay');
      expect(r.hint).toContain('1.20');
      expect(r.hint).not.toMatch(/\bjob\b/i);
    });
    it('không đọc được số log chờ đối soát (degraded.znsReview) không hạ dòng db.zns_templates', () => {
      const s = dbWith({ appliedMigrations: GOOD_DB.appliedMigrations.slice(0, 1), degraded: { znsReview: 'P2022' } });
      expect(byId(run(s, 'pre-deploy'), 'db.zns_templates').status).toBe('PASS');
      expect(byId(run(s, 'pre-deploy'), 'db.zns_review_pending').status).toBe('WARN');
    });
    it('kênh khác ZNS không bị tính', () => {
      const s = dbWith({ znsTemplates: [{ code: 'X', channel: 'INAPP', zaloTemplateId: null }, { code: 'Y', channel: 'ZNS', zaloTemplateId: '1' }] });
      expect(byId(run(s), 'db.zns_templates').status).toBe('PASS');
    });
  });
});

describe('evaluateDb: phần DB không đọc được vì schema cũ', () => {
  const old = dbWith({ appliedMigrations: GOOD_DB.appliedMigrations.slice(0, 1), degraded: { configs: 'P2022', zns: 'P2022', demoData: 'P2022' } });

  it('trước deploy: các dòng của phần hỏng là WARN, id giữ nguyên, dòng migration vẫn tính từ _prisma_migrations', () => {
    const r = run(old, 'pre-deploy');
    for (const id of ['db.shipping_rates', 'db.bank_account', 'db.gomdon_toggle', 'db.waste_point', 'db.zns_templates', 'db.demo_products', 'db.demo_coupons']) {
      expect(byId(r, id).status).toBe('WARN');
      expect(byId(r, id).detail).toContain('schema cũ: P2022');
      expect(byId(r, id).detail).toContain('bước 10');
    }
    expect(byId(r, 'db.migrations_pending').status).toBe('WARN');
    expect(byId(r, 'db.migrations_pending').detail).toContain('cái sẽ được áp khi deploy');
    expect(byId(r, 'db.orders_lock')).toBeDefined();
    expect(byId(r, 'db.required_migrations')).toBeDefined();
    expect(r.filter((x) => x.status === 'FAIL')).toEqual([]);
  });

  it('sau deploy: cùng lỗi là FAIL', () => {
    const r = run(old, 'post-deploy');
    for (const id of ['db.shipping_rates', 'db.zns_templates', 'db.demo_coupons']) expect(byId(r, id).status).toBe('FAIL');
  });

  it('trước deploy nhưng hết migration chờ áp: cùng lỗi cột/bảng thiếu là FAIL (lệch schema hoặc lỗi mã)', () => {
    const noPending = dbWith({ degraded: { configs: 'P2022', zns: 'P2021', demoData: 'P2022' } });
    const r = run(noPending, 'pre-deploy');
    for (const id of ['db.shipping_rates', 'db.zns_templates', 'db.demo_coupons']) {
      expect(byId(r, id).status).toBe('FAIL');
      expect(byId(r, id).detail).toContain('schema DB chưa khớp mã');
    }
  });

  it('phần không hỏng giữ nguyên kết quả', () => {
    const r = run(dbWith({ appliedMigrations: GOOD_DB.appliedMigrations.slice(0, 1), degraded: { zns: 'P2021' } }), 'pre-deploy');
    expect(byId(r, 'db.shipping_rates').status).toBe('PASS');
    expect(byId(r, 'db.zns_templates').status).toBe('WARN');
  });
});

describe('evaluateDb: db.miniapp_base_url khớp ZALO_MINIAPP_ID', () => {
  const MINI = '2070857098114207963';
  const withUrl = (url: string, phase: GoLivePhase = 'post-deploy', env: Env = GOOD_ENV) => byId(run(dbWith({ configs: { 'app.miniapp_base_url': url } }), phase, env), 'db.miniapp_base_url');

  it('link chứa /s/<ZALO_MINIAPP_ID>: PASS', () => {
    expect(withUrl(`https://zalo.me/s/${MINI}`).status).toBe('PASS');
    expect(withUrl(`https://zalo.me/s/${MINI}/`).status).toBe('PASS');
  });
  it('link mang ID khác (vd App ID): WARN, nêu cả hai giá trị', () => {
    const r = withUrl('https://zalo.me/s/565779011239360460');
    expect(r.status).toBe('WARN');
    expect(r.detail).toContain('565779011239360460');
    expect(r.detail).toContain(MINI);
  });
  it('ID Mini App chỉ là tiền tố của ID trong link: WARN', () => {
    expect(withUrl(`https://zalo.me/s/${MINI}9`).status).toBe('WARN');
  });
  it('ID đúng kèm / hoặc /?x: PASS; ID dài hơn: WARN; host khác zalo.me: WARN', () => {
    expect(withUrl(`https://zalo.me/s/${MINI}/`).status).toBe('PASS');
    expect(withUrl(`https://zalo.me/s/${MINI}/?x=1`).status).toBe('PASS');
    expect(withUrl(`https://zalo.me/s/${MINI}0`).status).toBe('WARN');
    expect(withUrl(`https://example.com/s/${MINI}`).status).toBe('WARN');
  });
  it.each(['1)', '1[', '1\\', '(?', '*'])('ZALO_MINIAPP_ID sai dạng %s: không ném lỗi, bỏ qua so sánh', (bad) => {
    const r = withUrl('https://zalo.me/s/1', 'post-deploy', envWith({ ZALO_MINIAPP_ID: bad }));
    expect(r.status).toBe('PASS');
    expect(r.detail).toContain('env.zalo.ids');
  });
  it('link rỗng hoặc ZALO_MINIAPP_ID rỗng: PASS (không có gì để so)', () => {
    expect(withUrl('').status).toBe('PASS');
    expect(withUrl('https://zalo.me/s/1', 'post-deploy', envWith({ ZALO_MINIAPP_ID: '' })).status).toBe('PASS');
  });
  it('phần cấu hình không đọc được: theo logic degraded.configs', () => {
    const s = dbWith({ appliedMigrations: GOOD_DB.appliedMigrations.slice(0, 1), degraded: { configs: 'P2022' } });
    expect(byId(run(s, 'pre-deploy'), 'db.miniapp_base_url').status).toBe('WARN');
  });
});

describe('đường vào của khách (R53)', () => {
  const noLogin = envWith({ SMTP_HOST: undefined, SMTP_USER: undefined, SMTP_PASS: undefined, SMTP_FROM: undefined, PHONE_OTP_ENABLED: undefined });
  it('có đăng nhập chạy được: PASS dù mua không đăng nhập tắt', () => {
    expect(status(dbWith({ configs: { 'web.guest_checkout_enabled': false } }), 'login.entry_path')).toBe('PASS');
  });
  it('không đăng nhập nào chạy được VÀ mua không đăng nhập tắt: FAIL', () => {
    expect(status(dbWith({ configs: { 'web.guest_checkout_enabled': false } }), 'login.entry_path', 'post-deploy', noLogin)).toBe('FAIL');
    expect(status(dbWith({ dropConfigs: ['web.guest_checkout_enabled'] }), 'login.entry_path', 'post-deploy', noLogin)).toBe('FAIL');
  });
  it('không đăng nhập nào chạy được nhưng mua không đăng nhập bật: PASS', () => {
    expect(status(dbWith({ configs: { 'web.guest_checkout_enabled': true } }), 'login.entry_path', 'post-deploy', noLogin)).toBe('PASS');
  });
});
