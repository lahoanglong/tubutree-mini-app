// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { mount } from './harness';
import { ProductImage } from './product-image';
import { ProductThumb } from './product-thumb';

const LEAF = 'M14 36c-1.5-14 8-26 24-27 1 16-7 27-20 28-2 .2-3.4-.4-4-1z';

describe('ảnh thay thế thống nhất (B-23)', () => {
  it('thiếu ảnh: ô thẻ và ô vuông cùng một hình lá', () => {
    const tile = mount(<div style={{ position: 'relative' }}><ProductImage src={null} brand="Tubu" /></div>).container;
    const thumb = mount(<ProductThumb src={undefined} alt="" size={56} />).container;
    expect(tile.querySelector('path')!.getAttribute('d')).toBe(LEAF);
    expect(thumb.querySelector('path')!.getAttribute('d')).toBe(LEAF);
  });

  it('ảnh tải lỗi: ProductImage rơi về hình lá thay vì icon ảnh vỡ', () => {
    const { container } = mount(<div style={{ position: 'relative' }}><ProductImage src="https://img.test/hong.jpg" brand="Tubu" alt="Tiêu" /></div>);
    const img = container.querySelector('img')!;
    act(() => {
      img.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-testid="product-image-fallback"]')).not.toBeNull();
  });

  describe('B-133: ảnh đã lỗi trước khi hydrate', () => {
    const proto = HTMLImageElement.prototype;
    const setLoadState = (complete: boolean, naturalWidth: number) => {
      Object.defineProperty(proto, 'complete', { configurable: true, get: () => complete });
      Object.defineProperty(proto, 'naturalWidth', { configurable: true, get: () => naturalWidth });
    };
    const originals = {
      complete: Object.getOwnPropertyDescriptor(proto, 'complete'),
      naturalWidth: Object.getOwnPropertyDescriptor(proto, 'naturalWidth'),
    };
    afterEach(() => {
      for (const key of ['complete', 'naturalWidth'] as const) {
        const original = originals[key];
        if (original) Object.defineProperty(proto, key, original);
        else delete (proto as unknown as Record<string, unknown>)[key];
      }
    });

    it('lúc mount ảnh đã xong mà không có điểm ảnh: rơi về hình lá không cần sự kiện lỗi', () => {
      setLoadState(true, 0);
      const { container } = mount(<div style={{ position: 'relative' }}><ProductImage src="https://img.test/hong.jpg" brand="Tubu" /></div>);
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('[data-testid="product-image-fallback"]')).not.toBeNull();
    });

    it('ảnh đã tải xong bình thường, hoặc còn đang tải: giữ ảnh', () => {
      setLoadState(true, 400);
      expect(mount(<div style={{ position: 'relative' }}><ProductImage src="https://img.test/ok.jpg" brand="Tubu" /></div>).container.querySelector('img')).not.toBeNull();
      setLoadState(false, 0);
      expect(mount(<div style={{ position: 'relative' }}><ProductImage src="https://img.test/cho.jpg" brand="Tubu" /></div>).container.querySelector('img')).not.toBeNull();
    });
  });
});

function setPending() {
  const proto = HTMLImageElement.prototype;
  Object.defineProperty(proto, 'complete', { configurable: true, get: () => false });
  Object.defineProperty(proto, 'naturalWidth', { configurable: true, get: () => 0 });
}

describe('ảnh đổi cỡ (R-5)', () => {
  afterEach(() => {
    delete (HTMLImageElement.prototype as unknown as Record<string, unknown>).complete;
    delete (HTMLImageElement.prototype as unknown as Record<string, unknown>).naturalWidth;
  });
  const PANCAKE = 'https://content.pancake.vn/2-26/s800x800/a.jpg';

  it('ảnh Pancake đi qua /img với srcset theo bề rộng w (không dùng 1x/2x) kèm sizes', () => {
    const { container } = mount(<div style={{ position: 'relative' }}><ProductImage src={PANCAKE} brand="Tubu" sizes="170px" /></div>);
    const img = container.querySelector('img')!;
    expect(img.getAttribute('src')).toContain('/img?w=320&u=');
    expect(img.getAttribute('srcset')).toMatch(/w=160&u=[^ ]+ 160w, .*w=320&u=[^ ]+ 320w, .*w=480&u=[^ ]+ 480w, .*w=640&u=[^ ]+ 640w$/);
    expect(img.getAttribute('srcset')).not.toMatch(/\dx\b/);
    expect(img.getAttribute('sizes')).toBe('170px');
  });

  it('ảnh ưu tiên (ứng viên LCP): eager + fetchpriority high và không bị ẩn opacity 0 để mờ dần', () => {
    setPending();
    const { container } = mount(<div style={{ position: 'relative' }}><ProductImage src={PANCAKE} brand="Tubu" priority /></div>);
    const img = container.querySelector('img')!;
    expect(img.getAttribute('loading')).toBe('eager');
    expect(img.getAttribute('fetchpriority')).toBe('high');
    expect(img.style.opacity).toBe('1');
  });

  it('ảnh thường chưa tải xong thì ẩn tới onLoad (giữ hiệu ứng hiện dần), lazy, không fetchpriority', () => {
    setPending();
    const { container } = mount(<div style={{ position: 'relative' }}><ProductImage src={PANCAKE} brand="Tubu" /></div>);
    const img = container.querySelector('img')!;
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.hasAttribute('fetchpriority')).toBe(false);
    expect(img.style.opacity).toBe('0');
  });

  it('bản đổi cỡ lỗi thì thử ảnh gốc một lần, gốc cũng lỗi mới rơi về hình lá', () => {
    const { container } = mount(<div style={{ position: 'relative' }}><ProductImage src={PANCAKE} brand="Tubu" /></div>);
    act(() => {
      container.querySelector('img')!.dispatchEvent(new Event('error'));
    });
    const retry = container.querySelector('img')!;
    expect(retry.getAttribute('src')).toBe(PANCAKE);
    act(() => {
      retry.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-testid="product-image-fallback"]')).not.toBeNull();
  });

  it('ảnh Shopee ở thẻ lưới: srcset qua /img kèm sizes; srcset lỗi thì lùi ảnh gốc không srcset, gốc lỗi mới rơi về lá', () => {
    const shopee = 'https://down-vn.img.susercontent.com/file/vn-11134207-7ras8-mdn0gs9wofxo88';
    const { container } = mount(<div style={{ position: 'relative' }}><ProductImage src={shopee} brand="Tubu" /></div>);
    const first = container.querySelector('img')!;
    expect(first.getAttribute('srcset')).toContain(`/img?w=320&u=${encodeURIComponent(shopee)} 320w`);
    expect(first.getAttribute('sizes')).toBe('170px');
    act(() => {
      first.dispatchEvent(new Event('error'));
    });
    const retry = container.querySelector('img')!;
    expect(retry.getAttribute('src')).toBe(shopee);
    expect(retry.hasAttribute('srcset')).toBe(false);
    act(() => {
      retry.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-testid="product-image-fallback"]')).not.toBeNull();
  });
});

describe('ảnh hiện dần, viền trung tính, ô thay thế không nhuộm màu nhãn (PL-15)', () => {
  const proto = HTMLImageElement.prototype;
  const setComplete = (complete: boolean) => {
    Object.defineProperty(proto, 'complete', { configurable: true, get: () => complete });
    Object.defineProperty(proto, 'naturalWidth', { configurable: true, get: () => (complete ? 400 : 0) });
  };
  const originals = { complete: Object.getOwnPropertyDescriptor(proto, 'complete'), naturalWidth: Object.getOwnPropertyDescriptor(proto, 'naturalWidth') };
  afterEach(() => {
    for (const key of ['complete', 'naturalWidth'] as const) {
      const original = originals[key];
      if (original) Object.defineProperty(proto, key, original);
      else delete (proto as unknown as Record<string, unknown>)[key];
    }
  });

  it('ảnh còn đang tải: trong suốt, tải xong thì hiện dần trong 200ms', () => {
    setComplete(false);
    const { container } = mount(<div style={{ position: 'relative' }}><ProductImage src="https://img.test/a.jpg" brand="Tubu" /></div>);
    const img = container.querySelector('img')!;
    expect(img.style.opacity).toBe('0');
    expect(img.style.transition).toContain('opacity 200ms');
    act(() => {
      img.dispatchEvent(new Event('load'));
    });
    expect(container.querySelector('img')!.style.opacity).toBe('1');
  });

  it('ảnh đã tải xong trước khi gắn sự kiện (bộ nhớ đệm, HTML dựng sẵn): hiện ngay', () => {
    setComplete(true);
    const { container } = mount(<div style={{ position: 'relative' }}><ProductImage src="https://img.test/a.jpg" brand="Tubu" /></div>);
    expect(container.querySelector('img')!.style.opacity).toBe('1');
  });

  it('viền trong 1px trung tính để ảnh nền trắng không hoà vào thân thẻ', () => {
    setComplete(true);
    const { container } = mount(<div style={{ position: 'relative' }}><ProductImage src="https://img.test/a.jpg" brand="Tubu" /></div>);
    const img = container.querySelector('img')!;
    expect(img.style.outline).toBe('1px solid var(--color-media-outline)');
    expect(img.style.outlineOffset).toBe('-1px');
  });

  it('fit="contain": ảnh tách nền hiện trọn vẹn, không viền (viền 1px sẽ vẽ khung chữ nhật quanh vùng trong suốt)', () => {
    setComplete(true);
    const { container } = mount(<div style={{ position: 'relative' }}><ProductImage src="https://img.test/a.webp" brand="Tubu" fit="contain" /></div>);
    const img = container.querySelector('img')!;
    expect(img.style.objectFit).toBe('contain');
    expect(img.style.outline).toBe('');
  });

  it('ô thay thế là thẻ thực vật: chữ cái đầu và tên nhãn viết hoa, hoạ tiết lá một tông xanh, không nền ngả màu nhãn', () => {
    const { container } = mount(<div style={{ position: 'relative' }}><ProductImage src={null} brand="Polang" /></div>);
    const fallback = container.querySelector('[data-testid="product-image-fallback"]') as HTMLElement;
    expect(fallback.getAttribute('aria-hidden')).toBe('true');
    expect(fallback.textContent).toBe('PPOLANG');
    expect(fallback.querySelectorAll('path')).toHaveLength(2);
    expect(fallback.innerHTML).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(fallback.querySelector('div')).toBeNull();
  });

  it('nhãn rỗng thì ghi Tubu Tree; nhãn dài bị cắt có dấu …', () => {
    const empty = mount(<div style={{ position: 'relative' }}><ProductImage src={null} brand="  " /></div>);
    expect(empty.container.querySelector('[data-testid="product-image-fallback"]')!.textContent).toBe('TTUBU TREE');
    const long = mount(<div style={{ position: 'relative' }}><ProductImage src={null} brand="Thương hiệu có tên rất dài" /></div>);
    expect(long.container.querySelector('[data-testid="product-image-fallback"]')!.textContent).toBe('TTHƯƠNG HIỆU C…');
  });

  it('ảnh nhỏ (ô 56px) vẽ bản gọn: chỉ chữ cái đầu, bỏ dòng tên vì chữ sẽ thành vệt', () => {
    const { container } = mount(<div style={{ position: 'relative' }}><ProductImage src={null} brand="Tubu Tree" size={56} width={56} /></div>);
    expect(container.querySelector('[data-testid="product-image-fallback"]')!.textContent).toBe('T');
  });
});
