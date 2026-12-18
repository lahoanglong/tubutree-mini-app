import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { safeErrorText } from '../../common/prisma-log-safe';
import { withQueueTimeout } from '../../jobs/queue-timeout';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';

/**
 * Cổng vào Giờ vàng: chặn lượt đặt TRƯỚC khi mở giao dịch DB.
 *
 * Vì sao cần: mọi lượt đặt cùng một món Giờ vàng tranh khoá cùng một dòng (`variations`, `flash_sale_items`) trong giao dịch đặt đơn
 * dài (chờ tới 10 giây xin kết nối, 15 giây chạy). Mỗi lượt đang chờ khoá giữ một kết nối trong pool 20 của PROD: trăm khách bấm
 * cùng lúc là cạn pool, và Trang chủ, trang sản phẩm, đăng nhập của MỌI khách đứng theo. Phần lớn lượt đó vốn sẽ thua vì hết suất.
 *
 * Cổng giữ hai thứ trên Redis cho mỗi suất (`flash_sale_items.id`), đổi bằng MỘT lệnh Lua nguyên tử:
 * - **Vé** (`…:t`): số suất còn lại, nạp từ DB (`quota − soldCount`) và tự hết hạn sau `TOKEN_TTL_MS`, nên huỷ đơn, admin sửa suất
 *   hay lệch đếm tự khớp lại với DB trong vài giây. Hết vé thì trả "hết suất" ngay, không chạm DB.
 * - **Lượt đang chạy** (`…:q`, sorted set theo hạn): mỗi lượt được vào giữ một chỗ có hạn `LEASE_MS`; đủ `cap` chỗ thì lượt mới
 *   nhận "đang đông, thử lại sau ít giây" (503 như thua tranh khoá). Tiến trình chết giữa chừng thì chỗ tự hết hạn, không kẹt.
 *
 * DB vẫn là nguồn đúng DUY NHẤT: giao dịch đặt đơn kiểm và trừ tồn, suất như cũ. Cổng chỉ bớt tải, không bao giờ cho bán vượt:
 * vé nhiều hơn thật thì DB vẫn chặn; vé ít hơn thật (lệch tạm) thì tự khớp khi vé hết hạn. Redis lỗi, chậm hay không có: cho đi
 * thẳng xuống DB như trước khi có cổng.
 */

export const FLASH_ADMISSION_ENABLED_KEY = 'flashsale.admission_enabled';
export const FLASH_ADMISSION_CAP_KEY = 'flashsale.admission_inflight_cap';
/** Số lượt đặt cùng lúc tối đa cho MỘT suất. 6 lượt × vài suất nóng vẫn chừa phần lớn pool 20 kết nối cho phần còn lại của app. */
export const DEFAULT_FLASH_ADMISSION_CAP = 6;
export const MAX_FLASH_ADMISSION_CAP = 200;
/** Vé sống 5 giây rồi nạp lại từ DB: đủ ngắn để suất trả lại (huỷ đơn) mở bán gần như ngay, đủ dài để DB chỉ bị đọc vài lần mỗi phút. */
export const TOKEN_TTL_MS = 5_000;
/** Dài hơn hạn chờ + hạn chạy của giao dịch đặt đơn (10 + 15 giây): lượt còn chạy không bị coi là đã xong. */
export const LEASE_MS = 30_000;
/**
 * Redis không trả trong chừng này thì cho qua: cổng không được làm chậm đặt hàng. Không đặt quá sát: lúc tải cao event loop trễ cả
 * trăm ms, hạn quá ngắn biến lượt Redis bình thường thành "lỗi" và lượt đó đi thẳng xuống DB không qua trần.
 */
const STORE_TIMEOUT_MS = 500;

export const FLASH_ADMISSION_STORE = Symbol('FLASH_ADMISSION_STORE');

export type AcquireResult = 'OK' | 'SOLD_OUT' | 'BUSY' | 'INIT';

export interface AcquireInput {
  itemId: string;
  qty: number;
  ticket: string;
  nowMs: number;
  leaseMs: number;
  /** 0 = không giới hạn lượt cùng lúc. */
  cap: number;
  tokenTtlMs: number;
  /** Số suất còn lại đọc từ DB để nạp vé khi chưa có; không truyền thì kho trả `INIT` nếu chưa có vé. */
  init?: number;
}

export interface FlashAdmissionStore {
  acquire(input: AcquireInput): Promise<AcquireResult>;
  /** Trả chỗ đang chạy; `giveBack` thì trả lại vé (lượt không thành đơn). */
  release(itemId: string, qty: number, ticket: string, giveBack: boolean): Promise<void>;
  /** Bỏ vé để lần sau nạp lại từ DB (DB vừa báo hết suất trong khi vé còn). */
  forget(itemId: string): Promise<void>;
}

const tokensKey = (itemId: string) => `tubu:flash:adm:${itemId}:t`;
const leasesKey = (itemId: string) => `tubu:flash:adm:${itemId}:q`;

const ACQUIRE_LUA = `
local t = redis.call('GET', KEYS[1])
if not t then
  if tonumber(ARGV[7]) < 0 then return 'INIT' end
  redis.call('SET', KEYS[1], ARGV[7], 'PX', ARGV[6])
  t = ARGV[7]
end
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ARGV[3])
local inflight = redis.call('ZCARD', KEYS[2])
if tonumber(t) < tonumber(ARGV[1]) then
  if inflight > 0 then return 'BUSY' end
  return 'SOLD_OUT'
end
local cap = tonumber(ARGV[5])
if cap > 0 and inflight >= cap then return 'BUSY' end
redis.call('ZADD', KEYS[2], tonumber(ARGV[3]) + tonumber(ARGV[4]), ARGV[2])
redis.call('PEXPIRE', KEYS[2], ARGV[4])
redis.call('DECRBY', KEYS[1], ARGV[1])
return 'OK'
`;

const RELEASE_LUA = `
local removed = redis.call('ZREM', KEYS[2], ARGV[2])
if removed == 1 and ARGV[3] == '1' and redis.call('EXISTS', KEYS[1]) == 1 then
  redis.call('INCRBY', KEYS[1], ARGV[1])
end
return removed
`;

interface RedisEval {
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
  del(key: string): Promise<number>;
}

/** Kho trên kết nối Redis sẵn có của BullMQ (không mở kết nối mới), mỗi lệnh có hạn chờ ngắn như các kho Redis khác của app. */
export class RedisFlashAdmissionStore implements FlashAdmissionStore {
  constructor(private readonly queue: Pick<Queue, 'client'>) {}

  private run<T>(label: string, fn: (c: RedisEval) => Promise<T>): Promise<T> {
    // Hạn 500 ms ngắn hơn hạn chung nên event loop khựng lúc Giờ vàng đông cũng đủ quá hạn; nếu đếm vào breaker chung thì mở breaker
    // 30 giây cho cả tiến trình (enqueue Pancake, thông báo, MSS cùng lỗi) đúng lúc cổng cần chặn nhất. Quá hạn ở đây chỉ rơi về đường dự phòng của cổng.
    return withQueueTimeout(this.queue.client.then((c) => fn(c as unknown as RedisEval)), `flash-admission:${label}`, STORE_TIMEOUT_MS, { breaker: false });
  }

  async acquire(i: AcquireInput): Promise<AcquireResult> {
    const res = await this.run('acquire', (c) =>
      c.eval(ACQUIRE_LUA, 2, tokensKey(i.itemId), leasesKey(i.itemId), i.qty, i.ticket, i.nowMs, i.leaseMs, i.cap, i.tokenTtlMs, i.init ?? -1),
    );
    if (res === 'OK' || res === 'SOLD_OUT' || res === 'BUSY' || res === 'INIT') return res;
    throw new Error(`Lua trả giá trị lạ (kiểu ${typeof res})`);
  }

  async release(itemId: string, qty: number, ticket: string, giveBack: boolean): Promise<void> {
    await this.run('release', (c) => c.eval(RELEASE_LUA, 2, tokensKey(itemId), leasesKey(itemId), qty, ticket, giveBack ? '1' : '0'));
  }

  async forget(itemId: string): Promise<void> {
    await this.run('forget', (c) => c.del(tokensKey(itemId)));
  }
}

/** Cùng luật với bản Lua, trong bộ nhớ tiến trình: cho test và cho app dựng không có Redis. */
export class MemoryFlashAdmissionStore implements FlashAdmissionStore {
  private readonly tokens = new Map<string, { value: number; expiresAt: number }>();
  private readonly leases = new Map<string, Map<string, number>>();
  constructor(private readonly clock: () => number = Date.now) {}

  async acquire(i: AcquireInput): Promise<AcquireResult> {
    let t = this.tokens.get(i.itemId);
    if (t && t.expiresAt <= this.clock()) t = undefined;
    if (!t) {
      if (i.init === undefined) return 'INIT';
      t = { value: i.init, expiresAt: this.clock() + i.tokenTtlMs };
      this.tokens.set(i.itemId, t);
    }
    const leases = this.leases.get(i.itemId) ?? new Map<string, number>();
    for (const [ticket, until] of leases) if (until <= i.nowMs) leases.delete(ticket);
    if (t.value < i.qty) return leases.size > 0 ? 'BUSY' : 'SOLD_OUT';
    if (i.cap > 0 && leases.size >= i.cap) return 'BUSY';
    leases.set(i.ticket, i.nowMs + i.leaseMs);
    this.leases.set(i.itemId, leases);
    t.value -= i.qty;
    return 'OK';
  }

  async release(itemId: string, qty: number, ticket: string, giveBack: boolean): Promise<void> {
    const removed = this.leases.get(itemId)?.delete(ticket) === true;
    const t = this.tokens.get(itemId);
    if (removed && giveBack && t && t.expiresAt > this.clock()) t.value += qty;
  }

  async forget(itemId: string): Promise<void> {
    this.tokens.delete(itemId);
  }
}

export interface FlashAdmissionLine {
  flashSaleItemId: string;
  quantity: number;
}

/** Kết quả trả về cho lượt đặt. `settle` không bao giờ ném lỗi. */
export type FlashAdmission =
  | { kind: 'admitted'; settle(placed: boolean, soldOutItemIds?: readonly string[]): Promise<void> }
  | { kind: 'sold_out'; flashSaleItemId: string }
  | { kind: 'busy'; flashSaleItemId: string };

const PASS_THROUGH: FlashAdmission = { kind: 'admitted', settle: async () => undefined };
/** Redis sập thì mỗi lượt đặt đều lỗi cổng: chỉ ghi một dòng mỗi phút. */
const WARN_EVERY_MS = 60_000;

@Injectable()
export class FlashAdmissionService {
  private readonly logger = new Logger(FlashAdmissionService.name);
  private lastWarnAt = 0;
  private readonly remainingReads = new Map<string, Promise<number>>();

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly config?: SystemConfigService,
    @Optional() @Inject(FLASH_ADMISSION_STORE) private readonly store?: FlashAdmissionStore,
    @Optional() @Inject('FLASH_ADMISSION_CLOCK') private readonly clock: () => number = Date.now,
  ) {}

  /**
   * Xin vào cho mọi dòng Giờ vàng của một lượt đặt (theo thứ tự id suất). Một dòng bị chặn thì trả hết chỗ đã giữ của các dòng trước.
   * Không có dòng Giờ vàng, cổng tắt, hoặc kho lỗi: cho qua (`settle` không làm gì).
   */
  async admit(lines: readonly FlashAdmissionLine[]): Promise<FlashAdmission> {
    const store = this.store;
    if (!store) return PASS_THROUGH;
    const byItem = new Map<string, number>();
    for (const l of lines) {
      if (!l.flashSaleItemId || !(l.quantity > 0)) continue;
      byItem.set(l.flashSaleItemId, (byItem.get(l.flashSaleItemId) ?? 0) + l.quantity);
    }
    if (byItem.size === 0) return PASS_THROUGH;

    let cap = DEFAULT_FLASH_ADMISSION_CAP;
    try {
      if (this.config) {
        if ((await this.config.get<unknown>(FLASH_ADMISSION_ENABLED_KEY, true)) === false) return PASS_THROUGH;
        cap = readCap(await this.config.get<unknown>(FLASH_ADMISSION_CAP_KEY, DEFAULT_FLASH_ADMISSION_CAP));
      }
    } catch {
      // Đọc cấu hình lỗi: giữ mặc định, cổng vẫn chạy.
    }

    const ticket = randomUUID();
    const held: { itemId: string; qty: number }[] = [];
    const giveBackAll = () => Promise.all(held.map((h) => store.release(h.itemId, h.qty, ticket, true).catch(() => undefined)));
    try {
      for (const itemId of [...byItem.keys()].sort()) {
        const qty = byItem.get(itemId)!;
        const base = { itemId, qty, ticket, leaseMs: LEASE_MS, cap, tokenTtlMs: TOKEN_TTL_MS };
        let res = await store.acquire({ ...base, nowMs: this.clock() });
        if (res === 'INIT') res = await store.acquire({ ...base, nowMs: this.clock(), init: await this.remaining(itemId) });
        if (res === 'OK') {
          held.push({ itemId, qty });
          continue;
        }
        await giveBackAll();
        // INIT lần hai chỉ xảy ra khi kho trả bậy: coi như không có cổng.
        if (res === 'INIT') return PASS_THROUGH;
        return res === 'SOLD_OUT' ? { kind: 'sold_out', flashSaleItemId: itemId } : { kind: 'busy', flashSaleItemId: itemId };
      }
    } catch (err) {
      // Lệnh bị cắt vì quá hạn vẫn có thể chạy trên Redis sau đó (giữ chỗ + trừ vé mà không ai trả): trả cho MỌI suất của lượt, kể cả
      // suất đang dở. RELEASE chỉ cộng vé khi gỡ được đúng chỗ của vé này, nên trả thừa vô hại; cùng kết nối nên chạy sau lệnh xin.
      // Chạy nền: Redis đang chậm, không bắt khách chờ thêm.
      for (const [itemId, qty] of byItem) void store.release(itemId, qty, ticket, true).catch(() => undefined);
      this.warn(`Cổng Giờ vàng lỗi, cho đi thẳng xuống DB: ${safeErrorText(err)}`);
      return PASS_THROUGH;
    }

    return {
      kind: 'admitted',
      settle: async (placed, soldOutItemIds = []) => {
        const soldOut = new Set(soldOutItemIds);
        await Promise.all(
          held.map(async (h) => {
            try {
              await store.release(h.itemId, h.qty, ticket, !placed && !soldOut.has(h.itemId));
              if (soldOut.has(h.itemId)) await store.forget(h.itemId);
            } catch (err) {
              // Chỗ tự hết hạn sau LEASE_MS, vé tự nạp lại sau TOKEN_TTL_MS: lỗi ở đây chỉ làm cổng chặt hơn trong vài giây.
              this.warn(`Trả chỗ cổng Giờ vàng lỗi: ${safeErrorText(err)}`);
            }
          }),
        );
      },
    };
  }

  /** Vé hết hạn thì cả loạt request cùng lúc nhận INIT: gom thành một lượt đọc DB mỗi tiến trình, không chiếm cả pool. */
  private remaining(itemId: string): Promise<number> {
    const running = this.remainingReads.get(itemId);
    if (running) return running;
    const read = this.prisma.flashSaleItem
      .findUnique({ where: { id: itemId }, select: { quota: true, soldCount: true } })
      .then((item) => (item ? Math.max(0, item.quota - item.soldCount) : 0))
      .finally(() => this.remainingReads.delete(itemId));
    this.remainingReads.set(itemId, read);
    return read;
  }

  private warn(message: string): void {
    const now = this.clock();
    if (now - this.lastWarnAt < WARN_EVERY_MS) return;
    this.lastWarnAt = now;
    this.logger.warn(message);
  }
}

function readCap(raw: unknown): number {
  const n = typeof raw === 'number' && Number.isInteger(raw) ? raw : DEFAULT_FLASH_ADMISSION_CAP;
  return Math.min(MAX_FLASH_ADMISSION_CAP, Math.max(0, n));
}
