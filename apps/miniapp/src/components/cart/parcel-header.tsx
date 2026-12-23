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
import { usePublicConfig } from '../../hooks/use-public-config';
import { Badge } from '../ui/badge';
import { Text } from '../ui/text';
import '../../css/parcel.css';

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

/** Giờ hiện tại, làm mới mỗi phút: badge Thực phẩm đổi sang ngày kia đúng lúc qua giờ chốt mà khách không phải tải lại. */
function useMinuteNow(): Date {
  const [now, setNow] = useState(() => new Date(serverNow()));
  useEffect(() => {
    const t = setInterval(() => setNow(new Date(serverNow())), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/**
 * Đầu một kiện ở Giỏ và Thanh toán: tên nơi giao và badge lịch giao trên một dòng (`parcelHeadView`, app-core), thay cho tiêu đề "… giao",
 * câu giải thích tách đơn và hộp "Lịch giao hàng". Máy hẹp thì badge xuống dòng thứ hai. Cùng tên, cùng props với bản web.
 */
export function ParcelHeader({
  fulfiller,
  lines,
  groups,
  cartHasZone,
  as: Tag = 'h2',
  spaced = false,
  className,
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
      data-spaced={spaced ? 'true' : undefined}
      className={className ? `tubu-parcel-head ${className}` : 'tubu-parcel-head'}
    >
      <Tag className="tubu-parcel-name" data-blocked={view.blocked ? 'true' : undefined}>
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
    <Text variant="caption" tone="secondary" as="div" data-testid="parcel-line-note">
      {note}
    </Text>
  );
}
