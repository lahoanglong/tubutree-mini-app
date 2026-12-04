import { parseStoryConfig, type StoryScene, type StoryFactDisplay, type StorySourceKind } from '@tubutree/shared-types';
import { ecoFactsFor } from '../eco/fact-lines';
import { readEcoFacts, type PublicEcoFact } from '../eco/facts';

/**
 * Dựng cảnh story v2 từ cấu hình đã lưu, số liệu xanh đã duyệt và dữ liệu nhãn hàng. Hàm thuần, không gọi API. Chỉ chạy khi cờ
 * `product_story.v2_enabled` bật (`flagOn`); tắt thì trả null và `resolveStoryConfig` (v1) không đổi gì.
 */

/** Dòng số liệu như API công khai trả (chỉ dòng đã duyệt, không có `status`) hoặc từ nơi có trạng thái (xem trước ở admin). */
export type StoryFactInput = PublicEcoFact & { id?: string; status?: string };

export interface StoryBrandInput {
  story?: string | null;
  origin?: string | null;
  storyImages?: readonly unknown[] | null;
}

export interface ResolveStoryV2Input {
  config: unknown;
  ecoFacts: unknown;
  brand: StoryBrandInput | null | undefined;
  variationId: string | null | undefined;
  flagOn: boolean;
  /** Loại số liệu khối "Điểm nổi bật" đang vẽ thật (xem `pdpShownEcoKinds`); số liệu cùng loại bị bỏ để khỏi lặp. Không truyền thì không bỏ gì. */
  shownEcoKinds?: readonly string[];
}

export interface StoryFactView {
  id?: string;
  kind: PublicEcoFact['kind'];
  valueGrams: number | null;
  baselineText: string | null;
  co2Grams: number | null;
  label: string | null;
  sourceUrl: string;
}

export interface StoryStepView {
  title: string;
  body: string;
  /** Nguồn hiển thị; ghi chú quyền dùng là nội bộ và không bao giờ có ở đây. */
  source: { kind: StorySourceKind; url: string };
}

export type StorySceneV2View =
  | StoryScene
  | { kind: 'facts_infographic'; display: StoryFactDisplay; facts: StoryFactView[] }
  | { kind: 'brand_origin'; story?: string; origin?: string; storyImages?: string[] }
  | { kind: 'process_timeline'; steps: StoryStepView[] }
  | { kind: 'usage_steps'; steps: StoryStepView[] };

export interface StoryV2View {
  cutoutUrl?: string;
  scenes: StorySceneV2View[];
}

const approved = (f: StoryFactInput): boolean => f.status === undefined || f.status === 'APPROVED';
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

function factView(f: StoryFactInput): StoryFactView {
  return { ...(f.id !== undefined ? { id: f.id } : {}), kind: f.kind, valueGrams: f.valueGrams, baselineText: f.baselineText, co2Grams: f.co2Grams, label: f.label, sourceUrl: f.sourceUrl };
}

export function resolveStoryV2(input: ResolveStoryV2Input): StoryV2View | null {
  if (!input.flagOn) return null;
  const parsed = parseStoryConfig(input.config, { allowV2: true });
  if (!parsed.ok || parsed.value.version !== 2 || !parsed.value.enabled) return null;

  const facts = readEcoFacts<StoryFactInput>(input.ecoFacts).filter(approved);
  const forVariation = facts.filter((f) => f.variationId == null || f.variationId === (input.variationId ?? null));
  const shownKinds = new Set<string>(input.shownEcoKinds ?? []);

  const scenes: StorySceneV2View[] = [];
  for (const sc of parsed.value.scenes) {
    if (sc.kind === 'facts_infographic') {
      const picked: StoryFactInput[] = [];
      for (const ref of sc.facts) {
        const hit = ref.ecoFactId !== undefined ? forVariation.find((f) => f.id === ref.ecoFactId) : ecoFactsFor(forVariation, input.variationId).find((f) => f.kind === ref.ecoFactKind);
        if (hit && !picked.includes(hit) && !shownKinds.has(hit.kind)) picked.push(hit);
      }
      if (picked.length > 0) scenes.push({ kind: 'facts_infographic', display: sc.display, facts: picked.map(factView) });
    } else if (sc.kind === 'brand_origin') {
      const b = input.brand;
      if (!b) continue;
      const out: { kind: 'brand_origin'; story?: string; origin?: string; storyImages?: string[] } = { kind: 'brand_origin' };
      const story = sc.show.includes('story') ? text(b.story) : undefined;
      const origin = sc.show.includes('origin') ? text(b.origin) : undefined;
      const images = sc.show.includes('storyImages') ? (b.storyImages ?? []).filter((u): u is string => typeof u === 'string' && u.startsWith('https://')) : [];
      if (story) out.story = story;
      if (origin) out.origin = origin;
      if (images.length > 0) out.storyImages = images;
      if (out.story || out.origin || out.storyImages) scenes.push(out);
    } else if (sc.kind === 'process_timeline' || sc.kind === 'usage_steps') {
      const steps = sc.steps.map((st): StoryStepView => ({ title: st.title, body: st.body, source: { kind: st.source.kind, url: st.source.url } }));
      if (steps.length > 0) scenes.push({ kind: sc.kind, steps });
    }
    // Cảnh v1 trong cấu hình v2 không do bộ vẽ v2 đảm nhiệm (khung v1 không đọc cấu hình v2): bỏ, để không có khối rỗng.
  }
  if (scenes.length === 0) return null;
  return { ...(parsed.value.cutoutUrl ? { cutoutUrl: parsed.value.cutoutUrl } : {}), scenes };
}
