'use client';

import { createContext, useContext, useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type ReactNode, type SetStateAction } from 'react';
import { sharedVariationOf } from '@tubutree/app-core/commerce/share-variation';

interface PdpSelection {
  selectedId: string;
  setSelectedId: (id: string) => void;
  quantity: number;
  setQuantity: Dispatch<SetStateAction<number>>;
  /** Khách đã tự chọn phân loại (chip, bảng chọn, vòng cung câu chuyện): tồn kho và Giờ vàng về muộn không được đổi phân loại dưới tay họ. */
  userPicked: MutableRefObject<boolean>;
  /** Phân loại do link chia sẻ `?v=` chọn sẵn theo tồn của trang ISR (null khi không có link): khối mua bỏ lựa chọn này nếu tồn kho thật cho thấy nó vừa hết hàng. */
  sharedPick: MutableRefObject<string | null>;
  /** Khối mua báo có mua được phân loại đang chọn không (còn hàng, gian hàng không tạm nghỉ). null khi khối mua chưa báo. */
  buyable: boolean | null;
  setBuyable: (v: boolean) => void;
  /** Chip "Túi/Can Refill" đang chọn (W301/R2): giá gói đang hiển thị, null khi đang chọn phân loại của chai. Giá đầu trang đọc số này; các khối chỉ nói về chai (bậc Mua nhiều, tồn, giá đơn vị, Điểm Xanh) ẩn khi có. */
  refillPrice: number | null;
  setRefillPrice: (v: number | null) => void;
}

const Ctx = createContext<PdpSelection | null>(null);

/**
 * Phân loại và số lượng khách đang chọn dùng chung cho giá đầu trang, nút "Thêm vào giỏ" và sheet Đặt định kỳ, để các chỗ luôn ra
 * cùng một giá và cùng một số lượng.
 */
export function PdpSelectionProvider({ initialId, variations, children }: { initialId: string; /** Phân loại của món: có thì link chia sẻ `?v=<id>` chọn sẵn phân loại đó (còn hàng). Trang tĩnh (ISR) nên đọc ở máy khách sau khi dựng. */ variations?: readonly { id: string; stock: number }[]; children: ReactNode }) {
  const [selectedId, setSelectedId] = useState(initialId);
  const [quantity, setQuantity] = useState(1);
  const [buyable, setBuyable] = useState<boolean | null>(null);
  const [refillPrice, setRefillPrice] = useState<number | null>(null);
  const userPicked = useRef(false);
  const sharedPick = useRef<string | null>(null);
  useEffect(() => {
    if (!variations || variations.length < 2 || userPicked.current) return;
    const shared = sharedVariationOf(window.location.search, variations);
    if (!shared) return;
    // Link chia sẻ là lựa chọn có chủ ý: tồn kho/Giờ vàng về muộn không được đổi lại phân loại này (cùng luật với khách tự chọn).
    userPicked.current = true;
    sharedPick.current = shared;
    setSelectedId(shared);
    // Chỉ chạy một lần lúc mở trang: đổi danh sách phân loại sau đó không kéo khách về phân loại của link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const value = useMemo(
    () => ({ selectedId, setSelectedId, quantity, setQuantity, userPicked, sharedPick, buyable, setBuyable, refillPrice, setRefillPrice }),
    [selectedId, quantity, buyable, refillPrice],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const usePdpSelection = () => useContext(Ctx);
