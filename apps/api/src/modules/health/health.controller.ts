import { Controller, Get, Headers, Logger, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { Public } from '../../common/decorators/public.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { QUEUE_PANCAKE_PUSH } from '../../jobs/queues';
import { withQueueTimeout } from '../../jobs/queue-timeout';
import { safeEqualStrings } from '../../common/safe-equal';
import { HealthDeepService, readHealthDeepToken, type HealthDeepReport } from './health-deep.service';

export const HEALTH_DEEP_TOKEN_HEADER = 'x-health-token';

type Status = 'up' | 'down';
/** IRedisClient của BullMQ chuyển tiếp mọi lệnh sang ioredis nhưng không khai báo kiểu cho PING. */
type RedisPing = { ping(): Promise<string> };

@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUE_PANCAKE_PUSH) private readonly queue: Queue,
    private readonly deepHealth: HealthDeepService,
  ) {}

  /**
   * 503 khi DB hoặc Redis không dùng được, để Docker healthcheck và monitor báo động.
   * Redis down thì đặt hàng/webhook vẫn chạy nhưng mọi job đồng bộ Pancake/Gomdon/ZNS chỉ chờ
   * cron reconcile — cần người xử lý, không được báo "ok".
   */
  @Public()
  @Get()
  async check() {
    const ts = new Date().toISOString();
    const [db, redis] = await Promise.all([this.checkDb(), this.checkRedis()]);
    if (db === 'up' && redis === 'up') return { status: 'ok', db, redis, ts };
    throw new ServiceUnavailableException({ status: 'error', db, redis, ts });
  }

  /**
   * Báo cáo sâu cho máy giám sát (migration, hai cầu hệ sinh thái, việc tách khoá). Không dành cho trình duyệt: bắt buộc header
   * `x-health-token` khớp `HEALTH_DEEP_TOKEN` (≥ 32 ký tự). Chưa đặt biến thì route coi như không tồn tại (404), không có đường mặc định mở.
   * 503 khi DB/Redis không dùng được hoặc migration hỏng; `degraded` vẫn 200 để healthcheck không khởi động lại một API còn bán hàng được.
   */
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Get('deep')
  async deep(@Headers(HEALTH_DEEP_TOKEN_HEADER) token?: string): Promise<HealthDeepReport> {
    const expected = readHealthDeepToken();
    if (!expected) throw new NotFoundException();
    if (typeof token !== 'string' || !safeEqualStrings(token, expected)) throw new UnauthorizedException({ error: 'unauthorized' });
    const report = await this.deepHealth.report();
    if (report.status === 'error') throw new ServiceUnavailableException(report);
    return report;
  }

  private async checkDb(): Promise<Status> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return 'up';
    } catch (err) {
      this.logger.error(`Health check: DB không truy vấn được — ${(err as Error).message}`);
      return 'down';
    }
  }

  private async checkRedis(): Promise<Status> {
    try {
      const ping = this.queue.client.then((c) => (c as unknown as RedisPing).ping());
      await withQueueTimeout(ping, 'health ping', undefined, { breaker: false });
      return 'up';
    } catch (err) {
      this.logger.error(`Health check: Redis không phản hồi — ${(err as Error).message}`);
      return 'down';
    }
  }
}
