import { randomUUID } from 'node:crypto';
import { Controller, ForbiddenException, Get, Header, HttpException, HttpStatus, Injectable, Logger, Post, ServiceUnavailableException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Throttle } from '@nestjs/throttler';
import { runExclusive } from '../../../common/cron-leader/run-exclusive';
import { markCronSkipped, TrackCron } from '../../../common/cron-run/track-cron';
import { CRON_TZ } from '../../../common/cron-tz';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { PrismaService } from '../../../prisma/prisma.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { MSS_STAFF_SIGNIN_KEY } from './mss-flag-keys';
import { MSS_MAX_ATTEMPTS, nextRetryAt } from './mss-order-event-types';
import { MssClient, MssRequestError } from './mss.client';

export const MSS_STAFF_SIGNIN_PATH = '/staff-signin';
const LOCK_KEY = 'cron:mss.staff_signin_revoke';
/** Phiên MSS dài 12 giờ: nhịp lùi tới 2 giờ của tin khách là quá thưa cho việc thu hồi quyền. */
const MAX_REVOKE_DELAY_MS = 5 * 60_000;
const DEFAULT_NAME = 'Quản trị viên';
const NAME_MAX = 200;
const NOT_ADMIN = 'Chỉ quản trị viên mở được MSS.';
const UNAVAILABLE = 'Chưa mở được MSS. Thử lại sau, hoặc đăng nhập MSS bằng mật khẩu.';

/** Tên lấy từ Zalo không có trần, còn MSS từ chối tên quá 200 ký tự (422). Không để lại nửa ký tự ở chỗ cắt. */
function signinName(fullName: string | null): string {
  return fullName?.trim().slice(0, NAME_MAX).replace(/[\uD800-\uDBFF]$/, '') || DEFAULT_NAME;
}

/**
 * "Mở MSS" (hợp đồng một tài khoản v1.1): quản trị viên Tubu vào MSS bằng vé dùng một lần, không gõ mật khẩu.
 *
 * Mỗi người từng được cấp vé có một dòng. Thu hồi đi theo trạng thái (còn dòng mà không còn là ADMIN hoạt động) chứ không theo từng nơi đổi quyền: hạ vai
 * trò, thu hồi quyền theo SĐT, duyệt đại lý, khoá, gộp hay xoá tài khoản đều được phủ, trong khoảng một phút.
 */
@Injectable()
export class MssStaffSigninService {
  private readonly logger = new Logger(MssStaffSigninService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly client: MssClient,
  ) {}

  async enabled(): Promise<boolean> {
    return this.client.isConfigured() && (await this.config.get<unknown>(MSS_STAFF_SIGNIN_KEY, false)) === true;
  }

  async issue(userId: string, now = new Date()): Promise<{ url: string }> {
    if (!(await this.enabled())) throw new ForbiddenException('Chưa bật mở MSS từ trang quản trị.');
    const actor = await this.activeAdmin(userId);
    if (!actor) throw new ForbiddenException(NOT_ADMIN);
    // Ghi trước khi gọi: MSS có thể đã tạo tài khoản dù câu trả lời bị mất, và khi đó vẫn phải thu hồi được.
    await this.track(userId, now);
    // Ghi lại sau khi gọi, kể cả khi lỗi: trong lúc chờ, một lượt thu hồi có thể đã đóng dòng này trước khi MSS nhận lời gọi và mở lại tài khoản. Không mở
    // lại dòng thì lần gỡ quyền sau không gọi DELETE. Thu hồi thừa một lần thì vô hại.
    const after = () => new Date(Math.max(Date.now(), now.getTime() + 1));
    let url: unknown;
    try {
      const res = await this.client.request<{ url?: unknown }>('POST', MSS_STAFF_SIGNIN_PATH, {
        body: { actor: { id: userId, displayName: signinName(actor.fullName), role: 'ADMIN' } },
        op: 'POST staff-signin',
        // MSS bắt buộc có khoá và từ chối khoá đã dùng: mỗi lần bấm là một vé mới.
        idempotencyKey: randomUUID(),
        bound: true,
        // MSS chưa mở cổng này thì không được ngắt cầu dao của tin đơn gửi khách.
        noCircuit: true,
      });
      url = res.data?.url;
    } catch (err) {
      if (!(err instanceof MssRequestError)) throw err;
      await this.track(userId, after());
      if (err.kind === 'rate_limited') {
        throw new HttpException({ statusCode: HttpStatus.TOO_MANY_REQUESTS, code: 'MSS_SIGNIN_TOO_FAST', message: 'Bạn mở MSS nhiều lần quá, đợi một phút rồi thử lại.' }, HttpStatus.TOO_MANY_REQUESTS);
      }
      if (err.details.code === 'account_locked') throw new ForbiddenException('Tài khoản của bạn đang bị khoá trong MSS. Nhờ người quản lý MSS mở khoá.');
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
    await this.track(userId, after());
    if (!(await this.activeAdmin(userId))) throw new ForbiddenException(NOT_ADMIN);
    // Trình duyệt của quản trị viên mở thẳng đường dẫn này, nên chỉ nhận đúng gốc MSS đã cấu hình.
    if (!this.client.ownsUrl(url)) {
      this.logger.error('MSS trả đường dẫn không thuộc MSS_BASE_URL, không mở.');
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
    this.logger.log(`Cấp lượt mở MSS cho quản trị viên ${userId}.`);
    return { url };
  }

  @Cron('15 * * * * *', { name: 'mss.staff-signin-revoke', timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 3 })
  async handleCron(): Promise<void> {
    try {
      if (!this.client.isConfigured()) return markCronSkipped('NOT_CONFIGURED');
      const run = await runExclusive(this.prisma, LOCK_KEY, () => this.revokeDue(new Date()));
      if (!run.acquired) return markCronSkipped('LOCKED');
      if (run.value.revoked + run.value.failed === 0) markCronSkipped('NOTHING_TO_DO');
    } catch (err) {
      this.logger.error(`Cron thu hồi quyền mở MSS lỗi: ${safeErrorText(err)}`);
    }
  }

  /** Không xét cờ: tắt tính năng không được để lại quyền của người đã bị gỡ. Không có hạn bỏ cuộc. */
  async revokeDue(now: Date): Promise<{ revoked: number; failed: number }> {
    // Một dòng cho mỗi quản trị viên từng mở MSS, nên không cần chia trang.
    const open = await this.prisma.mssStaffSignin.findMany({ where: { revokedAt: null } });
    const stats = { revoked: 0, failed: 0 };
    if (open.length === 0) return stats;
    const admins = await this.prisma.user.findMany({
      where: { id: { in: open.map((r) => r.userId) }, role: 'ADMIN', isBlocked: false, mergedIntoId: null },
      select: { id: true },
    });
    const keep = new Set(admins.map((a) => a.id));
    for (const row of open) {
      if (keep.has(row.userId) || (row.nextAttemptAt && row.nextAttemptAt > now)) continue;
      // Các dòng trước có thể đã chờ MSS vài giây: người vừa được cấp lại quyền thì không thu hồi.
      if (await this.activeAdmin(row.userId)) continue;
      // Vé cấp sau lúc đọc thì mốc đã đổi: không được đánh dấu dòng đó là đã thu hồi.
      const same = { userId: row.userId, lastIssuedAt: row.lastIssuedAt, revokedAt: null };
      try {
        const res = await this.client.request('DELETE', `${MSS_STAFF_SIGNIN_PATH}/${encodeURIComponent(row.userId)}`, { op: 'DELETE staff-signin', bound: true, noCircuit: true });
        // Hợp đồng: chỉ 200 là đã khoá tài khoản và xoá phiên; 202 hay 204 chưa nói gì về phiên đang mở.
        if (res.status !== 200) throw new MssRequestError('invalid_response', 'MSS chưa xác nhận đã thu hồi', { status: res.status });
        await this.prisma.mssStaffSignin.updateMany({ where: same, data: { revokedAt: now, nextAttemptAt: null, lastError: null } });
        this.logger.warn(`Đã thu hồi quyền mở MSS của ${row.userId}.`);
        stats.revoked++;
      } catch (err) {
        stats.failed++;
        if (!(err instanceof MssRequestError)) {
          // Một dòng hỏng không được chặn việc thu hồi của những người còn lại.
          this.logger.error(`Thu hồi quyền mở MSS của ${row.userId} lỗi: ${safeErrorText(err)}`);
          continue;
        }
        const attempts = row.revokeAttempts + 1;
        const reason = err.details.code ?? err.kind;
        this.logger.error(`Thu hồi quyền mở MSS của ${row.userId} lỗi (${reason}), lần ${attempts}, sẽ thử lại.`);
        // Retry-After quá lớn cho ra ngày hỏng và Prisma từ chối ghi.
        const wait = Math.min(err.details.retryAfterSec ?? 0, MAX_REVOKE_DELAY_MS / 1000);
        const retryAt = nextRetryAt(Math.min(attempts, MSS_MAX_ATTEMPTS - 1), now.getTime(), wait)!;
        await this.prisma.mssStaffSignin.updateMany({
          where: same,
          data: { revokeAttempts: attempts, lastError: reason, nextAttemptAt: new Date(Math.min(retryAt.getTime(), now.getTime() + MAX_REVOKE_DELAY_MS)) },
        });
      }
    }
    return stats;
  }

  private async activeAdmin(userId: string): Promise<{ fullName: string | null } | null> {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { fullName: true, role: true, isBlocked: true, mergedIntoId: true } });
    return u && u.role === 'ADMIN' && !u.isBlocked && !u.mergedIntoId ? u : null;
  }

  private async track(userId: string, at: Date): Promise<void> {
    const fresh = { lastIssuedAt: at, revokedAt: null, revokeAttempts: 0, nextAttemptAt: null, lastError: null };
    await this.prisma.mssStaffSignin.upsert({ where: { userId }, create: { userId, ...fresh }, update: fresh });
  }
}

@Controller('admin/mss/staff-signin')
@Roles('ADMIN')
export class MssStaffSigninController {
  constructor(private readonly signin: MssStaffSigninService) {}

  /** Có hiện nút "Mở MSS" không. Không gọi MSS. */
  @Get()
  async status(): Promise<{ enabled: boolean }> {
    return { enabled: await this.signin.enabled() };
  }

  @Post()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Header('Cache-Control', 'no-store')
  open(@CurrentUser('sub') userId: string): Promise<{ url: string }> {
    return this.signin.issue(userId);
  }
}
