import { describe, expect, it } from 'vitest';
import { BAMBOO_CLAIMS, baseSlug, claimsIn, MEDICAL_CLAIMS, NATURAL_CLAIMS, parseStoryConfig, PROOF_CLAIMS, STORY_PARTS, type AssemblyStep, type ProductStoryConfig } from '@tubutree/shared-types';
import { resolveStoryConfig } from './product-story';
import { photoStyle, storyPartGaps, storyParts } from './story-parts';
import { FIVE_PART_STORIES, findStoryPreset, storyDraftProblems } from './story-presets-launch';
import { hasStorySlug, STORY_SLUGS } from './story-slugs';
import { reelItems } from './story-reel';

const steps = (): AssemblyStep[] =>
  STORY_PARTS.map((part, i) => ({ part, title: part, body: `Câu ${i + 1}.`, layers: [], photoUrl: `https://a.test/${i}.jpg`, crop: { xPct: 10, yPct: 20, wPct: 50 } }));
const config = (s: AssemblyStep[] = steps(), enabled = true): ProductStoryConfig => ({ version: 1, enabled, scenes: [{ kind: 'ingredient_assembly', steps: s }] });
const product = (over: Record<string, unknown> = {}) => ({ id: 'p1', slug: 'mon-la-abc123', name: 'Món lạ', images: ['https://a.test/0.jpg'], variations: [], storyConfig: config(), ...over });

describe('khung kể 5 phần', () => {
  it('đủ 5 phần thì trả đúng thứ tự, có câu, ảnh và tiêu đề chuẩn', () => {
    const parts = storyParts(config([...steps()].reverse()));
    expect(parts?.map((p) => p.part)).toEqual(['what', 'made', 'use', 'size', 'who']);
    expect(parts?.map((p) => p.heading)).toEqual(['Món là gì', 'Làm từ gì', 'Dùng thế nào', 'Cỡ và hạn dùng', 'Ai nên mua']);
  });

  it.each(STORY_PARTS.map((p, i) => [p, i] as const))('thiếu phần %s, thiếu câu hoặc thiếu ảnh thì ẩn cả câu chuyện', (part, i) => {
    const drop = steps().filter((_, j) => j !== i);
    const noText = steps().map((s, j) => (j === i ? { ...s, body: '  ' } : s));
    const noPhoto = steps().map((s, j) => (j === i ? { ...s, photoUrl: undefined } : s));
    for (const s of [drop, noText, noPhoto]) {
      expect(storyParts(config(s))).toBeNull();
      expect(resolveStoryConfig(product({ storyConfig: config(s) }))).toBeNull();
      expect(storyPartGaps(config(s)).map((g) => g.part)).toEqual([part]);
    }
  });

  it('hai phần dùng cùng một khung ảnh thì chưa đủ', () => {
    const s = steps();
    s[4] = { ...s[4]!, photoUrl: s[0]!.photoUrl, crop: s[0]!.crop };
    expect(storyPartGaps(config(s))).toEqual([{ part: 'who', missing: ['photo'] }]);
  });

  it('ảnh của chính món đã bị gỡ hay thay thì ẩn, còn nguyên thì hiện', () => {
    const own = '/public-image/product/p1/2?v=aaaa';
    const s = steps();
    s[1] = { ...s[1]!, photoUrl: own };
    expect(resolveStoryConfig(product({ storyConfig: config(s), images: [own] }))).not.toBeNull();
    // Tầng gọi API đã ghép địa chỉ đầy đủ vào ảnh của món (`resolveServedMedia`), còn câu chuyện viết sẵn giữ đường dẫn ngắn.
    expect(resolveStoryConfig(product({ storyConfig: config(s), images: [`https://api.test/api${own}`] }))).not.toBeNull();
    expect(resolveStoryConfig(product({ storyConfig: config(s), images: ['/public-image/product/p1/2?v=bbbb'] }))).toBeNull();
    expect(resolveStoryConfig(product({ storyConfig: config(s), images: [] }))).toBeNull();
  });

  it('kịch bản kiểu cũ, món chỉ có thành phần, món nhãn chủ lực không có mẫu: không hiện gì', () => {
    const old: ProductStoryConfig = { version: 1, enabled: true, scenes: [{ kind: 'ingredient_assembly', steps: [{ title: 'Món quà của trái dứa', body: 'Enzyme.', layers: [] }] }] };
    expect(resolveStoryConfig(product({ storyConfig: old }))).toBeNull();
    expect(resolveStoryConfig(product({ storyConfig: null, ingredients: [{ name: 'Bồ kết' }], variations: [{ id: 'a', name: '1' }, { id: 'b', name: '2' }] }))).toBeNull();
    expect(resolveStoryConfig(product({ storyConfig: null, name: 'Nước lau sàn Fuwa3e 1L', brand: 'Fuwa3e' }))).toBeNull();
  });

  it('admin tắt thì ẩn, kể cả món có mẫu', () => {
    expect(resolveStoryConfig(product({ slug: 'nuoc-rua-chen-fuwa3e-500ml-185d77', storyConfig: config(steps(), false) }))).toBeNull();
  });

  it('khung cắt đổi ra phần trăm của khung 4:3', () => {
    expect(photoStyle({ xPct: 10, yPct: 15, wPct: 50 })).toEqual({ width: '200%', left: '-20%', top: '-40%' });
    expect(photoStyle(undefined)).toEqual({ width: '100%', left: '0%', top: '0%' });
  });
});

describe('parseStoryConfig giữ phần, ảnh và khung cắt', () => {
  it('đi một vòng không mất gì, khung cắt bị kẹp trong ảnh', () => {
    const s = steps();
    const r = parseStoryConfig(config(s));
    expect(r.ok && r.value).toEqual(config(s));
    s[0] = { ...s[0]!, crop: { xPct: 90, yPct: -5, wPct: 40 } };
    const k = parseStoryConfig(config(s));
    expect(k.ok && k.value.scenes[0]!.kind === 'ingredient_assembly' && k.value.scenes[0]!.steps[0]!.crop).toEqual({ xPct: 60, yPct: 0, wPct: 40 });
  });
  it('từ chối phần lạ, phần trùng và ảnh không phải https hay ảnh đã đăng ký', () => {
    const ok = (over: object) => parseStoryConfig(config(steps().map((s, i) => (i === 1 ? ({ ...s, ...over } as AssemblyStep) : s)))).ok;
    expect(ok({})).toBe(true);
    expect(ok({ part: 'la' })).toBe(false);
    expect(ok({ part: 'what' })).toBe(false);
    expect(ok({ photoUrl: 'javascript:alert(1)' })).toBe(false);
  });
});

describe('mọi câu chuyện viết sẵn', () => {
  it('danh sách slug nhẹ khớp với kho câu chuyện', () => {
    expect([...STORY_SLUGS].sort()).toEqual(Object.keys(FIVE_PART_STORIES).sort());
    for (const slug of STORY_SLUGS) expect(baseSlug(slug)).toBe(slug);
  });
  /** Món chỉ có hai ảnh, một ảnh chụp lòng máy tối và chỗ sáng lại có chai cỡ khác: chấp nhận hai ảnh gốc, năm vùng cắt vẫn phải khác nhau. */
  const TWO_PHOTOS = 'refill-gel-rua-chen-cho-may-fuwa3e-10l';
  it('gel 10L: "Dùng thế nào" lấy vùng sáng của ảnh bìa (bảng điều khiển máy), không lấy lòng máy tối', () => {
    const parts = storyParts(FIVE_PART_STORIES[TWO_PHOTOS]!)!;
    const use = parts.find((p) => p.part === 'use')!;
    expect(use.photoUrl).toBe(parts.find((p) => p.part === 'what')!.photoUrl);
    expect(use.crop).toEqual({ xPct: 42.5, yPct: 66.5, wPct: 17 });
  });
  it.each(Object.entries(FIVE_PART_STORIES))('%s đủ 5 phần, từ 3 ảnh khác nhau, câu ngắn, có hạn dùng, không tuyên bố cần giấy tờ', (slug, cfg) => {
    expect(parseStoryConfig(cfg)).toEqual({ ok: true, value: cfg });
    const parts = storyParts(cfg)!;
    expect(parts).toHaveLength(5);
    expect(new Set(parts.map((p) => p.photoUrl)).size).toBeGreaterThanOrEqual(slug === TWO_PHOTOS ? 2 : 3);
    expect(new Set(parts.map((p) => JSON.stringify([p.photoUrl, p.crop]))).size).toBe(5);
    for (const p of parts) {
      expect(p.body.length).toBeLessThanOrEqual(100);
      expect(p.body).toMatch(/\.$/);
      expect(claimsIn(p.body)).toEqual([]);
      for (const re of [MEDICAL_CLAIMS, PROOF_CLAIMS, NATURAL_CLAIMS, BAMBOO_CLAIMS]) expect(p.body).not.toMatch(re);
      expect(p.photoUrl).toMatch(/^(https:\/\/content\.pancake\.vn\/|\/public-image\/product\/[a-z0-9]+\/\d+\?v=[0-9a-f]{16}$)/);
    }
    expect(parts[3]!.body).toMatch(/\d+ tháng/);
    expect(parts[3]!.body).toMatch(/\d ?(ml|L|g|kg)\b/);
  });
  it('tra theo slug có hậu tố băm của PROD, không khớp mờ', () => {
    expect(findStoryPreset('nuoc-rua-chen-fuwa3e-500ml-185d77')).toBe(FIVE_PART_STORIES['nuoc-rua-chen-fuwa3e-500ml']);
    expect(findStoryPreset(' NUOC-RUA-CHEN-FUWA3E-500ML-185D77 ')).toBe(FIVE_PART_STORIES['nuoc-rua-chen-fuwa3e-500ml']);
    for (const slug of ['nuoc-lau-san-sa-chanh-fuwa3e-1l-51b16f', 'nuoc-rua-chen-fuwa3e-500ml-xyz', 'nuoc-rua-chen-fuwa3e', '', 'constructor', '__proto__']) {
      expect(findStoryPreset(slug), slug).toBeUndefined();
    }
  });
  it('món chưa chốt liều pha hoặc chưa có ảnh đúng cỡ thì chưa có câu chuyện, không vào dải Trang chủ', () => {
    for (const slug of ['nuoc-ngam-rua-thuc-pham-fuwa3e-1l-809601', 'nuoc-ngam-rua-thuc-pham-fuwa3e-3-8l-7ececb', 'refill-nuoc-ngam-rua-thuc-pham-fuwa3e-10l-fbbea5', 'nuoc-rua-chen-fuwa3e-100ml-c1337b']) {
      expect(findStoryPreset(slug), slug).toBeUndefined();
      expect(hasStorySlug(slug), slug).toBe(false);
    }
  });
  it('bộ kiểm trước khi ghi PROD: mẫu thì sạch, thiếu phần hay có lời cần giấy tờ thì báo', () => {
    for (const cfg of Object.values(FIVE_PART_STORIES)) expect(storyDraftProblems(cfg)).toEqual([]);
    expect(storyDraftProblems(config(steps().slice(1)))).toEqual(['phần "Món là gì" thiếu câu và ảnh']);
    expect(storyDraftProblems(config(steps().map((s, i) => (i === 0 ? { ...s, body: 'Diệt khuẩn 99,9%, chữa viêm da.' } : s)))).join()).toContain('cần giấy tờ');
    expect(storyDraftProblems({ ...config(), scenes: [{ kind: 'la' }] } as never).join()).toContain('không hợp lệ');
  });
});

describe('dải Story Trang chủ chỉ có món đủ câu chuyện', () => {
  const card = (slug: string) => ({ slug, name: slug, thumbnail: 'https://a.test/t.jpg', inStock: true });
  it('bỏ món chưa có câu chuyện; dưới 3 món thì ẩn dải', () => {
    const ok = ['nuoc-rua-chen-fuwa3e-500ml-185d77', 'nuoc-rua-chen-fuwa3e-3-8l-ef3979', 'banh-mam-hat-yen-mach-bh-nong-ec5325'];
    const other = 'muoi-rua-chen-cho-may-fuwa3e-2kg-484ca1';
    expect(reelItems([card(other), ...ok.map(card)]).map((c) => c.slug).sort()).toEqual([...ok].sort());
    expect(reelItems([card(other), card(ok[0]!), card(ok[1]!)])).toEqual([]);
    expect(hasStorySlug(other)).toBe(false);
  });
});
