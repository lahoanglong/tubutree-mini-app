import { describe, expect, it } from 'vitest';
import { parseStoryConfig, STORY_LIMITS, STORY_V2_FLAG, STORY_V2_LIMITS } from '@tubutree/shared-types';
import { STORY_PRESETS } from './story-presets';
import { LAUNCH_STORY_PRESETS } from './story-presets-launch';

const ON = { allowV2: true } as const;
const SRC = { kind: 'packaging_image', url: 'https://cdn.example.vn/pack.jpg', rightsNote: 'Ảnh bao bì do nhãn gửi, cho phép dùng' };
const step = (o: Record<string, unknown> = {}) => ({ title: 'Ép lạnh', body: 'Ép nguyên liệu ở nhiệt độ phòng.', source: SRC, ...o });
const v2 = (scenes: unknown[], extra: Record<string, unknown> = {}) => ({ version: 2, enabled: true, scenes, ...extra });
const err = (raw: unknown, opts: { allowV2: boolean } = ON): string => {
  const r = parseStoryConfig(raw, opts);
  if (r.ok) throw new Error('expected a refusal');
  return r.error;
};

describe('story v1 không đổi', () => {
  it('khoá cờ đúng tên', () => expect(STORY_V2_FLAG).toBe('product_story.v2_enabled'));
  it('giới hạn v1 giữ nguyên', () => expect(STORY_LIMITS.maxScenes).toBe(3));

  const all = { ...STORY_PRESETS, ...LAUNCH_STORY_PRESETS };
  it('đủ preset launch và demo để snapshot', () => {
    expect(Object.keys(LAUNCH_STORY_PRESETS).length).toBeGreaterThanOrEqual(5);
    expect(Object.keys(STORY_PRESETS).length).toBeGreaterThanOrEqual(10);
  });
  it.each(Object.keys(all))('preset %s: kết quả parse y như bản trước (snapshot), có hoặc không allowV2', (key) => {
    const plain = parseStoryConfig(all[key]);
    expect(plain.ok).toBe(true);
    expect(plain).toMatchSnapshot();
    expect(parseStoryConfig(all[key], ON)).toEqual(plain);
  });
});

describe('story v2: cờ', () => {
  it('cờ tắt (mặc định): version 2 bị từ chối bằng tiếng Việt', () => {
    expect(err(v2([{ kind: 'brand_origin', show: ['story'] }]), { allowV2: false })).toBe('câu chuyện phiên bản 2 chưa được bật');
    const r = parseStoryConfig(v2([{ kind: 'brand_origin', show: ['story'] }]));
    expect(r.ok).toBe(false);
  });
  it('cờ bật: v1 vẫn nhận như cũ, version khác bị từ chối', () => {
    expect(parseStoryConfig({ version: 1, enabled: true, scenes: [] }, ON)).toEqual({ ok: true, value: { version: 1, enabled: true, scenes: [] } });
    expect(err({ version: 3, enabled: true, scenes: [] })).toBe('phiên bản không hỗ trợ');
  });
});

describe('story v2: cảnh hợp lệ', () => {
  it('nhận đủ 4 loại cảnh mới và cảnh v1 trong cùng cấu hình, tối đa 6', () => {
    const r = parseStoryConfig(
      v2([
        { kind: 'variant_arc', items: [{ label: 'Vị cam', ambient: 'amber' }] },
        { kind: 'facts_infographic', display: 'ring', facts: [{ ecoFactKind: 'PLASTIC_AVOIDED' }, { ecoFactId: 'cm1abc' }] },
        { kind: 'brand_origin', show: ['story', 'origin', 'storyImages', 'story'] },
        { kind: 'process_timeline', steps: [step()] },
        { kind: 'usage_steps', steps: [step({ title: 'Lắc đều' })] },
        { kind: 'hud_callouts', points: [], closing: 'Gọn' },
      ]),
      ON,
    );
    expect(r.ok, r.ok ? '' : r.error).toBe(true);
    if (r.ok && r.value.version === 2) expect(r.value.scenes.find((s) => s.kind === 'brand_origin')).toEqual({ kind: 'brand_origin', show: ['story', 'origin', 'storyImages'] });
  });
  it('7 cảnh bị từ chối, v1 vẫn tối đa 3', () => {
    expect(STORY_V2_LIMITS.maxScenes).toBe(6);
    expect(err(v2(Array.from({ length: 7 }, () => ({ kind: 'brand_origin', show: ['story'] }))))).toMatch(/tối đa 6/);
    expect(err({ version: 1, enabled: true, scenes: Array.from({ length: 4 }, () => ({ kind: 'variant_arc', items: [{ label: 'a', ambient: 'leaf' }] })) })).toMatch(/tối đa 3/);
  });
  it('không có compare_table hay cert_badges', () => {
    expect(err(v2([{ kind: 'compare_table', rows: [] }]))).toBe('loại cảnh không hợp lệ');
    expect(err(v2([{ kind: 'cert_badges', badges: [] }]))).toBe('loại cảnh không hợp lệ');
  });
});

describe('story v2: bước quy trình và cách dùng cần nguồn', () => {
  it.each(['process_timeline', 'usage_steps'])('%s: thiếu source bị từ chối', (kind) => {
    expect(err(v2([{ kind, steps: [{ title: 'Ép lạnh', body: 'x' }] }]))).toMatch(/bước 1 thiếu nguồn \(ảnh bao bì hoặc tài liệu\)$/);
  });
  it('thiếu ghi chú quyền dùng, link http, loại nguồn lạ đều bị từ chối', () => {
    expect(err(v2([{ kind: 'process_timeline', steps: [step({ source: { ...SRC, rightsNote: '' } })] }]))).toMatch(/ghi chú quyền dùng thiếu/);
    expect(err(v2([{ kind: 'process_timeline', steps: [step({ source: { ...SRC, url: 'http://x.vn/a.jpg' } })] }]))).toMatch(/chỉ nhận link https/);
    expect(err(v2([{ kind: 'usage_steps', steps: [step({ source: { ...SRC, kind: 'blog' } })] }]))).toMatch(/loại nguồn/);
  });
  it('không có bước nào cũng bị từ chối; tối đa 6 bước', () => {
    expect(err(v2([{ kind: 'process_timeline', steps: [] }]))).toBe('cần ít nhất một bước');
    expect(err(v2([{ kind: 'process_timeline', steps: Array.from({ length: 7 }, () => step()) }]))).toMatch(/tối đa 6/);
  });
});

describe('story v2: chữ đi qua claimsIn', () => {
  it.each([
    ['y tế', 'Chữa mụn sau một tuần'],
    ['chứng nhận', 'Đạt chứng nhận hữu cơ'],
    ['tuyên bố an toàn', 'Hoàn toàn an toàn cho da'],
  ])('bước chứa lời %s bị từ chối', (_n, body) => {
    expect(err(v2([{ kind: 'usage_steps', steps: [step({ body })] }]))).toMatch(/tuyên bố cần giấy tờ/);
    expect(err(v2([{ kind: 'process_timeline', steps: [step({ title: body.slice(0, 40) })] }]))).toMatch(/tuyên bố cần giấy tờ/);
  });
  it('con số phần trăm viết tay bị từ chối', () => {
    expect(err(v2([{ kind: 'process_timeline', steps: [step({ body: 'Pha 30% nước' })] }]))).toMatch(/tuyên bố cần giấy tờ/);
  });
  it('HTML bị bỏ khỏi chữ, không bao giờ qua', () => {
    const r = parseStoryConfig(v2([{ kind: 'process_timeline', steps: [step({ title: '<b>Ép</b> lạnh' })] }]), ON);
    expect(r.ok && JSON.stringify(r.value)).not.toMatch(/[<>]/);
  });
  it('vượt 16 KB bị từ chối', () => {
    expect(err(v2([{ kind: 'process_timeline', steps: [step()] }], { pad: 'x'.repeat(STORY_LIMITS.maxJsonBytes) }))).toMatch(/16 KB/);
  });
});

describe('story v2: cảnh v1 trong cấu hình v2 cũng qua luật chữ', () => {
  it.each([
    ['hud_callouts closing', { kind: 'hud_callouts', points: [], closing: 'Chữa mụn, an toàn tuyệt đối' }],
    ['hud_callouts label', { kind: 'hud_callouts', points: [{ id: 'a', xPct: 1, yPct: 1, label: 'Hữu cơ USDA', side: 'left' }], closing: '' }],
    ['ingredient_assembly', { kind: 'ingredient_assembly', steps: [{ title: 'Chữa mụn', body: '', layers: [] }] }],
    ['variant_arc', { kind: 'variant_arc', items: [{ label: 'Organic 100%', ambient: 'leaf' }] }],
  ])('%s chứa lời tuyên bố bị từ chối', (_n, sc) => {
    expect(err(v2([sc]))).toMatch(/tuyên bố cần giấy tờ/);
  });
  it('điểm chỉ có value hoặc barPct (số tự gõ) bị từ chối trong v2 nhưng vẫn nhận trong v1', () => {
    const point = { id: 'a', xPct: 1, yPct: 1, label: 'Nhẹ', value: '3 g', barPct: 40, side: 'left' };
    expect(err(v2([{ kind: 'hud_callouts', points: [point], closing: '' }]))).toMatch(/không nhận con số nhập tay/);
    expect(parseStoryConfig({ version: 1, enabled: true, scenes: [{ kind: 'hud_callouts', points: [point], closing: '' }] }).ok).toBe(true);
  });
  it('cảnh v1 sạch vẫn qua', () => {
    expect(parseStoryConfig(v2([{ kind: 'hud_callouts', points: [{ id: 'a', xPct: 1, yPct: 1, label: 'Nhẹ tay', side: 'left' }], closing: 'Gọn' }]), ON).ok).toBe(true);
  });
});

describe('story v2: lách bộ chặn', () => {
  it.each([
    ['phần trăm full-width', 'Giảm ３０％ nhựa'],
    ['chữ Cyrillic giả Latin', 'аn toàn cho da'],
  ])('%s bị từ chối', (_n, body) => {
    expect(err(v2([{ kind: 'usage_steps', steps: [step({ body })] }]))).toMatch(/Cyrillic|tuyên bố/);
  });
  it('quá 16 KB theo byte (chữ có dấu) bị từ chối', () => {
    const body = 'ế'.repeat(STORY_LIMITS.maxBody);
    const steps = Array.from({ length: STORY_V2_LIMITS.maxSteps }, () => step({ body }));
    const scenes = Array.from({ length: STORY_V2_LIMITS.maxScenes }, () => ({ kind: 'process_timeline', steps }));
    expect(err(v2(scenes))).toMatch(/16 KB/);
  });
  it('nguồn chỉ nhận https, không nhận đường dẫn /api hay ảnh nội bộ', () => {
    for (const url of ['/api/x/a.jpg', '/public-image/product/abc/1', 'javascript:alert(1)', 'data:text/html,x']) {
      expect(err(v2([{ kind: 'process_timeline', steps: [step({ source: { ...SRC, url } })] }])), url).toMatch(/link nguồn/);
    }
  });
  it('lỗi bước nói rõ cảnh nào', () => {
    expect(err(v2([{ kind: 'usage_steps', steps: [{ title: 'Lắc', body: '' }] }]))).toMatch(/^cảnh cách dùng, bước 1 thiếu nguồn/);
  });
});

describe('story v2: facts_infographic chỉ nhận tham chiếu', () => {
  it.each([
    ['chữ về con số', { ecoFactKind: 'PLASTIC_AVOIDED', value: '95% nhựa' }],
    ['chữ về chứng nhận', { ecoFactKind: 'CERTIFICATION', label: 'Hữu cơ USDA' }],
    ['số tự gõ', { ecoFactId: 'abc', grams: 20 }],
  ])('tham chiếu kèm %s bị từ chối', (_n, fact) => {
    expect(err(v2([{ kind: 'facts_infographic', display: 'bar', facts: [fact] }]))).toMatch(/chỉ nhận tham chiếu/);
  });
  it('chữ tự do ở cấp cảnh bị từ chối', () => {
    expect(err(v2([{ kind: 'facts_infographic', display: 'bar', facts: [{ ecoFactKind: 'CERTIFICATION' }], caption: 'Đạt chuẩn' }]))).toMatch(/chỉ nhận tham chiếu/);
  });
  it('cần đúng một trong ecoFactId hoặc ecoFactKind; loại và kiểu hiển thị phải có thật', () => {
    expect(err(v2([{ kind: 'facts_infographic', display: 'bar', facts: [{}] }]))).toMatch(/đúng một/);
    expect(err(v2([{ kind: 'facts_infographic', display: 'bar', facts: [{ ecoFactId: 'a', ecoFactKind: 'CERTIFICATION' }] }]))).toMatch(/đúng một/);
    expect(err(v2([{ kind: 'facts_infographic', display: 'bar', facts: [{ ecoFactKind: 'MADE_UP' }] }]))).toMatch(/loại số liệu/);
    expect(err(v2([{ kind: 'facts_infographic', display: 'pie', facts: [{ ecoFactKind: 'CERTIFICATION' }] }]))).toMatch(/kiểu hiển thị/);
    expect(err(v2([{ kind: 'facts_infographic', display: 'bar', facts: [] }]))).toMatch(/ít nhất một/);
  });
});

describe('story v2: brand_origin không nhận chữ tự do', () => {
  it('chữ xuất xứ tự gõ bị từ chối', () => {
    expect(err(v2([{ kind: 'brand_origin', show: ['origin'], origin: 'Đà Lạt' }]))).toMatch(/chỉ nhận tham chiếu/);
    expect(err(v2([{ kind: 'brand_origin', show: ['made_in'] }]))).toMatch(/phần nhãn hàng/);
    expect(err(v2([{ kind: 'brand_origin', show: [] }]))).toMatch(/ít nhất một/);
  });
});
