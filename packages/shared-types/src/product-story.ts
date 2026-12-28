import { claimsIn } from './copy-claims-guard';
import { ECO_FACT_KIND_NAMES } from './analytics';

/**
 * Cấu hình câu chuyện sản phẩm (cột Product.storyConfig). Nguồn kiểu và bộ kiểm duy nhất: API kiểm trước khi ghi,
 * app-core dùng để dựng preset, hai app chỉ vẽ kết quả đã qua `parseStoryConfig`.
 */
export const STORY_LIMITS = {
  maxScenes: 3,
  maxSteps: 5,
  maxLayersPerStep: 6,
  maxHudPoints: 4,
  maxArcItems: 8,
  maxLabel: 40,
  maxBody: 140,
  maxClosing: 80,
  maxJsonBytes: 16 * 1024,
} as const;

export type StoryAmbient = 'leaf' | 'amber' | 'rose' | 'sky' | 'sand';
export type StoryFrom = 'top' | 'left' | 'right' | 'bottom';

export interface IngredientLayerSprite {
  id: string;
  /** Mã sprite trong thư viện nguyên liệu (app-core). Một trong `spriteId`/`imageUrl`. */
  spriteId?: string;
  /** Ảnh nguyên liệu tải lên: chỉ https hoặc đường dẫn `/api/...`. */
  imageUrl?: string;
  label: string;
  from: StoryFrom;
  xPct: number;
  yPct: number;
  scale: number;
  rotateDeg: number;
}

/**
 * Năm phần của một câu chuyện, đúng thứ tự khách đọc: món là gì, làm từ gì, dùng thế nào, cỡ và hạn dùng, ai nên mua.
 * Trang khách chỉ vẽ khi đủ cả năm, mỗi phần một câu và một ảnh (`storyParts` ở app-core).
 */
export const STORY_PARTS = ['what', 'made', 'use', 'size', 'who'] as const;
export type StoryPart = (typeof STORY_PARTS)[number];

/** Vùng ảnh lấy ra cho một phần, tính theo phần trăm BỀ RỘNG ảnh gốc (cả `yPct`); khung luôn 4:3 nên chiều cao suy ra từ `wPct`. */
export interface StoryPhotoCrop {
  xPct: number;
  yPct: number;
  wPct: number;
}

export interface AssemblyStep {
  title: string;
  body: string;
  layers: IngredientLayerSprite[];
  /** Phần của khung 5 phần. Bước cũ không có phần thì không được vẽ cho khách. */
  part?: StoryPart;
  /** Ảnh thật của phần này. */
  photoUrl?: string;
  crop?: StoryPhotoCrop;
}

export interface HudCalloutPoint {
  id: string;
  xPct: number;
  yPct: number;
  label: string;
  value?: string;
  barPct?: number;
  side: 'left' | 'right';
}

export interface VariantArcItem {
  variationId?: string;
  label: string;
  ambient: StoryAmbient;
}

export type StoryScene =
  | { kind: 'variant_arc'; items: VariantArcItem[] }
  | { kind: 'ingredient_assembly'; steps: AssemblyStep[] }
  | { kind: 'hud_callouts'; points: HudCalloutPoint[]; closing: string };

/**
 * Khung ảnh sản phẩm trên sân khấu. `cutout`: ảnh đã tách nền, đặt thẳng lên nền cảnh. `floating-card`: ảnh có nền (poster, ảnh chụp
 * bối cảnh) nằm trong thẻ bo góc có viền mảnh và bóng, để không lộ cạnh vuông trên nền cảnh. Không đặt thì app-core suy ra: có
 * `cutoutUrl` là `cutout`, không có là `floating-card`.
 */
export type StoryImageFrame = 'floating-card' | 'cutout';
export const STORY_IMAGE_FRAMES: readonly StoryImageFrame[] = ['floating-card', 'cutout'];

export interface ProductStoryConfig {
  version: 1;
  enabled: boolean;
  cutoutUrl?: string;
  imageFrame?: StoryImageFrame;
  scenes: StoryScene[];
}

/** Khoá cờ (system-config) bật khung v2. Tắt thì `parseStoryConfig` mặc định từ chối version 2. */
export const STORY_V2_FLAG = 'product_story.v2_enabled';

export const STORY_V2_LIMITS = {
  maxScenes: 6,
  maxFacts: 6,
  maxSteps: 6,
  maxRightsNote: 200,
} as const;

/** Nguồn của một bước quy trình hoặc cách dùng: ảnh bao bì hoặc tài liệu, kèm ghi chú quyền dùng. Không có thì bước bị từ chối. */
export type StorySourceKind = 'packaging_image' | 'document';
export interface StorySource {
  kind: StorySourceKind;
  /** Chỉ https hoặc ảnh đã đăng ký (cùng luật với `imageUrl`). */
  url: string;
  /** Ghi chú quyền dùng (ai cho phép, giấy tờ nào). Nội bộ, không vẽ ra màn khách. */
  rightsNote: string;
}

export interface SourcedStep {
  title: string;
  body: string;
  source: StorySource;
}

/** Cách vẽ sự thật: thanh, vòng hoặc con số. Chữ và số lấy từ ProductEcoFact đã duyệt, không nhập tay. */
export type StoryFactDisplay = 'bar' | 'ring' | 'number';
export const STORY_FACT_DISPLAYS: readonly StoryFactDisplay[] = ['bar', 'ring', 'number'];

/** Tham chiếu một sự thật: đúng một trong `ecoFactId` (một dòng cụ thể) hoặc `ecoFactKind` (mọi dòng đã duyệt của loại đó). */
export type StoryFactRef = { ecoFactId: string; ecoFactKind?: undefined } | { ecoFactKind: (typeof ECO_FACT_KIND_NAMES)[number]; ecoFactId?: undefined };

/** Phần của Brand được phép hiện; chữ lấy từ Brand.story, origin, storyImages, không nhận chữ tự do ở đây. */
export type BrandOriginField = 'story' | 'origin' | 'storyImages';
export const BRAND_ORIGIN_FIELDS: readonly BrandOriginField[] = ['story', 'origin', 'storyImages'];

export type StorySceneV2 =
  | StoryScene
  | { kind: 'facts_infographic'; display: StoryFactDisplay; facts: StoryFactRef[] }
  | { kind: 'brand_origin'; show: BrandOriginField[] }
  | { kind: 'process_timeline'; steps: SourcedStep[] }
  | { kind: 'usage_steps'; steps: SourcedStep[] };

export interface ProductStoryConfigV2 {
  version: 2;
  enabled: boolean;
  cutoutUrl?: string;
  imageFrame?: StoryImageFrame;
  scenes: StorySceneV2[];
}

export type ParseStoryResult = { ok: true; value: ProductStoryConfig } | { ok: false; error: string };
export type ParseStoryResultAny = { ok: true; value: ProductStoryConfig | ProductStoryConfigV2 } | { ok: false; error: string };
export interface ParseStoryOptions {
  /** Cờ `product_story.v2_enabled`. Mặc định tắt: version 2 bị từ chối. */
  allowV2?: boolean;
}

const AMBIENTS: readonly StoryAmbient[] = ['leaf', 'amber', 'rose', 'sky', 'sand'];
const FROMS: readonly StoryFrom[] = ['top', 'left', 'right', 'bottom'];

class Bad extends Error {}
const fail = (msg: string): never => {
  throw new Bad(msg);
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Chữ hiển thị: luôn là text, bỏ `<` `>` (không bao giờ là HTML), cắt theo trần. */
function text(v: unknown, max: number, what: string, required = true): string {
  if (v === undefined || v === null || v === '') {
    if (required) fail(`${what} thiếu`);
    return '';
  }
  if (typeof v !== 'string') fail(`${what} phải là chữ`);
  const clean = (v as string).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  if (required && clean === '') fail(`${what} thiếu`);
  return clean.slice(0, max);
}

function num(v: unknown, lo: number, hi: number, what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${what} phải là số`);
  return Math.min(hi, Math.max(lo, v as number));
}

/** Ảnh sản phẩm đã đăng ký ở API: `/public-image/product/<id>/<số thứ tự>` (mã `v` tuỳ chọn). Máy khách ghép thêm địa chỉ API phía trước. */
const OWN_PRODUCT_IMAGE = /^\/public-image\/product\/[A-Za-z0-9_-]{1,64}\/\d{1,2}(?:\?v=[0-9a-f]{1,32})?$/;

function url(v: unknown, what: string): string {
  if (typeof v !== 'string') return fail(`${what} phải là đường dẫn`);
  const s = v.trim();
  if (s.length > 2048) fail(`${what} quá dài`);
  if (s.startsWith('/api/') && !s.includes('..') && !s.includes('//')) return s;
  if (OWN_PRODUCT_IMAGE.test(s)) return s;
  try {
    if (new URL(s).protocol === 'https:') return s;
  } catch {
    /* rơi xuống lỗi */
  }
  return fail(`${what} chỉ nhận link https hoặc ảnh đã đăng ký`);
}

function arr(v: unknown, max: number, what: string): unknown[] {
  if (!Array.isArray(v)) return fail(`${what} phải là danh sách`);
  if (v.length > max) fail(`${what} tối đa ${max} mục`);
  return v;
}

function layer(raw: unknown): IngredientLayerSprite {
  if (!isObj(raw)) return fail('lớp nguyên liệu không hợp lệ');
  const from = raw.from;
  if (!FROMS.includes(from as StoryFrom)) fail('hướng bay không hợp lệ');
  const out: IngredientLayerSprite = {
    id: text(raw.id, STORY_LIMITS.maxLabel, 'mã lớp'),
    label: text(raw.label, STORY_LIMITS.maxLabel, 'tên lớp'),
    from: from as StoryFrom,
    xPct: num(raw.xPct, 0, 100, 'xPct'),
    yPct: num(raw.yPct, 0, 100, 'yPct'),
    scale: num(raw.scale, 0.2, 3, 'scale'),
    rotateDeg: num(raw.rotateDeg, -180, 180, 'rotateDeg'),
  };
  if (raw.spriteId !== undefined) out.spriteId = text(raw.spriteId, STORY_LIMITS.maxLabel, 'spriteId');
  if (raw.imageUrl !== undefined) out.imageUrl = url(raw.imageUrl, 'imageUrl');
  if (out.spriteId === undefined && out.imageUrl === undefined) fail('lớp cần spriteId hoặc imageUrl');
  return out;
}

const MIN_CROP_PCT = 5;
/** Kẹp vùng cắt trong bề ngang ảnh. Chiều dọc chỉ kẹp rộng tay vì ở đây không biết tỉ lệ ảnh. */
function photoCrop(raw: unknown): StoryPhotoCrop {
  if (!isObj(raw)) return fail('vùng ảnh không hợp lệ');
  const wPct = num(raw.wPct, MIN_CROP_PCT, 100, 'wPct');
  return { xPct: num(raw.xPct, 0, 100 - wPct, 'xPct'), yPct: num(raw.yPct, 0, 300, 'yPct'), wPct };
}

function scene(raw: unknown): StoryScene {
  if (!isObj(raw)) return fail('cảnh không hợp lệ');
  if (raw.kind === 'variant_arc') {
    const rawItems = arr(raw.items, STORY_LIMITS.maxArcItems, 'mục vòng cung');
    if (rawItems.length === 0) fail('vòng cung cần ít nhất một mục');
    const items = rawItems.map((it): VariantArcItem => {
      if (!isObj(it)) return fail('mục vòng cung không hợp lệ');
      if (!AMBIENTS.includes(it.ambient as StoryAmbient)) fail('màu nền không hợp lệ');
      const out: VariantArcItem = { label: text(it.label, STORY_LIMITS.maxLabel, 'nhãn'), ambient: it.ambient as StoryAmbient };
      if (it.variationId !== undefined) out.variationId = text(it.variationId, 64, 'variationId');
      return out;
    });
    return { kind: 'variant_arc', items };
  }
  if (raw.kind === 'ingredient_assembly') {
    const steps = arr(raw.steps, STORY_LIMITS.maxSteps, 'bước').map((st): AssemblyStep => {
      if (!isObj(st)) return fail('bước không hợp lệ');
      const out: AssemblyStep = {
        title: text(st.title, STORY_LIMITS.maxLabel, 'tiêu đề bước'),
        body: text(st.body, STORY_LIMITS.maxBody, 'nội dung bước', false),
        layers: arr(st.layers ?? [], STORY_LIMITS.maxLayersPerStep, 'lớp nguyên liệu').map(layer),
      };
      if (st.part !== undefined) {
        if (!STORY_PARTS.includes(st.part as StoryPart)) fail('phần câu chuyện không hợp lệ');
        out.part = st.part as StoryPart;
      }
      if (st.photoUrl !== undefined) out.photoUrl = url(st.photoUrl, 'ảnh của phần');
      if (st.crop !== undefined) out.crop = photoCrop(st.crop);
      return out;
    });
    const parts = steps.flatMap((s) => (s.part ? [s.part] : []));
    if (new Set(parts).size !== parts.length) fail('mỗi phần câu chuyện chỉ có một bước');
    return { kind: 'ingredient_assembly', steps };
  }
  if (raw.kind === 'hud_callouts') {
    const points = arr(raw.points, STORY_LIMITS.maxHudPoints, 'điểm chỉ').map((p): HudCalloutPoint => {
      if (!isObj(p)) return fail('điểm chỉ không hợp lệ');
      if (p.side !== 'left' && p.side !== 'right') fail('phía thẻ không hợp lệ');
      const out: HudCalloutPoint = {
        id: text(p.id, STORY_LIMITS.maxLabel, 'mã điểm'),
        xPct: num(p.xPct, 0, 100, 'xPct'),
        yPct: num(p.yPct, 0, 100, 'yPct'),
        label: text(p.label, STORY_LIMITS.maxLabel, 'nhãn điểm'),
        side: p.side as 'left' | 'right',
      };
      if (p.value !== undefined) out.value = text(p.value, STORY_LIMITS.maxLabel, 'giá trị', false);
      if (p.barPct !== undefined) out.barPct = num(p.barPct, 0, 100, 'barPct');
      return out;
    });
    return { kind: 'hud_callouts', points, closing: text(raw.closing, STORY_LIMITS.maxClosing, 'câu kết', false) };
  }
  return fail('loại cảnh không hợp lệ');
}

const noExtraKeys = (o: Record<string, unknown>, allowed: readonly string[], what: string): void => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) fail(`${what} chỉ nhận tham chiếu, không nhận chữ hay số nhập tay`);
};

/** Chữ khách thấy ở bước: qua `claimsIn` (y tế, chứng nhận, tự nhiên, con số phần trăm...). */
function claimFreeText(v: unknown, max: number, what: string, required: boolean): string {
  const t = text(typeof v === 'string' ? v.normalize('NFKC') : v, max, what, required);
  if (t === '') return t;
  if (/[\u0370-\u03FF\u0400-\u04FF]/.test(t)) fail(`${what} lẫn chữ Hy Lạp hoặc Cyrillic (giống chữ Latin để lách bộ chặn)`);
  if (claimsIn(t).length > 0) fail(`${what} chứa lời tuyên bố cần giấy tờ (y tế, chứng nhận, an toàn...). Gắn số liệu đã duyệt thay vì viết tay`);
  return t;
}

function httpsOnly(v: unknown, what: string): string {
  const s = url(v, what);
  if (!s.startsWith('https://')) fail(`${what} chỉ nhận link https`);
  return s;
}

function source(raw: unknown, what: string): StorySource {
  if (!isObj(raw)) return fail(`${what} thiếu nguồn (ảnh bao bì hoặc tài liệu)`);
  noExtraKeys(raw, ['kind', 'url', 'rightsNote'], 'nguồn');
  if (raw.kind !== 'packaging_image' && raw.kind !== 'document') fail(`${what}: loại nguồn phải là ảnh bao bì hoặc tài liệu`);
  return {
    kind: raw.kind as StorySourceKind,
    url: httpsOnly(raw.url, `${what}: link nguồn`),
    rightsNote: text(raw.rightsNote, STORY_V2_LIMITS.maxRightsNote, `${what}: ghi chú quyền dùng`),
  };
}

function sourcedSteps(raw: unknown, scene: string): SourcedStep[] {
  const steps = arr(raw, STORY_V2_LIMITS.maxSteps, 'bước');
  if (steps.length === 0) fail('cần ít nhất một bước');
  return steps.map((st, i): SourcedStep => {
    if (!isObj(st)) return fail('bước không hợp lệ');
    const what = `${scene}, bước ${i + 1}`;
    return {
      title: claimFreeText(st.title, STORY_LIMITS.maxLabel, `${what}: tiêu đề`, true),
      body: claimFreeText(st.body, STORY_LIMITS.maxBody, `${what}: nội dung`, false),
      source: source(st.source, what),
    };
  });
}

function sceneV2(raw: unknown): StorySceneV2 {
  if (!isObj(raw)) return fail('cảnh không hợp lệ');
  if (raw.kind === 'facts_infographic') {
    noExtraKeys(raw, ['kind', 'display', 'facts'], 'cảnh số liệu');
    if (!STORY_FACT_DISPLAYS.includes(raw.display as StoryFactDisplay)) fail('kiểu hiển thị số liệu không hợp lệ');
    const refs = arr(raw.facts, STORY_V2_LIMITS.maxFacts, 'số liệu');
    if (refs.length === 0) fail('cảnh số liệu cần ít nhất một tham chiếu');
    const facts = refs.map((f): StoryFactRef => {
      if (!isObj(f)) return fail('tham chiếu số liệu không hợp lệ');
      noExtraKeys(f, ['ecoFactId', 'ecoFactKind'], 'cảnh số liệu');
      const hasId = f.ecoFactId !== undefined;
      const hasKind = f.ecoFactKind !== undefined;
      if (hasId === hasKind) return fail('mỗi tham chiếu cần đúng một trong ecoFactId hoặc ecoFactKind');
      if (hasId) {
        if (typeof f.ecoFactId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(f.ecoFactId)) return fail('ecoFactId không hợp lệ');
        return { ecoFactId: f.ecoFactId };
      }
      if (!ECO_FACT_KIND_NAMES.includes(f.ecoFactKind as (typeof ECO_FACT_KIND_NAMES)[number])) return fail('loại số liệu không hợp lệ');
      return { ecoFactKind: f.ecoFactKind as (typeof ECO_FACT_KIND_NAMES)[number] };
    });
    return { kind: 'facts_infographic', display: raw.display as StoryFactDisplay, facts };
  }
  if (raw.kind === 'brand_origin') {
    noExtraKeys(raw, ['kind', 'show'], 'cảnh nhãn hàng');
    const show = arr(raw.show, BRAND_ORIGIN_FIELDS.length * 2, 'phần nhãn hàng');
    if (show.length === 0) fail('cảnh nhãn hàng cần ít nhất một phần');
    const out: BrandOriginField[] = [];
    for (const f of show) {
      if (!BRAND_ORIGIN_FIELDS.includes(f as BrandOriginField)) fail('phần nhãn hàng không hợp lệ');
      if (!out.includes(f as BrandOriginField)) out.push(f as BrandOriginField);
    }
    return { kind: 'brand_origin', show: out };
  }
  if (raw.kind === 'process_timeline') {
    noExtraKeys(raw, ['kind', 'steps'], 'cảnh quy trình');
    return { kind: 'process_timeline', steps: sourcedSteps(raw.steps, 'cảnh quy trình') };
  }
  if (raw.kind === 'usage_steps') {
    noExtraKeys(raw, ['kind', 'steps'], 'cảnh cách dùng');
    return { kind: 'usage_steps', steps: sourcedSteps(raw.steps, 'cảnh cách dùng') };
  }
  const v1 = scene(raw);
  claimsInV1Scene(v1);
  return v1;
}

/** Cảnh v1 trong cấu hình v2: cùng luật chữ như cảnh mới, và không nhận con số tự gõ (value/barPct) vì đã có cảnh số liệu đã duyệt. */
function claimsInV1Scene(sc: StoryScene): void {
  const check = (t: string | undefined, what: string): void => {
    if (t) claimFreeText(t, 1000, what, false);
  };
  if (sc.kind === 'variant_arc') sc.items.forEach((it) => check(it.label, 'nhãn vòng cung'));
  else if (sc.kind === 'ingredient_assembly') {
    for (const st of sc.steps) {
      check(st.title, 'tiêu đề bước');
      check(st.body, 'nội dung bước');
      st.layers.forEach((l) => check(l.label, 'tên lớp'));
    }
  } else {
    check(sc.closing, 'câu kết');
    for (const p of sc.points) {
      check(p.label, 'nhãn điểm');
      if (p.value !== undefined || p.barPct !== undefined) fail('điểm chỉ trong câu chuyện phiên bản 2 không nhận con số nhập tay (value, barPct). Dùng cảnh số liệu đã duyệt');
    }
  }
}

/**
 * Kiểm nghiêm một giá trị chưa tin cậy (body admin, cột Json cũ). Bỏ khoá lạ, kẹp toạ độ về 0–100, từ chối vượt giới hạn,
 * chỉ nhận ảnh https hoặc `/api/...`. Không ném lỗi: luôn trả `{ ok }`.
 * Version 1 như cũ. Version 2 chỉ nhận khi `opts.allowV2` (cờ `product_story.v2_enabled`); mặc định tắt nên người gọi cũ
 * vẫn nhận kiểu `ProductStoryConfig` và không bao giờ gặp v2.
 */
export function parseStoryConfig(raw: unknown, opts?: { allowV2?: false }): ParseStoryResult;
export function parseStoryConfig(raw: unknown, opts: ParseStoryOptions): ParseStoryResultAny;
export function parseStoryConfig(raw: unknown, opts: ParseStoryOptions = {}): ParseStoryResultAny {
  try {
    if (!isObj(raw)) return fail('cấu hình phải là đối tượng');
    if (JSON.stringify(raw).length > STORY_LIMITS.maxJsonBytes) fail('cấu hình quá lớn (tối đa 16 KB)');
    const v2 = raw.version === 2;
    if (v2 && opts.allowV2) return parseV2(raw);
    if (v2) fail('câu chuyện phiên bản 2 chưa được bật');
    if (raw.version !== 1) fail('phiên bản không hỗ trợ');
    const enabled = raw.enabled;
    if (typeof enabled !== 'boolean') return fail('enabled phải là true/false');
    const scenes = arr(raw.scenes, STORY_LIMITS.maxScenes, 'cảnh').map(scene);
    const value: ProductStoryConfig = { version: 1, enabled, scenes };
    applyFrame(raw, value);
    return { ok: true, value };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message };
    throw e;
  }
}

function applyFrame(raw: Record<string, unknown>, value: { cutoutUrl?: string; imageFrame?: StoryImageFrame }): void {
  if (raw.cutoutUrl !== undefined && raw.cutoutUrl !== null) value.cutoutUrl = url(raw.cutoutUrl, 'cutoutUrl');
  if (raw.imageFrame !== undefined && raw.imageFrame !== null) {
    if (!STORY_IMAGE_FRAMES.includes(raw.imageFrame as StoryImageFrame)) fail('khung ảnh không hợp lệ');
    value.imageFrame = raw.imageFrame as StoryImageFrame;
  }
}

function parseV2(raw: Record<string, unknown>): ParseStoryResultAny {
  if (new TextEncoder().encode(JSON.stringify(raw)).length > STORY_LIMITS.maxJsonBytes) fail('cấu hình quá lớn (tối đa 16 KB)');
  const enabled = raw.enabled;
  if (typeof enabled !== 'boolean') return fail('enabled phải là true/false');
  const scenes = arr(raw.scenes, STORY_V2_LIMITS.maxScenes, 'cảnh').map(sceneV2);
  const value: ProductStoryConfigV2 = { version: 2, enabled, scenes };
  applyFrame(raw, value);
  return { ok: true, value };
}
