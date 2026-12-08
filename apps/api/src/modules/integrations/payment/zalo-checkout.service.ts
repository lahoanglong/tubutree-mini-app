import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { createHmac, randomBytes } from 'node:crypto';
import { safeEqualStrings } from '../../../common/safe-equal';
import { PrismaService } from '../../../prisma/prisma.service';
import { safeErrorText } from '../../../common/prisma-log-safe';
import type { Env } from '../../../config/env.validation';
import { ZalopayService } from './zalopay.service';

const GET_STATUS_URL = 'https://payment-mini.zalo.me/api/transaction/get-status';
const PROVIDER = 'ZALO_CHECKOUT';
const MAX_MESSAGE = 200;
/** Cách trả thật sự thu tiền ngay. COD và mọi cách lạ KHÔNG được đánh PAID; *_SANDBOX chỉ khi không chạy production. */
const MONEY_METHODS = new Set(['ZALOPAY', 'MOMO', 'VNPAY']);
const SANDBOX_SUFFIX = '_SANDBOX';

/** Chỉ mã giao dịch thật: Zalo bỏ trống, `null` hay chữ "null" đều coi là không có. */
const realTransId = (v: unknown): string | undefined => {
  if (v === null || v === undefined) return undefined;
  const t = String(v).trim();
  return t && t !== 'null' && t !== 'undefined' ? t : undefined;
};
export const METHOD_NOT_COLLECTED_MESSAGE = 'Cách thanh toán này chưa thu tiền ngay nên đơn chưa được ghi nhận thanh toán. Bạn chọn lại cách khác nhé.';
export const RECONCILE_WINDOW_HOURS = 48;
const FLAG_AFTER_MS = 15 * 60_000;

export type ZaloCheckoutStatus = 'PAID' | 'FAILED' | 'PENDING';

export interface ZaloCheckoutSession {
  amount: number;
  desc: string;
  item: Array<{ id: string; name: string; quantity: number; price: number }>;
  extradata: string;
  mac: string;
}

interface ZaloStatusResponse {
  returnCode?: number;
  returnMessage?: string;
  isProcessing?: boolean;
  transId?: string;
  method?: string;
  amount?: number;
  extradata?: string;
}

type MoneyVerdict = 'YES' | 'REVIEW' | 'NO';
type PaymentAttemptRow = NonNullable<Awaited<ReturnType<PrismaService['paymentAttempt']['findUnique']>>>;

/**
 * Checkout SDK của Zalo Mini App, Bước 4 "Xử lý kết quả thanh toán phía Server".
 * - `createSession`: máy chủ chọn số tiền và ký `mac` cho CheckoutSDK.createOrder (Private Key không bao giờ xuống Mini App).
 * - `handleCallback`: Zalo gọi khi giao dịch có kết quả; kiểm `overallMac` (và `mac`) bằng Private Key, ghi cả THÀNH CÔNG lẫn THẤT BẠI.
 * - `syncFromClient`: Mini App báo đã đóng SDK; máy chủ KHÔNG tin con số của máy khách mà hỏi lại get-status của Zalo rồi ghi nhận.
 * Tiền chỉ lật PAID qua `ZalopayService.applyGatewayPayment` (cùng guard số tiền, đơn đã huỷ, trả hai lần). Thất bại chỉ đóng lần thử, đơn vẫn chờ thanh toán.
 */
@Injectable()
export class ZaloCheckoutService {
  private readonly logger = new Logger(ZaloCheckoutService.name);
  private readonly privateKey: string;
  private readonly appId: string;
  private readonly production: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly zalopay: ZalopayService,
    config: ConfigService<Env, true>,
  ) {
    this.privateKey = config.get('ZALO_CHECKOUT_PRIVATE_KEY', { infer: true });
    this.appId = config.get('ZALO_MINIAPP_ID', { infer: true });
    this.production = config.get('NODE_ENV', { infer: true }) === 'production';
  }

  get configured(): boolean {
    return Boolean(this.privateKey && this.appId);
  }

  private hmac(data: string): string {
    return createHmac('sha256', this.privateKey).update(data).digest('hex');
  }

  private safeEqual(a: string, b: string): boolean {
    return safeEqualStrings(a, b);
  }

  /** Chuỗi ký của createOrder: khoá sắp tăng dần, giá trị object thì JSON.stringify (đúng công thức của Zalo). */
  static createOrderMacData(params: Record<string, unknown>): string {
    return Object.keys(params)
      .sort()
      .map((k) => `${k}=${typeof params[k] === 'object' ? JSON.stringify(params[k]) : String(params[k])}`)
      .join('&');
  }

  async createSession(userId: string, orderCode: string): Promise<ZaloCheckoutSession> {
    if (!this.configured) throw new ServiceUnavailableException('Thanh toán qua Zalo chưa được cấu hình.');
    const order = await this.prisma.order.findUnique({ where: { code: orderCode } });
    if (!order || order.userId !== userId) throw new NotFoundException('Không tìm thấy đơn hàng.');
    if (order.paymentStatus === 'PAID') throw new BadRequestException('Đơn đã thanh toán.');
    if (order.paymentMethod !== 'ZALOPAY') throw new BadRequestException('Đơn này không chọn thanh toán qua Zalo.');
    if (order.status !== 'PENDING_PAYMENT') throw new BadRequestException('Đơn không còn ở trạng thái chờ thanh toán.');
    await this.settleOpenAttempts(order.id);

    const appTransId = `zc_${order.code}_${randomBytes(3).toString('hex')}`;
    const item = [{ id: order.code, name: `Đơn ${order.code}`, quantity: 1, price: order.total }];
    const extradata = JSON.stringify({ orderCode: order.code, t: appTransId });
    const params = { amount: order.total, desc: `Tubu Tree - Thanh toán đơn ${order.code}`, extradata, item };
    const mac = this.hmac(ZaloCheckoutService.createOrderMacData(params));
    await this.prisma.paymentAttempt.create({ data: { orderId: order.id, provider: PROVIDER, appTransId, amount: order.total } });
    await this.prisma.order.update({ where: { id: order.id }, data: { paymentTxnId: appTransId } });
    return { ...params, mac };
  }

  /** Lần thử cũ đã mở bên Zalo mà chưa có kết quả: hỏi lại trước khi mở lần mới, khách khỏi trả hai lần. */
  private async settleOpenAttempts(orderId: string): Promise<void> {
    const open = await this.prisma.paymentAttempt.findMany({
      // Cả lần thử đã ghi thất bại: thành công muộn của cùng lệnh vẫn có thể về sau (BANK, mở app khác rồi quay lại).
      where: { orderId, provider: PROVIDER, succeededAt: null, gatewayOrderId: { not: null }, createdAt: { gte: new Date(Date.now() - RECONCILE_WINDOW_HOURS * 3_600_000) } },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });
    let processing = false;
    for (const a of open) {
      try {
        const res = await this.getStatus(a.gatewayOrderId!);
        const status = await this.applyStatus(a.appTransId, res, 'query', a.gatewayOrderId!);
        // Mini App bind mã đơn ngay cả khi khách bỏ dở, nên chỉ chặn khi Zalo nói rõ đang xử lý; trả hai lần đã có đường hoàn dư.
        // returnCode 1 mà vẫn PENDING là tiền Zalo báo đã trả nhưng máy chủ đang giữ (chuyển khoản, thiếu/lạ cách trả): mở phiên mới sẽ trả hai lần.
        const explicit = res.returnCode === 1 || res.isProcessing === true || (res.returnCode === 0 && !!res.method);
        if (status === 'PENDING' && explicit && this.appTransIdOf(res.extradata) === a.appTransId) processing = true;
      } catch (err) {
        this.logger.warn(`Không tra được lệnh Checkout SDK cũ ${a.appTransId}: ${safeErrorText(err)}`);
      }
    }
    const now = await this.prisma.order.findUnique({ where: { id: orderId }, select: { paymentStatus: true, status: true } });
    if (now?.paymentStatus === 'PAID') throw new BadRequestException('Đơn đã thanh toán.');
    if (now && now.status !== 'PENDING_PAYMENT') throw new BadRequestException('Đơn không còn ở trạng thái chờ thanh toán.');
    if (processing) throw new BadRequestException('Lần thanh toán trước của đơn đang được xử lý, bạn chờ vài phút rồi xem lại đơn nhé.');
  }

  /**
   * Callback của Zalo. Sai chữ ký → 401 (không ghi gì). Đúng chữ ký: ghi nhận rồi trả `returnCode` 1 (đã nhận), kể cả callback trùng:
   * mẫu của Zalo chỉ định nghĩa 1 là "đã nhận", mã khác có thể bị coi là chưa nhận và gọi lại mãi.
   * Chỉ callback THẤT BẠI trùng mới bị bỏ qua sớm; THÀNH CÔNG luôn đi tới `applyStatus` (nơi lo idempotent, số tiền, đơn đã huỷ, trả hai lần).
   */
  async handleCallback(body: { data?: unknown; mac?: unknown; overallMac?: unknown }): Promise<{ returnCode: number; returnMessage: string }> {
    if (!this.configured) return { returnCode: -1, returnMessage: 'not configured' };
    const { data, mac, overallMac } = body ?? {};
    if (!data || typeof data !== 'object' || Array.isArray(data) || typeof mac !== 'string' || typeof overallMac !== 'string') {
      throw new BadRequestException('Callback Checkout SDK thiếu data, mac hoặc overallMac.');
    }
    const d = data as Record<string, unknown>;
    const overallData = Object.keys(d)
      .sort()
      .map((k) => `${k}=${d[k]}`)
      .join('&');
    const simple = ['appId', 'amount', 'description', 'orderId', 'message', 'resultCode', 'transId'].map((k) => `${k}=${d[k]}`).join('&');
    // Hai chữ ký phải cùng đúng: overallMac phủ extradata/method (nơi mang mã lần thử), mac phủ các trường tiền.
    if (!this.safeEqual(this.hmac(overallData), overallMac) || !this.safeEqual(this.hmac(simple), mac)) {
      this.logger.warn('Callback Checkout SDK sai chữ ký (mac/overallMac).');
      throw new UnauthorizedException('Sai chữ ký.');
    }
    if (d.appId !== undefined && String(d.appId) !== this.appId) {
      this.logger.error('Callback Checkout SDK đúng chữ ký nhưng appId không phải của Mini App này — bỏ qua.');
      throw new BadRequestException('appId không khớp.');
    }
    const appTransId = this.appTransIdOf(d.extradata);
    if (!appTransId) {
      this.logger.error('Callback Checkout SDK đúng chữ ký nhưng extradata không chứa mã lần thử — cần đối soát tay.');
      await this.flagUnreadableCallback(d);
      return { returnCode: 1, returnMessage: 'success' };
    }
    const resultOk = Number(d.resultCode) === 1;
    if (!resultOk) {
      const before = await this.prisma.paymentAttempt.findUnique({ where: { appTransId } });
      if (before?.failedAt && before.gatewayOrderId === String(d.orderId)) return { returnCode: 1, returnMessage: 'success' };
    }
    await this.applyStatus(
      appTransId,
      {
        returnCode: resultOk ? 1 : -1,
        returnMessage: typeof d.message === 'string' ? d.message : undefined,
        extradata: typeof d.extradata === 'string' ? d.extradata : undefined,
        transId: realTransId(d.transId),
        method: typeof d.method === 'string' ? d.method : undefined,
        amount: typeof d.amount === 'number' ? d.amount : Number(d.amount),
      },
      'callback',
      String(d.orderId),
    );
    return { returnCode: 1, returnMessage: 'success' };
  }

  /**
   * Callback ký đúng, báo THÀNH CÔNG nhưng extradata không đọc được: không biết lần thử nào, chỉ còn mã đơn Zalo. Nếu mã đó đã được Mini App gắn (bind) vào một lần thử
   * chưa ghi tiền thì báo người đối soát; không gắn gì thì chỉ còn dòng log lỗi ở trên và cron huỷ đơn hết hạn.
   */
  private async flagUnreadableCallback(d: Record<string, unknown>): Promise<void> {
    if (Number(d.resultCode) !== 1 || d.orderId === undefined || d.orderId === null) return;
    try {
      const attempt = await this.prisma.paymentAttempt.findUnique({ where: { gatewayOrderId: String(d.orderId) } });
      if (!attempt || attempt.succeededAt) return;
      await this.zalopay.flagNeedsReview(
        attempt.orderId,
        `Zalo Checkout: callback thành công cho mã đơn Zalo gắn ở lệnh ${attempt.appTransId} nhưng dữ liệu kèm theo không đọc được — kiểm tra bên Zalo rồi xác nhận đơn bằng tay.`,
        'callback Checkout Zalo không đọc được',
      );
    } catch (err) {
      this.logger.warn(`Không đánh dấu callback Checkout Zalo không đọc được: ${safeErrorText(err)}`);
    }
  }

  /** Mini App vừa đóng SDK (thành công, thất bại hay thoát): hỏi Zalo kết quả thật rồi ghi nhận. */
  async syncFromClient(userId: string, orderCode: string, gatewayOrderId: string): Promise<{ status: ZaloCheckoutStatus; message?: string; held?: true }> {
    if (!this.configured) throw new ServiceUnavailableException('Thanh toán qua Zalo chưa được cấu hình.');
    const order = await this.prisma.order.findUnique({ where: { code: orderCode } });
    if (!order || order.userId !== userId) throw new NotFoundException('Không tìm thấy đơn hàng.');
    const known = await this.prisma.paymentAttempt.findUnique({ where: { gatewayOrderId } });
    // Mã gắn ở đơn khác chưa chứng minh gì (bind từ máy khách chưa được tin): không trả 404 ngay, để extradata do Zalo trả quyết định bên dưới.
    // Chỉ thành công của CHÍNH đơn này mới cắt ngắn: thất bại có thể bị thành công muộn của cùng lệnh đè lên, nên luôn hỏi lại Zalo.
    if (known && known.orderId === order.id && known.succeededAt) return { status: 'PAID' };
    let res: ZaloStatusResponse;
    try {
      res = await this.getStatus(gatewayOrderId);
    } catch (err) {
      this.logger.warn(`get-status Checkout SDK lỗi cho đơn ${order.code}: ${safeErrorText(err)}`);
      throw new BadGatewayException('Chưa kiểm tra được kết quả thanh toán, bạn xem lại đơn sau ít phút nhé.');
    }
    const appTransId = this.appTransIdOf(res.extradata);
    // Phản hồi không đọc được: chưa kết luận gì, callback/cron sẽ ghi sau.
    if (!appTransId) return { status: 'PENDING' };
    const attempt = await this.prisma.paymentAttempt.findUnique({ where: { appTransId } });
    if (!attempt || attempt.orderId !== order.id) throw new NotFoundException('Không tìm thấy giao dịch.');
    const status = await this.applyStatus(appTransId, res, 'query', gatewayOrderId);
    // `held`: Mini App không được coi đây là "chưa chọn cách thanh toán".
    if (status === 'PENDING' && res.returnCode === 1) return { status, held: true };
    if (status !== 'FAILED') return { status };
    // Lý do đã lưu (kể cả "cách trả không thu tiền") ưu tiên hơn lời của Zalo, vì máy chủ mới là bên quyết định.
    const stored = await this.prisma.paymentAttempt.findUnique({ where: { appTransId }, select: { failMessage: true } });
    const message = stored?.failMessage ?? res.returnMessage;
    return { status, ...(message ? { message: message.slice(0, MAX_MESSAGE) } : {}) };
  }

  /**
   * Mini App vừa nhận mã đơn bên Zalo từ createOrder: ghi lên lần thử mở của đơn NGAY, để callback/đồng bộ thất lạc hay app bị tắt thì cron đối soát
   * và `settleOpenAttempts` vẫn tra được. Không đổi trạng thái tiền. Mã này CHƯA được tin: tới lúc ghi nhận tiền, `applyStatus` buộc extradata do
   * Zalo trả phải mang đúng mã lần thử, nên khách gắn mã giao dịch của người khác vào đơn mình cũng không lật PAID được.
   */
  async bindFromClient(userId: string, orderCode: string, gatewayOrderId: string): Promise<{ bound: boolean }> {
    if (!this.configured) throw new ServiceUnavailableException('Thanh toán qua Zalo chưa được cấu hình.');
    const order = await this.prisma.order.findUnique({ where: { code: orderCode } });
    if (!order || order.userId !== userId) throw new NotFoundException('Không tìm thấy đơn hàng.');
    const attempt = await this.prisma.paymentAttempt.findFirst({
      where: { orderId: order.id, provider: PROVIDER, gatewayOrderId: null, succeededAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!attempt) return { bound: false };
    return { bound: await this.bindGateway(attempt.id, gatewayOrderId) };
  }

  /** Cho cron đối soát: hỏi Zalo về một lần thử đã biết mã đơn Zalo và ghi nhận qua đúng đường của callback. */
  async reconcileAttempt(appTransId: string, gatewayOrderId: string): Promise<ZaloCheckoutStatus> {
    const res = await this.getStatus(gatewayOrderId);
    const status = await this.applyStatus(appTransId, res, 'query', gatewayOrderId);
    // Chỉ cron báo: lúc Mini App vừa đồng bộ thì callback còn đang tới. Mất callback mà không báo thì đơn tự huỷ với tiền treo.
    if (status === 'PENDING' && res.returnCode === 1 && this.appTransIdOf(res.extradata) === appTransId) await this.flagUnreadableSuccess(appTransId, res);
    return status;
  }

  private async flagUnreadableSuccess(appTransId: string, res: ZaloStatusResponse): Promise<void> {
    // Chỉ khi settlePaid đã tới đường có cờ riêng (BANK hoặc tiền thu thật, đủ cách trả và số tiền) mới khỏi báo lại.
    const readable = !!res.method && Number.isInteger(res.amount);
    const verdict = this.moneyVerdict(res.method);
    if (readable && (verdict === 'REVIEW' || verdict === 'YES')) return;
    const attempt = await this.prisma.paymentAttempt.findUnique({ where: { appTransId } });
    // Lệnh còn mới thì callback ký có thể đang tới: chờ cron lượt sau.
    if (!attempt || Date.now() - attempt.createdAt.getTime() < FLAG_AFTER_MS) return;
    await this.zalopay
      .flagNeedsReview(attempt.orderId, `Zalo báo lệnh ${appTransId} thành công nhưng thiếu/lạ cách trả hoặc số tiền: đối soát tay.`, 'kết quả Checkout Zalo không đọc đủ')
      .catch((err) => this.logger.warn(`Không đánh dấu cần xem cho lần thử ${appTransId}: ${safeErrorText(err)}`));
  }

  /** Cách trả có thu tiền thật không. BANK chưa được xác nhận là "thành công = tiền đã về" nên chỉ đưa người đối soát xem, từ cả callback lẫn get-status. */
  private moneyVerdict(method: string | undefined): MoneyVerdict {
    const m = (method ?? '').trim().toUpperCase();
    const sandbox = m.endsWith(SANDBOX_SUFFIX);
    const base = sandbox ? m.slice(0, -SANDBOX_SUFFIX.length) : m;
    if (sandbox && this.production) return 'NO';
    if (MONEY_METHODS.has(base)) return 'YES';
    return base === 'BANK' ? 'REVIEW' : 'NO';
  }

  private knownNonMoney(method: string): boolean {
    const m = method.trim().toUpperCase();
    return m === 'COD' || m === `COD${SANDBOX_SUFFIX}` || (this.production && m.endsWith(SANDBOX_SUFFIX));
  }

  /**
   * Chứng minh được đây là GIAO DỊCH khác của cùng phiên ký chỉ khi cả hai bên đều có transId do Zalo cấp và chúng khác nhau. Mã đơn Zalo không đủ:
   * đường /sync mang mã do máy khách gửi (Zalo có thể chuẩn hoá nhiều dạng về một giao dịch), nên callback ký mang mã chuẩn tới sau cũng bị thấy "khác".
   * Không so được (thiếu transId một bên) thì chỉ đánh dấu cần xem, không bao giờ tự hoàn.
   */
  private distinctPayment(attempt: Pick<PaymentAttemptRow, 'gatewayTransId'>, transId: string | undefined): boolean {
    return !!attempt.gatewayTransId && !!transId && attempt.gatewayTransId !== transId;
  }

  /** Một đơn Zalo chỉ trả được một lần: chỉ là lần trả khác khi có mã đơn Zalo mới và khác mã đã gắn. */
  private samePayment(attempt: Pick<PaymentAttemptRow, 'gatewayOrderId'>, gatewayOrderId?: string): boolean {
    return !gatewayOrderId || !attempt.gatewayOrderId || attempt.gatewayOrderId === gatewayOrderId;
  }

  /**
   * returnCode: 1 trả tiền, -1 thất bại, 2 đã hoàn (coi như không còn hiệu lực), 0 đang xử lý.
   * THÀNH CÔNG luôn tới `applyGatewayPayment` (nó lo idempotent, số tiền, đơn đã huỷ, trả hai lần), không bao giờ bị lần ghi thất bại trước đó chặn.
   */
  private async applyStatus(appTransId: string, res: ZaloStatusResponse, source: 'callback' | 'query', gatewayOrderId?: string): Promise<ZaloCheckoutStatus> {
    const attempt = await this.prisma.paymentAttempt.findUnique({ where: { appTransId } });
    if (!attempt) {
      this.logger.error(`Checkout SDK ${source}: không có lần thử ${appTransId} — cần đối soát tay.`);
      return 'PENDING';
    }
    // Kết quả của Zalo phải thuộc đúng lần thử này (extradata do máy chủ ký lúc createOrder): chặn gắn mã giao dịch của người khác vào đơn mình.
    if (this.appTransIdOf(res.extradata) !== appTransId) {
      this.logger.error(`Checkout SDK ${source}: extradata của giao dịch Zalo không thuộc lần thử ${appTransId} — bỏ qua.`);
      return 'PENDING';
    }
    if (gatewayOrderId) {
      await this.releaseSquatter(attempt.id, gatewayOrderId);
      await this.bindGateway(attempt.id, gatewayOrderId);
    }
    if (source === 'callback' && gatewayOrderId && res.method) await this.storeMethod(attempt, res.method, gatewayOrderId);
    if (res.returnCode === 1) return this.settlePaid(attempt, res, source, gatewayOrderId);
    if (res.returnCode === -1 || res.returnCode === 2) {
      await this.recordFailure(appTransId, res.returnMessage);
      const after = await this.prisma.paymentAttempt.findUnique({ where: { appTransId } });
      return after?.succeededAt ? 'PAID' : 'FAILED';
    }
    return 'PENDING';
  }

  private async settlePaid(attempt: PaymentAttemptRow, res: ZaloStatusResponse, source: 'callback' | 'query', gatewayOrderId?: string): Promise<ZaloCheckoutStatus> {
    // Không mượn cách trả đã lưu: nó có thể đến từ một lần thất bại, còn lần thành công đã đổi sang cách không thu tiền.
    const method = res.method;
    if (source === 'query' && (!method || !Number.isInteger(res.amount))) return 'PENDING';
    const verdict = this.moneyVerdict(method);
    // get-status có thể đặt tên cách trả khác callback: chỉ từ chối cách chắc chắn không thu tiền, còn lại chờ callback.
    if (verdict === 'NO' && source === 'query' && !this.knownNonMoney(method!)) return 'PENDING';
    if (verdict === 'NO') return this.rejectMethod(attempt, method, source);
    if (verdict === 'REVIEW') return this.holdForReview(attempt, method!, gatewayOrderId, source);
    if (attempt.succeededAt) {
      if (!this.samePayment(attempt, gatewayOrderId)) await this.secondPayment(attempt, res.amount, gatewayOrderId, source, this.distinctPayment(attempt, res.transId));
      return 'PAID';
    }
    await this.zalopay.applyGatewayPayment(attempt.appTransId, res.amount, source);
    const after = await this.prisma.paymentAttempt.findUnique({ where: { appTransId: attempt.appTransId } });
    if (!after?.succeededAt) {
      // Không lật được lần thử này: đơn đã nhận tiền bằng lần thử khác (phần dư đã vào hàng hoàn), hoặc lệch tiền/đơn đã huỷ (đã được đánh dấu).
      const order = await this.prisma.order.findUnique({ where: { id: attempt.orderId }, select: { paymentStatus: true } });
      return order?.paymentStatus === 'PAID' ? 'PAID' : 'PENDING';
    }
    // Lần thử vừa được ghi thành công: khoá mã đơn Zalo đã trả (người ghi đầu thắng) để lần trả thứ hai cùng phiên ký nhận ra được.
    try {
      const locked = await this.prisma.paymentAttempt.updateMany({
        where: { id: attempt.id, succeededAt: { not: null }, gatewayTransId: null },
        // transId chỉ lưu từ callback ký: định dạng transId của get-status chưa được kiểm trùng với callback, mà lần trả thứ hai được hoàn dựa vào so hai transId.
        data: { ...(gatewayOrderId ? { gatewayOrderId } : {}), ...(res.transId && source === 'callback' ? { gatewayTransId: res.transId } : {}), gatewayMethod: method ?? null },
      });
      if (locked.count === 0) {
        const winner = await this.prisma.paymentAttempt.findUnique({ where: { id: attempt.id } });
        if (winner && !this.samePayment(winner, gatewayOrderId)) await this.secondPayment(winner, res.amount, gatewayOrderId, source, this.distinctPayment(winner, res.transId));
      }
    } catch (err) {
      // Mã đơn đã trả đang bị lần thử khác giữ: bỏ mã cũ đang gắn, kẻo callback gửi lại của chính lần trả này bị coi là lần thứ hai.
      this.logger.warn(`Không khoá được mã đơn Zalo đã trả của lần thử ${attempt.appTransId}: ${safeErrorText(err)}`);
      await this.prisma.paymentAttempt.updateMany({ where: { id: attempt.id }, data: { gatewayOrderId: null } });
      await this.zalopay
        .flagNeedsReview(
          attempt.orderId,
          `Zalo Checkout: lệnh ${attempt.appTransId} đã nhận tiền nhưng mã đơn Zalo ${gatewayOrderId ?? '?'} đang gắn ở lần thử khác — đối soát với Zalo xem khách có trả hai lần không.`,
          'trùng mã đơn Zalo ở Checkout Zalo',
        )
        .catch((e) => this.logger.warn(`Không đánh dấu cần xem cho lần thử ${attempt.appTransId}: ${safeErrorText(e)}`));
    }
    return 'PAID';
  }

  /** Không đổi PAID và không ghi thất bại (khách có thể đã chuyển tiền thật, đừng mời trả lại): báo người đối soát. */
  private async holdForReview(attempt: PaymentAttemptRow, method: string, gatewayOrderId: string | undefined, source: 'callback' | 'query'): Promise<ZaloCheckoutStatus> {
    this.logger.warn(`Checkout SDK ${source}: lần thử ${attempt.appTransId} trả bằng ${method.slice(0, 40)}, chờ đối soát tay.`);
    if (gatewayOrderId) await this.storeMethod(attempt, method, gatewayOrderId);
    await this.zalopay
      .flagNeedsReview(
        attempt.orderId,
        `Zalo Checkout báo lệnh ${attempt.appTransId} thành công bằng chuyển khoản ngân hàng — chưa tự ghi nhận thanh toán. Kiểm tra sao kê rồi xác nhận đơn bằng tay.`,
        'chuyển khoản qua Checkout Zalo',
      )
      .catch((err) => this.logger.warn(`Không đánh dấu cần xem cho lần thử ${attempt.appTransId}: ${safeErrorText(err)}`));
    return 'PENDING';
  }

  private async storeMethod(attempt: PaymentAttemptRow, method: string, gatewayOrderId: string): Promise<void> {
    try {
      await this.prisma.paymentAttempt.updateMany({ where: { id: attempt.id, gatewayMethod: null, gatewayOrderId }, data: { gatewayMethod: method.slice(0, 40) } });
    } catch (err) {
      this.logger.warn(`Không ghi được cách trả của lần thử ${attempt.appTransId}: ${safeErrorText(err)}`);
    }
  }

  /** COD, *_SANDBOX ở production hoặc cách lạ báo "thành công": KHÔNG đánh PAID. Ghi cách trả, báo người đối soát, ghi thất bại cho lần thử. */
  private async rejectMethod(attempt: PaymentAttemptRow, method: string | undefined, source: 'callback' | 'query'): Promise<ZaloCheckoutStatus> {
    const shown = (method ?? 'không rõ').slice(0, 40);
    this.logger.error(`Checkout SDK ${source}: lần thử ${attempt.appTransId} báo thành công bằng cách trả "${shown}" không thu tiền thật — KHÔNG đánh PAID.`);
    try {
      await this.prisma.paymentAttempt.updateMany({ where: { id: attempt.id, gatewayMethod: null }, data: { gatewayMethod: method ? method.slice(0, 40) : null } });
    } catch (err) {
      this.logger.warn(`Không ghi được cách trả của lần thử ${attempt.appTransId}: ${safeErrorText(err)}`);
    }
    await this.zalopay
      .flagNeedsReview(
        attempt.orderId,
        `Zalo Checkout báo lệnh ${attempt.appTransId} thành công bằng cách trả "${shown}" (không thu tiền ngay) — chưa ghi nhận thanh toán. Nếu khách đã trả thật, đối soát với Zalo rồi xử lý tay.`,
        'cách trả không thu tiền ở Checkout Zalo',
      )
      .catch((err) => this.logger.warn(`Không đánh dấu cần xem cho lần thử ${attempt.appTransId}: ${safeErrorText(err)}`));
    await this.recordFailure(attempt.appTransId, METHOD_NOT_COLLECTED_MESSAGE);
    return 'FAILED';
  }

  /**
   * Lần trả thứ hai dưới cùng một phiên ký (gọi createOrder lại): không phải "gửi lại" mà là khách trả dư, vào hàng hoàn tiền.
   * CHỈ callback có chữ ký (mã đơn Zalo do Zalo ký) mới được tạo khoản hoàn. Đường `query` mang mã đơn do máy khách gửi: Zalo có thể chuẩn hoá
   * nhiều dạng mã về cùng một giao dịch, nên mỗi dạng sẽ đẻ một khoản hoàn mới (refKey khác) và khách chọn hoàn về Ví thì lấy tiền không giới hạn.
   */
  private async secondPayment(attempt: PaymentAttemptRow, amount: unknown, ref: string | undefined, source: 'callback' | 'query', distinct: boolean): Promise<void> {
    const refKey = `${attempt.appTransId}:${ref ?? 'unknown'}`;
    if (source === 'callback' && distinct && typeof amount === 'number' && Number.isInteger(amount) && amount === attempt.amount) {
      await this.zalopay.recordOverpayment(attempt.orderId, amount, refKey);
      return;
    }
    await this.zalopay.flagNeedsReview(
      attempt.orderId,
      `Zalo Checkout báo thêm một giao dịch (${String(ref ?? '?').replace(/[^\w:-]/g, '').slice(0, 32)}) cho lệnh ${attempt.appTransId} đã nhận tiền, chưa chứng minh được là giao dịch khác hay số tiền ${JSON.stringify(amount)} lệch ${attempt.amount} — có thể khách trả hai lần. Đối soát với Zalo rồi xử lý tay, kiểm hàng hoàn tiền đã có chưa trước khi hoàn.`,
      'giao dịch thứ hai ở Checkout Zalo',
    );
  }

  /**
   * Mã đơn Zalo chỉ gắn được ở một lần thử (unique). Mã do máy khách gắn (bind) chưa được tin, còn ở đây extradata do máy chủ ký đã chứng minh mã thuộc lần thử này:
   * lần thử khác chưa ghi tiền đang giữ mã đó là gắn sai (hoặc cố chiếm mã của người khác), nhả ra để lần thử thật gắn được. Lần thử đã ghi tiền thì không đụng.
   */
  private async releaseSquatter(attemptId: string, gatewayOrderId: string): Promise<void> {
    try {
      const holder = await this.prisma.paymentAttempt.findUnique({ where: { gatewayOrderId } });
      if (!holder || holder.id === attemptId || holder.succeededAt) return;
      const r = await this.prisma.paymentAttempt.updateMany({ where: { id: holder.id, gatewayOrderId, succeededAt: null }, data: { gatewayOrderId: null } });
      if (r.count > 0) this.logger.warn(`Mã đơn Zalo ${gatewayOrderId} đang gắn nhầm ở lần thử ${holder.appTransId}, đã nhả cho lần thử ${attemptId} (extradata ký chứng minh).`);
    } catch (err) {
      this.logger.warn(`Không nhả được mã đơn Zalo gắn nhầm: ${safeErrorText(err)}`);
    }
  }

  private async bindGateway(attemptId: string, gatewayOrderId: string): Promise<boolean> {
    try {
      const r = await this.prisma.paymentAttempt.updateMany({
        where: { id: attemptId, gatewayOrderId: null, succeededAt: null },
        data: { gatewayOrderId },
      });
      return r.count > 0;
    } catch (err) {
      this.logger.warn(`Không ghi được mã đơn Zalo cho lần thử ${attemptId}: ${safeErrorText(err)}`);
      return false;
    }
  }

  /** Ghi thất bại một lần; lần thử đã thành công thì không bao giờ bị hạ xuống thất bại. Không đặt resolvedAt: thành công muộn vẫn phải tra được. */
  private async recordFailure(appTransId: string, message?: string): Promise<void> {
    await this.prisma.paymentAttempt.updateMany({
      where: { appTransId, succeededAt: null, failedAt: null },
      data: { failedAt: new Date(), failMessage: message ? message.slice(0, MAX_MESSAGE) : null },
    });
  }

  private appTransIdOf(extradata: unknown): string | null {
    if (typeof extradata !== 'string' || !extradata) return null;
    let raw = extradata;
    try {
      raw = decodeURIComponent(extradata);
    } catch {
      // extradata chưa mã hoá: dùng nguyên chuỗi.
    }
    try {
      const t = (JSON.parse(raw) as { t?: unknown }).t;
      return typeof t === 'string' && t ? t : null;
    } catch {
      return null;
    }
  }

  /**
   * GET get-status của Zalo; mac = HMAC-SHA256(PrivateKey, "appId=..&orderId=..&privateKey=..").
   * Chịu được cả hai dạng phản hồi: phẳng, hoặc bọc `{ error, msg, data: {...} }` (khi bọc thì lấy `data`, và `error` khác 0 là lỗi truy vấn, không phải "chưa có kết quả").
   */
  async getStatus(orderId: string): Promise<ZaloStatusResponse> {
    const mac = this.hmac(`appId=${this.appId}&orderId=${orderId}&privateKey=${this.privateKey}`);
    const { data } = await axios.get<unknown>(GET_STATUS_URL, { params: { appId: this.appId, orderId, mac }, timeout: 12000 });
    const body = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
    if (typeof body.error === 'number' && body.error !== 0) throw new Error(`get-status trả lỗi ${body.error}: ${String(body.msg ?? '').slice(0, 100)}`);
    const inner = body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? (body.data as Record<string, unknown>) : {};
    // Có lớp `data` thì chỉ đọc trong đó: `returnCode` ở vỏ ngoài có thể chỉ nghĩa là "truy vấn được".
    const out = { ...(body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? inner : body) } as ZaloStatusResponse;
    if (typeof out.amount === 'string' && /^\d+$/.test(out.amount)) out.amount = Number(out.amount);
    out.transId = realTransId(out.transId);
    if (typeof out.method !== 'string' || !out.method) out.method = undefined;
    return out;
  }
}
