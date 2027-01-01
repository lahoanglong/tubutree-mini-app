'use client';

import { useEffect, useState, type ReactNode } from 'react';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import type { SubscribeProgram } from '@tubutree/app-core/api/subscriptions';
import { pdpBuyModeOrRetail, pdpBuyModes, type PdpBuyModeKey } from '@tubutree/app-core/commerce/pdp-buy-modes';
import type { PdpRefillOfferView } from '@tubutree/app-core/refill/refill-saving';
import { PdpBuyModes } from '@/components/mini/pdp-buy-modes';
import { useOrderingPaused } from '@/components/ordering-pause';
import { usePdpSelection } from '@/components/pdp-selection';
import { trackWebEvent } from '@/lib/analytics';
import { PdpSubscribeRow, subscribeResumeRequested, usePdpSubscribeOffer } from './pdp-extras';
import { PdpRefillOfferBlock } from './pdp-refill-offer';

type PdpVariation = Parameters<typeof PdpSubscribeRow>[0]['variations'][number];

/**
 * Dải chọn cách mua của trang sản phẩm web (w47-01), cùng luật với Mini App (`pdpBuyModes`): "Mua lẻ" mặc định, "Túi Refill" khi chai đã ghép gói,
 * "Định kỳ" khi phân loại đang chọn còn hàng và sản phẩm không chỉ bán giá lẻ (hàng gian hàng đối tác chỉ khi chương trình của gian hàng đang mở). Chỉ chế độ đang chọn có dòng chi tiết: thẻ gói Refill hay nút mở
 * tấm Đặt định kỳ; lối sang trang mọi gói Refill nằm ngay dưới dải, không theo chế độ. Lượt hiện thẻ Refill (`refill_swap_shown`) đếm khi dải có nút Refill, như trước đây đếm khi thẻ hiện.
 */
export function PdpBuyModeStrip({
  slug,
  variations,
  initialConfig,
  refill,
  retailOnly,
  subscribeProgram,
  programShipping,
  refillExtra,
  refillAsChip = false,
}: {
  slug: string;
  variations: PdpVariation[];
  initialConfig?: PublicConfig;
  /** Thẻ gói Refill máy chủ đã dựng; null khi chai chưa ghép gói hay gian hàng tạm nghỉ. */
  refill: PdpRefillOfferView | null;
  retailOnly: boolean;
  /**
   * Chương trình Đặt định kỳ (Thực phẩm, Hoa) mà hàng đối tác này thuộc (`subscribeProgram` của trang chi tiết). Chương trình đang mở thì hàng chỉ bán giá lẻ
   * vẫn có nút "Định kỳ" với % của chương trình; đang tắt hay không có thì như trước (ẩn).
   */
  subscribeProgram?: SubscribeProgram | null;
  /** Phí giao của gian hàng tự giao, để tấm Đặt định kỳ của gói chương trình hiện tiền hàng + phí giao mỗi kỳ. */
  programShipping?: Parameters<typeof PdpSubscribeRow>[0]['programShipping'];
  /** Lối sang trang mọi gói Refill (thành phần máy chủ), ngay dưới dải khi có nút Túi Refill. */
  refillExtra?: ReactNode;
  /**
   * Cờ `catalog.refill_variant_ui_enabled` (W301/R2): gói Refill đã là chip ở hàng chọn Loại (khối mua), nên dải này bỏ nút "Túi Refill" và thẻ dày (còn Mua lẻ / Định kỳ);
   * lối sang trang mọi gói Refill (`refillExtra`, HTML máy chủ) vẫn ở lại khi chai có gói. Tắt: dải y như trước.
   */
  refillAsChip?: boolean;
}) {
  const subscribe = usePdpSubscribeOffer(slug, variations, initialConfig, retailOnly ? subscribeProgram : null);
  // Chip Refill đang chọn (W301b): đăng ký định kỳ là của chai, không áp cho gói nên bỏ mục "Định kỳ" tới khi khách chọn lại cỡ chai.
  const refillChosen = usePdpSelection()?.refillPrice != null;
  const orderingPaused = useOrderingPaused();
  const modes = orderingPaused ? null : pdpBuyModes({ refill, hideRefill: refillAsChip, subscribe: (!retailOnly || subscribe.offer !== null) && !!subscribe.selected && !refillChosen, subscribePct: subscribe.pct });
  const [picked, setPicked] = useState<PdpBuyModeKey>('retail');
  const mode = pdpBuyModeOrRetail(modes, picked);

  // Đọc tham số sau khi gắn (máy chủ không biết URL đầy đủ): dựng HTML luôn là "Mua lẻ" để khỏi lệch khi hydrate.
  useEffect(() => {
    if (subscribeResumeRequested()) setPicked('subscribe');
  }, []);

  const refillShown = refill !== null && modes?.some((m) => m.key === 'refill') === true;
  useEffect(() => {
    if (refillShown) trackWebEvent('refill_swap_shown', { surface: 'pdp' });
  }, [refillShown, refill?.productId]);
  // Chip Refill ở hàng chọn Loại: lượt hiện chip đếm một lần mỗi trang (nguồn `pdp`, như thẻ cũ), cùng điều kiện có gói còn hàng như thẻ cũ.
  const chipShown = refillAsChip && refill !== null;
  useEffect(() => {
    if (chipShown) trackWebEvent('refill_swap_shown', { surface: 'pdp' });
  }, [chipShown, refill?.productId]);

  if (!modes) return chipShown && refillExtra ? <>{refillExtra}</> : null;
  return (
    <>
      <PdpBuyModes modes={modes} mode={mode} onModeChange={setPicked}>
        {mode === 'refill' && refill && <PdpRefillOfferBlock view={refill} trackShown={false} />}
        {mode === 'subscribe' && (
          <PdpSubscribeRow
            slug={slug}
            variations={variations}
            initialConfig={initialConfig}
            subscribeProgram={retailOnly ? subscribeProgram : null}
            programShipping={programShipping}
          />
        )}
      </PdpBuyModes>
      {/* Ngoài phần theo chế độ: link nội bộ có sẵn trong HTML máy chủ dựng (dựng trang luôn là "Mua lẻ"), không đợi khách chọn Túi Refill. */}
      {(refillShown || chipShown) && refillExtra}
    </>
  );
}
