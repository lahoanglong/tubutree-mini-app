import { describe, expect, it } from 'vitest';
import { checkStoryV2Completeness, buildOwnerNeedsReport, formatOwnerNeedsMarkdown } from './story-owner-needs';

const SRC = { kind: 'packaging_image', url: 'https://cdn.example.vn/pack.jpg', rightsNote: 'Hợp đồng số 12' };
const STEP = { title: 'Ép lạnh', body: 'Ép trong ngày.', source: SRC };
const v2 = (scenes: unknown[]) => ({ version: 2, enabled: true, scenes });
const fact = (o: Record<string, unknown> = {}) => ({ id: 'f1', kind: 'CERTIFICATION', variationId: null, valueGrams: null, baselineText: null, co2Grams: null, label: 'Giấy ABC', sourceUrl: 'https://abc.example.org/g', ...o });
const needCodes = (r: { needs: { code: string }[] }) => r.needs.map((n) => n.code);

describe('checkStoryV2Completeness', () => {
  it('không có cấu hình hoặc v1: not_applicable, không đòi gì', () => {
    for (const c of [null, undefined, { version: 1, enabled: true, scenes: [] }]) {
      const r = checkStoryV2Completeness({ slug: 's', name: 'S', storyConfig: c });
      expect(r.verdict).toBe('not_applicable');
      expect(r.needs).toEqual([]);
    }
  });

  it('bước đủ nguồn https: ready', () => {
    const r = checkStoryV2Completeness({ slug: 's', name: 'S', storyConfig: v2([{ kind: 'process_timeline', steps: [STEP] }]) });
    expect(r.verdict).toBe('ready');
  });

  it('bước thiếu source: blocked, nêu cảnh và số bước', () => {
    const r = checkStoryV2Completeness({ slug: 's', name: 'S', storyConfig: v2([{ kind: 'usage_steps', steps: [STEP, { title: 'Lắc', body: 'Lắc đều.' }] }]) });
    expect(r.verdict).toBe('blocked');
    const n = r.needs.find((x) => x.code === 'step_source_missing')!;
    expect(n.message).toContain('bước 2');
    expect(n.message).toMatch(/cách dùng/i);
  });

  it('nguồn http, thiếu rightsNote: blocked', () => {
    const bad = { title: 'A', body: 'B', source: { kind: 'document', url: 'http://x.vn/a' } };
    const r = checkStoryV2Completeness({ slug: 's', name: 'S', storyConfig: v2([{ kind: 'process_timeline', steps: [bad] }]) });
    expect(r.verdict).toBe('blocked');
    expect(needCodes(r)).toContain('step_source_not_https');
    expect(needCodes(r)).toContain('step_rights_missing');
  });

  it('số liệu tham chiếu theo loại mà chưa có dòng đã duyệt: blocked; có dòng duyệt: ready', () => {
    const cfg = v2([{ kind: 'facts_infographic', display: 'number', facts: [{ ecoFactKind: 'CERTIFICATION' }] }]);
    const miss = checkStoryV2Completeness({ slug: 's', name: 'S', storyConfig: cfg, ecoFacts: [] });
    expect(miss.verdict).toBe('blocked');
    expect(needCodes(miss)).toEqual(['fact_missing']);
    expect(checkStoryV2Completeness({ slug: 's', name: 'S', storyConfig: cfg, ecoFacts: [fact()] }).verdict).toBe('ready');
  });

  it('dòng số liệu DRAFT không tính là có; dòng thiếu nguồn https: blocked', () => {
    const cfg = v2([{ kind: 'facts_infographic', display: 'number', facts: [{ ecoFactKind: 'CERTIFICATION' }] }]);
    expect(checkStoryV2Completeness({ slug: 's', name: 'S', storyConfig: cfg, ecoFacts: [fact({ status: 'DRAFT' })] }).verdict).toBe('blocked');
    const r = checkStoryV2Completeness({ slug: 's', name: 'S', storyConfig: cfg, ecoFacts: [fact({ sourceUrl: 'http://x.vn' })] });
    expect(r.verdict).toBe('blocked');
    expect(needCodes(r)).toContain('fact_source_not_https');
  });

  it('brand_origin thiếu dữ liệu nhãn hàng: review (cảnh sẽ bị bỏ), không blocked', () => {
    const cfg = v2([{ kind: 'brand_origin', show: ['story'] }]);
    const r = checkStoryV2Completeness({ slug: 's', name: 'S', storyConfig: cfg, brand: null });
    expect(r.verdict).toBe('review');
    expect(needCodes(r)).toEqual(['brand_missing']);
    expect(checkStoryV2Completeness({ slug: 's', name: 'S', storyConfig: cfg, brand: { story: 'Chuyện nhãn' } }).verdict).toBe('ready');
  });

  it('cấu hình v2 hỏng mà không rơi vào mục trên: blocked invalid_config', () => {
    const r = checkStoryV2Completeness({ slug: 's', name: 'S', storyConfig: { version: 2, enabled: true, scenes: [{ kind: 'nope' }] } });
    expect(r.verdict).toBe('blocked');
    expect(needCodes(r)).toEqual(['invalid_config']);
  });

  it('không đọc/ghi gì ngoài đầu vào: không đổi đối tượng vào', () => {
    const input = { slug: 's', name: 'S', storyConfig: v2([{ kind: 'usage_steps', steps: [{ title: 'a', body: 'b' }] }]) };
    const before = JSON.stringify(input);
    checkStoryV2Completeness(input);
    expect(JSON.stringify(input)).toBe(before);
  });
});

describe('buildOwnerNeedsReport + markdown', () => {
  const products = [
    { slug: 'a-1', name: 'Sản phẩm A', thumbnail: null, inStock: true, description: 'Mô tả', storyConfig: v2([{ kind: 'usage_steps', steps: [{ title: 'x', body: 'y' }] }]) },
    { slug: 'b-2', name: 'Sản phẩm B', thumbnail: 'https://cdn.example.vn/b.jpg', inStock: true, description: 'Mô tả', storyConfig: v2([{ kind: 'process_timeline', steps: [STEP] }]) },
    { slug: 'c-3', name: 'Sản phẩm C', thumbnail: 'https://cdn.example.vn/c.jpg', inStock: true, description: '', storyConfig: null },
  ];
  it('gộp lỗi catalog và thiếu story theo SKU; tổng số đếm đúng', () => {
    const r = buildOwnerNeedsReport(products);
    expect(r.summary).toMatchObject({ total: 3, blocked: 1, review: 1, ready: 1 });
    const a = r.rows.find((x) => x.slug === 'a-1')!;
    expect(a.verdict).toBe('blocked');
    expect(a.needs.map((n) => n.code)).toEqual(expect.arrayContaining(['step_source_missing', 'missing_thumbnail']));
    const c = r.rows.find((x) => x.slug === 'c-3')!;
    expect(c.verdict).toBe('review');
    expect(c.needs.map((n) => n.code)).toEqual(['empty_native_description']);
    expect(r.rows.find((x) => x.slug === 'b-2')!.verdict).toBe('ready');
  });
  it('xếp blocked trước, rồi review, rồi ready; ổn định theo tên', () => {
    expect(buildOwnerNeedsReport(products).rows.map((x) => x.slug)).toEqual(['a-1', 'c-3', 'b-2']);
  });
  it('markdown dán PR được: tiêu đề, bảng tổng, mỗi SKU blocked liệt kê điều cần chủ cung cấp', () => {
    const md = formatOwnerNeedsMarkdown(buildOwnerNeedsReport(products));
    expect(md).toContain('## Cần chủ cung cấp theo SKU');
    expect(md).toMatch(/blocked.*1/i);
    expect(md).toContain('a-1');
    expect(md).toContain('bước 1');
    expect(md).not.toContain('Hợp đồng số 12');
  });
  it('danh sách rỗng: báo cáo rỗng, không lỗi', () => {
    const r = buildOwnerNeedsReport([]);
    expect(r.summary.total).toBe(0);
    expect(formatOwnerNeedsMarkdown(r)).toContain('Không có sản phẩm');
  });
});

describe('fixture của CLI (scripts/audit/fixtures)', () => {
  it('fixture đã commit cho đúng tổng: 2 blocked, 1 review, 1 ready', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const path = fileURLToPath(new URL('../../../../scripts/audit/fixtures/story-owner-needs.fixture.json', import.meta.url));
    const data = JSON.parse(readFileSync(path, 'utf8')) as { products: Parameters<typeof buildOwnerNeedsReport>[0] };
    expect(buildOwnerNeedsReport(data.products).summary).toEqual({ total: 4, blocked: 2, review: 1, ready: 1, notApplicable: 0 });
  });
});
