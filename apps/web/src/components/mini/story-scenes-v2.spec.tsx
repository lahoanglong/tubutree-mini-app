import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { StoryV2View } from '@tubutree/app-core/commerce/story-v2';
import { StoryScenesV2 } from './story-scenes-v2';

const FACT = { id: 'f1', kind: 'CERTIFICATION', valueGrams: null, baselineText: null, co2Grams: null, label: 'Giấy kiểm định ABC', sourceUrl: 'https://abc.example.org/giay' } as const;
const PLASTIC = { id: 'f2', kind: 'PLASTIC_AVOIDED', valueGrams: 120, baselineText: 'so với 20 chai 500ml', co2Grams: null, label: null, sourceUrl: 'https://abc.example.org/nhua' } as const;
const STEP = { title: 'Ép lạnh', body: 'Ép ở nhiệt độ phòng.', source: { kind: 'packaging_image', url: 'https://cdn.example.vn/pack.jpg' } } as const;

const VIEW: StoryV2View = {
  scenes: [
    { kind: 'facts_infographic', display: 'number', facts: [PLASTIC, FACT] },
    { kind: 'brand_origin', story: 'Câu chuyện nhãn', origin: 'Đà Lạt', storyImages: ['https://cdn.example.vn/b1.jpg'] },
    { kind: 'process_timeline', steps: [STEP, { ...STEP, title: 'Đóng gói', body: '' }] },
    { kind: 'usage_steps', steps: [{ ...STEP, title: 'Lắc đều' }] },
  ],
};
const html = (v: StoryV2View) => renderToStaticMarkup(<StoryScenesV2 view={v} />);

describe('StoryScenesV2: chữ có trong HTML SSR', () => {
  const out = html(VIEW);
  it('số liệu, nhãn hàng, bước quy trình và cách dùng đều có chữ ngay trong HTML', () => {
    for (const t of ['Giấy kiểm định ABC', 'Câu chuyện nhãn', 'Đà Lạt', 'Ép lạnh', 'Ép ở nhiệt độ phòng.', 'Đóng gói', 'Lắc đều']) expect(out, t).toContain(t);
    expect(out).toContain('120 g');
    expect(out).toContain('so với 20 chai 500ml');
  });
  it('mỗi khối có tiêu đề riêng và data-testid', () => {
    for (const id of ['story2-facts', 'story2-brand', 'story2-process', 'story2-usage']) expect(out).toContain(`data-testid="${id}"`);
  });
  it('bước theo thứ tự, danh sách có thứ tự', () => {
    expect(out).toMatch(/<ol[^>]*>[\s\S]*Ép lạnh[\s\S]*Đóng gói[\s\S]*<\/ol>/);
  });
  it('không bao giờ có ghi chú quyền dùng', () => {
    expect(out).not.toMatch(/rightsNote|quyền dùng|Hợp đồng/);
  });
});

describe('StoryScenesV2: nguồn và liên kết', () => {
  const out = html(VIEW);
  it('link nguồn mở tab mới, có rel an toàn, nhãn "Xem nguồn" và vùng chạm >= 44px (min-h-11)', () => {
    const links = [...out.matchAll(/<a [^>]*>/g)].map((m) => m[0]);
    expect(links.length).toBeGreaterThanOrEqual(3);
    for (const a of links) {
      expect(a).toContain('target="_blank"');
      expect(a).toMatch(/rel="[^"]*noopener[^"]*"/);
      expect(a).toMatch(/\bmin-h-11\b/);
    }
    expect(out).toContain('Xem nguồn');
  });
  it('chỉ link https; nguồn số liệu hiện tên miền', () => {
    expect(out).toContain('abc.example.org');
    expect([...out.matchAll(/href="([^"]+)"/g)].every((m) => m[1]!.startsWith('https://'))).toBe(true);
  });
});

describe('StoryScenesV2: 375px không tràn ngang', () => {
  const out = html(VIEW);
  it('gốc và mọi hàng chữ dài có min-w-0 và break-words, ảnh co theo khung', () => {
    expect(out).toMatch(/data-testid="story2-root"[^>]*class="[^"]*\bmin-w-0\b/);
    expect(out).toMatch(/\bbreak-words\b/);
    expect(out).toMatch(/<img[^>]*class="[^"]*\bmax-w-full\b/);
    expect(out).not.toMatch(/\bw-\[(?:[4-9]\d\d|\d{4,})px\]/);
    expect(out).not.toMatch(/\bmin-w-\[\d+px\]/);
  });
  it('hàng và lưới xuống dòng được (flex-wrap hay grid một cột ở khổ hẹp)', () => {
    expect(out).toMatch(/grid-cols-1|flex-col/);
  });
});

describe('StoryScenesV2: rỗng và cảnh không thuộc v2', () => {
  it('không có cảnh nào thì không dựng gì', () => {
    expect(html({ scenes: [] })).toBe('');
  });
  it('cảnh v1 trong v2 không vẽ ở đây (khung câu chuyện cũ vẽ)', () => {
    const out = html({ scenes: [{ kind: 'variant_arc', items: [{ label: 'Vị cam', ambient: 'amber' }] }] });
    expect(out).toBe('');
  });
  it('chữ có <script> chỉ là chữ, không thành thẻ', () => {
    const out = html({ scenes: [{ kind: 'brand_origin', story: '<script>alert(1)</script>' }] });
    expect(out).not.toContain('<script>');
    expect(out).toContain('&lt;script&gt;');
  });
});
