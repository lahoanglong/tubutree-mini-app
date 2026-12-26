import { Injectable } from '@nestjs/common';
import { TET_GIFT_SETS_ENABLED_KEY } from '../campaigns/tet-landing';
import { SystemConfigService } from '../system-config/system-config.service';
import { comboTotal, type GiftBudget, type GiftRecipient } from './gift-ai-combo';
import { GiftAiComboService, type GiftAiComboItemDTO } from './gift-ai-combo.service';
import { buildTetGiftSets, hasTetGiftShelf } from './tet-gift-sets';

export interface TetGiftSetDTO {
  id: string;
  recipient: GiftRecipient;
  budget: GiftBudget;
  items: GiftAiComboItemDTO[];
  /** Tổng giá lẻ (giá x số lượng). */
  total: number;
}

export interface TetGiftSetsDTO {
  /** false khi cờ tắt, kho còn quá ít món hợp làm quà hoặc không lắp được bộ nào: trang không vẽ kệ. */
  enabled: boolean;
  sets: TetGiftSetDTO[];
}

/** Bộ quà Tết của trang `/tet` (`GET /bundles/tet-gift-sets`): cùng kho ứng viên và bộ đệm 30 giây với "AI lắp combo quà Tết", không gọi AI. */
@Injectable()
export class TetGiftSetsService {
  constructor(
    private readonly gifts: GiftAiComboService,
    private readonly config: SystemConfigService,
  ) {}

  async list(): Promise<TetGiftSetsDTO> {
    if ((await this.config.get<unknown>(TET_GIFT_SETS_ENABLED_KEY, false)) !== true) return { enabled: false, sets: [] };
    const { rows, cards } = await this.gifts.giftPool();
    const priceOf = new Map(rows.map((r) => [r.variationId, r.price]));
    // Thẻ bộ quà không có chỗ ghi "Hình minh hoạ", nên chỉ nhận món có ảnh thật.
    const withPhoto = rows.filter((r) => {
      const card = cards.get(r.productId);
      return !card || (!!card.thumbnail && !card.illustrative);
    });
    if (!hasTetGiftShelf(withPhoto)) return { enabled: false, sets: [] };
    const sets = buildTetGiftSets(withPhoto).flatMap(({ recipient, budget, lines }) => {
      const items = lines.flatMap((l) => {
        const product = cards.get(l.productId);
        return product ? [{ ...l, product }] : [];
      });
      const total = comboTotal(lines, (v) => priceOf.get(v));
      return items.length === lines.length && total !== null ? [{ id: `${budget}-${recipient}`, recipient, budget, items, total }] : [];
    });
    return { enabled: sets.length > 0, sets };
  }
}
