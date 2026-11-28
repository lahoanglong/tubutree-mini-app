import { formatChatHours } from '@tubutree/app-core/chat-hours';
import { getPublicConfig } from '../services/shop-api';

// Hỏi đáp của trang Giới thiệu ở about-faq.ts: số liên hệ dưới đây có trong gói đầu của Mini (khung lỗi chung hiện đường dây nóng), bộ câu hỏi thì không.

export interface SupportContact {
  hotline: string | null;
  email: string | null;
  zaloOaName: string | null;
  hours: string | null;
}

/** Chuỗi rỗng/toàn khoảng trắng hoặc sai kiểu = chưa có giá trị: trang ẩn dòng đó thay vì hiện nhãn trống. */
const cleanText = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** Khớp mặc định của API và web (DEFAULT_SUPPORT): khi không đọc được cấu hình vẫn còn đường liên hệ. */
export const DEFAULT_SUPPORT: SupportContact = { hotline: '0984 606 774', email: 'tubutree@gmail.com', zaloOaName: null, hours: null };

export async function fetchSupportContact(): Promise<SupportContact> {
  const cfg = (await getPublicConfig()) as { support?: Partial<Record<keyof SupportContact, unknown>>; chat?: { hours?: { start?: unknown; end?: unknown } } };
  return {
    hotline: cleanText(cfg.support?.hotline),
    email: cleanText(cfg.support?.email),
    zaloOaName: cleanText(cfg.support?.zaloOaName),
    hours: formatChatHours(cfg.chat?.hours),
  };
}
