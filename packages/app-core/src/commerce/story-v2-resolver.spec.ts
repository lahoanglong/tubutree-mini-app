import { describe, expect, it } from 'vitest';
import { resolveStoryV2 } from './story-v2';
import { pdpShownEcoKinds } from './pdp-highlights';
import { ecoFactLines } from '../eco/fact-lines';
import { resolveStoryConfig } from './product-story';
import { LAUNCH_STORY_PRESETS } from './story-presets-launch';

const SRC = { kind: 'packaging_image', url: 'https://cdn.example.vn/pack.jpg', rightsNote: 'Hợp đồng số 12, anh A cho phép' };
const fact = (o: Record<string, unknown> = {}) => ({
  id: 'f1',
  kind: 'CERTIFICATION',
  variationId: null,
  valueGrams: null,
  baselineText: null,
  co2Grams: null,
  label: 'Giấy kiểm định ABC',
  sourceUrl: 'https://abc.example.org/giay',
  ...o,
});
const cfg = (scenes: unknown[], extra: Record<string, unknown> = {}) => ({ version: 2, enabled: true, scenes, ...extra });
const infographic = (facts: unknown[]) => ({ kind: 'facts_infographic', display: 'bar', facts });
const run = (config: unknown, facts: unknown[] = [], extra: Record<string, unknown> = {}) => resolveStoryV2({ config, ecoFacts: facts, brand: null, variationId: null, flagOn: true, ...extra });

describe('resolveStoryV2: cờ và cấu hình', () => {
  it('cờ tắt: không ra gì, kể cả cấu hình v2 hợp lệ', () => {
    expect(run(cfg([infographic([{ ecoFactKind: 'CERTIFICATION' }])]), [fact()], { flagOn: false })).toBeNull();
  });
  it('v1, null, rác, enabled:false: null', () => {
    expect(run({ version: 1, enabled: true, scenes: [] })).toBeNull();
    expect(run(null)).toBeNull();
    expect(run('x')).toBeNull();
    expect(run(cfg([infographic([{ ecoFactKind: 'CERTIFICATION' }])], { enabled: false }), [fact()])).toBeNull();
  });
});

describe('resolveStoryV2: chỉ số liệu đã duyệt', () => {
  const c = cfg([infographic([{ ecoFactKind: 'CERTIFICATION' }])]);
  it('APPROVED ra cảnh', () => {
    const r = run(c, [fact({ status: 'APPROVED' })]);
    expect(r?.scenes).toHaveLength(1);
    expect(r?.scenes[0]).toMatchObject({ kind: 'facts_infographic', display: 'bar' });
  });
  it('dữ liệu công khai không có status (API chỉ trả đã duyệt) cũng ra cảnh', () => {
    expect(run(c, [fact()])?.scenes).toHaveLength(1);
  });
  it.each(['DRAFT', 'RETIRED', 'WHATEVER'])('%s không ra cảnh', (status) => {
    expect(run(c, [fact({ status })])).toBeNull();
  });
  it('tham chiếu theo id: đúng dòng, và id lạ bị bỏ', () => {
    const byId = cfg([infographic([{ ecoFactId: 'f2' }, { ecoFactId: 'nope' }])]);
    const r = run(byId, [fact({ id: 'f1' }), fact({ id: 'f2', kind: 'INGREDIENT_ORIGIN', label: 'Vùng A' })]);
    const sc = r?.scenes[0];
    expect(sc && sc.kind === 'facts_infographic' && sc.facts.map((f) => f.id)).toEqual(['f2']);
  });
  it('id trỏ tới dòng DRAFT thì không ra', () => {
    expect(run(cfg([infographic([{ ecoFactId: 'f1' }])]), [fact({ status: 'DRAFT' })])).toBeNull();
  });
  it('dòng của phân loại khác không ra', () => {
    expect(run(c, [fact({ variationId: 'v-other' })], { variationId: 'v-1' })).toBeNull();
    expect(run(c, [fact({ variationId: 'v-1' })], { variationId: 'v-1' })?.scenes).toHaveLength(1);
  });
});

describe('resolveStoryV2: bỏ phần đã hiện ở PdpHighlights', () => {
  const kinds = (facts: unknown[], benefit: string | null = null, certifications: string[] = []) => pdpShownEcoKinds({ benefit, certifications, eco: ecoFactLines(facts, null) });
  it('số liệu cùng loại đã hiện thì bỏ; cảnh rỗng thì không trả', () => {
    expect(run(cfg([infographic([{ ecoFactKind: 'CERTIFICATION' }])]), [fact()], { shownEcoKinds: kinds([fact()]) })).toBeNull();
  });
  it('loại chưa hiện vẫn ra, loại đã hiện bị bỏ', () => {
    const c = cfg([infographic([{ ecoFactKind: 'CERTIFICATION' }, { ecoFactKind: 'REFILL_PACK' }])]);
    const refill = fact({ id: 'f9', kind: 'REFILL_PACK', label: null, sourceUrl: 'http://x.vn' });
    const r = run(c, [fact(), refill], { shownEcoKinds: kinds([fact(), refill]) });
    const sc = r?.scenes[0];
    expect(sc && sc.kind === 'facts_infographic' && sc.facts.map((f) => f.id)).toEqual(['f9']);
  });
  it('dòng thiếu nguồn https (highlights không vẽ) vẫn không bị coi là đã hiện', () => {
    const noSrc = fact({ sourceUrl: 'http://x.vn' });
    const r = run(cfg([infographic([{ ecoFactKind: 'CERTIFICATION' }])]), [noSrc], { shownEcoKinds: kinds([noSrc]) });
    expect(r?.scenes).toHaveLength(1);
  });
  it('trần 3 dòng: loại bị highlights cắt (không vẽ) vẫn ra ở cảnh số liệu', () => {
    const facts = [fact({ id: 'a', kind: 'CERTIFICATION' }), fact({ id: 'b', kind: 'REFILL_PACK' }), fact({ id: 'c', kind: 'RETURNABLE_PACKAGING' })];
    const shown = kinds(facts, 'Ý một\nÝ hai\nÝ ba', ['FSC']);
    expect(shown.length).toBeLessThan(3);
    const all = facts.map((f) => ({ ecoFactKind: f.kind }));
    const r = run(cfg([infographic(all)]), facts, { shownEcoKinds: shown });
    const sc = r?.scenes[0];
    expect(sc && sc.kind === 'facts_infographic' && sc.facts.length).toBe(3 - shown.length);
  });
  it('mặc định (không truyền shownEcoKinds) giữ nguyên số liệu', () => {
    expect(run(cfg([infographic([{ ecoFactKind: 'CERTIFICATION' }])]), [fact()])?.scenes).toHaveLength(1);
  });
});

describe('resolveStoryV2: dòng công khai không có id', () => {
  const noId = () => {
    const { id: _id, ...rest } = fact();
    return rest;
  };
  it('tham chiếu theo loại chạy, theo id thì bỏ (không đoán)', () => {
    expect(run(cfg([infographic([{ ecoFactKind: 'CERTIFICATION' }])]), [noId()])?.scenes).toHaveLength(1);
    expect(run(cfg([infographic([{ ecoFactId: 'f1' }])]), [noId()])).toBeNull();
  });
});

describe('resolveStoryV2: nhãn hàng, bước, rightsNote', () => {
  it('brand_origin chỉ lấy phần có thật và https; không có gì thì bỏ cảnh', () => {
    const c = cfg([{ kind: 'brand_origin', show: ['story', 'origin', 'storyImages'] }]);
    const r = run(c, [], { brand: { story: ' Câu chuyện ', origin: null, storyImages: ['https://a.vn/1.jpg', 'javascript:x', 5] } });
    expect(r?.scenes[0]).toEqual({ kind: 'brand_origin', story: 'Câu chuyện', storyImages: ['https://a.vn/1.jpg'] });
    expect(run(c, [], { brand: { story: '', origin: null, storyImages: [] } })).toBeNull();
    expect(run(c, [], { brand: null })).toBeNull();
  });
  it('brand_origin chỉ hiện phần cấu hình cho phép', () => {
    const c = cfg([{ kind: 'brand_origin', show: ['origin'] }]);
    expect(run(c, [], { brand: { story: 'S', origin: 'Đà Lạt' } })?.scenes[0]).toEqual({ kind: 'brand_origin', origin: 'Đà Lạt' });
  });
  it('bước quy trình và cách dùng ra mà KHÔNG mang rightsNote', () => {
    const steps = [{ title: 'Ép lạnh', body: 'Ép ở nhiệt độ phòng.', source: SRC }];
    const r = run(cfg([{ kind: 'process_timeline', steps }, { kind: 'usage_steps', steps }]));
    expect(r?.scenes).toHaveLength(2);
    expect(JSON.stringify(r)).not.toContain('rightsNote');
    expect(JSON.stringify(r)).not.toContain('Hợp đồng');
    expect(r?.scenes[0]).toMatchObject({ kind: 'process_timeline', steps: [{ title: 'Ép lạnh', source: { kind: 'packaging_image', url: SRC.url } }] });
  });
  it('cảnh v1 trong cấu hình v2 không vào view v2; chỉ có v1 thì null (không khối rỗng)', () => {
    const arc = { kind: 'variant_arc', items: [{ label: 'Vị cam', ambient: 'amber' }] };
    expect(run(cfg([arc]))).toBeNull();
    const steps = [{ title: 'Ép lạnh', body: 'Ép trong ngày.', source: SRC }];
    expect(run(cfg([arc, { kind: 'process_timeline', steps }]))?.scenes).toHaveLength(1);
  });
});

describe('cờ tắt: v1 y như cũ', () => {
  it('resolveStoryConfig với storyConfig v2 lưu sẵn vẫn rơi về preset như trước khi có v2', () => {
    const slug = Object.keys(LAUNCH_STORY_PRESETS)[0]!;
    const base = { slug, name: 'x', variations: [] };
    const withV2 = resolveStoryConfig({ ...base, storyConfig: cfg([{ kind: 'brand_origin', show: ['story'] }]) });
    expect(withV2).toEqual(resolveStoryConfig(base));
  });
});
