// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProductStoryConfig } from '@tubutree/shared-types';
import { fivePartStory } from '@tubutree/app-core/commerce/story-fixture';
import { storyPartSteps, storyParts } from '@tubutree/app-core/commerce/story-parts';
import { FIVE_PART_STORIES } from '@tubutree/app-core/commerce/story-presets-launch';
import { byText, click, flush, mockFetch, render, selectValue, typeInto, type Rendered } from '@/test-utils/dom';
import type { ProductDetail } from '@/lib/product-categories';
import { ProductStoryStudio } from './product-story-studio';

vi.mock('@/components/mini/product-story-showcase', () => ({
  ProductStoryShowcase: (p: { config: ProductStoryConfig | null; fullscreen?: boolean; onClose?: () => void }) => (
    <div data-testid={p.fullscreen ? 'mock-full' : 'mock-inline'} data-photos={JSON.stringify(storyParts(p.config)?.map((s) => s.photoUrl))}>
      {p.fullscreen && (
        <button type="button" onClick={p.onClose}>
          mock-đóng
        </button>
      )}
    </div>
  ),
}));

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const DATA_IMAGE = 'data:image/png;base64,AAAA';
const product = (over: Partial<ProductDetail> = {}): ProductDetail =>
  ({
    id: 'p1',
    slug: 'mon-chua-co-ban-mau',
    name: 'Dầu gội bưởi',
    brand: 'Pơ Lang',
    description: 'Mô tả',
    shortDesc: null,
    images: ['https://cdn.example.com/a.jpg', DATA_IMAGE],
    isActive: true,
    isFeatured: false,
    categoryIds: [],
    basePrice: 165000,
    salePrice: null,
    managedByPancake: false,
    partnerOwned: false,
    cannotShowReason: null,
    ingredients: null,
    certifications: [],
    variations: [{ id: 'v1', name: '300ml' }],
    ...over,
  }) as ProductDetail;

function mount(opts: { value: ProductStoryConfig | null; product?: ProductDetail; disabled?: boolean; routes?: Parameters<typeof mockFetch>[0] }) {
  const onChange = vi.fn();
  const m = mockFetch(opts.routes ?? {});
  vi.stubGlobal('fetch', vi.fn(m.fn));
  function Harness() {
    const [v, setV] = useState<ProductStoryConfig | null>(opts.value);
    return (
      <ProductStoryStudio
        product={opts.product ?? product()}
        value={v}
        disabled={opts.disabled}
        onChange={(n) => {
          onChange(n);
          setV(n);
        }}
      />
    );
  }
  mounted.push(render(<Harness />));
  return { onChange, m };
}
const last = (f: ReturnType<typeof vi.fn>) => f.mock.calls.at(-1)![0] as ProductStoryConfig | null;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const id = (t: string) => q(`[data-testid="${t}"]`);
const label = (t: string) => q<HTMLInputElement>(`[aria-label="${t}"]`);
const status = () => id('story-status')?.getAttribute('data-status');

const [PRESET_SLUG, PRESET] = Object.entries(FIVE_PART_STORIES)[0]!;
const presetProduct = () => product({ slug: PRESET_SLUG, images: [...new Set(storyParts(PRESET)!.map((p) => p.photoUrl))] });

describe('ProductStoryStudio: soạn 5 phần', () => {
  it('món chưa có gì: năm ô trống, khách chưa thấy gì, không xem thử được, không có nút nạp bản mẫu', () => {
    mount({ value: null });
    expect(document.querySelectorAll('[data-testid="story-part-editor"]')).toHaveLength(5);
    expect(status()).toBe('none');
    expect(id('story-fullscreen-preview')).toBeNull();
    expect(id('story-load-draft-preset')).toBeNull();
  });

  it('gõ câu tạo đúng phần đó; phần thêm sau vẫn xếp theo thứ tự kể', () => {
    const { onChange } = mount({ value: null });
    typeInto(label('Câu của phần Dùng thế nào'), 'Xoa đều rồi xả.');
    typeInto(label('Câu của phần Món là gì'), 'Dầu gội hương bưởi.');
    const scene = last(onChange)!.scenes[0]!;
    expect(scene.kind === 'ingredient_assembly' && scene.steps.map((s) => [s.part, s.body])).toEqual([
      ['what', 'Dầu gội hương bưởi.'],
      ['use', 'Xoa đều rồi xả.'],
    ]);
  });

  it('chọn ảnh: ảnh link lưu nguyên link, ảnh tải thẳng lưu đường dẫn theo ô (không lưu base64); bỏ ảnh thì xoá cả vùng ảnh', () => {
    const { onChange } = mount({ value: fivePartStory() });
    click(label('Dùng ảnh 1 cho phần Món là gì'));
    expect(storyPartSteps(last(onChange)).what!.photoUrl).toBe('https://cdn.example.com/a.jpg');
    click(label('Dùng ảnh 2 cho phần Món là gì'));
    expect(storyPartSteps(last(onChange)).what!.photoUrl).toBe('/public-image/product/p1/1');
    expect(JSON.stringify(last(onChange))).not.toContain('base64');
    // Xem trước vẽ bằng ảnh đang có trong form dù chưa lưu.
    expect(JSON.parse(id('mock-inline')!.dataset.photos!)[0]).toBe(DATA_IMAGE);

    typeInto(label('Bề rộng lấy (%), phần Món là gì'), '40');
    expect(storyPartSteps(last(onChange)).what!.crop).toEqual({ xPct: 0, yPct: 0, wPct: 40 });
    typeInto(label('Từ mép trái (%), phần Món là gì'), '90');
    expect(storyPartSteps(last(onChange)).what!.crop!.xPct).toBe(60);

    click(byText(q('[data-part="what"]')!, 'button', 'Bỏ ảnh'));
    expect(storyPartSteps(last(onChange)).what).not.toHaveProperty('photoUrl');
    expect(storyPartSteps(last(onChange)).what).not.toHaveProperty('crop');
    expect(status()).toBe('incomplete');
    expect(id('mock-inline')).toBeNull();
  });

  it('câu chuyện trỏ tới ô ảnh không còn: báo thiếu, không cho xem thử', () => {
    const c = fivePartStory();
    const scene = c.scenes[0]!;
    if (scene.kind === 'ingredient_assembly') scene.steps[0]!.photoUrl = '/public-image/product/p1/7?v=0123456789abcdef';
    mount({ value: c });
    expect(status()).toBe('incomplete');
    expect(id('story-completeness')!.textContent).toContain('ảnh đã chọn không còn trong ảnh sản phẩm');
    expect(id('story-fullscreen-preview')).toBeNull();
  });

  it('kịch bản kiểu cũ đã lưu: sửa một câu là thay hẳn bằng bản 5 phần', () => {
    const old = { version: 1, enabled: true, scenes: [{ kind: 'hud_callouts', closing: 'Xong', points: [] }] } as unknown as ProductStoryConfig;
    const { onChange } = mount({ value: old });
    expect(status()).toBe('incomplete');
    typeInto(label('Câu của phần Món là gì'), 'Dầu gội.');
    expect(last(onChange)!.scenes.map((s) => s.kind)).toEqual(['ingredient_assembly']);
  });

  it('tắt công tắc: cấu hình thành nháp; xem thử toàn màn có dải báo nháp', () => {
    const { onChange } = mount({ value: fivePartStory() });
    expect(status()).toBe('live');
    click(id('story-enabled'));
    expect(last(onChange)!.enabled).toBe(false);
    expect(status()).toBe('draft');
    click(id('story-fullscreen-preview'));
    expect(id('mock-full')).not.toBeNull();
    expect(id('story-draft-banner')!.textContent).toContain('chưa hiển thị cho khách');
    click(byText(document.body, 'button', 'mock-đóng'));
    expect(id('mock-full')).toBeNull();
  });

  it('đổi khung xem trước điện thoại và máy tính', () => {
    mount({ value: fivePartStory() });
    expect(id('story-preview-frame')!.dataset.mode).toBe('phone');
    click(byText(document.body, 'button', 'Máy tính'));
    expect(id('story-preview-frame')!.dataset.mode).toBe('desktop');
  });

  it('khoá form: fieldset khoá, không nút nào sửa được', () => {
    mount({ value: fivePartStory(), disabled: true });
    expect(q<HTMLFieldSetElement>('fieldset')!.disabled).toBe(true);
  });
});

describe('ProductStoryStudio: bản mẫu', () => {
  it('chưa lưu: khách đang thấy bản mẫu; nạp nháp thì tắt và có lời dặn; "Dùng bản mẫu" trả về null', () => {
    const { onChange } = mount({ value: null, product: presetProduct() });
    expect(status()).toBe('runtime');
    expect(label('Câu của phần Món là gì')!.value).toBe(storyParts(PRESET)![0]!.body);
    click(id('story-load-draft-preset'));
    expect(last(onChange)).toEqual({ ...PRESET, enabled: false });
    expect(status()).toBe('draft');
    expect(document.body.textContent).toContain('Đã nạp bản mẫu ở trạng thái Nháp');
    click(byText(document.body, 'button', 'Dùng bản mẫu'));
    expect(last(onChange)).toBeNull();
  });

  it('sửa một câu khi đang dùng bản mẫu: chốt cả bản mẫu thành cấu hình riêng, không đổi bản mẫu gốc', () => {
    const before = JSON.stringify(PRESET);
    const { onChange } = mount({ value: null, product: presetProduct() });
    typeInto(label('Câu của phần Ai nên mua'), 'Hợp nhà đông người.');
    expect(storyParts(last(onChange))!.map((p) => p.body)).toEqual([...storyParts(PRESET)!.slice(0, 4).map((p) => p.body), 'Hợp nhà đông người.']);
    expect(JSON.stringify(PRESET)).toBe(before);
  });
});

describe('ProductStoryStudio: AI và ảnh từ link', () => {
  it('AI chỉ thay câu của phần viết được; ảnh và công tắc giữ nguyên, có cảnh báo để đối chiếu', async () => {
    const written = { version: 1, enabled: true, scenes: [{ kind: 'ingredient_assembly', steps: [{ title: 'Món là gì', body: 'Câu AI viết.', layers: [], part: 'what' }] }] };
    const { onChange } = mount({
      value: fivePartStory({ enabled: false }),
      routes: { '/story-config/generate': { body: { config: written, provider: 'anthropic', warnings: ['Kiểm lại hạn dùng.'] } } },
    });
    click(id('story-ai-generate'));
    await flush();
    const steps = storyPartSteps(last(onChange));
    expect(steps.what).toMatchObject({ body: 'Câu AI viết.', photoUrl: 'https://cdn.test/what.jpg' });
    expect(steps.made!.body).toBe('Câu của phần made.');
    expect(last(onChange)!.enabled).toBe(false);
    expect(id('story-ai-warnings')!.textContent).toBe('Kiểm lại hạn dùng.');
  });

  it('AI lỗi: hiện role=alert, không đổi cấu hình', async () => {
    const { onChange } = mount({ value: fivePartStory(), routes: { '/story-config/generate': { status: 503, body: { message: 'Chưa cấu hình AI.' } } } });
    click(id('story-ai-generate'));
    await flush();
    expect(id('story-ai')!.querySelector('[role="alert"]')).not.toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('lấy ảnh từ link rồi gắn vào một phần; ảnh không phải https bị bỏ', async () => {
    const { onChange, m } = mount({
      value: fivePartStory(),
      routes: { '/story-assets/extract': { body: { images: [{ url: 'https://shop.example.com/a.png', width: 800, height: 800 }, { url: 'http://x.test/b.png', width: 8, height: 8 }], cutouts: [] } } },
    });
    typeInto(label('Link trang sản phẩm hoặc ảnh'), 'https://shop.example.com/p');
    click(byText(document.body, 'button', 'Lấy ảnh'));
    await flush();
    expect(JSON.parse(String(m.calls[0]!.init!.body))).toEqual({ pageUrl: 'https://shop.example.com/p' });
    const uses = document.querySelectorAll<HTMLSelectElement>('[data-testid="story-found-use"]');
    expect(uses).toHaveLength(1);
    selectValue(uses[0]!, 'made');
    expect(storyPartSteps(last(onChange)).made!.photoUrl).toBe('https://shop.example.com/a.png');
  });

  it('lấy ảnh lỗi: hiện role=alert', async () => {
    mount({ value: fivePartStory(), routes: { '/story-assets/extract': { status: 400, body: { message: 'Không tải được trang.' } } } });
    typeInto(label('Link trang sản phẩm hoặc ảnh'), 'https://shop.example.com/p');
    click(byText(document.body, 'button', 'Lấy ảnh'));
    await flush();
    expect(q('[role="alert"]')!.textContent).toContain('Không tải được');
  });
});
