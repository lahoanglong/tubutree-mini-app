import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { buildDatasourceUrl } from './db-session-options';
import { hideDeletedOrders } from './soft-delete';

/**
 * maxWait là hạn chờ lấy kết nối từ pool cho `$transaction`; mặc định của Prisma (2 giây) quá ngắn khi nhiều tab admin hay
 * cron cùng chiếm pool nên checkout dính P2028. timeout giữ mặc định 5 giây của Prisma; chỗ nào cần dài hơn tự truyền.
 */
export const PRISMA_TRANSACTION_OPTIONS = { maxWait: 5_000, timeout: 5_000 } as const;

/**
 * Riêng giao dịch đặt đơn: món hot cùng lúc nhiều khách xếp hàng chờ khoá dòng kho (mỗi giao dịch giữ một kết nối trong lúc chờ).
 * Hạn mặc định 5 giây cắt khách đứng sau ở P2028 dù hàng đợi vẫn chạy hết trong ~1,5 giây (W239). Chờ lâu hơn để biến lỗi thành "chậm một chút";
 * vẫn có trần để không giữ kết nối mãi: quá trần thì trả 503 "thử lại" (checkout.service.ts), đơn chưa tạo nên thử lại cùng Idempotency-Key là an toàn.
 */
export const ORDER_PLACE_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 15_000 } as const;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    const url = buildDatasourceUrl(process.env.DATABASE_URL, process.env.DB_SESSION_OPTIONS);
    super({
      transactionOptions: { ...PRISMA_TRANSACTION_OPTIONS },
      ...(url ? { datasources: { db: { url } } } : {}),
      // Chỉ để đo tải trên máy dev (scripts/loadtest): bật bằng PRISMA_QUERY_LOG=1, mặc định tắt nên PROD không đổi.
      ...(process.env.PRISMA_QUERY_LOG === '1' ? { log: [{ emit: 'event' as const, level: 'query' as const }] } : {}),
    });
    this.$use(hideDeletedOrders);
    if (process.env.PRISMA_QUERY_LOG === '1') {
      (this as unknown as { $on: (e: 'query', cb: (q: { query: string; duration: number }) => void) => void }).$on('query', (q) => {
        console.log(`prisma:query ${q.duration}ms ${q.query.replace(/\s+/g, ' ').slice(0, 160)}`);
      });
    }
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
