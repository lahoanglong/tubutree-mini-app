import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { ServerEventName } from '@tubutree/shared-types';
import { safeErrorText } from '../../common/prisma-log-safe';
import type { ThrottleRefusalCounter } from '../../common/throttle/throttle.config';
import { PrismaService } from '../../prisma/prisma.service';
import { AnalyticsEventsService } from './analytics-events.service';

const FLUSH_INTERVAL_MS = 60_000;

interface Pending {
  event: ServerEventName;
  kind: string;
  count: number;
}

/**
 * Đếm lượt bị trần tốc độ chặn trên các route gắn `@CountThrottleRefusals`. Chỉ giữ tên sự kiện, nhãn cố định và số lượt: không nhận request, IP, SĐT hay
 * mã máy. Mỗi phút ghi nhiều nhất một dòng cho mỗi nhãn, `props.count` là số lượt, nên bị bắn 429 liên tục cũng không thành tải ghi DB.
 * Đọc theo ngày: cộng `(props->>'count')::int`, không đếm số dòng. Tiến trình chết đột ngột thì mất tối đa một phút số đếm.
 */
@Injectable()
export class ThrottleRefusalCounterService implements ThrottleRefusalCounter, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ThrottleRefusalCounterService.name);
  private pending = new Map<string, Pending>();
  private timer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: AnalyticsEventsService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.flush(), FLUSH_INTERVAL_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.flushing;
    await this.flush();
  }

  count(event: ServerEventName, kind: string): void {
    this.add({ event, kind, count: 1 });
  }

  /** Không ném; dòng ghi lỗi được trả số đếm về bộ nhớ để lần sau ghi lại. */
  flush(): Promise<void> {
    this.flushing ??= this.writePending().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private add(p: Pending): void {
    const key = `${p.event}|${p.kind}`;
    this.pending.set(key, { ...p, count: (this.pending.get(key)?.count ?? 0) + p.count });
  }

  private async writePending(): Promise<void> {
    const snapshot = [...this.pending.values()];
    this.pending = new Map();
    for (const p of snapshot) {
      try {
        await this.events.record(this.prisma, { eventName: p.event, platform: 'system', props: { kind: p.kind, count: p.count } });
      } catch (err) {
        this.add(p);
        this.logger.warn(`Ghi số lượt bị trần tốc độ chặn lỗi, sẽ ghi lại: ${safeErrorText(err)}`);
      }
    }
  }
}
