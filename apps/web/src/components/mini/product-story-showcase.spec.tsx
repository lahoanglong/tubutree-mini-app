// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProductDetail } from '@tubutree/app-core/api/catalog';
import { fivePartStory } from '@tubutree/app-core/commerce/story-fixture';
import { click } from '@/test-utils/dom';
import { captureUnhandledRejections } from '@/test-utils/unhandled';
import { mount } from './harness';
import { ProductStoryShowcase, type ProductStoryShowcaseProps } from './product-story-showcase';

const PRODUCT = {
  id: 'p1', slug: 'xa-phong', brand: 'Tubu', name: 'Xà phòng', shortDesc: null, description: 'Mô tả', images: ['https://cdn.test/a.jpg'], thumbnail: null,
  basePrice: 1, salePrice: null, certifications: [], ingredients: null, variations: [{ id: 'v1', sku: 'a', name: 'Bưởi', attributes: {}, retailPrice: 1, salePrice: null, stock: 5 }],
} as unknown as ProductDetail;
const CONFIG = fivePartStory();
const show = (over: Partial<ProductStoryShowcaseProps> = {}) => mount(<ProductStoryShowcase product={PRODUCT} config={CONFIG} {...over} />);

const q = (c: ParentNode, id: string) => c.querySelector(`[data-testid="${id}"]`);
const qa = (c: ParentNode, id: string) => Array.from(c.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`));
afterEach(() => {
  document.body.style.overflow = '';
});

describe('ProductStoryShowcase (web): khung 5 phần', () => {
  it('đủ 5 phần: đúng thứ tự, mỗi phần một tiêu đề, một câu, một ảnh; có tiêu đề khối', () => {
    const { container } = show();
    expect(container.querySelector('h2')!.textContent).toBe('Câu chuyện sản phẩm');
    const cards = qa(container, 'story-step-card');
    expect(cards.map((c) => c.querySelector('h3')!.textContent)).toEqual(['Món là gì', 'Làm từ gì', 'Dùng thế nào', 'Cỡ và hạn dùng', 'Ai nên mua']);
    expect(cards.map((c) => c.querySelector('p')!.textContent)).toEqual(['what', 'made', 'use', 'size', 'who'].map((p) => `Câu của phần ${p}.`));
    expect(cards.map((c) => c.querySelector('img')!.getAttribute('src'))).toEqual(['what', 'made', 'use', 'size', 'who'].map((p) => `https://cdn.test/${p}.jpg`));
    expect(q(container, 'story-add-to-cart')).toBeNull();
  });

  it.each([1, 2, 5])('thiếu %i phần, hoặc không có cấu hình: không vẽ gì, kể cả khung toàn màn', (drop) => {
    expect(show({ config: fivePartStory({ drop }) }).container.innerHTML).toBe('');
    expect(show({ config: fivePartStory({ drop }), fullscreen: true }).container.innerHTML).toBe('');
    expect(show({ config: null }).container.innerHTML).toBe('');
    expect(document.body.style.overflow).toBe('');
  });

  it('ảnh của món (đường dẫn tương đối) mở qua API, không qua địa chỉ của web; ảnh lỗi thì hiện ô thay thế', () => {
    const own = fivePartStory();
    const scene = own.scenes[0]!;
    if (scene.kind === 'ingredient_assembly') scene.steps[0] = { ...scene.steps[0]!, photoUrl: '/public-image/product/p1/0?v=0123456789abcdef', crop: { xPct: 10, yPct: 15, wPct: 50 } };
    const { container } = show({ config: own });
    const photo = () => qa(container, 'story-step-card')[0]!.querySelector('img');
    expect(photo()!.getAttribute('src')).toMatch(/^https?:\/\//);
    expect(decodeURIComponent(photo()!.getAttribute('src')!)).toContain('/public-image/product/p1/0');
    expect(photo()!.style.width).toBe('200%');
    // Lượt lỗi đầu lùi về ảnh gốc của API, lượt sau mới bỏ ảnh.
    act(() => void photo()!.dispatchEvent(new Event('error')));
    expect(photo()!.getAttribute('src')).toMatch(/^https?:\/\/.*\/public-image\/product\/p1\/0\?v=0123456789abcdef$/);
    act(() => void photo()!.dispatchEvent(new Event('error')));
    expect(photo()?.getAttribute('src') ?? '').not.toContain('/public-image/');
  });

  it('chữ lạ trong cấu hình chỉ là chữ, không thành HTML', () => {
    const bad = fivePartStory();
    const scene = bad.scenes[0]!;
    if (scene.kind === 'ingredient_assembly') scene.steps[0]!.body = '<img src=x onerror=alert(1)>';
    const { container } = show({ config: bad });
    expect(container.querySelector('p')!.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('bố cục theo bề rộng khối: hàng ngang ảnh trái chữ phải, từ 56rem năm cột; khung ảnh 4:3 cùng số đo với Mini', () => {
    const web = readFileSync(resolve(__dirname, 'mini.css'), 'utf8');
    const mini = readFileSync(resolve(__dirname, '../../../../miniapp/src/css/story.css'), 'utf8');
    expect(web).toMatch(/@container tubu-story \(min-width: 56rem\) \{\s*\.tubu-story-parts \{ grid-template-columns: repeat\(5,/);
    const rule = (css: string, sel: string) =>
      new Set((new RegExp(`(?:^|\\n)${sel.replace(/[.\-]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '').split(';').map((d) => d.trim()).filter(Boolean));
    for (const sel of ['.tubu-story-parts', '.tubu-story-part', '.tubu-story-photo', '.tubu-story-part-body']) {
      expect(rule(web, sel).size, sel).toBeGreaterThan(0);
      expect([...rule(web, sel)].sort(), sel).toEqual([...rule(mini, sel)].sort());
    }
  });
});

describe('khung toàn màn', () => {
  it('Esc và nút đóng gọi onClose, role=dialog, khoá cuộn, trả focus', () => {
    const onClose = vi.fn();
    const onAdd = vi.fn();
    const onBuy = vi.fn();
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const { container, unmount } = show({ fullscreen: true, onClose, onAddToCart: onAdd, onBuyNow: onBuy });
    const root = q(container, 'product-story')!;
    expect(root.getAttribute('role')).toBe('dialog');
    expect(root.getAttribute('aria-modal')).toBe('true');
    expect(qa(root, 'story-step-card')).toHaveLength(5);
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

  it('buyDisabled: hai nút khoá, nút Mua ngay đổi thành Hết hàng và không gọi xử lý', () => {
    const onAdd = vi.fn();
    const onBuy = vi.fn();
    const { container } = show({ fullscreen: true, buyDisabled: true, onAddToCart: onAdd, onBuyNow: onBuy });
    const add = q(container, 'story-add-to-cart') as HTMLButtonElement;
    const buy = q(container, 'story-buy-now') as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(buy.disabled).toBe(true);
    expect(buy.textContent).toBe('Hết hàng');
    click(add);
    click(buy);
    expect(onAdd).not.toHaveBeenCalled();
    expect(onBuy).not.toHaveBeenCalled();
  });

  it('không có reel: Thêm vào giỏ và Mua ngay, không có nút kế, không giá trên nút', () => {
    const { container } = show({ fullscreen: true, position: '1/3', addPrice: '1đ', onNext: () => {} });
    expect(q(container, 'story-buy-now')).not.toBeNull();
    expect(q(container, 'story-add-to-cart')!.textContent).toBe('Thêm vào giỏ');
    expect(q(container, 'story-next')).toBeNull();
    expect(container.querySelector('.tubu-story-bar')!.getAttribute('data-reel')).toBeNull();
  });
});

describe('W42A: Reel của Trang chủ (reel, addPrice, onNext, position)', () => {
  it('thanh đáy chỉ có "Câu chuyện kế" và "Thêm vào giỏ · giá": không có Mua ngay', () => {
    const { container } = show({ fullscreen: true, reel: true, addPrice: '289.000đ', onNext: () => {} });
    const bar = container.querySelector('.tubu-story-bar')!;
    expect(bar.getAttribute('data-reel')).toBe('true');
    expect(q(container, 'story-buy-now')).toBeNull();
    expect(q(container, 'story-add-to-cart')!.textContent).toBe('Thêm vào giỏ · 289.000đ');
    expect(q(container, 'story-next')!.textContent).toBe('Câu chuyện kế');
    expect(q(container, 'story-next')!.getAttribute('aria-label')).toBe('Câu chuyện kế, xem sản phẩm kế tiếp');
    expect(Array.from(bar.children).map((b) => (b as HTMLElement).dataset.testid)).toEqual(['story-next', 'story-add-to-cart']);
  });

  it('không có addPrice thì nút chỉ ghi "Thêm vào giỏ"; không có onNext thì không có nút kế (món cuối dải)', () => {
    const { container } = show({ fullscreen: true, reel: true });
    expect(q(container, 'story-add-to-cart')!.textContent).toBe('Thêm vào giỏ');
    expect(q(container, 'story-next')).toBeNull();
  });

  it('chạm "Câu chuyện kế" gọi onNext, chạm nút thêm giỏ gọi onAddToCart đúng một lần', () => {
    const onNext = vi.fn();
    const onAdd = vi.fn();
    const { container } = show({ fullscreen: true, reel: true, addPrice: '1đ', onNext, onAddToCart: onAdd });
    click(q(container, 'story-next'));
    expect(onNext).toHaveBeenCalledTimes(1);
    click(q(container, 'story-add-to-cart'));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it('hết hàng: nút thêm giỏ khoá và ghi "Hết hàng" thay giá; nút kế vẫn bấm được', () => {
    const onAdd = vi.fn();
    const onNext = vi.fn();
    const { container } = show({ fullscreen: true, reel: true, buyDisabled: true, addPrice: '1đ', onNext, onAddToCart: onAdd });
    const add = q(container, 'story-add-to-cart') as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(add.textContent).toBe('Hết hàng');
    click(add);
    expect(onAdd).not.toHaveBeenCalled();
    click(q(container, 'story-next'));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('position hiện cạnh tiêu đề đầu khung; thiếu thì không có phần tử vị trí', () => {
    const withPos = show({ fullscreen: true, reel: true, position: '2/8' });
    expect(q(withPos.container, 'story-position')!.textContent).toBe('2/8');
    expect(q(withPos.container, 'story-position')!.parentElement!.querySelector('h2')!.textContent).toBe('Câu chuyện sản phẩm');
    expect(q(show({ fullscreen: true, reel: true }).container, 'story-position')).toBeNull();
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
  const tap = async (el: Element | null, times = 1) => {
    await act(async () => {
      for (let i = 0; i < times; i += 1) (el as HTMLElement).click();
    });
  };

  it('Reel: chạm đúp "Thêm vào giỏ · giá" chỉ gọi xử lý một lần; nút báo bận mà không mất focus; xong thì chạm lại được', async () => {
    const d = deferred();
    const onAdd = vi.fn().mockReturnValueOnce(d.promise).mockResolvedValue(undefined);
    const { container } = show({ fullscreen: true, reel: true, addPrice: '1đ', onAddToCart: onAdd });
    const add = q(container, 'story-add-to-cart') as HTMLButtonElement;
    add.focus();
    await tap(add, 2);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(add.getAttribute('aria-busy')).toBe('true');
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.disabled).toBe(false);
    expect(document.activeElement).toBe(add);
    await act(async () => d.resolve());
    expect(add.hasAttribute('aria-busy')).toBe(false);
    await tap(add);
    expect(onAdd).toHaveBeenCalledTimes(2);
  });

  it('hai nút khoá riêng: "Thêm vào giỏ" đang chạy không nuốt cú chạm "Mua ngay", mỗi nút một lần', async () => {
    const add = deferred();
    const buy = deferred();
    const onAdd = vi.fn().mockReturnValue(add.promise);
    const onBuy = vi.fn().mockReturnValue(buy.promise);
    const { container } = show({ fullscreen: true, onAddToCart: onAdd, onBuyNow: onBuy });
    await tap(q(container, 'story-add-to-cart'), 2);
    await tap(q(container, 'story-buy-now'), 2);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onBuy).toHaveBeenCalledTimes(1);
    await act(async () => {
      add.resolve();
      buy.resolve();
    });
  });

  it('xử lý lỗi (Promise bị từ chối): khoá nhả, chạm lại gọi tiếp, lỗi vẫn lên unhandledrejection (không bị nuốt)', async () => {
    const d = deferred();
    const onAdd = vi.fn().mockReturnValueOnce(d.promise).mockResolvedValue(undefined);
    const { container } = show({ fullscreen: true, reel: true, onAddToCart: onAdd });
    const add = q(container, 'story-add-to-cart') as HTMLButtonElement;
    const reported = await captureUnhandledRejections(async () => {
      await tap(add);
      await act(async () => {
        d.reject(new Error('offline'));
        await d.promise.catch(() => undefined);
      });
    });
    expect(reported.map((e) => (e as Error).message)).toEqual(['offline']);
    expect(add.hasAttribute('aria-busy')).toBe(false);
    await tap(add);
    expect(onAdd).toHaveBeenCalledTimes(2);
  });

  it('xử lý trả void thì không khoá: bấm dồn vẫn gọi từng lần', () => {
    const onAdd = vi.fn();
    const { container } = show({ fullscreen: true, onAddToCart: onAdd });
    const add = q(container, 'story-add-to-cart') as HTMLButtonElement;
    click(add);
    click(add);
    expect(onAdd).toHaveBeenCalledTimes(2);
    expect(add.hasAttribute('aria-busy')).toBe(false);
  });
});
