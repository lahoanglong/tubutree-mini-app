import { useId, useState } from 'react';
import { Info } from 'lucide-react';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { BottomSheet } from '../ui/bottom-sheet';
import { Button } from '../ui/button';
import { Switch } from '../ui/form';
import { haptic } from '../../utils/haptic';
import '../../css/declutter.css';

export interface PointsToggleNote {
  /** Khoá ổn định của lưu ý (`cap`, `partner`, `converted`, `lock`, `marketplace`); in ra `data-points-note`. */
  key: string;
  text: string;
}

export interface PointsToggleRowProps {
  /**
   * Dùng được: câu một dòng "Dùng 1.200 Điểm Xanh (-1.200đ)" (`pointsOfferText`), cũng là tên đọc của công tắc.
   * Không dùng được (chưa có điểm, đơn khoá điểm): câu trạng thái, vẽ dưới chữ "Điểm Xanh".
   */
  text: string;
  usable: boolean;
  checked: boolean;
  onToggle: () => void;
  /**
   * Lưu ý trần của đơn, hàng đối tác, điểm quy đổi, điểm đang giữ, điểm từ đơn sàn: nằm trong tấm ⓘ để hàng chỉ còn một dòng. Khi không dùng được,
   * lưu ý `partner` (không có thì `cap`) là lý do khoá: vẽ thành dòng phụ thay vì trong tấm.
   */
  notes: readonly PointsToggleNote[];
  /** Tiền một điểm giảm ("1đ"), cho câu giải thích của tấm ⓘ. */
  rate: string;
}

/**
 * Hàng Điểm Xanh ở thanh toán (w47-01): một dòng chữ, nút ⓘ mở tấm "Cách dùng Điểm Xanh", công tắc ở cuối. Không dùng được thì không vẽ công tắc
 * (không có ô tắt giả), chỉ còn chữ và nút ⓘ. Cùng cấu trúc và lớp CSS với `apps/web/src/components/mini/points-toggle-row.tsx`.
 */
export function PointsToggleRow({ text, usable, checked, onToggle, notes, rate }: PointsToggleRowProps) {
  const [info, setInfo] = useState(false);
  const textId = useId();
  // Đơn khoá điểm: lý do (hàng đối tác, trần của đơn) nằm ngay dưới chữ, không giấu sau nút ⓘ; tấm ⓘ không lặp lại câu đó.
  // Dùng được mà bị trần chung cắt (voucher + Điểm Xanh): số tiền ở dòng chữ nhỏ hơn số điểm khách có, nên lý do cũng nằm ngay dưới chữ, không giấu sau nút ⓘ.
  const reason = usable ? (notes.find((n) => n.key === 'cap') ?? null) : (notes.find((n) => n.key === 'partner') ?? notes.find((n) => n.key === 'cap') ?? null);
  const sheetNotes = reason ? notes.filter((n) => n !== reason) : notes;
  return (
    <div data-testid="checkout-points" className="tubu-points-row">
      <p id={usable ? undefined : textId} className="tubu-points-row-text">
        {usable ? (
          <>
            {/* Tên đọc của công tắc là riêng câu "Dùng N Điểm Xanh (-Xđ)": chữ phụ về trần không lẫn vào tên. */}
            <span id={textId}>{text}</span>
            {reason && (
              <span className="tubu-points-row-sub" data-points-reason={reason.key}>
                {reason.text}
              </span>
            )}
          </>
        ) : (
          <>
            {fillCopy('checkout.pointsTitle')}
            <span className="tubu-points-row-sub">{text}</span>
            {reason && (
              <span className="tubu-points-row-sub" data-points-reason={reason.key}>
                {reason.text}
              </span>
            )}
          </>
        )}
      </p>
      <button
        type="button"
        className="tubu-points-row-info tubu-press"
        aria-label={fillCopy('checkout.pointsInfo')}
        aria-haspopup="dialog"
        onClick={() => {
          haptic('light');
          setInfo(true);
        }}
      >
        <Info size={18} aria-hidden="true" />
      </button>
      {usable && (
        <Switch
          checked={checked}
          aria-labelledby={textId}
          onChange={() => {
            haptic('light');
            onToggle();
          }}
        />
      )}
      <BottomSheet
        open={info}
        onClose={() => setInfo(false)}
        title={fillCopy('checkout.pointsInfo')}
        footer={
          <Button fullWidth onPress={() => setInfo(false)}>
            {fillCopy('checkout.pointsInfoDone')}
          </Button>
        }
      >
        <ul data-testid="checkout-points-info" className="tubu-points-notes">
          <li>{fillCopy('checkout.pointsInfoBody', { rate })}</li>
          {sheetNotes.map((n) => (
            <li key={n.key} data-points-note={n.key}>
              {n.text}
            </li>
          ))}
        </ul>
      </BottomSheet>
    </div>
  );
}
