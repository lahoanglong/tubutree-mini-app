import type { CartShareLineDTO } from '@tubutree/shared-types';
import { variationLabel } from '@tubutree/app-core/variation-label';
import { trackWebEvent } from './analytics';
import { captureFirstTouch } from './entry-source';
import type { GuestReorderNote } from './guest-cart/reorder';
import { addGuestLine, readGuestCart } from './guest-cart/store';
import { captureSellerLink } from './seller-link';

// Link ngắn không mang tham số; trang nhận tự khai nguồn theo khuôn link gửi tay sẵn có, nên báo cáo nguồn và đơn đếm được ngay.
const SOURCE_QUERY = '?utm_source=chia-se-gio&utm_campaign=ban-zalo-chia-se-gio';
const OWN_KEY = 'tubu.cartShare.own';
const OWN_MAX = 20;

export type SharedToGuestOutcome = { kind: 'added'; note: GuestReorderNote | null } | { kind: 'storage' };

/** Bù mỗi món cho đủ số lượng được gửi (không cộng dồn), nên bấm lại hay mở link hai lần không nhân đôi giỏ. */
export function addSharedToGuestCart(items: readonly CartShareLineDTO[]): SharedToGuestOutcome {
  const skipped: GuestReorderNote['skipped'] = [];
  for (const item of items) {
    const have = readGuestCart().find((l) => l.variationId === item.variationId)?.quantity ?? 0;
    const missing = item.available - have;
    if (missing <= 0) continue;
    const res = addGuestLine({ variationId: item.variationId, slug: item.slug, quantity: missing });
    if (res.ok) continue;
    if (res.reason === 'storage') return { kind: 'storage' };
    const label = variationLabel(item.variationName, 1, item.productName);
    skipped.push({ name: label ? `${item.productName} (${label})` : item.productName, reason: 'NOT_ADDED' });
  }
  return { kind: 'added', note: skipped.length > 0 ? { skipped } : null };
}

function ownCodes(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(OWN_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string') : [];
  } catch {
    return [];
  }
}

/** Nhớ link máy này đã tạo, để người gửi tự mở xem lại không bị tính là khách từ nguồn "chia sẻ giỏ". */
export function rememberOwnCartShare(code: string): void {
  try {
    localStorage.setItem(OWN_KEY, JSON.stringify([code.toUpperCase(), ...ownCodes()].slice(0, OWN_MAX)));
  } catch {
    /* trình duyệt chặn lưu: chỉ lệch số liệu nguồn */
  }
}

export function captureCartShareSource(code: string, loc: Pick<Location, 'protocol' | 'host'> = window.location): void {
  if (ownCodes().includes(code.toUpperCase())) return;
  captureFirstTouch({ protocol: loc.protocol, host: loc.host, pathname: '/', search: SOURCE_QUERY });
  const link = captureSellerLink(SOURCE_QUERY);
  if (link) trackWebEvent('seller_link_opened', { link });
}
