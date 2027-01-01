import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';

/**
 * Sổ bảng cho công cụ gộp tài khoản của admin (W81-04). Mọi bảng có cột `userId` phải nằm ở đúng một trong hai danh sách
 * (account-merge.registry.spec.ts đối chiếu với schema), nên bảng mới thêm sau này buộc người viết quyết "chuyển hay ở lại".
 *
 *  - MOVED_TABLES: bảng lần gộp đụng tới (lõi account-merge-core và các bước riêng của admin). Ảnh chụp trước/sau trong CÙNG
 *    transaction cho ra danh sách dòng chuyển / gộp vào dòng của đích / đổi nội dung / tạo mới, chính xác tới từng id.
 *  - KEPT_TABLES: bảng không chuyển; dòng ở lại tài khoản Email (đã gộp). Xem trước chỉ đếm số dòng để admin biết.
 */

export interface MovedTable {
  table: string;
  label: string;
  /** Câu chọn (khoá dòng, chủ dòng, băm nội dung) cho các dòng của hai tài khoản. */
  select: (sourceId: string, targetId: string) => Prisma.Sql;
  /** false: không đưa vào mã xem trước (dòng đổi theo phiên đăng nhập của khách, không phải dữ liệu admin cần duyệt). */
  inPlan?: boolean;
}

/** Bảng chọn theo cột userId: khoá là id (hoặc `key`), chủ là userId, băm cả dòng. Tên bảng là hằng trong mã. */
function byUser(table: string, label: string, opts: { key?: string; inPlan?: boolean } = {}): MovedTable {
  const t = Prisma.raw(`"${table}"`);
  const key = Prisma.raw(`x."${opts.key ?? 'id'}"`);
  const name = Prisma.raw(`'${table}'`);
  return {
    table,
    label,
    inPlan: opts.inPlan,
    select: (s, d) => Prisma.sql`SELECT ${name}::text AS "t", ${key}::text AS "k", x."userId"::text AS "o", md5(x::text) AS "h"
      FROM ${t} x WHERE x."userId" IN (${s}, ${d})`,
  };
}

export const MOVED_TABLES: readonly MovedTable[] = [
  byUser('carts', 'Giỏ hàng'),
  {
    table: 'cart_items',
    label: 'Món trong giỏ',
    select: (s, d) => Prisma.sql`SELECT 'cart_items'::text AS "t", x."id"::text AS "k", c."userId"::text AS "o", md5(x::text) AS "h"
      FROM "cart_items" x JOIN "carts" c ON c."id" = x."cartId" WHERE c."userId" IN (${s}, ${d})`,
  },
  byUser('addresses', 'Địa chỉ'),
  byUser('orders', 'Đơn hàng'),
  byUser('order_customer_refunds', 'Khoản hoàn tiền'),
  byUser('return_requests', 'Yêu cầu đổi trả'),
  byUser('cashback_clicks', 'Lượt bấm hoàn tiền'),
  byUser('cashback_transactions', 'Giao dịch hoàn tiền'),
  byUser('coupon_redemptions', 'Lượt dùng mã giảm giá'),
  byUser('coupon_claims', 'Mã đã nhận'),
  {
    table: 'coupons',
    label: 'Voucher riêng',
    // Cùng biểu thức với chỉ mục coupons_user_group_userId_idx.
    select: (s, d) => Prisma.sql`SELECT 'coupons'::text AS "t", x."id"::text AS "k", (x."scopeMeta" ->> 'userId')::text AS "o", md5(x::text) AS "h"
      FROM "coupons" x WHERE x."scope" = 'USER_GROUP' AND (x."scopeMeta" ->> 'userId') IN (${s}, ${d})`,
  },
  byUser('subscription_boxes', 'Hộp định kỳ'),
  byUser('subscriptions', 'Gói định kỳ'),
  byUser('group_buy_members', 'Mua chung'),
  byUser('refill_reminders', 'Nhắc refill'),
  // Chuyển cả dòng đã báo (roundId về NULL để cron cứu dòng không báo lại), dòng chờ trùng biến thể với dòng chờ của đích thì bỏ (xem account-merge-core).
  byUser('restock_alerts', 'Báo có hàng'),
  byUser('payouts', 'Lệnh rút tiền'),
  byUser('loyalty_check_ins', 'Ngày điểm danh'),
  byUser('points_transactions', 'Sổ Điểm Xanh (lô điểm)'),
  byUser('coin_transactions', 'Sổ xu cũ'),
  byUser('wallet_transactions', 'Sổ ví'),
  byUser('flash_sale_purchases', 'Suất giờ vàng đã mua'),
  byUser('flash_sale_reminders', 'Nhắc giờ vàng'),
  byUser('reviews', 'Đánh giá'),
  byUser('wishlists', 'Yêu thích'),
  byUser('brand_follows', 'Theo dõi thương hiệu'),
  byUser('reorder_reminders', 'Nhắc mua lại'),
  byUser('waste_requests', 'Yêu cầu đổi rác'),
  byUser('waste_gift_redemptions', 'Quà đổi rác'),
  byUser('waste_user_flags', 'Cờ đổi rác', { key: 'userId' }),
  byUser('waste_point_staff', 'Nhân viên điểm nhận rác'),
  byUser('external_points_claims', 'Yêu cầu tích điểm đơn sàn'),
  byUser('game_water_events', 'Nước thưởng đơn hàng'),
  byUser('game_arcade_scores', 'Kỷ lục trò chơi'),
  byUser('game_profiles', 'Hồ sơ Vườn'),
  byUser('planted_trees', 'Cây đã trồng'),
  byUser('game_spins', 'Lượt quay'),
  byUser('user_species', 'Loài cây sưu tầm'),
  byUser('garden_plots', 'Ô đất'),
  byUser('game_quiz_attempts', 'Lượt đố vui'),
  byUser('mission_progress', 'Nhiệm vụ'),
  byUser('user_season_passes', 'Thẻ mùa'),
  byUser('seasonal_event_ticket_ledger', 'Lượt quay sự kiện'),
  byUser('seasonal_event_spins', 'Lần quay sự kiện'),
  byUser('seasonal_event_gift_claims', 'Quà trúng từ vòng quay sự kiện'),
  byUser('refresh_tokens', 'Phiên đăng nhập', { inPlan: false }),
  {
    table: 'users:merged',
    label: 'Dòng đăng nhập đã gộp (khách, bí danh Email)',
    select: (s, d) => Prisma.sql`SELECT 'users:merged'::text AS "t", x."id"::text AS "k", x."mergedIntoId"::text AS "o", md5(x."id" || ':' || x."mergedIntoId") AS "h"
      FROM "users" x WHERE x."mergedIntoId" IN (${s}, ${d}) AND x."id" NOT IN (${s}, ${d})`,
  },
  {
    // Người mở nhóm mua chung (cột initiatorId, không phải userId): chuyển sang đích khi gộp, chỉ nhóm còn MỞ.
    table: 'group_buys:initiator',
    label: 'Nhóm mua chung do khách mở',
    select: (s, d) => Prisma.sql`SELECT 'group_buys:initiator'::text AS "t", x."id"::text AS "k", x."initiatorId"::text AS "o", md5(x."id" || ':' || x."initiatorId") AS "h"
      FROM "group_buys" x WHERE x."initiatorId" IN (${s}, ${d}) AND x."status" = 'OPEN'`,
  },
  {
    table: 'users:referees',
    label: 'Người được giới thiệu',
    select: (s, d) => Prisma.sql`SELECT 'users:referees'::text AS "t", x."id"::text AS "k", x."referredById"::text AS "o", md5(x."id" || ':' || x."referredById") AS "h"
      FROM "users" x WHERE x."referredById" IN (${s}, ${d})`,
  },
];

export interface KeptTable {
  table: string;
  label: string;
  /** false: bảng nhật ký lớn hoặc không có chỉ mục theo userId; không đếm trong transaction gộp. */
  count: boolean;
}

const kept = (table: string, label: string, count = true): KeptTable => ({ table, label, count });

export const KEPT_TABLES: readonly KeptTable[] = [
  kept('user_admin_events', 'Sổ việc admin'),
  kept('staff_profiles', 'Hồ sơ nhân viên'),
  kept('affiliate_links', 'Link CTV'),
  kept('ctv_milestone_claims', 'Thưởng mốc CTV'),
  kept('dealer_applications', 'Đơn đăng ký đại lý'),
  kept('b2b_inquiries', 'Yêu cầu quà doanh nghiệp'),
  kept('dealer_credit_ledgers', 'Sổ công nợ đại lý'),
  kept('dealer_credit_payment_reports', 'Báo trả công nợ đại lý'),
  kept('dealer_order_templates', 'Mẫu đơn đại lý'),
  kept('dealer_reward_claims', 'Thưởng đại lý'),
  // Bảng chết C-108 (beta_testers, beta_feedbacks, bottle_returns) cố ý không có ở đây: không code nào được gọi tới chúng
  // (schema-deprecated.spec), dòng cũ của nguồn nằm yên. Spec của sổ này liệt kê chúng riêng.
  kept('account_deletion_requests', 'Yêu cầu xoá tài khoản'),
  kept('xu_points_conversions', 'Lần quy xu sang điểm'),
  kept('referral_touches', 'Lượt chạm mã giới thiệu'),
  kept('guest_referral_invites', 'Dấu khách vãng lai đã mời bạn'),
  kept('support_conversations', 'Hội thoại CSKH'),
  kept('community_profiles', 'Hồ sơ cộng đồng'),
  kept('community_contributions', 'Đóng góp cộng đồng'),
  kept('reputation_events', 'Điểm uy tín cộng đồng'),
  kept('user_lesson_progress', 'Học viện'),
  kept('user_badges', 'Huy hiệu'),
  kept('game_play_rounds', 'Ván chơi'),
  kept('game_album_reviews', 'Đánh giá album Vườn'),
  kept('game_daily_ledger', 'Sổ Vườn theo ngày'),
  // Khoá chống quay/đổi băng trùng (userId, action, key) + kết quả đã trả: dòng ngắn hạn (dọn theo TTL), chỉ phục vụ phát lại cùng khoá trong vài phút. Để lại nguồn,
  // KHÔNG chuyển: chuyển phải chống va unique (userId, action, key) với khoá cùng tên của đích mà lợi không đáng kể (đổi tài khoản giữa lúc thử lại là hiếm).
  kept('game_action_keys', 'Khoá chống quay/hành động game trùng', false),
  kept('notification_proactive_counters', 'Bộ đếm tin chủ động'),
  kept('external_claim_attempts', 'Lượt thử tích điểm đơn sàn'),
  kept('external_photo_claims', 'Yêu cầu tích điểm bằng ảnh đơn (giữ ở tài khoản gửi, nhân viên xử lý theo SĐT)'),
  kept('feed_posts', 'Bài cộng đồng', false),
  kept('feed_reactions', 'Lượt thả tim', false),
  kept('review_helpful', 'Lượt Hữu ích', false),
  kept('feed_comments', 'Bình luận', false),
  kept('article_comments', 'Bình luận bài Cẩm nang'),
  kept('article_comment_likes', 'Lượt thích bình luận Cẩm nang'),
  kept('article_comment_reports', 'Báo vi phạm bình luận Cẩm nang'),
  // Sổ chống quá hạn mức theo (sự kiện, khách, ngày/kỳ): mỗi khách một dòng mỗi ngày, chuyển là va unique với dòng cùng ngày của đích. Lượt quay đã thưởng nằm ở
  // seasonal_event_ticket_ledger (chuyển theo người, có reason). Không có chỉ mục theo userId nên không đếm.
  kept('seasonal_event_quest_opens', 'Lần mở nhiệm vụ sự kiện', false),
  kept('seasonal_event_quiz_attempts', 'Bài đố vui sự kiện theo ngày', false),
  kept('seasonal_event_game_runs', 'Ván Phân loại rác của sự kiện', false),
  kept('game_device_daily', 'Thiết bị chơi theo ngày', false),
  kept('notification_logs', 'Nhật ký tin', false),
  kept('analytics_events', 'Sự kiện thống kê', false),
  kept('content_events', 'Sự kiện Cẩm nang', false),
  kept('mss_cart_events', 'Sự kiện giỏ gửi MSS', false),
  // Ở lại nguồn để cron thu hồi đúng tài khoản MSS của nguồn; đích tự có dòng khi mở MSS.
  kept('mss_staff_signins', 'Lượt mở MSS của quản trị viên', false),
];

export interface SnapshotRow {
  t: string;
  k: string;
  o: string;
  h: string;
}

/** Một câu UNION ALL đọc mọi bảng ở MOVED_TABLES cho hai tài khoản (mỗi nhánh đi theo chỉ mục userId của bảng). */
export function snapshotSql(sourceId: string, targetId: string): Prisma.Sql {
  return Prisma.join(
    MOVED_TABLES.map((m) => m.select(sourceId, targetId)),
    ' UNION ALL ',
  );
}

/** Số dòng ở lại tài khoản nguồn, theo từng bảng của KEPT_TABLES có đếm. */
export function keptCountSql(sourceId: string): Prisma.Sql {
  return Prisma.join(
    KEPT_TABLES.filter((k) => k.count).map(
      (k) => Prisma.sql`SELECT ${Prisma.raw(`'${k.table}'`)}::text AS "t", count(*)::int AS "n" FROM ${Prisma.raw(`"${k.table}"`)} WHERE "userId" = ${sourceId}`,
    ),
    ' UNION ALL ',
  );
}

export interface TableDiff {
  table: string;
  label: string;
  /** Dòng của nguồn sang đích (giữ id). */
  moved: string[];
  /** Dòng của nguồn biến mất: cộng dồn vào dòng trùng khoá của đích rồi bị xoá. */
  folded: string[];
  /** Dòng của nguồn ở lại nguồn (luật gộp giữ lại, hoặc chỉ đổi trạng thái như phiên bị thu hồi). */
  stayed: string[];
  /** Phần của `stayed` có đổi nội dung (đổi khoá trùng, thu hồi phiên...). */
  stayedChanged: string[];
  /** Dòng có sẵn của đích bị đổi nội dung (cộng dồn số lượng, đổi tên khoá...). */
  targetChanged: string[];
  /** Dòng có sẵn của đích bị xoá (hồ sơ Vườn rỗng của đích nhường chỗ cho hồ sơ của nguồn). */
  targetRemoved: string[];
  /** Dòng mới (sổ ví MERGE_OUT/MERGE_IN...). Id sinh mới mỗi lần chạy nên mã xem trước chỉ tính số dòng. */
  created: string[];
  inPlan: boolean;
}

const sorted = (xs: string[]) => [...xs].sort();

/** So hai ảnh chụp (trước/sau, cùng transaction) ra danh sách dòng theo từng bảng; bảng không có dòng nào thì bỏ. */
export function diffSnapshots(before: SnapshotRow[], after: SnapshotRow[], sourceId: string, targetId: string): TableDiff[] {
  const key = (r: SnapshotRow) => `${r.t}\u0000${r.k}`;
  const afterByKey = new Map(after.map((r) => [key(r), r]));
  const beforeKeys = new Set(before.map(key));
  const out: TableDiff[] = [];
  for (const m of MOVED_TABLES) {
    const d: TableDiff = {
      table: m.table,
      label: m.label,
      moved: [],
      folded: [],
      stayed: [],
      stayedChanged: [],
      targetChanged: [],
      targetRemoved: [],
      created: [],
      inPlan: m.inPlan !== false,
    };
    for (const r of before) {
      if (r.t !== m.table) continue;
      const a = afterByKey.get(key(r));
      if (r.o === sourceId) {
        if (!a) d.folded.push(r.k);
        else if (a.o === targetId) d.moved.push(r.k);
        else {
          d.stayed.push(r.k);
          if (a.h !== r.h) d.stayedChanged.push(r.k);
        }
      } else if (r.o === targetId) {
        if (!a) d.targetRemoved.push(r.k);
        else if (a.h !== r.h) d.targetChanged.push(r.k);
      }
    }
    for (const a of after) if (a.t === m.table && !beforeKeys.has(key(a))) d.created.push(a.k);
    const lists = ['moved', 'folded', 'stayed', 'stayedChanged', 'targetChanged', 'targetRemoved', 'created'] as const;
    for (const l of lists) d[l] = sorted(d[l]);
    if (lists.some((l) => d[l].length > 0)) out.push(d);
  }
  return out;
}

export interface AccountBalances {
  pointsBalance: number;
  pointsConvertedBalance: number;
  pointsMarketplaceBalance: number;
  walletBalance: number;
  cashbackPending: number;
  coinsBalance: number;
}

/**
 * Mã xem trước: băm danh sách dòng sẽ chuyển và số dư sau gộp. Nút "Gộp" gửi lại mã này; lần gộp tính lại trong transaction
 * của nó, khác mã thì huỷ (dữ liệu đã đổi từ lúc admin xem). Dòng tạo mới chỉ tính số lượng vì id sinh mới mỗi lần.
 * `cuts` là số điểm bị chốt xuống: danh sách dòng không mang số điểm, mà admin phải thấy đúng số sẽ bị bớt.
 */
export function planHash(
  diff: TableDiff[],
  after: { source: AccountBalances; target: AccountBalances },
  cuts: readonly { id: string; from: number; to: number }[] = [],
): string {
  const body = {
    cuts,
    tables: diff
      .filter((d) => d.inPlan)
      .map((d) => ({
        t: d.table,
        moved: d.moved,
        folded: d.folded,
        stayed: d.stayed,
        stayedChanged: d.stayedChanged,
        targetChanged: d.targetChanged,
        targetRemoved: d.targetRemoved,
        created: d.created.length,
      })),
    after,
  };
  return createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 32);
}
