// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductDetail } from '@tubutree/app-core/api/catalog';
import type { ProductStoryConfig } from '@tubutree/shared-types';
import { act } from 'react';
import { click } from '@/test-utils/dom';
import { captureUnhandledRejections } from '@/test-utils/unhandled';
import { resetPreloadCache } from '@tubutree/app-core/commerce/story-preload';
import { mount } from './harness';
import { ProductStoryShowcase } from './product-story-showcase';

const CONFIG: ProductStoryConfig = {
  version: 1,
  enabled: true,
  cutoutUrl: 'https://cdn.test/cutout.png',
  scenes: [
    {
      kind: 'variant_arc',
      items: [
        { variationId: 'v1', label: 'Bưởi', ambient: 'amber' },
        { variationId: 'v2', label: 'Sả chanh', ambient: 'leaf' },
      ],
    },
    {
      kind: 'ingredient_assembly',
      steps: [
        { title: 'Tinh tuyển', body: 'Vỏ bưởi tươi.', layers: [{ id: 'l1', spriteId: 'pomelo-peel', label: 'Vỏ bưởi', from: 'top', xPct: 30, yPct: 30, scale: 1, rotateDeg: 0 }] },
        { title: 'Kết hợp', body: 'Cùng sả chanh.', layers: [{ id: 'l2', spriteId: 'lemongrass', label: 'Sả', from: 'left', xPct: 70, yPct: 60, scale: 1, rotateDeg: 10 }] },
      ],
    },
    {
      kind: 'hud_callouts',
      closing: 'An lành',
      points: [
        { id: 'p1', xPct: 40, yPct: 40, label: 'Bồ kết', value: '12%', barPct: 12, side: 'left' },
        { id: 'p2', xPct: 60, yPct: 70, label: 'Sả', side: 'right' },
      ],
    },
  ],
};

const PRODUCT = {
  id: 'p1', slug: 'xa-phong', brand: 'Tubu', name: 'Xà phòng', shortDesc: null, description: 'Mô tả',
  images: ['https://cdn.test/a.jpg'], thumbnail: null, basePrice: 1, salePrice: null, certifications: [],
  ingredients: null, storyConfig: CONFIG, variations: [
    { id: 'v1', sku: 'a', name: 'Bưởi', attributes: {}, retailPrice: 1, salePrice: null, stock: 5 },
    { id: 'v2', sku: 'b', name: 'Sả chanh', attributes: {}, retailPrice: 1, salePrice: null, stock: 5 },
  ],
} as unknown as ProductDetail;

const q = (c: ParentNode, id: string) => c.querySelector(`[data-testid="${id}"]`);
const qa = (c: ParentNode, id: string) => Array.from(c.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`));

let reduced = false;
beforeEach(() => {
  reduced = false;
  window.matchMedia = ((query: string) => ({ matches: reduced && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  document.body.style.overflow = '';
});

describe('ProductStoryShowcase (web)', () => {
  it('renders nothing when no config', () => {
    const { container } = mount(<ProductStoryShowcase product={{ ...PRODUCT, storyConfig: null, variations: [], ingredients: null, slug: 'khong-co' } as ProductDetail} />);
    expect(q(container, 'product-story')).toBeNull();
  });

  it('sản phẩm của nhãn chủ lực chưa có cấu hình: chỉ còn câu kết, không chip lặp lại thương hiệu, quy cách, hương đã có trong tên', () => {
    const brand = { ...PRODUCT, storyConfig: null, ingredients: null, variations: [PRODUCT.variations[0]], slug: 'nuoc-giat-huong-bac-ha-fuwa3e-750ml-aaaaaa', name: 'Nước giặt hương Bạc hà Fuwa3e 750ml', brand: 'Tubu Tree' } as ProductDetail;
    const { container } = mount(<ProductStoryShowcase product={brand} />);
    // Ảnh sản phẩm là poster (không có ảnh tách nền): điểm nhấn là chip dưới ảnh, không có chú thích nào đè lên ảnh.
    expect(q(container, 'story-hud')).toBeNull();
    expect(qa(container, 'story-callout')).toHaveLength(0);
    expect(q(container, 'story-points')).toBeNull();
    expect(q(container, 'story-closing')!.textContent).toBe('Fuwa3e, có tại Tubu Tree');
  });

  it('variant arc: tapping an item calls onSelectVariation and sets ambient', () => {
    const onSelect = vi.fn();
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} selectedVariationId="v1" onSelectVariation={onSelect} />);
    const group = container.querySelector('[role="radiogroup"]')!;
    expect(group.getAttribute('aria-label')).toBe('Chọn loại');
    const items = qa(container, 'story-arc-item');
    expect(items.map((i) => i.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect((q(container, 'story-stage') as HTMLElement).style.background).toContain('story-ambient-amber');
    click(items[1]!);
    expect(onSelect).toHaveBeenCalledWith('v2');
    expect(qa(container, 'story-arc-item').map((i) => i.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    expect((q(container, 'story-stage') as HTMLElement).style.background).toContain('story-ambient-leaf');
  });

  it('vòng cung cùng cách vẽ với Mini: biến --arc-*, mục chọn nền theo màu bối cảnh, không chấm màu, mục xa hạ xuống', () => {
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} selectedVariationId="v1" />);
    const [on, off] = qa(container, 'story-arc-item');
    expect(container.querySelector('.tubu-story-arc-dot')).toBeNull();
    expect(on!.style.getPropertyValue('--arc-lift')).toBe('0');
    expect(on!.style.getPropertyValue('--arc-scale')).toBe('1.22');
    expect(on!.style.background).toContain('story-ambient-amber');
    expect(Number(off!.style.getPropertyValue('--arc-lift'))).toBeGreaterThan(0);
    expect(off!.style.getPropertyValue('--arc-offset')).toBe('1');
    expect(off!.style.background).toBe('');
    expect(off!.style.transform).toBe('');
  });

  it('mọi chương cùng hiện thành thẻ bấm được; bấm một thẻ chọn chương đó (aria-current) và thả thêm lớp nguyên liệu', () => {
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} />);
    const list = q(container, 'product-story')!.querySelector('ol')!;
    expect(list.tagName).toBe('OL');
    expect(list.closest('nav')!.getAttribute('aria-label')).toBe('Các bước');
    const cards = qa(container, 'story-step-card');
    expect(cards.map((c) => c.querySelector('.tubu-story-num')!.textContent)).toEqual(['01', '02']);
    expect(cards[0]!.textContent).toContain('Tinh tuyển');
    expect(cards[0]!.textContent).toContain('Vỏ bưởi tươi.');
    expect(cards[1]!.textContent).toContain('Cùng sả chanh.');
    expect(cards.every((c) => c.tagName === 'BUTTON' && c.getAttribute('type') === 'button')).toBe(true);
    expect(cards[0]!.getAttribute('aria-current')).toBe('step');
    expect(qa(container, 'story-layer')).toHaveLength(1);
    click(cards[1]!);
    expect(qa(container, 'story-step-card')[1]!.getAttribute('aria-current')).toBe('step');
    expect(qa(container, 'story-step-card')[0]!.hasAttribute('aria-current')).toBe(false);
    expect(qa(container, 'story-layer')).toHaveLength(2);
    expect(qa(container, 'story-layer').every((l) => l.getAttribute('aria-hidden') === 'true')).toBe(true);
    // Chương chưa chọn vẫn đọc được: không ẩn chữ sau thẻ.
    expect(qa(container, 'story-step-card')[0]!.textContent).toContain('Vỏ bưởi tươi.');
  });

  it('reduced motion: vẽ mọi lớp ngay (bản tĩnh) mà các chương vẫn là cùng danh sách thẻ', () => {
    reduced = true;
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} />);
    expect(q(container, 'product-story')!.getAttribute('data-animated')).toBe('false');
    expect(qa(container, 'story-step-card')).toHaveLength(2);
    expect(qa(container, 'story-layer')).toHaveLength(2);
    expect(qa(container, 'story-layer').every((l) => l.getAttribute('data-animated') === 'false')).toBe(true);
  });

  it('không còn mốc cuộn rỗng và cột ghim: không .tubu-story-sentinel, .tubu-story-pin hay .tubu-story-sticky ở khung nội tuyến lẫn toàn màn', () => {
    for (const fullscreen of [false, true]) {
      const { container, unmount } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen={fullscreen} onClose={() => {}} />);
      for (const cls of ['tubu-story-sentinel', 'tubu-story-pin', 'tubu-story-sticky', 'tubu-story-panel', 'tubu-story-chips']) expect(container.querySelector(`.${cls}`), `${cls} fullscreen=${fullscreen}`).toBeNull();
      expect(container.querySelector('[data-testid="story-step-panel"]')).toBeNull();
      unmount();
    }
  });

  it('fullscreen: khung cuộn chứa đủ sân khấu và mọi chương (không ghim, không mốc)', () => {
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen onClose={() => {}} />);
    const scroll = container.querySelector('.tubu-story-scroll')!;
    expect(scroll.querySelector('[data-testid="story-stage"]')).not.toBeNull();
    expect(scroll.querySelectorAll('[data-testid="story-step-card"]')).toHaveLength(2);
  });

  it('fullscreen: Esc calls onClose, role=dialog, buy bar buttons call handlers', () => {
    const onClose = vi.fn();
    const onAdd = vi.fn();
    const onBuy = vi.fn();
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const { container, unmount } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen onClose={onClose} onAddToCart={onAdd} onBuyNow={onBuy} />);
    const root = q(container, 'product-story')!;
    expect(root.getAttribute('role')).toBe('dialog');
    expect(root.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(q(container, 'story-close'));
    expect(document.body.style.overflow).toBe('hidden');
    click(q(container, 'story-add-to-cart'));
    click(q(container, 'story-buy-now'));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onBuy).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    click(q(container, 'story-close'));
    expect(onClose).toHaveBeenCalledTimes(2);
    unmount();
    expect(document.activeElement).toBe(opener);
    expect(document.body.style.overflow).toBe('');
    opener.remove();
  });

  it('fullscreen buyDisabled: hai nút khoá, nút Mua ngay đổi thành Hết hàng và không gọi xử lý', () => {
    const onAdd = vi.fn();
    const onBuy = vi.fn();
    const { container, unmount } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen buyDisabled onAddToCart={onAdd} onBuyNow={onBuy} />);
    const add = q(container, 'story-add-to-cart') as HTMLButtonElement;
    const buy = q(container, 'story-buy-now') as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(buy.disabled).toBe(true);
    expect(buy.textContent).toBe('Hết hàng');
    click(add);
    click(buy);
    expect(onAdd).not.toHaveBeenCalled();
    expect(onBuy).not.toHaveBeenCalled();
    unmount();
  });

  it('HUD callouts render label and value as text', () => {
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} />);
    const hud = q(container, 'story-hud')!;
    const callouts = qa(hud, 'story-callout');
    expect(callouts).toHaveLength(2);
    expect(callouts[0]!.textContent).toContain('Bồ kết');
    expect(callouts[0]!.textContent).toContain('12%');
    expect(hud.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(container.textContent).toContain('An lành');
  });

  it('hostile label renders as text not HTML', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const config: ProductStoryConfig = {
      ...CONFIG,
      scenes: [{ kind: 'hud_callouts', closing: 'ok', points: [{ id: 'p1', xPct: 10, yPct: 10, label: evil, value: evil, side: 'left' }] }],
    };
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={config} />);
    const callout = q(container, 'story-callout')!;
    expect(callout.querySelector('img')).toBeNull();
    expect(callout.textContent).toContain(evil);
  });

  it('poster: nhãn độc hại ở điểm nhấn cũng chỉ là chữ, không thành HTML', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const { cutoutUrl: _omit, ...noCut } = CONFIG;
    void _omit;
    const config: ProductStoryConfig = { ...noCut, scenes: [{ kind: 'hud_callouts', closing: 'ok', points: [{ id: 'p1', xPct: 10, yPct: 10, label: evil, value: evil, side: 'left' }] }] };
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={config} />);
    const point = q(container, 'story-point')!;
    expect(point.querySelector('img')).toBeNull();
    expect(point.textContent).toContain(evil);
  });

  it('previewConfig overrides product config', () => {
    const preview: ProductStoryConfig = { ...CONFIG, enabled: false, scenes: [{ kind: 'hud_callouts', closing: 'Xem thử', points: [{ id: 'p1', xPct: 10, yPct: 10, label: 'Thử', side: 'left' }] }] };
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={preview} />);
    expect(q(container, 'story-arc-item')).toBeNull();
    expect(q(container, 'story-callout')!.textContent).toContain('Thử');
  });

  it('Editorial split-card: ảnh (cột phải từ lg) và các chương (cột trái từ lg) nằm trong cùng một lưới; dưới lg một cột, ảnh trước', () => {
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} />);
    const split = container.querySelector('.tubu-story-split')!;
    expect(split.className).not.toContain('tubu-story-split-single');
    const [visual, chapters] = Array.from(split.children) as HTMLElement[];
    expect(visual!.className).toContain('tubu-story-visual');
    expect(visual!.querySelector('[data-testid="story-stage"]')).not.toBeNull();
    expect(chapters!.className).toContain('tubu-story-chapters');
    expect(chapters!.querySelectorAll('[data-testid="story-step-card"]')).toHaveLength(2);
    const css = readFileSync(resolve(__dirname, 'mini.css'), 'utf8');
    const lgBlock = /@container tubu-story \(min-width: 56rem\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(lgBlock).toMatch(/\.tubu-story-split \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
    expect(lgBlock).toMatch(/\.tubu-story-split > \.tubu-story-visual \{ order: 2; \}/);
    expect(lgBlock).toMatch(/\.tubu-story-split > \.tubu-story-chapters \{ order: 1; \}/);
    // Dưới lg không đặt hai cột: khung gốc một cột.
    expect(/\.tubu-story-split \{([^}]*)\}/.exec(css)?.[1]).toMatch(/grid-template-columns: minmax\(0, 1fr\)/);
  });

  it('bản gọn không chia hai cột ở khổ rộng: cột ảnh chỉ còn câu kết thì không để nửa khối trống', () => {
    const preset = { ...PRODUCT, storyConfig: null, slug: 'nuoc-giat-huong-bac-ha-fuwa3e-750ml-aaaaaa', name: 'Nước giặt hương Bạc hà Fuwa3e 750ml' } as ProductDetail;
    const { container } = mount(<ProductStoryShowcase product={preset} />);
    expect(container.querySelector('.tubu-story-split')!.className).toContain('tubu-story-split-single');
    const css = readFileSync(resolve(__dirname, 'mini.css'), 'utf8');
    const lgBlock = /@container tubu-story \(min-width: 56rem\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(lgBlock).toMatch(/\.tubu-story-split\.tubu-story-split-single \{ grid-template-columns: minmax\(0, 1fr\); \}/);
    expect(css).toMatch(/\.tubu-story-split\.tubu-story-split-compact \{ max-width: none; \}/);
    expect(container.querySelector('.tubu-story-split')!.className).toContain('tubu-story-split-compact');
  });

  it('bố cục theo bề rộng khối Story (container query), không theo cửa sổ: khung xem trước điện thoại ở máy tính vẫn một cột', () => {
    const css = readFileSync(resolve(__dirname, 'mini.css'), 'utf8');
    expect(/\.tubu-story \{([^}]*)\}/.exec(css)?.[1]).toMatch(/container:\s*tubu-story \/ inline-size/);
    const storyMedia = [...css.matchAll(/@media \(min-width: (?:48|64)rem\) \{\s*\.tubu-story/g)];
    expect(storyMedia).toHaveLength(0);
  });

  it('khối Story rộng từ 40rem giữ ảnh vừa khổ 26rem và chia chương thành cột; từ 56rem trả chương về một cột bên trái; không ghim cột nào', () => {
    const css = readFileSync(resolve(__dirname, 'mini.css'), 'utf8');
    const md = /@container tubu-story \(min-width: 40rem\) \{\s*\.tubu-story-visual([\s\S]*?)\n\}/.exec(css)?.[0] ?? '';
    expect(md).toContain('max-width: 26rem');
    expect(md).toMatch(/\.tubu-story-timeline \{[^}]*repeat\(auto-fit, minmax\(12rem, 1fr\)\)/);
    expect(css).not.toMatch(/\.tubu-story-sticky/);
    expect(css).not.toMatch(/\.tubu-story-sentinel/);
    expect(css).not.toMatch(/\.tubu-story[^{]*\{[^}]*40vh/);
    expect(css).not.toMatch(/\.tubu-story[^{]*\{[^}]*120vh/);
  });

  it('không có bước nào (chỉ vòng cung và HUD): một cột, sân khấu căn giữa, không để nửa phải trống', () => {
    const arcHud: ProductStoryConfig = { ...CONFIG, scenes: CONFIG.scenes.filter((s) => s.kind !== 'ingredient_assembly') };
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={arcHud} />);
    expect(q(container, 'story-step-card')).toBeNull();
    const split = q(container, 'story-stage')!.closest('.tubu-story-split')!;
    expect(split.className).toContain('tubu-story-split-single');
    const css = readFileSync(resolve(__dirname, 'mini.css'), 'utf8');
    const single = /\.tubu-story-split-single \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(single).toContain('max-width: 32rem');
    expect(single).toContain('margin-inline: auto');
  });
});

describe('ảnh poster không bị phủ gì lên: chip dưới ảnh thay sprite và chú thích (W133)', () => {
  const { cutoutUrl: _omit, ...POSTER } = CONFIG;
  void _omit;

  it('poster (không có ảnh tách nền): không lớp nguyên liệu, không chú thích, không đường nối, không chấm trên ảnh; điểm nhấn thành chip dưới khung ảnh', () => {
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={POSTER} />);
    const stage = q(container, 'story-stage')!;
    expect(stage.getAttribute('data-frame')).toBe('floating-card');
    expect(stage.querySelectorAll('[data-testid="story-layer"], [data-testid="story-callout"], [data-testid="story-hud"], svg, .tubu-story-dot')).toHaveLength(0);
    const points = q(container, 'story-points')!;
    expect(points.tagName).toBe('UL');
    expect(points.getAttribute('aria-label')).toBe('Thành phần nổi bật');
    expect(stage.contains(points)).toBe(false);
    expect(stage.parentElement!.contains(points)).toBe(true);
    // Chip nằm sau khung ảnh trong cùng cột (dưới ảnh).
    expect(stage.compareDocumentPosition(points) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const items = qa(points, 'story-point');
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toContain('Bồ kết');
    expect(items[0]!.textContent).toContain('12%');
    expect(items[1]!.textContent).toBe('Sả');
    expect(q(container, 'story-closing')!.textContent).toBe('An lành');
  });

  it('poster: chọn chương không thả lớp nào lên ảnh, kể cả khi giảm chuyển động', () => {
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={POSTER} />);
    click(qa(container, 'story-step-card')[1]!);
    expect(qa(container, 'story-layer')).toHaveLength(0);
    expect(qa(container, 'story-step-card')[1]!.getAttribute('aria-current')).toBe('step');
    reduced = true;
    const still = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={POSTER} />);
    expect(qa(still.container, 'story-layer')).toHaveLength(0);
    expect(qa(still.container, 'story-callout')).toHaveLength(0);
  });

  it('ảnh tách nền thật (cutout): sprite và chú thích mới được vẽ đè lên ảnh, không có chip', () => {
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={CONFIG} />);
    const stage = q(container, 'story-stage')!;
    expect(stage.getAttribute('data-frame')).toBe('cutout');
    expect(stage.querySelectorAll('[data-testid="story-layer"]')).toHaveLength(1);
    expect(stage.querySelectorAll('[data-testid="story-callout"]')).toHaveLength(2);
    expect(q(container, 'story-points')).toBeNull();
  });

  it('admin ép imageFrame: floating-card tắt đè dù có ảnh tách nền; cutout bật đè dù không có', () => {
    const forcedCard = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={{ ...CONFIG, imageFrame: 'floating-card' }} />);
    expect(qa(forcedCard.container, 'story-callout')).toHaveLength(0);
    expect(qa(forcedCard.container, 'story-point')).toHaveLength(2);
    forcedCard.unmount();
    const forcedCut = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={{ ...POSTER, imageFrame: 'cutout' }} />);
    expect(qa(forcedCut.container, 'story-callout')).toHaveLength(2);
    expect(qa(forcedCut.container, 'story-point')).toHaveLength(0);
  });

  it('chip dưới ảnh cùng số đo ở Mini và web: đệm, nền, viền, bo, cỡ chữ, kiểu chữ nhãn và giá trị', () => {
    const rule = (css: string, selector: string): string => [...css.matchAll(new RegExp(`^${selector.replace(/\./g, '\\.')} \\{[^}]*\\}`, 'gm'))].map((m) => m[0]).join('\n');
    const decl = (block: string, prop: string): string | undefined => new RegExp(`(?:^|[\\s;{])${prop}:\\s*([^;}]+)`).exec(block)?.[1]?.trim();
    const webCss = readFileSync(resolve(__dirname, 'mini.css'), 'utf8');
    const miniCss = readFileSync(resolve(__dirname, '../../../../miniapp/src/css/story.css'), 'utf8');
    const mini = rule(miniCss, '.tubu-story-point');
    const web = rule(webCss, '.tubu-story-point');
    expect(mini).not.toBe('');
    expect(web).not.toBe('');
    for (const prop of ['padding', 'background', 'border', 'border-radius', 'font-size', 'line-height']) expect(decl(web, prop), prop).toBe(decl(mini, prop));
    expect(decl(rule(webCss, '.tubu-story-point-label'), 'font-weight')).toBe(decl(rule(miniCss, '.tubu-story-point-label'), 'font-weight'));
    expect(decl(rule(webCss, '.tubu-story-point-value'), 'color')).toBe(decl(rule(miniCss, '.tubu-story-point-value'), 'color'));
  });
});

describe('Mini ↔ web: ba điểm lệch nhỏ của dải câu chuyện', () => {
  const rule = (css: string, selector: string): string => {
    // Gộp mọi khối mở đầu dòng bằng selector này; selector ghép xuống dòng (`.a,\n.b {`) cũng tính vào .b.
    const blocks = [...css.matchAll(new RegExp(`^${selector.replace(/\./g, '\\.')} \\{[^}]*\\}`, 'gm'))].map((m) => m[0]);
    expect(blocks.length, `thiếu quy tắc ${selector}`).toBeGreaterThan(0);
    return blocks.join('\n');
  };
  const decl = (block: string, prop: string): string | undefined => new RegExp(`(?:^|[\\s;{])${prop}:\\s*([^;}]+)`).exec(block)?.[1]?.trim();
  const webCss = readFileSync(resolve(__dirname, 'mini.css'), 'utf8');
  const miniCss = readFileSync(resolve(__dirname, '../../../../miniapp/src/css/story.css'), 'utf8');

  it('khung toàn màn: cùng nền (surface) ở Mini và web', () => {
    expect(decl(rule(miniCss, '.tubu-story-dialog'), 'background')).toBe('var(--color-bg-surface)');
    expect(decl(rule(webCss, '.tubu-story-full'), 'background')).toBe('var(--color-bg-surface)');
  });

  it('thẻ điểm chỉ HUD: cùng cỡ chữ, đệm, viền, nền và kiểu chữ nhãn/giá trị ở hai app', () => {
    const mini = rule(miniCss, '.tubu-story-callout');
    const web = rule(webCss, '.tubu-story-callout');
    for (const prop of ['padding', 'background', 'width']) expect(decl(web, prop), prop).toBe(decl(mini, prop));
    expect(decl(web, 'border')).toBe(decl(mini, 'border'));
    expect(decl(web, 'border-radius')).toBe(decl(mini, 'border-radius'));
    expect(decl(web, 'font-size')).toBe('var(--type-caption-size)');
    expect(miniCss).toMatch(/\.tubu-story-callout-label,\s*\.tubu-story-callout-value\s*\{[^}]*font-size:\s*var\(--type-caption-size\)/);
    expect(decl(rule(webCss, '.tubu-story-callout-label'), 'font-weight')).toBe(decl(rule(miniCss, '.tubu-story-callout-label'), 'font-weight'));
    expect(decl(rule(webCss, '.tubu-story-callout-label'), 'color')).toBe(decl(rule(miniCss, '.tubu-story-callout-label'), 'color'));
    expect(decl(rule(webCss, '.tubu-story-callout-value'), 'color')).toBe(decl(rule(miniCss, '.tubu-story-callout-value'), 'color'));
    expect(decl(rule(webCss, '.tubu-story-callout-value'), 'font-weight')).toBeUndefined();
  });
});

describe('khung ảnh sản phẩm trên sân khấu (floating-card / cutout)', () => {
  const webCss = readFileSync(resolve(__dirname, 'mini.css'), 'utf8');
  const miniCss = readFileSync(resolve(__dirname, '../../../../miniapp/src/css/story.css'), 'utf8');
  const floatingBlock = (css: string, selector: RegExp): string => selector.exec(css)?.[1] ?? '';

  it('CSS thẻ nổi cùng số đo ở Mini và web: bo radius-sheet, viền subtle 1px, bóng elevation-2, nền surface', () => {
    const mini = floatingBlock(miniCss, /\.tubu-story-frame\[data-frame='floating-card'\] \.tubu-story-product \{([^}]*)\}/);
    const web = floatingBlock(webCss, /\.tubu-story-stage\[data-frame='floating-card'\] \.tubu-story-product \{([^}]*)\}/);
    expect(mini).not.toBe('');
    expect(web).not.toBe('');
    for (const re of [/border-radius:\s*var\(--radius-sheet\)/, /border:\s*1px solid var\(--color-border-subtle\)/, /box-shadow:\s*var\(--elevation-2\)/, /background:\s*var\(--color-bg-surface\)/, /overflow:\s*hidden/]) {
      expect(mini).toMatch(re);
      expect(web).toMatch(re);
    }
  });

  it('không có ảnh tách nền thì sân khấu là floating-card; có thì cutout; admin đặt imageFrame thì theo admin', () => {
    const { cutoutUrl: _omit, ...noCut } = CONFIG;
    void _omit;
    const a = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={noCut} />);
    expect(a.container.querySelector('[data-testid="story-stage"]')?.getAttribute('data-frame')).toBe('floating-card');
    a.unmount();
    const b = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={CONFIG} />);
    expect(b.container.querySelector('[data-testid="story-stage"]')?.getAttribute('data-frame')).toBe('cutout');
    b.unmount();
    const c = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={{ ...CONFIG, imageFrame: 'floating-card' }} />);
    expect(c.container.querySelector('[data-testid="story-stage"]')?.getAttribute('data-frame')).toBe('floating-card');
    c.unmount();
  });
});

const imgLayer = (id: string, imageUrl: string) => ({ id, imageUrl, label: id, from: 'top' as const, xPct: 30, yPct: 30, scale: 1, rotateDeg: 0 });
const IMAGE_STORY: ProductStoryConfig = {
  version: 1,
  enabled: true,
  cutoutUrl: 'https://cdn.test/cutout.png',
  scenes: [
    {
      kind: 'ingredient_assembly',
      steps: [0, 1, 2].map((i) => ({
        title: `Chương ${i + 1}`,
        body: `Nội dung ${i + 1}`,
        layers: [imgLayer(`u${i}`, `/api/ing-${i}.png`), { id: `s${i}`, spriteId: 'lemongrass', label: 'Sả', from: 'left' as const, xPct: 60, yPct: 60, scale: 1, rotateDeg: 0 }],
      })),
    },
  ],
};

describe('W40B: tải trước ảnh chương kế và chuyển chương mượt (web)', () => {
  const loaded: string[] = [];
  beforeEach(() => {
    loaded.length = 0;
    resetPreloadCache();
    vi.stubGlobal(
      'Image',
      class {
        decoding = '';
        setAttribute() {}
        set src(v: string) {
          loaded.push(v);
        }
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('mở ở chương 01 thì tải ảnh nguyên liệu của chương 02; sang chương kế tải tiếp chương sau nó; cuối cùng và quay lại không tải lại', () => {
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={IMAGE_STORY} />);
    expect(loaded).toEqual(['/api/ing-1.png']);
    const chips = qa(container, 'story-step-card');
    click(chips[1]!);
    expect(loaded).toEqual(['/api/ing-1.png', '/api/ing-2.png']);
    click(qa(container, 'story-step-card')[2]!);
    click(qa(container, 'story-step-card')[0]!);
    expect(loaded).toEqual(['/api/ing-1.png', '/api/ing-2.png']);
  });

  it('chỉ tải trước khi mục Story đã gần khung nhìn: chưa cuộn tới thì không tốn dữ liệu', () => {
    const observers: IntersectionObserverCallback[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: IntersectionObserverCallback) {
          observers.push(cb);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    mount(<ProductStoryShowcase product={PRODUCT} previewConfig={IMAGE_STORY} />);
    expect(loaded).toEqual([]);
    const fire = (isIntersecting: boolean) =>
      act(() => {
        for (const cb of observers) cb([{ isIntersecting, target: document.body } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
      });
    fire(false);
    expect(loaded).toEqual([]);
    fire(true);
    expect(loaded).toEqual(['/api/ing-1.png']);
  });

  it('giảm chuyển động: bản tĩnh đã vẽ mọi lớp nên không tải trước gì thêm', () => {
    reduced = true;
    mount(<ProductStoryShowcase product={PRODUCT} previewConfig={IMAGE_STORY} />);
    expect(loaded).toEqual([]);
  });

  it('matchMedia không dùng được: coi như khách không tắt chuyển động nên vẫn tải trước ảnh chương kế', () => {
    window.matchMedia = (() => {
      throw new Error('không hỗ trợ');
    }) as unknown as typeof window.matchMedia;
    mount(<ProductStoryShowcase product={PRODUCT} previewConfig={IMAGE_STORY} />);
    expect(loaded).toEqual(['/api/ing-1.png']);
  });

  it('ảnh poster (không có ảnh tách nền) không vẽ lớp nguyên liệu nên không tải trước ảnh nào', () => {
    const { cutoutUrl: _omit, ...poster } = IMAGE_STORY;
    void _omit;
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={poster} />);
    click(qa(container, 'story-step-card')[1]!);
    expect(loaded).toEqual([]);
  });

  it('chọn chương đổi thẻ đang chọn (aria-current) mà không dựng lại các thẻ khác', () => {
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} previewConfig={IMAGE_STORY} />);
    const before = qa(container, 'story-step-card');
    click(before[1]!);
    const after = qa(container, 'story-step-card');
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(after.map((c) => c.getAttribute('aria-current'))).toEqual([null, 'step', null]);
  });

  describe('mini.css', () => {
    const css = readFileSync(resolve(__dirname, 'mini.css'), 'utf8');
    const reduced = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n');
    const line = (sel: string) => new RegExp(`${sel.replace(/[.[\]()']/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';

    it('chọn thẻ chương, lớp rơi và nền cảnh dùng ease-story 220ms như Mini', () => {
      expect(line(".tubu-story-layer[data-animated='true']")).toMatch(/animation:\s*tubu-story-fall var\(--dur-story\) var\(--ease-story\) both/);
      expect(line('.tubu-story-stage')).toMatch(/transition:\s*background var\(--dur-story\) var\(--ease-story\)/);
      expect(line('.tubu-story-step')).toMatch(/transition:\s*background-color var\(--dur-story\) var\(--ease-story\), border-color var\(--dur-story\) var\(--ease-story\)/);
      expect(css).toMatch(/--ease-story:\s*var\(--p-ease-story\)/);
      expect(css).toMatch(/--dur-story:\s*var\(--p-dur-story\)/);
    });

    it('giảm chuyển động tắt lớp rơi, nền cảnh và đổi màu thẻ chương', () => {
      expect(reduced).toMatch(/\.tubu-story-layer/);
      expect(reduced).toMatch(/\.tubu-story-step/);
      expect(reduced).toMatch(/animation:\s*none;\s*transition:\s*none/);
    });

    it('số đều cho cả dải câu chuyện và nhãn vòng cung; vùng chạm thẻ chương, vòng cung, nút đóng, nút mua từ 44px', () => {
      expect(line('.tubu-story')).toMatch(/font-variant-numeric:\s*tabular-nums/);
      expect(line('.tubu-story-arc-item')).toMatch(/font-variant-numeric:\s*tabular-nums/);
      for (const sel of ['.tubu-story-step', '.tubu-story-arc-item', '.tubu-story-close']) {
        expect(line(sel), sel).toMatch(/min-height:\s*2\.75rem/);
      }
      for (const sel of ['.tubu-story-arc-item', '.tubu-story-close']) expect(line(sel), sel).toMatch(/min-width:\s*2\.75rem/);
      expect(line('.tubu-story-btn')).toMatch(/min-height:\s*3rem/);
    });

    it('thẻ chương: viền mảnh, thẻ đang chọn nhấn viền chính và nền nhạt, chỉ dùng token', () => {
      expect(line('.tubu-story-step')).toMatch(/border:\s*1px solid var\(--color-border-subtle\)/);
      expect(line('.tubu-story-step')).toMatch(/border-radius:\s*var\(--radius-card\)/);
      expect(line(".tubu-story-step[aria-current='step']")).toMatch(/border-color:\s*var\(--color-action-primary-bg\)/);
      expect(line(".tubu-story-step[aria-current='step']")).toMatch(/background:\s*var\(--color-bg-subtle\)/);
    });
  });
});

describe('W42A: Reel của Trang chủ (reel, addPrice, onNext, position)', () => {
  it('thanh đáy chỉ có "Câu chuyện kế" và "Thêm vào giỏ · giá": không có Mua ngay', () => {
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen reel addPrice="289.000đ" onNext={() => {}} onClose={() => {}} />);
    const bar = container.querySelector('.tubu-story-bar')!;
    expect(bar.getAttribute('data-reel')).toBe('true');
    expect(q(container, 'story-buy-now')).toBeNull();
    expect(q(container, 'story-add-to-cart')!.textContent).toBe('Thêm vào giỏ · 289.000đ');
    expect(q(container, 'story-next')!.textContent).toBe('Câu chuyện kế');
    expect(q(container, 'story-next')!.getAttribute('aria-label')).toBe('Câu chuyện kế, xem sản phẩm kế tiếp');
    expect(Array.from(bar.children).map((b) => (b as HTMLElement).dataset.testid)).toEqual(['story-next', 'story-add-to-cart']);
  });

  it('không có addPrice thì nút thêm giỏ chỉ ghi "Thêm vào giỏ"; không có onNext thì không có nút kế (món cuối dải)', () => {
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen reel onClose={() => {}} />);
    expect(q(container, 'story-add-to-cart')!.textContent).toBe('Thêm vào giỏ');
    expect(q(container, 'story-next')).toBeNull();
  });

  it('chạm "Câu chuyện kế" gọi onNext, chạm nút thêm giỏ gọi onAddToCart đúng một lần', () => {
    const onNext = vi.fn();
    const onAdd = vi.fn();
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen reel addPrice="1đ" onNext={onNext} onAddToCart={onAdd} onClose={() => {}} />);
    click(q(container, 'story-next'));
    expect(onNext).toHaveBeenCalledTimes(1);
    click(q(container, 'story-add-to-cart'));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it('hết hàng: nút thêm giỏ khoá và ghi "Hết hàng" thay giá, không gọi xử lý; nút kế vẫn bấm được', () => {
    const onAdd = vi.fn();
    const onNext = vi.fn();
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen reel buyDisabled addPrice="1đ" onNext={onNext} onAddToCart={onAdd} onClose={() => {}} />);
    const add = q(container, 'story-add-to-cart') as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(add.textContent).toBe('Hết hàng');
    click(add);
    expect(onAdd).not.toHaveBeenCalled();
    click(q(container, 'story-next'));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('position hiện cạnh tiêu đề đầu khung; thiếu thì không có phần tử vị trí', () => {
    const withPos = mount(<ProductStoryShowcase product={PRODUCT} fullscreen reel position="2/8" onClose={() => {}} />);
    expect(q(withPos.container, 'story-position')!.textContent).toBe('2/8');
    expect(q(withPos.container, 'story-position')!.parentElement!.querySelector('h2')!.textContent).toBe('Câu chuyện sản phẩm');
    const without = mount(<ProductStoryShowcase product={PRODUCT} fullscreen reel onClose={() => {}} />);
    expect(q(without.container, 'story-position')).toBeNull();
  });

  it('Reel luôn có kịch bản dù món chưa cấu hình, và bỏ cảnh chọn phân loại (không có vòng cung)', () => {
    const bare = { ...PRODUCT, storyConfig: null, ingredients: null, slug: 'chua-cau-hinh', name: 'Món mới', brand: 'Hãng X' } as ProductDetail;
    const plain = mount(<ProductStoryShowcase product={bare} fullscreen reel onClose={() => {}} />);
    expect(q(plain.container, 'product-story')).not.toBeNull();
    const configured = mount(<ProductStoryShowcase product={PRODUCT} fullscreen reel onClose={() => {}} />);
    expect(q(configured.container, 'story-arc-item')).toBeNull();
    expect(q(configured.container, 'product-story')).not.toBeNull();
  });

  it('không có reel thì thanh đáy và hành vi cũ giữ nguyên (Thêm vào giỏ + Mua ngay, không có nút kế, không giá trên nút)', () => {
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen position="1/3" addPrice="1đ" onNext={() => {}} onClose={() => {}} />);
    expect(q(container, 'story-buy-now')).not.toBeNull();
    expect(q(container, 'story-add-to-cart')!.textContent).toBe('Thêm vào giỏ');
    expect(q(container, 'story-next')).toBeNull();
    expect(container.querySelector('.tubu-story-bar')!.getAttribute('data-reel')).toBeNull();
  });
});

describe('W70B: nút thêm giỏ / mua ngay khoá chạm đúp khi xử lý trả Promise (Mini ↔ web)', () => {
  const deferred = () => {
    let resolve!: () => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const twice = async (el: Element | null) => {
    await act(async () => {
      (el as HTMLElement).click();
      (el as HTMLElement).click();
    });
  };
  const once = async (el: Element | null) => {
    await act(async () => {
      (el as HTMLElement).click();
    });
  };

  it('Reel: chạm đúp "Thêm vào giỏ · giá" trong cùng một khung hình chỉ gọi xử lý một lần; xong thì chạm lại được', async () => {
    const d = deferred();
    const onAdd = vi.fn().mockReturnValueOnce(d.promise).mockResolvedValue(undefined);
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen reel addPrice="1đ" onAddToCart={onAdd} onClose={() => {}} />);
    const add = q(container, 'story-add-to-cart')!;
    await twice(add);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(add.getAttribute('aria-busy')).toBe('true');
    expect(add.getAttribute('aria-disabled')).toBe('true');
    await act(async () => d.resolve());
    await once(add);
    expect(onAdd).toHaveBeenCalledTimes(2);
  });

  it('khung toàn màn thường: chạm đúp "Thêm vào giỏ" và chạm đúp "Mua ngay" đều chỉ gọi xử lý một lần', async () => {
    const add = deferred();
    const buy = deferred();
    const onAdd = vi.fn().mockReturnValue(add.promise);
    const onBuy = vi.fn().mockReturnValue(buy.promise);
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen onAddToCart={onAdd} onBuyNow={onBuy} onClose={() => {}} />);
    await twice(q(container, 'story-add-to-cart'));
    await twice(q(container, 'story-buy-now'));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onBuy).toHaveBeenCalledTimes(1);
    expect(q(container, 'story-add-to-cart')!.getAttribute('aria-busy')).toBe('true');
    expect(q(container, 'story-buy-now')!.getAttribute('aria-busy')).toBe('true');
    expect(q(container, 'story-buy-now')!.getAttribute('aria-disabled')).toBe('true');
    await act(async () => {
      add.resolve();
      buy.resolve();
    });
  });

  it('hai nút khoá riêng: "Thêm vào giỏ" đang chạy không nuốt cú chạm "Mua ngay"', async () => {
    const add = deferred();
    const onAdd = vi.fn().mockReturnValue(add.promise);
    const onBuy = vi.fn().mockResolvedValue(undefined);
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen onAddToCart={onAdd} onBuyNow={onBuy} onClose={() => {}} />);
    await once(q(container, 'story-add-to-cart'));
    await once(q(container, 'story-buy-now'));
    expect(onBuy).toHaveBeenCalledTimes(1);
    await act(async () => add.resolve());
  });

  it('đang xử lý: nút báo aria-busy + aria-disabled mà KHÔNG disabled (nút giữ focus), xong thì bỏ cả hai', async () => {
    const d = deferred();
    const onAdd = vi.fn().mockReturnValue(d.promise);
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen onAddToCart={onAdd} onBuyNow={() => {}} onClose={() => {}} />);
    const add = q(container, 'story-add-to-cart') as HTMLButtonElement;
    const buy = q(container, 'story-buy-now') as HTMLButtonElement;
    expect(add.hasAttribute('aria-busy')).toBe(false);
    expect(add.hasAttribute('aria-disabled')).toBe(false);
    add.focus();
    await once(add);
    expect(add.getAttribute('aria-busy')).toBe('true');
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.disabled).toBe(false);
    expect(document.activeElement).toBe(add);
    expect(buy.hasAttribute('aria-busy')).toBe(false);
    await act(async () => d.resolve());
    expect(add.hasAttribute('aria-busy')).toBe(false);
    expect(add.hasAttribute('aria-disabled')).toBe(false);
  });

  it('xử lý lỗi (Promise bị từ chối): khoá nhả, chạm lại gọi tiếp, nút không chết, lỗi vẫn lên unhandledrejection (không bị nuốt)', async () => {
    const d = deferred();
    const onAdd = vi.fn().mockReturnValueOnce(d.promise).mockResolvedValue(undefined);
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen reel onAddToCart={onAdd} onClose={() => {}} />);
    const add = q(container, 'story-add-to-cart') as HTMLButtonElement;
    const reported = await captureUnhandledRejections(async () => {
      await once(add);
      await act(async () => {
        d.reject(new Error('offline'));
        await d.promise.catch(() => undefined);
      });
    });
    expect(reported.map((e) => (e as Error).message)).toEqual(['offline']);
    expect(add.hasAttribute('aria-busy')).toBe(false);
    await once(add);
    expect(onAdd).toHaveBeenCalledTimes(2);
  });

  it('xử lý trả void thì không khoá: bấm dồn vẫn gọi từng lần, không aria-busy (không đổi hành vi cũ)', () => {
    const onAdd = vi.fn();
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen onAddToCart={onAdd} onClose={() => {}} />);
    const add = q(container, 'story-add-to-cart') as HTMLButtonElement;
    click(add);
    click(add);
    expect(onAdd).toHaveBeenCalledTimes(2);
    expect(add.hasAttribute('aria-busy')).toBe(false);
  });

  it('xử lý ném lỗi đồng bộ: không kẹt khoá, chạm lại vẫn gọi', () => {
    const onAdd = vi.fn().mockImplementationOnce(() => {
      throw new Error('sync');
    });
    const swallow = (e: ErrorEvent) => e.preventDefault();
    window.addEventListener('error', swallow);
    try {
      const { container } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen onAddToCart={onAdd} onClose={() => {}} />);
      const add = q(container, 'story-add-to-cart') as HTMLButtonElement;
      click(add);
      click(add);
      expect(onAdd).toHaveBeenCalledTimes(2);
      expect(add.hasAttribute('aria-busy')).toBe(false);
    } finally {
      window.removeEventListener('error', swallow);
    }
  });

  it('hết hàng (buyDisabled) vẫn khoá bằng disabled thật và không gọi xử lý', async () => {
    const onAdd = vi.fn().mockResolvedValue(undefined);
    const { container } = mount(<ProductStoryShowcase product={PRODUCT} fullscreen reel buyDisabled onAddToCart={onAdd} onClose={() => {}} />);
    const add = q(container, 'story-add-to-cart') as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    await twice(add);
    expect(onAdd).not.toHaveBeenCalled();
  });
});

describe('W70B: giảm chuyển động theo dõi thay đổi khi đang xem (như Mini)', () => {
  it('bật Giảm chuyển động giữa chừng thì dải chuyển sang bản tĩnh, tắt thì quay lại bản động; đóng thì gỡ lắng nghe', () => {
    const listeners = new Set<() => void>();
    let on = false;
    window.matchMedia = ((query: string) => ({
      get matches() {
        return on && query.includes('reduce');
      },
      media: query,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    })) as unknown as typeof window.matchMedia;
    const { container, unmount } = mount(<ProductStoryShowcase product={PRODUCT} />);
    expect(q(container, 'product-story')!.getAttribute('data-animated')).toBe('true');
    expect(listeners.size).toBe(1);
    on = true;
    act(() => listeners.forEach((fn) => fn()));
    expect(q(container, 'product-story')!.getAttribute('data-animated')).toBe('false');
    expect(qa(container, 'story-layer').every((l) => l.getAttribute('data-animated') === 'false')).toBe(true);
    expect(qa(container, 'story-step-card')).toHaveLength(2);
    on = false;
    act(() => listeners.forEach((fn) => fn()));
    expect(q(container, 'product-story')!.getAttribute('data-animated')).toBe('true');
    unmount();
    expect(listeners.size).toBe(0);
  });

  it('môi trường matchMedia lỗi hoặc thiếu addEventListener: vẫn dựng được, không ném', () => {
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    const bare = mount(<ProductStoryShowcase product={PRODUCT} />);
    expect(q(bare.container, 'product-story')!.getAttribute('data-animated')).toBe('true');
    window.matchMedia = (() => {
      throw new Error('không hỗ trợ');
    }) as unknown as typeof window.matchMedia;
    const broken = mount(<ProductStoryShowcase product={PRODUCT} />);
    expect(q(broken.container, 'product-story')!.getAttribute('data-animated')).toBe('true');
  });
});
