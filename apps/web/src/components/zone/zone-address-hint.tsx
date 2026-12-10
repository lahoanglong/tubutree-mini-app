'use client';

import { zonesInCart, zoneOfLine } from '@tubutree/shared-types';

type Line = { id: string; flowerLine?: boolean; foodLine?: boolean };

/**
 * Khối báo khi máy chủ chặn Thực phẩm/Hoa (ZONE_HCM_ONLY): hiện NGUYÊN lời máy chủ (nói đúng lý do: ngoài TP.HCM, hay khu đang cập nhật),
 * và nếu giỏ còn hàng Gia dụng thì cho một chạm để đặt riêng phần đó giao toàn quốc (hàng Thực phẩm/Hoa vẫn nằm trong giỏ, không bị xoá).
 * Chỉ thay đúng chỗ dòng báo lỗi cũ, không thêm khối thứ hai vào màn thanh toán.
 */
export function ZoneAddressHint({ message, lines, onKeepGeneral, className = '' }: { message: string; lines: readonly Line[]; onKeepGeneral: (ids: string[]) => void; className?: string }) {
  if (zonesInCart(lines).length === 0) return null;
  const generalIds = lines.filter((l) => zoneOfLine(l) === null).map((l) => l.id);
  return (
    <div role="alert" data-testid="zone-address-hint" className={className}>
      <p className="m-0">{message}</p>
      {generalIds.length > 0 && (
        <button
          type="button"
          data-testid="zone-keep-general"
          onClick={() => onKeepGeneral(generalIds)}
          className="mt-1 min-h-[44px] rounded-control border border-current px-3 text-sm font-medium underline-offset-2 hover:underline"
        >
          {`Chỉ đặt hàng Gia dụng (${generalIds.length} món), giao toàn quốc`}
        </button>
      )}
    </div>
  );
}
