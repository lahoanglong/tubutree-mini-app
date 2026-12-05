import { parseStoryConfig } from '@tubutree/shared-types';
import { readEcoFacts, type PublicEcoFact } from '../eco/facts';
import { CATALOG_ISSUE_LABELS, auditCatalogProducts, type AuditProduct, type CatalogIssueKind } from './catalog-quality-audit';

/**
 * Bộ kiểm hoàn thiện story v2 và báo cáo "cần chủ cung cấp" theo SKU. THUẦN và chỉ đọc: nhận dữ liệu đã có trong tay (fixture hoặc bản đọc sẵn),
 * không gọi mạng, không ghi DB. Thiếu nguồn (bước không có `source`, nguồn không https, thiếu ghi chú quyền dùng, số liệu chưa có dòng đã duyệt)
 * thì SKU `blocked`; thiếu dữ liệu chỉ làm cảnh bị bỏ (nhãn hàng, lỗi catalog) thì `review`. Chữ ghi chú quyền dùng không bao giờ vào báo cáo.
 */
export type NeedLevel = 'blocked' | 'review';
export type OwnerNeedCode =
  | 'step_source_missing'
  | 'step_source_not_https'
  | 'step_rights_missing'
  | 'fact_missing'
  | 'fact_source_not_https'
  | 'brand_missing'
  | 'v1_scene_unused'
  | 'invalid_config'
  | CatalogIssueKind;

export interface OwnerNeed {
  code: OwnerNeedCode;
  level: NeedLevel;
  /** Câu tiếng Việt nói rõ chủ cần đưa gì. */
  message: string;
}

export type SkuVerdict = 'not_applicable' | 'blocked' | 'review' | 'ready';

export interface StoryV2Input {
  slug: string;
  name: string;
  storyConfig?: unknown;
  ecoFacts?: unknown;
  brand?: { story?: string | null; origin?: string | null; storyImages?: readonly unknown[] | null } | null;
}

export interface StoryV2Check {
  slug: string;
  name: string;
  verdict: SkuVerdict;
  needs: OwnerNeed[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const SCENE_LABEL: Record<string, string> = { process_timeline: 'quy trình', usage_steps: 'cách dùng' };
const KIND_LABEL: Record<string, string> = {
  REFILL_PACK: 'túi refill',
  PLASTIC_AVOIDED: 'nhựa tránh được',
  RETURNABLE_PACKAGING: 'bao bì hoàn trả',
  CERTIFICATION: 'chứng nhận',
  INGREDIENT_ORIGIN: 'nguồn gốc nguyên liệu',
};

function verdictOf(needs: readonly OwnerNeed[]): SkuVerdict {
  if (needs.some((n) => n.level === 'blocked')) return 'blocked';
  return needs.length > 0 ? 'review' : 'ready';
}

/** Duyệt thẳng cấu hình thô (chưa qua `parseStoryConfig`, vì bộ parse từ chối cả cấu hình để báo lỗi chung; ở đây cần chỉ đúng bước nào thiếu gì). */
function stepSourceNeeds(config: Record<string, unknown>): OwnerNeed[] {
  const out: OwnerNeed[] = [];
  const scenes = Array.isArray(config.scenes) ? config.scenes : [];
  for (const sc of scenes) {
    if (!isObj(sc) || (sc.kind !== 'process_timeline' && sc.kind !== 'usage_steps')) continue;
    const label = SCENE_LABEL[sc.kind]!;
    (Array.isArray(sc.steps) ? sc.steps : []).forEach((st, i) => {
      const where = `Cảnh ${label}, bước ${i + 1}`;
      const src = isObj(st) && isObj(st.source) ? st.source : null;
      if (!src || (str(src.url) === '' && str(src.kind) === '')) {
        out.push({ code: 'step_source_missing', level: 'blocked', message: `${where}: thiếu nguồn. Chủ cung cấp ảnh bao bì hoặc tài liệu chứng minh bước này.` });
        return;
      }
      if (!/^https:\/\//i.test(str(src.url))) out.push({ code: 'step_source_not_https', level: 'blocked', message: `${where}: nguồn phải là địa chỉ https. Chủ cung cấp lại đường dẫn https.` });
      if (str(src.rightsNote) === '') out.push({ code: 'step_rights_missing', level: 'blocked', message: `${where}: thiếu ghi chú quyền dùng nguồn. Chủ xác nhận được phép dùng và ghi rõ.` });
    });
  }
  return out;
}

export function checkStoryV2Completeness(input: StoryV2Input): StoryV2Check {
  const base = { slug: input.slug, name: input.name };
  const raw = input.storyConfig;
  if (!isObj(raw) || raw.version !== 2 || raw.enabled === false) return { ...base, verdict: 'not_applicable', needs: [] };

  const needs: OwnerNeed[] = stepSourceNeeds(raw);
  if (needs.length > 0) return { ...base, verdict: 'blocked', needs };

  const parsed = parseStoryConfig(raw, { allowV2: true });
  if (!parsed.ok) return { ...base, verdict: 'blocked', needs: [{ code: 'invalid_config', level: 'blocked', message: `Cấu hình story v2 không hợp lệ: ${parsed.error}` }] };
  if (parsed.value.version !== 2) return { ...base, verdict: 'not_applicable', needs: [] };

  const facts = readEcoFacts<PublicEcoFact & { id?: string; status?: string }>(input.ecoFacts).filter((f) => f.status === undefined || f.status === 'APPROVED');
  for (const sc of parsed.value.scenes) {
    if (sc.kind === 'facts_infographic') {
      for (const ref of sc.facts) {
        const hit = ref.ecoFactId !== undefined ? facts.find((f) => f.id === ref.ecoFactId) : facts.find((f) => f.kind === ref.ecoFactKind);
        const what = ref.ecoFactId !== undefined ? `số liệu mã ${ref.ecoFactId}` : `số liệu "${KIND_LABEL[ref.ecoFactKind ?? ''] ?? ref.ecoFactKind}"`;
        if (!hit) needs.push({ code: 'fact_missing', level: 'blocked', message: `Cảnh số liệu: chưa có ${what} đã duyệt. Chủ cung cấp số liệu kèm nguồn để duyệt.` });
        else if (!/^https:\/\//i.test(hit.sourceUrl ?? '')) needs.push({ code: 'fact_source_not_https', level: 'blocked', message: `Cảnh số liệu: ${what} chưa có nguồn https. Chủ cung cấp đường dẫn nguồn.` });
      }
    } else if (sc.kind === 'brand_origin') {
      const b = input.brand;
      const has = (k: 'story' | 'origin' | 'storyImages') => (k === 'storyImages' ? (b?.storyImages ?? []).some((u) => typeof u === 'string' && u.startsWith('https://')) : str(b?.[k]) !== '');
      const lacking = sc.show.filter((k) => !has(k));
      if (lacking.length > 0) needs.push({ code: 'brand_missing', level: 'review', message: `Cảnh thương hiệu: thiếu ${lacking.join(', ')} của nhãn hàng, cảnh sẽ không hiện. Chủ cung cấp nội dung.` });
    } else if (sc.kind === 'variant_arc' || sc.kind === 'ingredient_assembly' || sc.kind === 'hud_callouts') {
      needs.push({ code: 'v1_scene_unused', level: 'review', message: `Cảnh ${sc.kind} (v1) nằm trong cấu hình v2 nhưng bộ vẽ v2 không vẽ. Bỏ khỏi cấu hình hoặc chuyển sang cảnh v2.` });
    }
  }
  return { ...base, verdict: verdictOf(needs), needs };
}

export interface OwnerNeedsProduct extends AuditProduct, Omit<StoryV2Input, 'slug' | 'name'> {}

export interface OwnerNeedsRow {
  slug: string;
  name: string;
  verdict: SkuVerdict;
  needs: OwnerNeed[];
}

export interface OwnerNeedsReport {
  summary: { total: number; blocked: number; review: number; ready: number; notApplicable: number };
  /** Chỉ các SKU còn cần gì hoặc đã xong: blocked, review, rồi ready/not_applicable; cùng loại theo tên. */
  rows: OwnerNeedsRow[];
}

const RANK: Record<SkuVerdict, number> = { blocked: 0, review: 1, ready: 2, not_applicable: 3 };

export function buildOwnerNeedsReport(products: readonly OwnerNeedsProduct[]): OwnerNeedsReport {
  const audit = auditCatalogProducts(products);
  const issuesBySlug = new Map(audit.rows.map((r) => [r.slug, r.issues]));
  const rows = products.map((p): OwnerNeedsRow => {
    const story = checkStoryV2Completeness(p);
    const catalog: OwnerNeed[] = (issuesBySlug.get(p.slug) ?? []).map((i) => ({ code: i.kind, level: 'review', message: `${CATALOG_ISSUE_LABELS[i.kind]}: ${i.detail}` }));
    const needs = [...story.needs, ...catalog];
    const verdict = story.verdict === 'not_applicable' && catalog.length === 0 ? 'not_applicable' : verdictOf(needs);
    return { slug: p.slug, name: p.name, verdict, needs };
  });
  rows.sort((a, b) => RANK[a.verdict] - RANK[b.verdict] || a.name.localeCompare(b.name, 'vi'));
  const count = (v: SkuVerdict) => rows.filter((r) => r.verdict === v).length;
  return { summary: { total: rows.length, blocked: count('blocked'), review: count('review'), ready: count('ready'), notApplicable: count('not_applicable') }, rows };
}

/** Markdown để dán thẳng vào PR. Không in ghi chú quyền dùng hay đường dẫn nguồn thô. */
export function formatOwnerNeedsMarkdown(report: OwnerNeedsReport): string {
  const s = report.summary;
  if (s.total === 0) return '## Cần chủ cung cấp theo SKU\n\nKhông có sản phẩm nào để kiểm.\n';
  const lines = [
    '## Cần chủ cung cấp theo SKU',
    '',
    `Tổng ${s.total} SKU: blocked ${s.blocked}, review ${s.review}, ready ${s.ready}, không áp dụng ${s.notApplicable}.`,
    '',
  ];
  for (const r of report.rows) {
    if (r.needs.length === 0) continue;
    lines.push(`### \`${r.slug}\` — ${r.name} (${r.verdict})`, ...r.needs.map((n) => `- [${n.level}] ${n.message}`), '');
  }
  return lines.join('\n');
}
