import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ProductDetail } from '@tubutree/app-core/api/catalog';
import { fivePartStory } from '@tubutree/app-core/commerce/story-fixture';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductStoryShowcase, type ProductStoryShowcaseProps } from './product-story-showcase';

const PRODUCT = {
  id: 'p1', slug: 'xa-phong-test', brand: 'Tubu', name: 'Xà phòng thử', shortDesc: null, description: '', images: ['https://example.com/a.jpg'], thumbnail: null,
  basePrice: 100000, salePrice: null, certifications: [], ingredients: null, variations: [],
} as unknown as ProductDetail;
const CONFIG = fivePartStory();
const ui = (over: Partial<ProductStoryShowcaseProps> = {}) => <ProductStoryShowcase product={PRODUCT} config={CONFIG} {...over} />;

afterEach(() => {
  document.body.style.overflow = '';
});

describe('ProductStoryShowcase (Mini): khung 5 phần', () => {
  it('đủ 5 phần: đúng thứ tự, mỗi phần một tiêu đề, một câu, một ảnh; trong trang không có nút mua hay hộp thoại', () => {
    render(ui());
    expect(screen.getByRole('heading', { level: 2, name: 'Câu chuyện sản phẩm' })).toBeInTheDocument();
    const cards = screen.getAllByTestId('story-step-card');
    expect(cards.map((c) => c.querySelector('h3')!.textContent)).toEqual(['Món là gì', 'Làm từ gì', 'Dùng thế nào', 'Cỡ và hạn dùng', 'Ai nên mua']);
    expect(cards.map((c) => c.querySelector('p')!.textContent)).toEqual(['what', 'made', 'use', 'size', 'who'].map((p) => `Câu của phần ${p}.`));
    expect(cards.map((c) => c.querySelector('img')!.getAttribute('src'))).toEqual(['what', 'made', 'use', 'size', 'who'].map((p) => `https://cdn.test/${p}.jpg`));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTestId('story-add-to-cart')).toBeNull();
  });

  it.each([1, 2, 5])('thiếu %i phần, hoặc không có cấu hình: không vẽ gì, kể cả khung toàn màn', (drop) => {
    const { container, rerender } = render(ui({ config: fivePartStory({ drop }) }));
    expect(container).toBeEmptyDOMElement();
    rerender(ui({ config: fivePartStory({ drop }), fullscreen: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(ui({ config: null }));
    expect(container).toBeEmptyDOMElement();
  });

  it('ảnh của món (đường dẫn tương đối) mở qua API và cắt đúng vùng; ảnh lỗi thì hiện ô thay thế', () => {
    const own = fivePartStory();
    const scene = own.scenes[0]!;
    if (scene.kind === 'ingredient_assembly') scene.steps[0] = { ...scene.steps[0]!, photoUrl: '/public-image/product/p1/0?v=0123456789abcdef', crop: { xPct: 10, yPct: 15, wPct: 50 } };
    render(ui({ config: own }));
    const photo = () => screen.getAllByTestId('story-step-card')[0]!.querySelector('img');
    expect(photo()!.getAttribute('src')).toMatch(/^https?:\/\//);
    expect(decodeURIComponent(photo()!.getAttribute('src')!)).toContain('/public-image/product/p1/0');
    expect(photo()!.style.width).toBe('200%');
    fireEvent.error(photo()!);
    expect(photo()!.getAttribute('src')).toMatch(/^https?:\/\/.*\/public-image\/product\/p1\/0\?v=0123456789abcdef$/);
    fireEvent.error(photo()!);
    expect(photo()?.getAttribute('src') ?? '').not.toContain('/public-image/');
  });

  it('chữ lạ trong cấu hình chỉ là chữ, không thành HTML', () => {
    const bad = fivePartStory();
    const scene = bad.scenes[0]!;
    if (scene.kind === 'ingredient_assembly') scene.steps[0]!.body = '<img src=x onerror=alert(1)>';
    render(ui({ config: bad }));
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
  });
});

describe('khung toàn màn', () => {
  it('Esc và nút đóng gọi onClose, nút đóng nhận focus, khoá cuộn rồi trả lại', () => {
    const onClose = vi.fn();
    const onAdd = vi.fn();
    const onBuy = vi.fn();
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();
    document.body.style.overflow = 'scroll';
    const { unmount } = render(ui({ fullscreen: true, onClose, onAddToCart: onAdd, onBuyNow: onBuy }));
    expect(screen.getByRole('dialog', { name: 'Câu chuyện sản phẩm' })).toHaveAttribute('aria-modal', 'true');
    expect(screen.getAllByTestId('story-step-card')).toHaveLength(5);
    expect(screen.getByTestId('story-close')).toHaveFocus();
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.click(screen.getByTestId('story-add-to-cart'));
    fireEvent.click(screen.getByTestId('story-buy-now'));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onBuy).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('story-close'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    unmount();
    expect(document.body.style.overflow).toBe('scroll');
    expect(trigger).toHaveFocus();
    trigger.remove();
  });

  it('buyDisabled: hai nút khoá, nút Mua ngay đổi thành Hết hàng và không gọi xử lý', () => {
    const onAdd = vi.fn();
    render(ui({ fullscreen: true, buyDisabled: true, onAddToCart: onAdd, onBuyNow: onAdd }));
    expect(screen.getByTestId('story-add-to-cart')).toBeDisabled();
    expect(screen.getByTestId('story-buy-now')).toBeDisabled();
    expect(screen.getByTestId('story-buy-now')).toHaveTextContent('Hết hàng');
    fireEvent.click(screen.getByTestId('story-add-to-cart'));
    fireEvent.click(screen.getByTestId('story-buy-now'));
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('không có reel: Thêm vào giỏ và Mua ngay, không nút kế, không giá trên nút', () => {
    render(ui({ fullscreen: true, onNext: vi.fn(), addPrice: '1đ', position: '1/3' }));
    expect(screen.getByTestId('story-add-to-cart')).toHaveTextContent(/^Thêm vào giỏ$/);
    expect(screen.getByTestId('story-buy-now')).toBeInTheDocument();
    expect(screen.queryByTestId('story-next')).toBeNull();
    expect(screen.getByTestId('story-add-to-cart').closest('.tubu-story-bar')).not.toHaveAttribute('data-reel');
  });

  it('khung cuộn chừa chỗ cho thanh ghim đáy và vùng an toàn; nút đóng 44px', () => {
    const css = readFileSync(resolve(__dirname, '../../css/story.css'), 'utf8');
    expect(css).toMatch(/\.tubu-story-scroll\s*\{[^}]*padding-bottom:\s*calc\(var\(--story-bar-h\)\s*\+\s*var\(--safe-bottom/);
    expect(css).toMatch(/\.tubu-story-close\s*\{[^}]*width:\s*44px;\s*height:\s*44px/);
  });
});

describe('chế độ Reel', () => {
  it('thanh đáy: "Thêm vào giỏ · giá" và "Câu chuyện kế", không có "Mua ngay"', () => {
    const onAdd = vi.fn();
    const onNext = vi.fn();
    render(ui({ fullscreen: true, reel: true, addPrice: '49.000đ', onNext, onAddToCart: onAdd }));
    const add = screen.getByTestId('story-add-to-cart');
    expect(add).toHaveTextContent('Thêm vào giỏ · 49.000đ');
    expect(screen.queryByTestId('story-buy-now')).toBeNull();
    const next = screen.getByTestId('story-next');
    expect(next).toHaveAccessibleName('Câu chuyện kế, xem sản phẩm kế tiếp');
    fireEvent.click(add);
    fireEvent.click(next);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(add.closest('.tubu-story-bar')).toHaveAttribute('data-reel', 'true');
  });

  it('món cuối dải không có nút kế; không có addPrice thì nút chỉ ghi "Thêm vào giỏ"', () => {
    render(ui({ fullscreen: true, reel: true }));
    expect(screen.queryByTestId('story-next')).toBeNull();
    expect(screen.getByTestId('story-add-to-cart')).toHaveTextContent(/^Thêm vào giỏ$/);
  });

  it('hết hàng: nút thêm khoá, ghi "Hết hàng"; nút kế vẫn dùng được', () => {
    const onNext = vi.fn();
    render(ui({ fullscreen: true, reel: true, buyDisabled: true, addPrice: '49.000đ', onNext }));
    expect(screen.getByTestId('story-add-to-cart')).toBeDisabled();
    expect(screen.getByTestId('story-add-to-cart')).toHaveTextContent('Hết hàng');
    fireEvent.click(screen.getByTestId('story-next'));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('position hiện cạnh tiêu đề đầu khung; không truyền thì không có', () => {
    const { rerender } = render(ui({ fullscreen: true, reel: true, position: '2/8' }));
    expect(screen.getByTestId('story-position')).toHaveTextContent('2/8');
    expect(screen.getByTestId('story-position').closest('.tubu-reel-heading')).toHaveTextContent('Câu chuyện sản phẩm');
    rerender(ui({ fullscreen: true, reel: true }));
    expect(screen.queryByTestId('story-position')).toBeNull();
  });
});

describe('css/story-reel.css: thanh đáy Reel', () => {
  const css = readFileSync(resolve(__dirname, '../../css/story-reel.css'), 'utf8');

  it('nút kế co theo nội dung, nút thêm chiếm phần còn lại và được xuống dòng (đọc đủ số tiền)', () => {
    expect(css).toMatch(/\.tubu-story-bar\[data-reel='true'\] > \.tubu-reel-next-btn\s*\{\s*flex:\s*0 0 auto/);
    expect(css).toMatch(/\.tubu-story-bar\[data-reel='true'\] > \*\s*\{\s*flex:\s*1 1 0;\s*min-width:\s*0/);
    expect(css).toMatch(/\.tubu-reel-add-btn[^{]*\{[^}]*white-space:\s*normal/);
  });

  it('dưới 360px nhãn nút kế ẩn (chỉ còn mũi tên, tên truy cập giữ nguyên)', () => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
    try {
      const media = Array.from(style.sheet!.cssRules).find(
        (r) => r.constructor.name === 'CSSMediaRule' && /max-width:\s*359px/.test((r as CSSMediaRule).conditionText ?? (r as CSSMediaRule).media.mediaText),
      ) as CSSMediaRule | undefined;
      expect(media).toBeDefined();
      const inner = Array.from(media!.cssRules) as CSSStyleRule[];
      expect(inner.find((r) => r.selectorText === '.tubu-reel-next-label')!.style.getPropertyValue('display')).toBe('none');
    } finally {
      style.remove();
    }
  });
});

describe('nút thêm giỏ / mua ngay khoá chạm đúp khi xử lý trả Promise (W70A)', () => {
  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };

  it.each([
    ['khung thường, Thêm vào giỏ', { fullscreen: true }, 'story-add-to-cart'],
    ['khung thường, Mua ngay', { fullscreen: true }, 'story-buy-now'],
    ['Reel, Thêm vào giỏ', { fullscreen: true, reel: true, addPrice: '49.000đ' }, 'story-add-to-cart'],
  ] as const)('%s: chạm đúp chỉ gọi xử lý một lần, xong thì chạm lại được', async (_name, props, id) => {
    const d = deferred();
    const run = vi.fn().mockReturnValueOnce(d.promise).mockResolvedValue(undefined);
    render(ui({ ...props, onAddToCart: run, onBuyNow: run }));
    const btn = screen.getByTestId(id);
    await act(async () => {
      fireEvent.click(btn);
      fireEvent.click(btn);
    });
    expect(run).toHaveBeenCalledTimes(1);
    await act(async () => d.resolve());
    await act(async () => {
      fireEvent.click(btn);
    });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('xử lý trả void thì không khoá: bấm dồn vẫn gọi từng lần', () => {
    const onAdd = vi.fn();
    render(ui({ fullscreen: true, onAddToCart: onAdd }));
    fireEvent.click(screen.getByTestId('story-add-to-cart'));
    fireEvent.click(screen.getByTestId('story-add-to-cart'));
    expect(onAdd).toHaveBeenCalledTimes(2);
  });
});
