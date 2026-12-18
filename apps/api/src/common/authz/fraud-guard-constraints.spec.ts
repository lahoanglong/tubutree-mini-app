import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Các chỉ mục DUY NHẤT là lớp chặn cuối cùng chống cộng điểm, cấp lượt quay hay dùng voucher hai lần khi hai yêu cầu chạy song song: code
 * kiểm trước rồi ghi luôn có khe hở, chỉ DB mới đóng được. Spec này khoá danh sách đó: migration nào gỡ một chỉ mục mà không dựng lại thì đỏ.
 * Thêm đường cộng thưởng mới thì thêm chỉ mục của nó vào đây.
 */
const MIGRATIONS = join(__dirname, '../../../prisma/migrations');

const REQUIRED: Record<string, string> = {
  // Vòng quay
  seasonal_event_ticket_ledger_idempotencyKey_key:
    'mỗi lần cấp, trừ, lấy lại lượt quay chỉ ghi một dòng',
  seasonal_event_spins_requestKey_key: 'gửi lại cùng khoá quay không quay thêm lần nữa',
  seasonal_event_spins_eventId_userId_milestoneAt_key: 'mỗi mốc rương chỉ mở một lần cho mỗi khách',
  seasonal_event_gift_claims_spinId_key: 'một lượt trúng quà chỉ nhận một lần',
  seasonal_event_missions_eventId_code_key: 'mỗi nhiệm vụ một dòng cho mỗi sự kiện',
  // Voucher
  coupon_redemptions_couponId_orderId_key: 'một mã chỉ ghi dùng một lần cho mỗi đơn',
  coupon_claims_couponId_userId_key: 'mỗi khách lưu một mã một lần',
  // Điểm
  points_transactions_delivered_unique: 'điểm tích của một đơn đã giao chỉ cộng một lần',
  points_transactions_checkin_day_key: 'điểm điểm danh mỗi ngày một lần',
  loyalty_check_ins_userId_dayKey_key: 'mỗi khách điểm danh một lần mỗi ngày',
  points_transactions_review_photo_key: 'thưởng ảnh đánh giá một lần cho mỗi dòng hàng',
  points_transactions_pos_ref_key: 'một hoá đơn tại quầy cộng điểm một lần',
  points_transactions_external_order_key: 'một đơn sàn cộng điểm một lần',
  points_transactions_external_photo_key: 'một ảnh đơn sàn cộng điểm một lần',
  external_points_claims_externalOrderId_key: 'một đơn sàn chỉ một người tích',
  points_transactions_refill_swap_key: 'thưởng đổi bình một lần',
  points_transactions_recycle_ref_key: 'điểm đổi rác một lần cho mỗi lượt thu',
  // Ví
  wallet_transactions_userId_type_refId_key: 'một khoản hoàn hay chi của Ví ghi một lần',
};

function migrationSql(): string {
  return readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .map((name) => readFileSync(join(MIGRATIONS, name, 'migration.sql'), 'utf8'))
    .join('\n');
}

/** Vị trí câu cuối cùng dựng hoặc gỡ chỉ mục; -1 khi không có. */
function lastOf(sql: string, pattern: RegExp): number {
  let at = -1;
  for (const m of sql.matchAll(pattern)) at = m.index ?? at;
  return at;
}

describe('chỉ mục duy nhất chống gian lận điểm, voucher, vòng quay', () => {
  const sql = migrationSql();

  it.each(Object.entries(REQUIRED))('%s còn hiệu lực (%s)', (index) => {
    // Dựng bằng CREATE UNIQUE INDEX hoặc ADD CONSTRAINT ... UNIQUE; gỡ bằng DROP INDEX hoặc DROP CONSTRAINT.
    const created = lastOf(
      sql,
      new RegExp(
        `(?:CREATE\\s+UNIQUE\\s+INDEX\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?"${index}"|ADD\\s+CONSTRAINT\\s+"${index}"\\s+UNIQUE)`,
        'gi',
      ),
    );
    const dropped = lastOf(
      sql,
      new RegExp(
        `DROP\\s+(?:INDEX|CONSTRAINT)\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+EXISTS\\s+)?"${index}"`,
        'gi',
      ),
    );
    expect(created).toBeGreaterThan(-1);
    expect(created).toBeGreaterThan(dropped);
  });

  it('chỉ mục dựng trong migration phải là UNIQUE thật, không bị hạ thành chỉ mục thường cùng tên', () => {
    for (const index of Object.keys(REQUIRED)) {
      const plain = lastOf(
        sql,
        new RegExp(
          `CREATE\\s+INDEX\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?"${index}"`,
          'gi',
        ),
      );
      expect({ index, plain }).toEqual({ index, plain: -1 });
    }
  });
});
