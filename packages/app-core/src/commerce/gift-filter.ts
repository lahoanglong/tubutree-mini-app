import type { ComboView } from './bundle-combo';
import { vnd } from './money';

/**
 * Lọc combo quà theo tầm giá và người nhận (trang `/tet`). Không có số tiền viết sẵn: tầm giá suy từ giá combo đang bán. Người nhận suy từ TÊN món
 * vì combo chưa có trường này; chỉ đưa ra lựa chọn thật sự thu hẹp danh sách, nên ít combo hay combo cùng loại thì không hỏi gì.
 */
export type GiftRecipient = 'family' | 'work';

export const GIFT_FILTER_COPY = {
  priceLabel: 'Tầm giá',
  recipientLabel: 'Tặng ai',
  recipients: { family: 'Gia đình', work: 'Đối tác, đồng nghiệp' } satisfies Record<GiftRecipient, string>,
  none: 'Chưa có combo hợp cả hai lựa chọn.',
  clear: 'Bỏ lọc',
} as const;

export interface GiftPriceBand {
  key: string;
  min: number;
  /** null = không có trần. Giá đúng bằng `max` thuộc tầm kế tiếp. */
  max: number | null;
  label: string;
}

export interface GiftFilter {
  band: string | null;
  recipient: GiftRecipient | null;
}

export const NO_GIFT_FILTER: GiftFilter = { band: null, recipient: null };

/** Mốc tròn nhất nằm trong (lo, hi]; hai giá sát nhau quá thì không có mốc. */
function roundCut(lo: number, hi: number): number | null {
  for (const step of [500_000, 100_000, 50_000, 10_000]) {
    const cut = Math.floor(hi / step) * step;
    if (cut > lo) return cut;
  }
  return null;
}

export function giftPriceBands(totals: readonly number[]): GiftPriceBand[] {
  const sorted = [...totals].sort((a, b) => a - b);
  const n = sorted.length;
  const groups = n >= 6 ? 3 : 2;
  const cuts = new Set<number>();
  for (let g = 1; g < groups; g++) {
    const ideal = Math.max(1, Math.floor((n * g) / groups));
    // Chỗ chia đều rơi vào hai giá bằng nhau thì lấy khe giá gần nhất.
    const gaps = sorted.map((_, i) => i).slice(1).sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal) || a - b);
    for (const i of gaps) {
      const cut = roundCut(sorted[i - 1]!, sorted[i]!);
      if (cut === null) continue;
      cuts.add(cut);
      break;
    }
  }
  if (cuts.size === 0) return [];
  const edges = [0, ...[...cuts].sort((a, b) => a - b)];
  return edges.map((min, i) => {
    const max = edges[i + 1] ?? null;
    const label = max === null ? `Từ ${vnd(min)}` : min === 0 ? `Dưới ${vnd(max)}` : `${vnd(min)} – ${vnd(max)}`;
    return { key: `${min}-${max ?? ''}`, min, max, label };
  });
}

const HOUSEHOLD = [
  'giặt', 'xả vải', 'rửa', 'lau', 'vệ sinh', 'tẩy', 'toilet', 'bồn cầu', 'xà phòng', 'khử mùi',
  'gội', 'tắm', 'đánh răng', 'súc miệng', 'xịt', 'kem dưỡng',
];
const FOOD = ['cà phê', 'trà', 'mật ong', 'mật hoa', 'bánh', 'kẹo', 'mứt', 'hạt', 'trái cây', 'sấy', 'sô cô la', 'socola', 'chocolate', 'granola', 'yến', 'ngũ cốc', 'nước ép'];

/** So theo từ trọn vẹn: "trà" không khớp trong "tràng". */
const hasWord = (name: string, words: readonly string[]) => {
  const text = ` ${name.normalize('NFC').toLowerCase().replace(/[^\p{L}]+/gu, ' ')} `;
  return words.some((w) => text.includes(` ${w} `));
};

/** Có món lau dọn, giặt rửa, chăm sóc cá nhân thì chỉ hợp gia đình; toàn đồ ăn uống thì biếu đối tác, đồng nghiệp cũng hợp; có món không nhận ra thì không gán. */
export function comboRecipients(combo: Pick<ComboView, 'items'>): GiftRecipient[] {
  if (combo.items.some((it) => hasWord(it.name, HOUSEHOLD))) return ['family'];
  return combo.items.length > 0 && combo.items.every((it) => hasWord(it.name, FOOD)) ? ['family', 'work'] : [];
}

const RECIPIENTS: readonly GiftRecipient[] = ['family', 'work'];

export function giftFilterOptions(views: readonly ComboView[]): { bands: GiftPriceBand[]; recipients: GiftRecipient[] } {
  const recipients = RECIPIENTS.filter((r) => {
    const n = views.filter((v) => comboRecipients(v).includes(r)).length;
    return n > 0 && n < views.length;
  });
  return { bands: giftPriceBands(views.map((v) => v.comboTotal)), recipients };
}

/** Giữ thứ tự danh sách. Lựa chọn không còn trong danh sách hiện tại (combo vừa hết hàng) thì bỏ qua. */
export function applyGiftFilter(views: readonly ComboView[], filter: GiftFilter): ComboView[] {
  const { bands, recipients } = giftFilterOptions(views);
  const band = bands.find((b) => b.key === filter.band);
  const recipient = recipients.find((r) => r === filter.recipient);
  return views.filter(
    (v) => (!band || (v.comboTotal >= band.min && (band.max === null || v.comboTotal < band.max))) && (!recipient || comboRecipients(v).includes(recipient)),
  );
}
