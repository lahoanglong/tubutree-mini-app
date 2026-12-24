import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import type { CustomerRefundKind, CustomerRefundStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { paginated, skipTake } from '../../common/pagination';
import { NotificationsService } from '../notifications/notifications.service';
import { applyWalletDelta } from '../wallet/wallet-ledger.service';
import { anonymizedAtOf, creditWalletUnlessAnonymized } from '../wallet/wallet-anonymized-guard';
import { canRefundToBank, formatVnd, maskedBank, normalizeBankDetails, type BankDetails } from './refund-destination';
import { COD_HAND_REFUND_NOTE, OPEN_CUSTOMER_REFUND_STATUSES, announceBankRefund, endCustomerPayee, lockOrderRow, HELD_RETURN_UNVERIFIED_REF, isCodReturnRef, isHeldReturnRef, isUnverifiedRefundRow } from './refund-queue';
import { ATTENTION_COD_RETURN_UNVERIFIED, ATTENTION_PARTIAL_RETURN_HELD_REASONS, removeAttentionReason } from '../integrations/pancake/pancake-attention';
import { formatVnDateTime } from '../../common/vn-time';
import { maskPhone } from '../../common/mask-pii';
import { toLocalPhone } from '../../common/phone';
import { guestOwnerCannotLogin } from '../checkout/guest/guest-track-link';
import { findSearchUserIds, normalizeAdminOrderSearch, orderCodeVariants, userPhoneClauses } from '../admin/admin-order-filter';

/** Khoản khách thấy ở chi tiết đơn (không lộ cột nội bộ như completedBy). */
export interface MyRefundView {
  id: string;
  orderId: string;
  orderCode: string;
  kind: CustomerRefundKind;
  /** Khoản trả hàng: id yêu cầu trả (khớp thẻ đổi/trả với khoản tiền thật). */
  refKey: string;
  amount: number;
  method: 'WALLET' | 'MANUAL_TRANSFER';
  status: CustomerRefundStatus;
  bankName: string | null;
  bankAccountNo: string | null;
  bankAccountName: string | null;
  bankRef: string | null;
  completedAt: Date | null;
  createdAt: Date;
  /** Khách còn chọn/đổi được nơi nhận (chưa chuyển khoản). */
  canChooseDestination: boolean;
}

/**
 * Trạng thái khách thấy: khoản chờ đối soát (UNVERIFIED — Pancake báo khách trả dư, chưa ai đối chiếu sao kê) và khoản admin
 * đã bỏ qua (DISMISSED) không phải tiền Tubu nợ khách.
 */
const CUSTOMER_VISIBLE: CustomerRefundStatus[] = ['PENDING', 'PROCESSING', 'COMPLETED'];

/** Số tên CSKH ghi trên khoản phải gọi khách: đủ để có người thay khi một người nghỉ, vẫn vừa một dòng ở 390px. */
const CALL_CONTACTS_MAX = 3;

/** Lý do tối thiểu khi admin bỏ qua một khoản chờ đối soát — khớp web admin. */
const DISMISS_REASON_MIN = 5;

/**
 * Khoản của khách cuối đơn CTV lên hộ: không có chủ tài khoản (userId null) nên không ai chọn nơi nhận; admin chuyển khoản
 * tay theo SĐT, không bắt gõ tài khoản nhận trước. Gồm cả khoản huỷ/trả/tiền về muộn/trả dư của đơn hộ, không riêng END_CUSTOMER.
 */
const isEndCustomerRow = (row: { kind: CustomerRefundKind; userId: string | null }) => row.kind === 'END_CUSTOMER' || row.userId === null;

const NO_BANK_FOR_STAFF = 'Khách chưa chọn tài khoản nhận — nhờ quản trị viên nhập.';

const typedAnyBank = (o: { bankName?: string; accountNumber?: string; accountName?: string }) =>
  [o.bankName, o.accountNumber, o.accountName].some((v) => !!v?.trim());

/**
 * Khoản giữ chờ Kế toán của đơn CHƯA giao (Pancake huỷ đơn) mang kind RETURN để dùng chung đường đối soát, nhưng khách phải đọc "Hoàn tiền huỷ
 * đơn": nhãn phía khách theo kind nên đổi kind ở lớp xem, không ở dữ liệu. Không đưa `reason` ra ngoài.
 */
const toMyView = <T extends { kind: CustomerRefundKind; reason: string; method: string; status: string }>(r: T) => {
  const { reason, ...rest } = r;
  return {
    ...rest,
    kind: r.kind === 'RETURN' && reason === 'CANCELLED' ? ('CANCEL' as CustomerRefundKind) : r.kind,
    canChooseDestination: r.method === 'MANUAL_TRANSFER' && r.status === 'PENDING',
  };
};

/**
 * Bộ lọc loại khoản. Khoản giữ chờ Kế toán của đơn huỷ lưu kind RETURN (chung đường đối soát) nhưng hiện là "Huỷ đơn" (toMyView, màn admin), nên
 * lọc CANCEL lấy thêm nó và lọc RETURN loại nó ra.
 */
const HELD_CANCELLED_ROW = { kind: 'RETURN', refKey: { startsWith: HELD_RETURN_UNVERIFIED_REF }, reason: 'CANCELLED' } satisfies Prisma.OrderCustomerRefundWhereInput;
function kindWhere(kind?: CustomerRefundKind): Prisma.OrderCustomerRefundWhereInput {
  // AND riêng: ô tìm (q) cũng dùng OR ở cấp trên.
  if (kind === 'CANCEL') return { AND: [{ OR: [{ kind: 'CANCEL' }, HELD_CANCELLED_ROW] }] };
  if (kind === 'RETURN') return { kind: 'RETURN', NOT: HELD_CANCELLED_ROW };
  return kind ? { kind } : {};
}

const MINE_SELECT = {
  id: true,
  orderId: true,
  orderCode: true,
  kind: true,
  refKey: true,
  reason: true,
  amount: true,
  method: true,
  status: true,
  bankName: true,
  bankAccountNo: true,
  bankAccountName: true,
  bankRef: true,
  completedAt: true,
  createdAt: true,
} as const;

/**
 * Hàng đợi hoàn tiền thủ công (order_customer_refunds). Dòng MANUAL_TRANSFER PENDING là tiền Tubu đang nợ khách:
 * khách huỷ/trả đơn trả trước chọn nhận về ngân hàng, tiền về muộn cho đơn đã huỷ, hoặc khách cuối của đơn CTV lên hộ.
 * Admin chuyển khoản tay rồi xác nhận kèm mã giao dịch; khách được báo ở mỗi bước (D2).
 */
@Injectable()
export class CustomerRefundsService {
  private readonly logger = new Logger(CustomerRefundsService.name);

  constructor(
    private readonly prisma: PrismaService,
    // Optional: test dựng tay một tham số vẫn chạy; app thật luôn wiring (NotificationsModule @Global).
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  /**
   * `search.q`: mã đơn chính xác, SĐT hoặc tên khách. Khớp cả chủ đơn, tài khoản nhận Ví và SĐT khách cuối (đơn CTV lên hộ chỉ có
   * SĐT, không có tài khoản). Người xem bị che SĐT (`exactPhoneOnly`) chỉ tìm được bằng đủ số, như ô tìm đơn.
   */
  async list(
    status: CustomerRefundStatus | 'OPEN' | undefined,
    page: number,
    limit: number,
    kind?: CustomerRefundKind,
    search: { q?: string; exactPhoneOnly?: boolean } = {},
  ) {
    const q = normalizeAdminOrderSearch(search.q);
    const userIds = q ? ((await findSearchUserIds(this.prisma, q, search.exactPhoneOnly)) ?? []) : [];
    const where: Prisma.OrderCustomerRefundWhereInput = {
      ...(status === 'OPEN' ? { status: { in: [...OPEN_CUSTOMER_REFUND_STATUSES] } } : status ? { status } : {}),
      ...kindWhere(kind),
      ...(q
        ? {
            OR: [
              { orderCode: { in: orderCodeVariants(q) } },
              { userId: { in: userIds } },
              { customerUserId: { in: userIds } },
              ...userPhoneClauses(q, search.exactPhoneOnly === true).map((c) => ({ phone: c.phone as Prisma.StringNullableFilter | string })),
            ],
          }
        : {}),
    };
    const queue = status === 'OPEN' || status === 'PENDING' || status === 'UNVERIFIED';
    const [items, total] = await this.prisma.$transaction([
      // Hàng chờ: cũ nhất trước để khoản nợ khách lâu nhất không bị chìm.
      this.prisma.orderCustomerRefund.findMany({
        where,
        orderBy: { createdAt: queue ? 'asc' : 'desc' },
        ...skipTake(page, limit),
      }),
      this.prisma.orderCustomerRefund.count({ where }),
    ]);
    const names = await this.adminNames(items.flatMap((r) => [r.claimedBy, r.completedBy]));
    const orders = items.length
      ? await this.prisma.order.findMany({ where: { id: { in: [...new Set(items.map((r) => r.orderId))] } }, select: { id: true, paymentMethod: true } })
      : [];
    const methodOf = new Map(orders.map((o) => [o.id, o.paymentMethod]));
    const mustCall = await this.mustCallIds(items);
    const named = items.map((r) => ({
      ...r,
      // Khách không tự chọn nơi nhận được: màn admin nói phải gọi, hoặc nhờ ai gọi nếu người xem không thấy SĐT.
      mustCall: mustCall.has(r.id),
      // Màn admin nói đúng theo cách khách đã trả (Ví hoàn thẳng, đơn khác chờ khách chọn) và gộp hai việc kiểm khi khoản COD cũng có "hoàn tay".
      paymentMethod: methodOf.get(r.orderId) ?? null,
      handRefundPossible: r.status === 'UNVERIFIED' && r.kind === 'RETURN' && isCodReturnRef(r.refKey) && r.adminNote === COD_HAND_REFUND_NOTE,
      claimedByName: r.claimedBy ? (names.get(r.claimedBy) ?? null) : null,
      completedByName: r.completedBy ? (names.get(r.completedBy) ?? null) : null,
    }));
    return paginated(named, page, limit, total);
  }

  /** Khoản còn chờ, chưa có tài khoản nhận, mà người nhận không có tài khoản Tubu để tự chọn: khách vãng lai hoặc khách cuối đơn CTV lên hộ. */
  private async mustCallIds(
    rows: { id: string; userId: string | null; phone: string | null; method: string; status: CustomerRefundStatus; bankAccountNo: string | null }[],
  ): Promise<Set<string>> {
    const waiting = rows.filter((r) => r.method === 'MANUAL_TRANSFER' && (r.status === 'PENDING' || r.status === 'PROCESSING') && !r.bankAccountNo && r.phone);
    const ownerIds = [...new Set(waiting.flatMap((r) => (r.userId ? [r.userId] : [])))];
    const owners = ownerIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, phone: true, zaloId: true, mergedIntoId: true } })
      : [];
    const guests = new Set(owners.filter(guestOwnerCannotLogin).map((u) => u.id));
    return new Set(waiting.filter((r) => r.userId === null || guests.has(r.userId)).map((r) => r.id));
  }

  /** Tên nhân viên CSKH đang làm (nhóm thấy SĐT khách và lo liên hệ khách) để người bị che SĐT biết nhờ ai gọi. Chỉ tên, không SĐT. */
  async callContacts(): Promise<string[]> {
    const staff = await this.prisma.user.findMany({
      where: { role: 'STAFF', isBlocked: false, staffPermissions: { has: 'CSKH' } },
      select: { fullName: true },
      orderBy: { createdAt: 'asc' },
      take: CALL_CONTACTS_MAX,
    });
    return staff.flatMap((s) => s.fullName?.trim() || []);
  }

  private async adminNames(ids: (string | null)[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((id): id is string => !!id))];
    if (unique.length === 0) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, fullName: true, phone: true } });
    return new Map(users.map((u) => [u.id, u.fullName?.trim() || (u.phone ? maskPhone(u.phone) : 'Quản trị viên')]));
  }

  /**
   * Khoản đang chuyển khoản chỉ người bấm "Bắt đầu chuyển khoản" được trả về hàng chờ hay xác nhận đã chuyển (R3-MONEY-4):
   * admin khác bấm nhầm là khách lại rút được về Ví trong khi người kia đã chuyển tiền — hoàn hai lần. Admin khác chỉ làm
   * được khi chọn "Tiếp quản" kèm lý do; lần tiếp quản ghi vào lịch sử đơn. Trả `claimedBy` phải khớp ở câu ghi.
   */
  private async claimGuard(
    adminId: string,
    row: { amount: number; status: CustomerRefundStatus; claimedBy: string | null; claimedAt: Date | null },
    action: 'release' | 'paid',
    takeOver: { confirm?: boolean; reason?: string },
  ): Promise<{ claimedBy: string | null; takeOverNote: string | null }> {
    if (row.status !== 'PROCESSING' || !row.claimedBy || row.claimedBy === adminId) {
      return { claimedBy: row.status === 'PROCESSING' ? row.claimedBy : null, takeOverNote: null };
    }
    const holder = (await this.adminNames([row.claimedBy])).get(row.claimedBy) ?? 'một quản trị viên khác';
    const since = row.claimedAt ? ` từ ${formatVnDateTime(row.claimedAt)}` : '';
    const reason = takeOver.reason?.trim() ?? '';
    if (!takeOver.confirm || reason.length < 5) {
      throw new BadRequestException(
        `Khoản này đang do ${holder} chuyển khoản${since}. Chỉ người đó được ${action === 'release' ? 'trả về hàng chờ' : 'xác nhận đã chuyển'}; ` +
          `nếu chắc chắn ${holder} không chuyển nữa, chọn "Tiếp quản" và ghi lý do (được lưu vào lịch sử đơn).`,
      );
    }
    return {
      claimedBy: row.claimedBy,
      takeOverNote:
        `Hoàn tiền ${formatVnd(row.amount)}: tiếp quản khoản ${holder} đang chuyển khoản${since} — ` +
        `${action === 'release' ? 'trả về hàng chờ' : 'xác nhận đã chuyển khoản'}. Lý do: ${reason}`,
    };
  }

  /**
   * Người làm không phải ADMIN (Kế toán) chỉ chuyển tới tài khoản khách tự chọn trong app hoặc quản trị viên đã nhập: gõ tài
   * khoản là quyết định tiền đi đâu. Không xử lý khoản hoàn của chính mình, kể cả khoản khách cuối đơn CTV (userId null)
   * mang SĐT của mình.
   */
  private async assertStaffMayHandle(
    actorId: string,
    row: { userId: string | null; phone: string | null; bankAccountNo: string | null },
    need: { typed: boolean; bank: boolean },
  ): Promise<void> {
    if (need.typed) throw new ForbiddenException(`Nhân viên không nhập tài khoản nhận. ${NO_BANK_FOR_STAFF}`);
    const own = 'Không xử lý khoản hoàn tiền của chính mình — nhờ quản trị viên.';
    if (row.userId === actorId) throw new ForbiddenException(own);
    if (row.phone) {
      const me = await this.prisma.user.findUnique({ where: { id: actorId }, select: { phone: true } });
      if (me?.phone && toLocalPhone(me.phone) === toLocalPhone(row.phone)) throw new ForbiddenException(own);
    }
    if (need.bank && !row.bankAccountNo) throw new ForbiddenException(NO_BANK_FOR_STAFF);
  }

  private async recordOrderNote(tx: Prisma.TransactionClient, adminId: string, orderId: string, note: string, byStaff = false): Promise<void> {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { status: true } });
    if (!order) return;
    await tx.orderStatusHistory.create({
      data: { orderId, fromStatus: order.status, toStatus: order.status, actorType: byStaff ? 'STAFF' : 'ADMIN', actorId: adminId, note },
    });
  }

  /**
   * Admin bấm "Bắt đầu chuyển khoản" TRƯỚC khi chuyển tiền: khoản sang PROCESSING, nơi nhận bị khoá — khách không đổi sang Ví
   * được nữa. Cùng guard (PENDING) với lần khách chọn Ví nên đúng một bên thắng; khách vừa chọn Ví thì admin được báo rõ
   * và không chuyển. Khoản chưa có tài khoản thì admin nhập tài khoản khách gửi qua kênh khác ngay lúc này.
   */
  async claim(
    adminId: string,
    id: string,
    opts: { bankName?: string; accountNumber?: string; accountName?: string; byStaff?: boolean } = {},
  ) {
    const row = await this.prisma.orderCustomerRefund.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Không tìm thấy khoản hoàn tiền.');
    if (opts.byStaff) await this.assertStaffMayHandle(adminId, row, { typed: typedAnyBank(opts), bank: true });
    const typedBank = opts.accountNumber?.trim() ? normalizeBankDetails(opts) : null;
    if (!isEndCustomerRow(row) && !row.bankAccountNo && !typedBank) {
      throw new BadRequestException('Khoản này chưa có tài khoản nhận. Nhập tài khoản khách cung cấp trước khi chuyển khoản.');
    }
    // Gõ tài khoản: chỉ ghi khi tài khoản vẫn là cái đã đọc — khách vừa lưu tài khoản trong app thì không ghi đè.
    const res = await this.prisma.orderCustomerRefund.updateMany({
      where: { id, method: 'MANUAL_TRANSFER', status: 'PENDING', ...(typedBank ? { bankAccountNo: row.bankAccountNo } : {}) },
      data: {
        status: 'PROCESSING',
        claimedBy: adminId,
        claimedAt: new Date(),
        ...(typedBank
          ? { bankName: typedBank.bankName, bankAccountNo: typedBank.accountNumber, bankAccountName: typedBank.accountName }
          : {}),
      },
    });
    if (res.count === 0) {
      if (typedBank) {
        const now = await this.prisma.orderCustomerRefund.findUnique({ where: { id } });
        if (now && now.method === 'MANUAL_TRANSFER' && now.bankAccountNo !== row.bankAccountNo) {
          throw new ConflictException('Khách vừa lưu tài khoản nhận trong app. Tải lại để chuyển theo tài khoản khách chọn — tài khoản bạn gõ chưa được lưu.');
        }
      }
      throw new BadRequestException(await this.notTransferableReason(id, adminId));
    }
    this.logger.log(`Admin ${adminId} nhận chuyển khoản hoàn tiền khách ${id}.`);
    return this.prisma.orderCustomerRefund.findUniqueOrThrow({ where: { id } });
  }

  /** Admin nhận nhầm / chưa chuyển được: trả khoản về hàng chờ, khách lại đổi được nơi nhận. */
  async release(adminId: string, id: string, opts: { takeOver?: boolean; takeOverReason?: string; byStaff?: boolean } = {}) {
    const row = await this.prisma.orderCustomerRefund.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Không tìm thấy khoản hoàn tiền.');
    if (row.method !== 'MANUAL_TRANSFER' || row.status !== 'PROCESSING') {
      throw new BadRequestException('Khoản hoàn không còn ở trạng thái đang chuyển khoản — bạn tải lại nhé.');
    }
    const guard = await this.claimGuard(adminId, row, 'release', { confirm: opts.takeOver, reason: opts.takeOverReason });
    const won = await this.prisma.$transaction(async (tx) => {
      const res = await tx.orderCustomerRefund.updateMany({
        where: { id, method: 'MANUAL_TRANSFER', status: 'PROCESSING', claimedBy: guard.claimedBy },
        data: { status: 'PENDING', claimedBy: null, claimedAt: null },
      });
      if (res.count === 0) return false;
      if (guard.takeOverNote) await this.recordOrderNote(tx, adminId, row.orderId, guard.takeOverNote, opts.byStaff);
      return true;
    });
    if (!won) throw new BadRequestException(await this.notTransferableReason(id, adminId));
    this.logger.log(`Admin ${adminId} trả khoản hoàn ${id} về hàng chờ${guard.takeOverNote ? ' (tiếp quản)' : ''}.`);
    return this.prisma.orderCustomerRefund.findUniqueOrThrow({ where: { id } });
  }

  async markPaid(
    adminId: string,
    id: string,
    opts: {
      bankRef?: string;
      note?: string;
      bankName?: string;
      accountNumber?: string;
      accountName?: string;
      takeOver?: boolean;
      takeOverReason?: string;
      byStaff?: boolean;
    } = {},
  ) {
    const bankRef = opts.bankRef?.trim();
    if (!bankRef) throw new BadRequestException('Nhập mã giao dịch ngân hàng của lần chuyển khoản hoàn tiền.');
    const row = await this.prisma.orderCustomerRefund.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Không tìm thấy khoản hoàn tiền.');
    if (opts.byStaff) await this.assertStaffMayHandle(adminId, row, { typed: typedAnyBank(opts), bank: true });
    const typedBank = opts.accountNumber?.trim() ? normalizeBankDetails(opts) : null;
    // Khoản của khách có tài khoản (huỷ/trả/tiền về muộn) phải có tài khoản nhận; khoản khách cuối đơn CTV chuyển theo SĐT.
    if (!isEndCustomerRow(row) && !row.bankAccountNo && !typedBank) {
      throw new BadRequestException('Khoản này chưa có tài khoản nhận. Nhập tài khoản khách cung cấp trước khi xác nhận.');
    }
    // Mọi khoản chuyển khoản tay phải khoá bằng "Bắt đầu chuyển khoản" trước khi chuyển tiền: khoản có chủ tài khoản để khách
    // không rút về Ví giữa chừng; khoản khách cuối đơn CTV để hai người không cùng chuyển một khoản.
    if (row.method === 'MANUAL_TRANSFER' && row.status === 'PENDING') {
      throw new BadRequestException('Bấm "Bắt đầu chuyển khoản" để khoá nơi nhận trước khi chuyển tiền, rồi mới xác nhận đã chuyển.');
    }
    const guard = await this.claimGuard(adminId, row, 'paid', { confirm: opts.takeOver, reason: opts.takeOverReason });
    // Đang chuyển khoản: chỉ khớp đúng người giữ khoản lúc đọc (chính mình, hoặc người được tiếp quản) — ai đó trả về hàng
    // chờ hay nhận lại chen giữa thì câu ghi trượt.
    const allowed: Prisma.OrderCustomerRefundWhereInput[] =
      row.status === 'PROCESSING' ? [{ status: 'PROCESSING', claimedBy: guard.claimedBy }] : [];
    const typedNote = opts.note?.trim();
    const won = await this.prisma.$transaction(async (tx) => {
      if (allowed.length === 0) return false;
      let adminNote = typedNote;
      if (typedNote && row.kind === 'LATE_PAYMENT') {
        // Mã GD tiền vào của khoản tiền về muộn chỉ nằm trong adminNote (findOrderUsingBankRef tra ở đó): ghi đè là mất mã. Khoá dòng đơn để chỗ gắn thêm mã (recordLatePaymentRefund) không chen giữa lúc đọc và ghi.
        await lockOrderRow(tx, row.orderId);
        const cur = await tx.orderCustomerRefund.findUnique({ where: { id }, select: { adminNote: true } });
        adminNote = [cur?.adminNote, typedNote].filter(Boolean).join(' · ');
      }
      const res = await tx.orderCustomerRefund.updateMany({
        where: { id, method: 'MANUAL_TRANSFER', OR: allowed },
        data: {
          status: 'COMPLETED',
          completedBy: adminId,
          completedAt: new Date(),
          bankRef,
          ...(adminNote ? { adminNote } : {}),
          ...(typedBank
            ? { bankName: typedBank.bankName, bankAccountNo: typedBank.accountNumber, bankAccountName: typedBank.accountName }
            : {}),
        },
      });
      if (res.count === 0) return false;
      if (guard.takeOverNote) await this.recordOrderNote(tx, adminId, row.orderId, `${guard.takeOverNote} · Mã GD ${bankRef}`, opts.byStaff);
      return true;
    });
    if (!won) throw new BadRequestException(await this.notTransferableReason(id, adminId));
    this.logger.log(`Admin ${adminId} xác nhận đã chuyển khoản hoàn tiền khách ${id} (mã GD ${bankRef}).`);
    const done = await this.prisma.orderCustomerRefund.findUniqueOrThrow({ where: { id } });
    if (done.userId) {
      await this.notifications
        ?.notifySafe(done.userId, 'REFUND_BANK_COMPLETED', {
          order_code: done.orderCode,
          amount: formatVnd(done.amount),
          bank: maskedBank(done),
          bank_ref: bankRef,
        }, undefined, `order=${done.orderCode}`);
    }
    return done;
  }

  /** Vì sao khoản không còn chuyển khoản được — nói rõ để admin biết có nên chuyển tiền hay không. */
  private async notTransferableReason(id: string, adminId: string): Promise<string> {
    const now = await this.prisma.orderCustomerRefund.findUnique({ where: { id } });
    if (!now) return 'Không tìm thấy khoản hoàn tiền.';
    if (now.method === 'WALLET') {
      const at = now.completedAt ? ` lúc ${formatVnDateTime(now.completedAt)}` : '';
      return `Khách đã chọn nhận khoản này về Ví Tubu${at} và đã được cộng ${formatVnd(now.amount)} — KHÔNG chuyển khoản. Nếu đã lỡ chuyển, liên hệ khách để thu hồi.`;
    }
    if (now.status === 'COMPLETED') return `Khoản này đã được xác nhận chuyển khoản${now.bankRef ? ` (mã GD ${now.bankRef})` : ''}.`;
    const held = now.kind === 'RETURN' && isHeldReturnRef(now.refKey);
    const codReturn = now.kind === 'RETURN' && !held;
    if (now.status === 'UNVERIFIED') {
      if (held) return 'Khoản hoàn này đang chờ Kế toán trừ phần nhân viên đã hoàn tay — xác nhận số tiền còn phải hoàn trước khi chuyển khoản.';
      return codReturn
        ? 'Khoản hoàn COD này chưa được xác nhận là hãng đã thu tiền — đối chiếu với hãng vận chuyển rồi xác nhận trước khi chuyển khoản.'
        : 'Khoản này chưa được xác nhận là tiền khách trả dư — đối chiếu sao kê rồi bấm "Xác nhận tiền dư" trước khi chuyển khoản.';
    }
    if (now.status === 'DISMISSED') {
      if (held) return 'Khoản hoàn này đã được bỏ qua (nhân viên đã hoàn tay) — KHÔNG chuyển khoản.';
      return codReturn
        ? 'Khoản hoàn COD này đã được bỏ qua (hãng chưa thu tiền) — KHÔNG chuyển khoản.'
        : 'Khoản này đã được đánh dấu "Không phải tiền dư" — KHÔNG chuyển khoản.';
    }
    if (now.status === 'PROCESSING' && now.claimedBy !== adminId) {
      const holder = now.claimedBy ? (await this.adminNames([now.claimedBy])).get(now.claimedBy) : undefined;
      return `Khoản này đang được ${holder ?? 'một quản trị viên khác'} chuyển khoản.`;
    }
    return 'Khoản hoàn vừa thay đổi — bạn tải lại nhé.';
  }

  /**
   * Admin đã đối chiếu sao kê khoản dư Pancake báo (UNVERIFIED): khoản thành khoản chờ chuyển khoản thường (PENDING) — khách
   * mới thấy và được báo để chọn Ví hay ngân hàng. `amount` = số dư thực nhận trên sao kê (mặc định số Pancake báo, không
   * vượt số đó); phần còn lại ghi thành khoản đã bỏ qua để tổng các khoản dư vẫn bằng số Pancake đã báo (báo lại không đẻ
   * khoản mới). Guard UNVERIFIED trong câu ghi: hai admin bấm cùng lúc (xác nhận / bỏ qua) chỉ một người thắng.
   */
  async verifyOverpayment(adminId: string, id: string, input: { amount?: number; note?: string; byStaff?: boolean }) {
    const row = await this.prisma.orderCustomerRefund.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Không tìm thấy khoản hoàn tiền.');
    if (input.byStaff) await this.assertStaffMayHandle(adminId, row, { typed: false, bank: false });
    if (!isUnverifiedRefundRow(row)) {
      throw new BadRequestException('Khoản này không còn chờ đối soát — bạn tải lại nhé.');
    }
    const heldReturn = row.kind === 'RETURN' && isHeldReturnRef(row.refKey);
    const codReturn = row.kind === 'RETURN' && !heldReturn;
    const codHand = codReturn && row.adminNote === COD_HAND_REFUND_NOTE;
    const amount = input.amount ?? row.amount;
    if (!Number.isInteger(amount) || amount <= 0 || amount > row.amount) {
      throw new BadRequestException(
        codReturn || heldReturn
          ? `Số tiền hoàn phải từ 1đ đến ${formatVnd(row.amount)} (phần chưa hoàn của đơn).`
          : `Số tiền dư thực nhận phải từ 1đ đến ${formatVnd(row.amount)} (số Pancake báo dư).`,
      );
    }
    const note = input.note?.trim() || null;
    let creditedToWallet = false;
    const won = await this.prisma.$transaction(async (tx) => {
      const res = await tx.orderCustomerRefund.updateMany({
        where: { id, kind: row.kind, status: 'UNVERIFIED' },
        data: { status: 'PENDING', amount, adminNote: note },
      });
      if (res.count === 0) return false;
      if (amount < row.amount) {
        await tx.orderCustomerRefund.createMany({
          data: [
            {
              orderId: row.orderId,
              orderCode: row.orderCode,
              kind: row.kind,
              refKey: `${row.refKey}:rest`,
              userId: row.userId,
              phone: row.phone,
              recipientName: row.recipientName,
              amount: row.amount - amount,
              method: 'MANUAL_TRANSFER',
              status: 'DISMISSED',
              reason: row.reason,
              completedBy: adminId,
              completedAt: new Date(),
              adminNote: heldReturn
                ? `Phần nhân viên đã hoàn tay, không hoàn lại (xác nhận hoàn ${formatVnd(amount)}/${formatVnd(row.amount)}).`
                : codHand
                ? `Phần nhân viên đã hoàn tay hoặc hãng chưa thu COD, không hoàn lại (xác nhận hoàn ${formatVnd(amount)}/${formatVnd(row.amount)}).`
                : codReturn
                ? `Phần COD không hoàn (xác nhận hoàn ${formatVnd(amount)}/${formatVnd(row.amount)}).`
                : `Phần Pancake báo dư nhưng sao kê không có (xác nhận ${formatVnd(amount)}/${formatVnd(row.amount)}).`,
            },
          ],
          skipDuplicates: true,
        });
      }
      const partial = amount < row.amount ? ` (Pancake báo ${formatVnd(row.amount)})` : '';
      await this.recordOrderNote(
        tx,
        adminId,
        row.orderId,
        heldReturn
          ? `Xác nhận hoàn ${formatVnd(amount)} cho đơn trả hàng${amount < row.amount ? ` (tối đa ${formatVnd(row.amount)})` : ''}: đã trừ phần nhân viên hoàn tay${note ? ` · ${note}` : ''}`
          : codHand
          ? `Xác nhận hoàn ${formatVnd(amount)} cho đơn COD trả hàng${amount < row.amount ? ` (tối đa ${formatVnd(row.amount)})` : ''}: hãng vận chuyển đã thu COD, đã trừ phần nhân viên hoàn tay${note ? ` · ${note}` : ''}`
          : codReturn
          ? `Xác nhận hoàn ${formatVnd(amount)} cho đơn COD trả hàng${amount < row.amount ? ` (tối đa ${formatVnd(row.amount)})` : ''}: hãng vận chuyển đã thu COD${note ? ` · ${note}` : ''}`
          : `Xác nhận tiền trả dư ${formatVnd(amount)}${partial} sau khi đối chiếu sao kê${note ? ` · ${note}` : ''}`,
        input.byStaff,
      );
      if (codReturn) await this.settleCodReturn(tx, row.orderId);
      if (heldReturn) {
        await this.settleHeldReturn(tx, row.orderId);
        // Đơn trả bằng Ví chỉ được hoàn về Ví (canRefundToBank): không để khách chọn ngân hàng như đơn chuyển khoản.
        const paidBy = await tx.order.findUniqueOrThrow({
          where: { id: row.orderId },
          select: { paymentMethod: true, endCustomerKey: true, shippingAddress: true },
        });
        // Tài khoản đã xoá: Ví đã về 0 và không ai đăng nhập được để chọn nơi nhận, tiền cộng vào là mất. Khoản ở lại PENDING cho Kế toán
        // chuyển tay, không chủ tài khoản (như holdRefundForDeletedAccount), SĐT lấy từ đơn.
        const detachFromDeletedAccount = async () => {
          const { phone, recipientName } = endCustomerPayee(paidBy);
          await tx.orderCustomerRefund.update({
            where: { id },
            data: { userId: null, customerUserId: null, phone: phone || row.phone, recipientName: recipientName || row.recipientName, method: 'MANUAL_TRANSFER' },
          });
        };
        if (row.userId && !canRefundToBank(paidBy.paymentMethod)) {
          const credit = await creditWalletUnlessAnonymized(tx, {
            userId: row.userId,
            delta: amount,
            type: 'ORDER_REFUND',
            refType: 'CUSTOMER_REFUND',
            refId: id,
            reason: `Hoàn tiền đơn ${row.orderCode}`,
          });
          if (credit.credited) {
            await tx.orderCustomerRefund.update({
              where: { id },
              data: { method: 'WALLET', status: 'COMPLETED', customerUserId: row.userId, completedAt: new Date() },
            });
            creditedToWallet = true;
          } else {
            await detachFromDeletedAccount();
          }
        } else if (row.userId) {
          const owner = await tx.user.findUnique({ where: { id: row.userId }, select: { metadata: true } });
          if (anonymizedAtOf(owner?.metadata)) await detachFromDeletedAccount();
        }
      }
      return true;
    });
    if (!won) throw new BadRequestException('Khoản này không còn chờ đối soát — admin khác vừa xử lý, bạn tải lại nhé.');
    if (creditedToWallet && row.userId) {
      await this.notifications?.notifySafe(row.userId, 'REFUND_WALLET_CREDITED', { order_code: row.orderCode, amount: formatVnd(amount) }, undefined, `order=${row.orderCode}`);
    }
    this.logger.log(`Admin ${adminId} xác nhận tiền trả dư ${amount}đ đơn ${row.orderCode} (khoản ${id}).`);
    // Khoản trả hàng (COD, hoặc đơn trả trước bị giữ lại) chưa có mẫu tin riêng (mẫu "tiền dư" nói sai lý do): khách thấy khoản ở chi tiết đơn, Kế toán liên hệ khách.
    if (row.userId && !codReturn && !heldReturn) {
      await this.notifications?.notifySafe(row.userId, 'REFUND_OVERPAYMENT', { order_code: row.orderCode, amount: formatVnd(amount) }, undefined, `order=${row.orderCode}`);
    }
    return this.prisma.orderCustomerRefund.findUniqueOrThrow({ where: { id } });
  }

  /** Kế toán đã quyết khoản COD trả hàng: gỡ dòng COD, và dòng "hoàn tay" nếu đơn có (Pancake 15 rồi 5 trên đơn COD). */
  private async settleCodReturn(tx: Prisma.TransactionClient, orderId: string): Promise<void> {
    await removeAttentionReason(tx, orderId, ATTENTION_COD_RETURN_UNVERIFIED);
    for (const held of ATTENTION_PARTIAL_RETURN_HELD_REASONS) await removeAttentionReason(tx, orderId, held);
  }

  /**
   * Kế toán đã quyết khoản đơn trả trước bị giữ lại sau Pancake 15: gỡ dòng "Cần xử lý" của nó, và đơn từ giờ có tiền đã hoàn (hoàn qua
   * khoản này hoặc nhân viên đã hoàn tay) nên PAID → REFUNDED. Chỉ lật từ PAID: lúc bị giữ lại paymentStatus cố ý còn PAID để khách
   * không thấy "Đã hoàn tiền" khi chưa ai xác nhận; khoản chuyển khoản còn Chờ/Đang chuyển thì đơn REFUNDED hiển thị "Đang hoàn tiền".
   */
  private async settleHeldReturn(tx: Prisma.TransactionClient, orderId: string): Promise<void> {
    for (const held of ATTENTION_PARTIAL_RETURN_HELD_REASONS) await removeAttentionReason(tx, orderId, held);
    await tx.order.updateMany({ where: { id: orderId, paymentStatus: 'PAID' }, data: { paymentStatus: 'REFUNDED' } });
  }

  /** Không phải tiền khách trả dư (cùng một lần chuyển, nhân viên sửa đơn trên Pancake…): đóng khoản, không báo khách. */
  async dismissOverpayment(adminId: string, id: string, input: { reason: string; byStaff?: boolean }) {
    const reason = input.reason?.trim() ?? '';
    const row = await this.prisma.orderCustomerRefund.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Không tìm thấy khoản hoàn tiền.');
    if (input.byStaff) await this.assertStaffMayHandle(adminId, row, { typed: false, bank: false });
    if (!isUnverifiedRefundRow(row)) {
      throw new BadRequestException('Khoản này không còn chờ đối soát — bạn tải lại nhé.');
    }
    const heldReturn = row.kind === 'RETURN' && isHeldReturnRef(row.refKey);
    const codReturn = row.kind === 'RETURN' && !heldReturn;
    const codHand = codReturn && row.adminNote === COD_HAND_REFUND_NOTE;
    if (reason.length < DISMISS_REASON_MIN) {
      throw new BadRequestException(
        `Ghi lý do (ít nhất ${DISMISS_REASON_MIN} ký tự) vì sao ${heldReturn ? 'không hoàn tiền đơn này' : codReturn ? 'không hoàn tiền đơn COD này' : 'đây không phải tiền khách trả dư'}.`,
      );
    }
    const won = await this.prisma.$transaction(async (tx) => {
      const res = await tx.orderCustomerRefund.updateMany({
        where: { id, kind: row.kind, status: 'UNVERIFIED' },
        data: { status: 'DISMISSED', adminNote: reason, completedBy: adminId, completedAt: new Date() },
      });
      if (res.count === 0) return false;
      await this.recordOrderNote(
        tx,
        adminId,
        row.orderId,
        heldReturn
          ? `Không hoàn ${formatVnd(row.amount)} đơn trả hàng (nhân viên đã hoàn tay ngoài hệ thống). Lý do: ${reason}`
          : codHand
          ? `Không hoàn ${formatVnd(row.amount)} đơn COD trả hàng (hãng chưa thu tiền hoặc nhân viên đã hoàn tay đủ). Lý do: ${reason}`
          : codReturn
          ? `Không hoàn ${formatVnd(row.amount)} đơn COD trả hàng (hãng chưa thu tiền). Lý do: ${reason}`
          : `Không phải tiền trả dư ${formatVnd(row.amount)} (Pancake báo). Lý do: ${reason}`,
        input.byStaff,
      );
      if (codReturn) await this.settleCodReturn(tx, row.orderId);
      if (heldReturn) await this.settleHeldReturn(tx, row.orderId);
      return true;
    });
    if (!won) throw new BadRequestException('Khoản này không còn chờ đối soát — admin khác vừa xử lý, bạn tải lại nhé.');
    this.logger.log(`Admin ${adminId} bỏ qua khoản dư ${row.amount}đ đơn ${row.orderCode} (khoản ${id}): ${reason}`);
    return this.prisma.orderCustomerRefund.findUniqueOrThrow({ where: { id } });
  }

  /** Các khoản hoàn của chính khách (mọi đơn hoặc một đơn) — hiện ở chi tiết đơn. */
  async listMine(userId: string, orderId?: string): Promise<MyRefundView[]> {
    const rows = await this.prisma.orderCustomerRefund.findMany({
      where: { userId, ...(orderId ? { orderId } : {}), status: { in: CUSTOMER_VISIBLE } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: MINE_SELECT,
    });
    return rows.map(toMyView);
  }

  /** Tài khoản khách dùng gần nhất (khoản hoàn, yêu cầu trả, lệnh rút Ví) — để khách chọn lại thay vì gõ lại. */
  async lastBankDetails(userId: string): Promise<BankDetails | null> {
    const [refund, ret, payout] = await Promise.all([
      this.prisma.orderCustomerRefund.findFirst({
        where: { userId, bankAccountNo: { not: null } },
        orderBy: { createdAt: 'desc' },
        select: { bankName: true, bankAccountNo: true, bankAccountName: true, createdAt: true },
      }),
      this.prisma.returnRequest.findFirst({
        where: { userId, bankAccountNo: { not: null } },
        orderBy: { createdAt: 'desc' },
        select: { bankName: true, bankAccountNo: true, bankAccountName: true, createdAt: true },
      }),
      this.prisma.payout.findFirst({
        where: { userId, method: 'BANK' },
        orderBy: { requestedAt: 'desc' },
        select: { bankInfo: true, requestedAt: true },
      }),
    ]);
    const candidates: (BankDetails & { at: Date })[] = [];
    for (const r of [refund, ret]) {
      if (r?.bankAccountNo) {
        candidates.push({ bankName: r.bankName ?? '', accountNumber: r.bankAccountNo, accountName: r.bankAccountName ?? '', at: r.createdAt });
      }
    }
    const info = payout?.bankInfo as { bankName?: unknown; accountNumber?: unknown; accountName?: unknown } | null | undefined;
    if (payout && info && typeof info.accountNumber === 'string' && info.accountNumber) {
      candidates.push({
        bankName: typeof info.bankName === 'string' ? info.bankName : '',
        accountNumber: info.accountNumber,
        accountName: typeof info.accountName === 'string' ? info.accountName : '',
        at: payout.requestedAt,
      });
    }
    const best = candidates.sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    return best ? { bankName: best.bankName, accountNumber: best.accountNumber, accountName: best.accountName } : null;
  }

  /**
   * Khách chọn (hoặc đổi) nơi nhận một khoản còn chờ chuyển khoản: Ví Tubu (cộng ngay, khoản đóng) hoặc tài khoản
   * ngân hàng (ghi tài khoản, admin chuyển). Guard (PENDING, MANUAL_TRANSFER) trong cùng câu ghi: admin vừa xác nhận
   * đã chuyển thì lần chọn Ví thua, không cộng tiền lần hai.
   */
  async chooseDestination(
    userId: string,
    id: string,
    input: { refundMethod: 'WALLET' | 'BANK'; bankName?: string; accountNumber?: string; accountName?: string },
  ): Promise<MyRefundView> {
    const row = await this.prisma.orderCustomerRefund.findUnique({ where: { id } });
    if (!row || row.userId !== userId || !CUSTOMER_VISIBLE.includes(row.status)) throw new NotFoundException('Không tìm thấy khoản hoàn tiền.');
    if (row.method === 'MANUAL_TRANSFER' && row.status === 'PROCESSING') {
      throw new BadRequestException(`Tubu đang chuyển khoản khoản này về ${maskedBank(row)} nên không đổi được nơi nhận nữa.`);
    }
    if (row.method !== 'MANUAL_TRANSFER' || row.status !== 'PENDING') {
      throw new BadRequestException('Khoản hoàn này đã được xử lý, không đổi được nơi nhận nữa.');
    }

    if (input.refundMethod === 'WALLET') {
      const won = await this.prisma.$transaction(async (tx) => {
        const flip = await tx.orderCustomerRefund.updateMany({
          where: { id, userId, method: 'MANUAL_TRANSFER', status: 'PENDING' },
          data: { method: 'WALLET', status: 'COMPLETED', customerUserId: userId, completedAt: new Date() },
        });
        if (flip.count === 0) return false;
        await applyWalletDelta(tx, {
          userId,
          delta: row.amount,
          type: 'ORDER_REFUND',
          refType: 'CUSTOMER_REFUND',
          refId: id,
          reason: `Hoàn tiền đơn ${row.orderCode}`,
        });
        return true;
      });
      if (!won) throw new BadRequestException(await this.customerLostReason(id));
      await this.notifications?.notifySafe(userId, 'REFUND_WALLET_CREDITED', { order_code: row.orderCode, amount: formatVnd(row.amount) }, undefined, `order=${row.orderCode}`);
    } else {
      const bank = normalizeBankDetails(input);
      const res = await this.prisma.orderCustomerRefund.updateMany({
        where: { id, userId, method: 'MANUAL_TRANSFER', status: 'PENDING' },
        data: { bankName: bank.bankName, bankAccountNo: bank.accountNumber, bankAccountName: bank.accountName },
      });
      if (res.count === 0) throw new BadRequestException(await this.customerLostReason(id));
      await announceBankRefund(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        { orderCode: row.orderCode, amount: row.amount, userId, guestPhone: null, bankName: bank.bankName, bankAccountNo: bank.accountNumber },
      );
    }
    const fresh = await this.prisma.orderCustomerRefund.findUniqueOrThrow({ where: { id }, select: MINE_SELECT });
    return toMyView(fresh);
  }

  private async customerLostReason(id: string): Promise<string> {
    const now = await this.prisma.orderCustomerRefund.findUnique({ where: { id } });
    if (now?.method === 'MANUAL_TRANSFER' && now.status === 'PROCESSING') {
      return `Tubu đang chuyển khoản khoản này về ${maskedBank(now)} nên không đổi được nơi nhận nữa.`;
    }
    return 'Khoản hoàn này vừa được xử lý — bạn tải lại nhé.';
  }
}
