import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { buildVietQrPayload } from './vietqr';
import { pendingPaymentDeadline } from '../../orders/pending-payment-ttl';
import { codSwitchEligible } from '../../orders/cod-switch';
import { COD_MAX_PER_ORDER } from '../../checkout/checkout-split';
import { BANK_TRANSFER_PAUSED_QR_MESSAGE, bankTransferPaused } from '../../checkout/bank-transfer-pause';
import { MssOrderEventRecorder } from '../mss/mss-order-event.recorder';
import { orderZaloFriendCard, type OrderZaloFriendScope } from '../mss/order-zalo-friend-card';

/** Thẻ xem trước chuyển khoản ở màn thanh toán; mặc định tắt (seed createOnly + migration 20261118060137_checkout_transfer_preview_flag). */
export const TRANSFER_PREVIEW_ENABLED_KEY = 'checkout.transfer_preview_enabled';

/**
 * Thẻ xem trước trước khi đặt đơn: chỉ tên ngân hàng và tên chủ tài khoản. Không có số tài khoản, BIN hay chuỗi QR:
 * mã quét được khi chưa có mã đơn sẽ tạo khoản chuyển không đối soát được.
 */
export interface TransferPreviewDTO {
  enabled: boolean;
  bank: { name: string; accountName: string } | null;
}

/**
 * Thanh toán chuyển khoản qua VietQR (Napas 247). Sinh QR phía server cho đơn BANK_TRANSFER:
 * nội dung CK = mã đơn để Pancake POS (đã liên kết TK ngân hàng) tự đối soát rồi bắn webhook
 * → processor lật đơn sang PAID. Không phụ thuộc API sinh QR của bên thứ ba.
 */
@Injectable()
export class BankTransferService {
  private readonly logger = new Logger(BankTransferService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    @Optional() private readonly mssEvents?: MssOrderEventRecorder,
  ) {}

  /** Cờ tắt hoặc thiếu cấu hình nào trong bốn khoá ngân hàng (thẻ sẽ hứa một mã QR không tạo được) thì `bank` là null và app ẩn thẻ. */
  async getTransferPreview(): Promise<TransferPreviewDTO> {
    const enabled = (await this.config.get<boolean>(TRANSFER_PREVIEW_ENABLED_KEY, false)) === true;
    if (!enabled || (await bankTransferPaused(this.config))) return { enabled: false, bank: null };
    const [bin, accountNo, accountName, bankName] = await Promise.all([
      this.config.get<string>('payment.bank_bin', ''),
      this.config.get<string>('payment.bank_account_no', ''),
      this.config.get<string>('payment.bank_account_name', ''),
      this.config.get<string>('payment.bank_name', ''),
    ]);
    const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    const name = text(bankName);
    const holder = text(accountName);
    if (!text(bin) || !text(accountNo) || !name || !holder) return { enabled: true, bank: null };
    return { enabled: true, bank: { name, accountName: holder } };
  }

  /**
   * `codMax`: trần thu hộ của người xem cho cờ `codSwitchable` (khách vãng lai có trần riêng, thấp hơn).
   * `friendScope`: luật thẻ kết bạn Zalo `zaloFriendCard` theo người xem: `account` cho khách đăng nhập, `order` cho khách vãng lai (`#k=`).
   */
  async getBankQr(orderCode: string, userId: string, opts: { codMax?: number; friendScope?: OrderZaloFriendScope } = {}) {
    const { codMax = COD_MAX_PER_ORDER, friendScope = 'account' } = opts;
    const order = await this.prisma.order.findUnique({ where: { code: orderCode } });
    // Không lộ đơn người khác: sai chủ sở hữu coi như không tìm thấy.
    if (!order || order.userId !== userId) throw new NotFoundException('Không tìm thấy đơn hàng.');
    if (order.paymentMethod !== 'BANK_TRANSFER') {
      throw new BadRequestException('Đơn này không thanh toán bằng chuyển khoản.');
    }
    // P1-3 (docs/2026-09-08-review-progress.md): trước đây không kiểm status — đơn đã hủy/trả
    // vẫn sinh QR sống trỏ về TK ngân hàng thật. Khách lỡ quét (tab cũ, ảnh chụp màn hình lưu
    // trước khi hủy) là tiền thật vào TK shop cho một đơn không còn tồn tại về nghiệp vụ, và
    // không có cơ chế tự động hoàn lại khoản đó.
    if (order.status === 'CANCELLED' || order.status === 'RETURNED') {
      throw new BadRequestException('Đơn đã huỷ/trả, không thể thanh toán.');
    }

    // Đơn đại lý "Ghi công nợ" cũng mang BANK_TRANSFER nhưng thanh toán qua sổ công nợ; Pancake bỏ qua tiền chuyển vào nên QR sẽ không bao giờ đối soát.
    if (order.type === 'DEALER') {
      const debit = await this.prisma.dealerCreditLedger.findFirst({
        where: { userId: order.userId, refType: 'ORDER', refId: order.id },
        select: { id: true },
      });
      if (debit) throw new BadRequestException('Đơn ghi công nợ trả qua sổ công nợ.');
    }

    // A2-01 = A5-02 = A6-03 (docs/audit-2026-09/00-MASTER-SUMMARY.md + 02/05/06 chi tiết): TRƯỚC
    // ĐÂY, đơn có `storefrontSlug` (gắn gian hàng CTV/đối tác) ưu tiên dùng bankBin/bankAccountNo
    // mà CHÍNH gian hàng đó tự khai trong trình dựng gian hàng (storefront-builder.tsx) — tiền
    // khách chuyển khoản chảy thẳng vào TK CÁ NHÂN của CTV/đối tác thay vì Tubu. Đối soát Pancake
    // chỉ chạy trên TK Tubu nên đơn không bao giờ lên PAID dù khách đã trả tiền thật.
    //
    // Đã rà checkout.service.ts, pancake-order.service.ts và các luồng đơn ở admin: KHÔNG có loại
    // gian hàng nào (CTV, MERCHANT tự đăng ký qua /merchant, hay BRAND) hiện có một quy trình đối
    // soát/xác nhận-đã-thanh-toán nào hoạt động thật cho đơn BANK_TRANSFER gắn storefrontSlug. Vì
    // vậy: MỌI đơn chuyển khoản luôn dùng đúng MỘT tài khoản do Tubu cấu hình (payment.bank_*),
    // bất kể order.storefrontSlug trỏ tới gian hàng nào hay gian hàng đó có tự khai TK ngân hàng
    // hay không. CTV/đối tác được trả hoa hồng riêng qua hệ thống payout (affiliate/dealer) —
    // không bao giờ được thu tiền khách trực tiếp qua QR này.
    //
    // (Nếu sau này có mô hình đối tác tự thu tiền có hợp đồng + đối soát riêng, đó là một hệ
    // thống mới cần thiết kế/xây riêng — nằm ngoài phạm vi bản vá khẩn cấp này.)
    const paused = await bankTransferPaused(this.config);
    // 409 chứ không 503: gặp 503 thì web và Mini App giữ mã QR đang mở trên màn, gặp 409 thì gỡ mã và hiện câu này.
    if (paused && order.paymentStatus !== 'PAID') throw new ConflictException(BANK_TRANSFER_PAUSED_QR_MESSAGE);
    const [bin, accountNo, accountName, bankName] = paused
      ? ['', '', '', '']
      : await Promise.all([
          this.config.get<string>('payment.bank_bin', ''),
          this.config.get<string>('payment.bank_account_no', ''),
          this.config.get<string>('payment.bank_account_name', ''),
          this.config.get<string>('payment.bank_name', ''),
        ]);
    const configured = !!bin && !!accountNo;
    // Đơn đã PAID không cần QR: vẫn trả paymentStatus để màn QR đang dò chuyển sang "Đã nhận thanh toán" dù cấu hình trống.
    if (!configured && order.paymentStatus !== 'PAID') {
      // 503 chứ không 400: app/web coi 400 là "đơn không còn chờ chuyển khoản" và ngừng hỏi lại, trong khi đơn vẫn UNPAID
      // và chỉ cần ops cấu hình xong là có QR.
      const missing = [!bin && 'payment.bank_bin', !accountNo && 'payment.bank_account_no'].filter(Boolean).join(', ');
      this.logger.error(`Không tạo được QR chuyển khoản cho đơn ${order.code}: thiếu cấu hình ${missing}.`);
      throw new ServiceUnavailableException('Chưa tạo được mã chuyển khoản lúc này. Bạn thử lại sau ít phút nhé.');
    }

    const memo = order.code; // nội dung CK = mã đơn (để đối soát)
    // Pancake cộng dồn mọi khoản khớp mã đơn: QR đòi lại đủ tổng đơn thì khách chuyển thừa phần đã nhận (U1-B04).
    // `pancakePaidReported` chỉ được ghi khi đơn còn UNPAID; đơn đã PAID giữ nguyên giá trị cũ nên không được trừ.
    const paidSoFar = order.paymentStatus === 'UNPAID' ? (order.pancakePaidReported ?? 0) : 0;
    const amount = Math.max(0, order.total - paidSoFar);
    const qrString = configured ? buildVietQrPayload({ bin, accountNo, amount, addInfo: memo }) : '';
    // Ảnh QR tiện hiển thị (FE có thể render qrString bằng lib QR nếu muốn tự chủ hoàn toàn).
    const qrImageUrl = configured
      ? `https://img.vietqr.io/image/${bin}-${accountNo}-compact2.png` +
        `?amount=${amount}&addInfo=${encodeURIComponent(memo)}&accountName=${encodeURIComponent(accountName)}`
      : '';

    // Hạn trùng với cron tự huỷ: trang QR nói rõ "chuyển trước HH:mm" để khách không chuyển sau khi đơn đã huỷ.
    const [paymentDeadline, codSwitchable, zaloFriendCard] = await Promise.all([
      pendingPaymentDeadline(order, this.config),
      codSwitchEligible(this.prisma, order, codMax),
      orderZaloFriendCard(this.prisma, this.mssEvents?.gate(), order, friendScope),
    ]);

    return {
      orderCode: order.code,
      amount,
      paidSoFar,
      paymentStatus: order.paymentStatus,
      paymentDeadline,
      // App bù lệch đồng hồ điện thoại khi tính quá hạn chuyển khoản, kể cả khi trang chủ chưa tải suất giờ vàng nào.
      serverNow: new Date().toISOString(),
      bank: { bin, name: bankName, accountNo, accountName },
      memo,
      qrString,
      qrImageUrl,
      // Nút phụ "Đổi sang trả tiền khi nhận (COD)" dưới QR (POST …/switch-to-cod).
      codSwitchable,
      // Thẻ kết bạn Zalo dưới "Để sau / Xem đơn hàng": đơn chuyển khoản không qua màn đặt xong nên đây là chỗ duy nhất khách thấy lời mời.
      zaloFriendCard,
    };
  }
}
