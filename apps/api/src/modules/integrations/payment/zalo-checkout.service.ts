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
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { safeErrorText } from '../../../common/prisma-log-safe';
import type { Env } from '../../../config/env.validation';
import { ZalopayService } from './zalopay.service';

const GET_STATUS_URL = 'https://payment-mini.zalo.me/api/transaction/get-status';
const PROVIDER = 'ZALO_CHECKOUT';
const MAX_MESSAGE = 200;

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

  constructor(
    private readonly prisma: PrismaService,
    private readonly zalopay: ZalopayService,
    config: ConfigService<Env, true>,
  ) {
    this.privateKey = config.get('ZALO_CHECKOUT_PRIVATE_KEY', { infer: true });
    this.appId = config.get('ZALO_MINIAPP_ID', { infer: true });
  }

  get configured(): boolean {
    return Boolean(this.privateKey && this.appId);
  }

  private hmac(data: string): string {
    return createHmac('sha256', this.privateKey).update(data).digest('hex');
  }

  private safeEqual(a: string, b: string): boolean {
    const ab = Buffer.from(a, 'utf8');
    const bb = Buffer.from(b, 'utf8');
    return ab.length === bb.length && timingSafeEqual(ab, bb);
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
      where: { orderId, provider: PROVIDER, resolvedAt: null, gatewayOrderId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });
    let processing = false;
    for (const a of open) {
      try {
        const res = await this.getStatus(a.gatewayOrderId!);
        const status = await this.applyStatus(a.appTransId, res, 'query');
        if (status === 'PENDING') processing = true;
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
   * Callback của Zalo. Sai chữ ký → 401 (không ghi gì). Đúng chữ ký: ghi nhận rồi trả `returnCode` 1 (đã nhận), 2 (callback trùng, lần này đã ghi từ trước).
   * Trả mã khác 1/2 thì Zalo không gọi lại, nên chỉ dùng khi thật sự không nhận.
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
    const appTransId = this.appTransIdOf(d.extradata);
    if (!appTransId) {
      this.logger.error('Callback Checkout SDK đúng chữ ký nhưng extradata không chứa mã lần thử — cần đối soát tay.');
      return { returnCode: 1, returnMessage: 'success' };
    }
    const before = await this.prisma.paymentAttempt.findUnique({ where: { appTransId } });
    if (before && (before.succeededAt || before.failedAt) && before.gatewayOrderId === String(d.orderId)) {
      return { returnCode: 2, returnMessage: 'duplicate' };
    }
    await this.applyStatus(
      appTransId,
      {
        returnCode: Number(d.resultCode) === 1 ? 1 : -1,
        returnMessage: typeof d.message === 'string' ? d.message : undefined,
        transId: d.transId === undefined ? undefined : String(d.transId),
        method: typeof d.method === 'string' ? d.method : undefined,
        amount: typeof d.amount === 'number' ? d.amount : Number(d.amount),
      },
      'callback',
      String(d.orderId),
    );
    return { returnCode: 1, returnMessage: 'success' };
  }

  /** Mini App vừa đóng SDK (thành công, thất bại hay thoát): hỏi Zalo kết quả thật rồi ghi nhận. */
  async syncFromClient(userId: string, orderCode: string, gatewayOrderId: string): Promise<{ status: ZaloCheckoutStatus; message?: string }> {
    if (!this.configured) throw new ServiceUnavailableException('Thanh toán qua Zalo chưa được cấu hình.');
    const order = await this.prisma.order.findUnique({ where: { code: orderCode } });
    if (!order || order.userId !== userId) throw new NotFoundException('Không tìm thấy đơn hàng.');
    const known = await this.prisma.paymentAttempt.findUnique({ where: { gatewayOrderId } });
    if (known) {
      if (known.orderId !== order.id) throw new NotFoundException('Không tìm thấy giao dịch.');
      if (known.succeededAt) return { status: 'PAID' };
      if (known.failedAt) return { status: 'FAILED', message: known.failMessage ?? undefined };
    }
    let res: ZaloStatusResponse;
    try {
      res = await this.getStatus(gatewayOrderId);
    } catch (err) {
      this.logger.warn(`get-status Checkout SDK lỗi cho đơn ${order.code}: ${safeErrorText(err)}`);
      throw new BadGatewayException('Chưa kiểm tra được kết quả thanh toán, bạn xem lại đơn sau ít phút nhé.');
    }
    const appTransId = this.appTransIdOf(res.extradata);
    if (!appTransId) throw new NotFoundException('Không tìm thấy giao dịch.');
    const attempt = await this.prisma.paymentAttempt.findUnique({ where: { appTransId } });
    if (!attempt || attempt.orderId !== order.id) throw new NotFoundException('Không tìm thấy giao dịch.');
    const status = await this.applyStatus(appTransId, res, 'query', gatewayOrderId);
    return { status, ...(status === 'FAILED' && res.returnMessage ? { message: res.returnMessage.slice(0, MAX_MESSAGE) } : {}) };
  }

  /** returnCode: 1 trả tiền, -1 thất bại, 2 đã hoàn (coi như không còn hiệu lực), 0 đang xử lý. */
  private async applyStatus(appTransId: string, res: ZaloStatusResponse, source: 'callback' | 'query', gatewayOrderId?: string): Promise<ZaloCheckoutStatus> {
    const attempt = await this.prisma.paymentAttempt.findUnique({ where: { appTransId } });
    if (attempt && gatewayOrderId) await this.bindGateway(attempt.id, gatewayOrderId, res);
    if (res.returnCode === 1) {
      await this.zalopay.applyGatewayPayment(appTransId, res.amount, source);
      const after = await this.prisma.paymentAttempt.findUnique({ where: { appTransId } });
      return after?.succeededAt ? 'PAID' : 'PENDING';
    }
    if (res.returnCode === -1 || res.returnCode === 2) {
      await this.recordFailure(appTransId, res.returnMessage);
      const after = await this.prisma.paymentAttempt.findUnique({ where: { appTransId } });
      return after?.succeededAt ? 'PAID' : 'FAILED';
    }
    return 'PENDING';
  }

  private async bindGateway(attemptId: string, gatewayOrderId: string, res: ZaloStatusResponse): Promise<void> {
    try {
      await this.prisma.paymentAttempt.updateMany({
        where: { id: attemptId, gatewayOrderId: null },
        data: { gatewayOrderId, gatewayTransId: res.transId ?? null, gatewayMethod: res.method ?? null },
      });
    } catch (err) {
      this.logger.warn(`Không ghi được mã đơn Zalo cho lần thử ${attemptId}: ${safeErrorText(err)}`);
    }
  }

  /** Ghi thất bại một lần; lần thử đã thành công thì không bao giờ bị hạ xuống thất bại. */
  private async recordFailure(appTransId: string, message?: string): Promise<void> {
    const now = new Date();
    await this.prisma.paymentAttempt.updateMany({
      where: { appTransId, succeededAt: null, failedAt: null },
      data: { failedAt: now, resolvedAt: now, failMessage: message ? message.slice(0, MAX_MESSAGE) : null },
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

  /** GET get-status của Zalo; mac = HMAC-SHA256(PrivateKey, "appId=..&orderId=..&privateKey=.."). */
  async getStatus(orderId: string): Promise<ZaloStatusResponse> {
    const mac = this.hmac(`appId=${this.appId}&orderId=${orderId}&privateKey=${this.privateKey}`);
    const { data } = await axios.get<ZaloStatusResponse>(GET_STATUS_URL, { params: { appId: this.appId, orderId, mac }, timeout: 12000 });
    return data ?? {};
  }
}
