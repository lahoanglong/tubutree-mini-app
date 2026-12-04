import { fillEcoCopy } from './copy';
import { ecoGrams, readEcoFacts, type EcoFactKind, type PublicEcoFact } from './facts';

// Chỉ trang sản phẩm vẽ các dòng này; `facts.ts` (nhãn thẻ) chạy ở Trang chủ nên giữ gọn cho gói đầu của Mini.

export interface EcoFactLine {
  kind: EcoFactKind;
  text: string;
  sourceUrl: string;
  /** Tên miền của nguồn ("pannature.org"): Mini App chỉ ghi chữ vì webview Zalo chặn link ngoài. */
  sourceHost: string;
}

export const hostOf = (url: string): string | null => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.hostname.replace(/^www\./, '') : null;
  } catch {
    return null;
  }
};

/** Sự thật áp cho phân loại đang chọn: dòng cả sản phẩm cộng dòng của đúng phân loại; cùng loại thì dòng phân loại thắng. */
export function ecoFactsFor(facts: unknown, variationId: string | null | undefined): PublicEcoFact[] {
  const byKind = new Map<EcoFactKind, PublicEcoFact>();
  for (const f of readEcoFacts<PublicEcoFact>(facts)) {
    if (f.variationId != null && f.variationId !== variationId) continue;
    const prev = byKind.get(f.kind);
    if (!prev || (prev.variationId == null && f.variationId != null)) byKind.set(f.kind, f);
  }
  return [...byKind.values()];
}

/** Chữ một dòng số liệu (cùng chữ khối "Điểm cộng xanh"); null khi thiếu chữ để hiện. */
export function ecoFactText(f: PublicEcoFact): string | null {
  const label = typeof f.label === 'string' ? f.label.trim() : '';
  switch (f.kind) {
    case 'REFILL_PACK':
      return fillEcoCopy('eco.refill');
    case 'PLASTIC_AVOIDED': {
      const g = ecoGrams(f.valueGrams);
      if (!g) return null;
      const base = typeof f.baselineText === 'string' ? f.baselineText.trim() : '';
      return base ? fillEcoCopy('eco.plasticVs', { g, base }) : fillEcoCopy('eco.plastic', { g });
    }
    case 'RETURNABLE_PACKAGING':
      return fillEcoCopy('eco.return');
    default:
      return label || null;
  }
}

/** Tối đa 4 dòng của khối "Điểm cộng xanh"; dòng thiếu nguồn https hay thiếu chữ bị bỏ. Rỗng thì trang ẩn cả khối. */
export function ecoFactLines(facts: unknown, variationId: string | null | undefined): EcoFactLine[] {
  const out: EcoFactLine[] = [];
  for (const f of ecoFactsFor(facts, variationId)) {
    const sourceHost = typeof f.sourceUrl === 'string' ? hostOf(f.sourceUrl) : null;
    const text = ecoFactText(f);
    if (!sourceHost || !text) continue;
    out.push({ kind: f.kind, text, sourceUrl: f.sourceUrl, sourceHost });
    if (out.length === 4) break;
  }
  return out;
}
