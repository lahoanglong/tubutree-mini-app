import type { Prisma } from '@prisma/client';
import type { ReminderExcludeReason } from '@tubutree/shared-types';
import type { MssRefillEventInput } from '../integrations/mss/mss-refill-event-types';

/** DB của lượt xem thử: transaction chỉ đọc do ReminderPreviewService mở, nên lệnh ghi lọt vào đây bị chính Postgres từ chối. */
export type ReadDb = Prisma.TransactionClient;

/** Trần số dòng một lượt xem thử đọc cho mỗi nhóm; chạm trần thì báo `truncated`. */
export const PREVIEW_ROW_CAP = 10_000;

export interface ReminderPick {
  userId: string;
  dedupeKey?: string;
  /** Chỉ tin Refill: dữ liệu bước chuyển sang MSS cần. Ở trong tiến trình, không ra khỏi API. */
  forward?: MssRefillEventInput;
}

/** Kết quả chọn người của một dịch vụ nhắc tại một thời điểm, trước cổng chung của NotificationsService. */
export interface ReminderSample {
  picks: ReminderPick[];
  excluded: { userId: string; reason: ReminderExcludeReason }[];
  truncated: boolean;
}

export const emptySample = (): ReminderSample => ({ picks: [], excluded: [], truncated: false });
