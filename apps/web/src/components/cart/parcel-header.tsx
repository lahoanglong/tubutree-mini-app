'use client';

import { useEffect, useState } from 'react';
import {
  parcelHeadShown,
  parcelHeadView,
  parcelLineNote,
  type ParcelFulfiller,
  type ParcelZoneLine,
} from '@tubutree/app-core/commerce/parcel-badges';
import { foodScheduleOf } from '@tubutree/shared-types';
import { serverNow } from '@tubutree/app-core/server-clock';
import { Badge } from '@/components/mini';
import { usePublicConfig } from '@/lib/use-public-config';

export interface ParcelHeaderProps {
  fulfiller: ParcelFulfiller;
  lines: readonly ParcelZoneLine[];
  /** Số kiện của đơn/giỏ: một kiện Tubu Tree không badge thì không cần đầu kiện. */
  groups: number;
  /** Giỏ có kiện Thực phẩm/Hoa: kiện Tubu Tree mới ghi "Giao toàn quốc". */
  cartHasZone: boolean;
  as?: 'h2' | 'h3';
  /** Chừa khoảng dưới đầu kiện (Thanh toán: danh sách món không có khe riêng). */
  spaced?: boolean;
  /** Lớp thêm cho khung đầu kiện (đệm theo khung kiện ở web từ md). */
  className?: string;
}

/**
 * Giờ hiện tại sau khi gắn vào trình duyệt, làm mới mỗi phút; lượt dựng đầu là null để HTML của máy chủ và lượt hydrate đầu giống nhau
 * (badge Thực phẩm khi đó nói theo giờ chốt, không đoán ngày).
 */
function useMinuteNow(): Date | null {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date(serverNow()));
    const t = setInterval(() => setNow(new Date(serverNow())), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/**
 * Đầu một kiện ở Giỏ và Thanh toán: tên nơi giao và badge lịch giao trên một dòng (`parcelHeadView`, app-core), thay cho tiêu đề "… giao",
 * câu giải thích tách đơn, hộp "Lịch giao hàng" và các câu nhắc dưới đầu nhóm. Máy hẹp thì badge xuống dòng thứ hai. Cùng tên, cùng props với Mini App.
 */
export function ParcelHeader({
  fulfiller,
  lines,
  groups,
  cartHasZone,
  as: Tag = 'h2',
  spaced = false,
  className = '',
}: ParcelHeaderProps) {
  const cfg = usePublicConfig();
  const now = useMinuteNow();
  const view = parcelHeadView(fulfiller, lines, {
    cartHasZone,
    now,
    cutoff: cfg.zoneCutoff ?? null,
    daysOff: cfg.zoneDaysOff,
    foodOn: !!cfg.foodZone,
  });
  if (!parcelHeadShown(groups, fulfiller, view)) return null;
  return (
    <div
      data-testid="parcel-head"
      className={`flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 ${spaced ? 'mb-2' : ''} ${className}`}
    >
      <Tag
        className={`m-0 font-ui text-sm font-semibold ${view.blocked ? 'text-warning-fg' : 'text-[color:var(--color-text-primary)]'}`}
      >
        {view.name}
      </Tag>
      {view.badges.map((b) => (
        <Badge key={b.key} tone={b.tone} size="sm">
          {b.text}
        </Badge>
      ))}
    </div>
  );
}

/** Lịch giao riêng của một dòng trong kiện lẫn hàng tươi và món đặt trước (`parcelLineNote`, app-core); kiện một loại thì đầu kiện đã nói nên không vẽ gì. */
export function ParcelLineNote({ line, lines }: { line: ParcelZoneLine; lines: readonly ParcelZoneLine[] }) {
  if (!line.foodLine || foodScheduleOf(lines) !== 'mixed') return null;
  return <LineNote line={line} lines={lines} />;
}

function LineNote({ line, lines }: { line: ParcelZoneLine; lines: readonly ParcelZoneLine[] }) {
  const cfg = usePublicConfig();
  const now = useMinuteNow();
  const note = parcelLineNote(line, lines, { now, cutoff: cfg.zoneCutoff ?? null, daysOff: cfg.zoneDaysOff, foodOn: !!cfg.foodZone });
  if (!note) return null;
  return (
    <span data-testid="parcel-line-note" className="block basis-full text-caption text-[color:var(--color-text-secondary)]">
      {note}
    </span>
  );
}
