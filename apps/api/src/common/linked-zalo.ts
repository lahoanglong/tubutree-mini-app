import type { Prisma } from '@prisma/client';
import { hasRealZaloId } from '../modules/auth/zalo-link';

/**
 * Zalo vừa gắn vào tài khoản Email trên web (tubu-w80-01): tên và ảnh Zalo lấy từ chính lượt gắn (hồ sơ Zalo đã đọc để lấy Zalo ID, không gọi
 * Zalo thêm), cất trong cột `metadata` có sẵn ở khoá `zaloLink` (không cột mới, không migration). Trang hồ sơ hiện lại để khách nhận ra Zalo
 * của người khác bị gắn nhầm trên máy dùng chung, kèm lối "Không phải tôi?" tới CSKH. Xoá tài khoản thay cả `metadata` nên khoá này đi theo.
 */
export interface LinkedZalo {
  name: string | null;
  avatarUrl: string | null;
}

const NAME_MAX = 100;
const AVATAR_MAX = 1000;

function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim().slice(0, NAME_MAX).trim();
  return t.length > 0 ? t : null;
}

/** Chỉ https: ảnh hiện thẳng trong thẻ img ở web, không nhận javascript:, data: hay http. */
function cleanAvatar(v: unknown): string | null {
  return typeof v === 'string' && v.length <= AVATAR_MAX && v.startsWith('https://') ? v : null;
}

function objectOf(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** `metadata` mới: giữ mọi khoá cũ, ghi `zaloLink` của lượt gắn này. */
export function withLinkedZalo(metadata: unknown, info: { name?: unknown; avatar?: unknown }, now: Date): Prisma.InputJsonObject {
  return {
    ...(objectOf(metadata) as Prisma.InputJsonObject | null),
    zaloLink: { name: cleanName(info.name), avatarUrl: cleanAvatar(info.avatar), linkedAt: now.toISOString() },
  };
}

/** Đọc lại cho GET /me: chỉ khi tài khoản đã mang Zalo ID thật; dữ liệu hỏng thì null từng trường (hoặc null cả khối). */
export function linkedZaloOf(metadata: unknown, zaloId: string | null | undefined): LinkedZalo | null {
  if (!hasRealZaloId(zaloId)) return null;
  const link = objectOf(objectOf(metadata)?.zaloLink);
  if (!link) return null;
  return { name: cleanName(link.name), avatarUrl: cleanAvatar(link.avatarUrl) };
}
