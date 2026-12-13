import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { NOTIFY_SHORTLINKS_ENABLED_KEY } from '../integrations/mss/mss-flag-keys';
import { generateShortCode, normalizeShortCode } from './short-link.codec';
import { validateShortLinkTarget } from './short-link-target';
import { MissLimiter } from './short-link-miss-limiter';
import { safeErrorText } from '../../common/prisma-log-safe';

export const SHORT_LINK_DEFAULT_TTL_DAYS = 30;
export const SHORT_LINK_MAX_TTL_DAYS = 90;
const DAY_MS = 86_400_000;
const MAX_CODE_RETRIES = 5;

export type ResolveResult =
  | { status: 'ok'; url: string }
  | { status: 'notfound' }
  | { status: 'gone' }
  | { status: 'blocked' };

export const SHORT_LINK_LIST_LIMIT = 50;

export interface ShortLinkListItem {
  id: string;
  code: string;
  path: string;
  targetUrl: string;
  status: 'active' | 'expired' | 'revoked';
  expiresAt: string;
  clickCount: number;
  lastClickAt: string | null;
  createdAt: string;
}

export interface CreateShortLinkInput {
  targetUrl: string;
  purpose?: string;
  keyed?: boolean;
  ttlDays?: number;
  createdById?: string;
}

@Injectable()
export class ShortLinksService {
  private readonly logger = new Logger(ShortLinksService.name);
  private readonly misses = new MissLimiter();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async isEnabled(): Promise<boolean> {
    return (await this.config.get<unknown>(NOTIFY_SHORTLINKS_ENABLED_KEY, false)) === true;
  }

  /**
   * Tra mã. Cờ tắt thì trả `notfound` như mã không có (không lộ việc tính năng có tồn tại). Câu trả lời cho mã không có và mã sai dạng
   * giống nhau; chỉ mã CÓ THẬT nhưng hết hạn/thu hồi mới trả `gone` (410) — điều này lộ "mã từng tồn tại", nên khoá có ≥ 12 ký tự và lượt trượt bị đếm.
   */
  async resolve(rawCode: unknown, clientKey: string, now = Date.now()): Promise<ResolveResult> {
    if (this.misses.isBlocked(clientKey, now)) return { status: 'blocked' };
    if (!(await this.isEnabled())) {
      this.misses.recordMiss(clientKey, now);
      return { status: 'notfound' };
    }
    const code = normalizeShortCode(rawCode);
    if (!code) {
      this.misses.recordMiss(clientKey, now);
      return { status: 'notfound' };
    }
    const row = await this.prisma.shortLink.findUnique({
      where: { code },
      select: { id: true, targetUrl: true, expiresAt: true, revokedAt: true },
    });
    if (!row) {
      this.misses.recordMiss(clientKey, now);
      return { status: 'notfound' };
    }
    if (row.revokedAt || row.expiresAt.getTime() <= now) {
      this.misses.recordMiss(clientKey, now);
      return { status: 'gone' };
    }
    // Đích đã qua allowlist lúc tạo; kiểm lại phòng khi bảng bị sửa tay hoặc allowlist siết lại sau này.
    const check = validateShortLinkTarget(row.targetUrl);
    if (!check.ok) {
      this.logger.warn(`short link ${row.id}: đích không còn qua allowlist (${check.reason})`);
      return { status: 'gone' };
    }
    this.prisma.shortLink
      .update({ where: { id: row.id }, data: { clickCount: { increment: 1 }, lastClickAt: new Date(now) } })
      .catch((e: unknown) => this.logger.warn(`đếm lượt mở short link ${row.id} lỗi: ${safeErrorText(e)}`));
    return { status: 'ok', url: check.url };
  }

  async create(input: CreateShortLinkInput): Promise<{ id: string; code: string; expiresAt: Date; path: string }> {
    const check = validateShortLinkTarget(input.targetUrl);
    if (!check.ok) throw new BadRequestException(check.reason);
    const ttlDays = Math.min(Math.max(Math.floor(input.ttlDays ?? SHORT_LINK_DEFAULT_TTL_DAYS), 1), SHORT_LINK_MAX_TTL_DAYS);
    const purpose = (input.purpose ?? 'generic').trim().slice(0, 40) || 'generic';
    // Đích có query hoặc fragment (link đơn khách mang khoá ở #k=) hay mục đích riêng thì BẮT BUỘC mã dài, bất kể người tạo chọn gì.
    const target = new URL(check.url);
    const keyed = input.keyed === true || purpose !== 'generic' || target.search !== '' || target.hash !== '';
    const expiresAt = new Date(Date.now() + ttlDays * DAY_MS);
    for (let i = 0; i < MAX_CODE_RETRIES; i++) {
      const code = generateShortCode(keyed);
      try {
        const row = await this.prisma.shortLink.create({
          data: { code, targetUrl: check.url, purpose, hasKey: keyed, expiresAt, createdById: input.createdById ?? null },
          select: { id: true },
        });
        return { id: row.id, code, expiresAt, path: `/t/${code}` };
      } catch (e) {
        if ((e as { code?: string }).code !== 'P2002') throw e;
      }
    }
    throw new Error('không sinh được mã ngắn không trùng sau nhiều lần thử');
  }

  /**
   * Danh sách cho màn admin: chỉ link do người tạo tay (`purpose = generic`) vì link hệ thống (đơn khách, mục đích riêng) mang khoá ở phần #k= của đích:
   * đưa ra màn admin là lộ khoá xem đơn. Không trả `createdById`. Mới nhất trước, tối đa `SHORT_LINK_LIST_LIMIT`.
   */
  async list(now = Date.now()): Promise<ShortLinkListItem[]> {
    const rows = await this.prisma.shortLink.findMany({
      where: { purpose: 'generic' },
      orderBy: { createdAt: 'desc' },
      take: SHORT_LINK_LIST_LIMIT,
      select: { id: true, code: true, targetUrl: true, expiresAt: true, revokedAt: true, clickCount: true, lastClickAt: true, createdAt: true },
    });
    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      path: `/t/${r.code}`,
      targetUrl: r.targetUrl,
      status: r.revokedAt ? 'revoked' : r.expiresAt.getTime() <= now ? 'expired' : 'active',
      expiresAt: r.expiresAt.toISOString(),
      clickCount: r.clickCount,
      lastClickAt: r.lastClickAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /** Thu hồi theo id; gọi lại không đổi mốc thu hồi đầu tiên. Trả false nếu không có id. */
  async revoke(id: string): Promise<boolean> {
    const res = await this.prisma.shortLink.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (res.count > 0) return true;
    return (await this.prisma.shortLink.count({ where: { id } })) > 0;
  }
}
