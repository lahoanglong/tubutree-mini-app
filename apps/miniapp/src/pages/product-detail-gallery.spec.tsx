import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('zmp-ui', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()) }));

import { Gallery, GallerySlide } from './product-detail';

describe('GallerySlide: ảnh lỗi tải rơi về hình lá chung (B-23)', () => {
  it('ảnh tải được thì hiện ảnh', () => {
    render(<GallerySlide src="https://img.test/a.jpg" alt="Tiêu — ảnh 1" eager />);
    expect(screen.getByAltText('Tiêu — ảnh 1')).toHaveAttribute('src', 'https://img.test/a.jpg');
  });

  it('ảnh lỗi thì hiện hình lá thay icon ảnh vỡ', () => {
    const { container } = render(<GallerySlide src="https://img.test/hong.jpg" alt="Tiêu — ảnh 1" eager={false} />);
    fireEvent.error(screen.getByAltText('Tiêu — ảnh 1'));
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByTestId('gallery-fallback').querySelector('path')).not.toBeNull();
  });
});

describe('Gallery: video và ảnh theo phân loại (W181)', () => {
  const IMAGES = ['https://img.test/a.jpg', 'https://img.test/b.jpg', 'https://img.test/c.jpg'];
  const VIDEO = 'https://content.pancake.vn/clip.mp4';
  afterEach(() => vi.restoreAllMocks());

  it('video là ô cuối dải, có chấm riêng', () => {
    const { container } = render(<Gallery images={IMAGES} videos={[VIDEO]} alt="Tiêu" />);
    expect(screen.getAllByTestId('pdp-video')).toHaveLength(1);
    expect(container.querySelectorAll('img')).toHaveLength(3);
    const track = screen.getByRole('region', { name: 'Ảnh sản phẩm' });
    expect(track.lastElementChild).toBe(screen.getByTestId('pdp-video'));
    // 4 chấm (3 ảnh + 1 video).
    expect(container.querySelectorAll('[aria-hidden] > span')).toHaveLength(4);
  });

  it('URL video không phải http(s) bị bỏ', () => {
    render(<Gallery images={IMAGES} videos={['javascript:alert(1)', 'data:video/mp4;base64,AAAA']} alt="Tiêu" />);
    expect(screen.queryByTestId('pdp-video')).toBeNull();
  });

  it('chỉ có video: vẫn dựng ô video', () => {
    render(<Gallery images={[]} videos={[VIDEO]} alt="Tiêu" />);
    expect(screen.getByTestId('pdp-video')).toBeInTheDocument();
  });

  it('khách chọn phân loại có ảnh riêng: cuộn tới đúng ô ảnh đó; chưa chọn (focusSrc rỗng) thì không cuộn', () => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 375 });
    const scrollTo = vi.fn();
    Element.prototype.scrollTo = scrollTo as unknown as typeof Element.prototype.scrollTo;
    const { rerender } = render(<Gallery images={IMAGES} videos={[VIDEO]} alt="Tiêu" focusSrc={null} />);
    expect(scrollTo).not.toHaveBeenCalled();
    rerender(<Gallery images={IMAGES} videos={[VIDEO]} alt="Tiêu" focusSrc={IMAGES[2]} />);
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ left: 2 * 375 }));
    scrollTo.mockClear();
    rerender(<Gallery images={IMAGES} videos={[VIDEO]} alt="Tiêu" focusSrc="https://img.test/ngoai-thu-vien.jpg" />);
    expect(scrollTo).not.toHaveBeenCalled();
    delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  });
});

describe('Gallery: video cẩm nang gắn vào sản phẩm', () => {
  const IMAGES = ['https://img.test/a.jpg', 'https://img.test/b.jpg'];
  const CLIP = { mp4Url: 'https://media.test/clip-1.mp4', posterUrl: 'https://media.test/clip-1.jpg' };

  it('video cẩm nang là ô video sau ảnh, dùng mp4 của mình', () => {
    const { container } = render(<Gallery images={IMAGES} clips={[CLIP]} alt="Tiêu" />);
    expect(screen.getAllByTestId('pdp-video')).toHaveLength(1);
    expect(container.querySelector('video')?.getAttribute('src')).toBe(CLIP.mp4Url);
    const track = screen.getByRole('region', { name: 'Ảnh sản phẩm' });
    expect(track.lastElementChild).toBe(screen.getByTestId('pdp-video'));
  });

  it('video Pancake trùng mp4 với video cẩm nang chỉ hiện một ô', () => {
    render(<Gallery images={IMAGES} videos={[CLIP.mp4Url]} clips={[CLIP]} alt="Tiêu" />);
    expect(screen.getAllByTestId('pdp-video')).toHaveLength(1);
  });

  it('không có video cẩm nang thì như cũ', () => {
    render(<Gallery images={IMAGES} clips={[]} alt="Tiêu" />);
    expect(screen.queryByTestId('pdp-video')).toBeNull();
  });
});

describe('Gallery: vuốt quá mép và alt (thư viện ảnh)', () => {
  const IMAGES = ['https://img.test/a.jpg', 'https://img.test/b.jpg', 'https://img.test/c.jpg'];
  const widthOf = (el: Element) => (el as HTMLElement).style.width;

  function scrollTo(track: HTMLElement, left: number, clientWidth: number) {
    Object.defineProperty(track, 'clientWidth', { configurable: true, value: clientWidth });
    Object.defineProperty(track, 'scrollLeft', { configurable: true, writable: true, value: left });
    fireEvent.scroll(track);
  }

  it('iOS kéo nảy quá mép đầu (scrollLeft âm): chấm đầu vẫn là chấm đang chọn', () => {
    const { container } = render(<Gallery images={IMAGES} alt="Tiêu" />);
    scrollTo(screen.getByRole('region', { name: 'Ảnh sản phẩm' }), -300, 375);
    const dots = container.querySelectorAll('[aria-hidden] > span');
    expect(widthOf(dots[0]!)).toBe('16px');
  });

  it('kéo nảy quá mép cuối: chấm cuối vẫn là chấm đang chọn', () => {
    const { container } = render(<Gallery images={IMAGES} alt="Tiêu" />);
    scrollTo(screen.getByRole('region', { name: 'Ảnh sản phẩm' }), 3 * 375, 375);
    const dots = container.querySelectorAll('[aria-hidden] > span');
    expect(widthOf(dots[2]!)).toBe('16px');
  });

  it('vùng cuộn đang ẩn (clientWidth 0): không đặt chỉ số NaN', () => {
    const { container } = render(<Gallery images={IMAGES} alt="Tiêu" />);
    scrollTo(screen.getByRole('region', { name: 'Ảnh sản phẩm' }), 0, 0);
    const dots = container.querySelectorAll('[aria-hidden] > span');
    expect(widthOf(dots[0]!)).toBe('16px');
  });

  it('một ảnh duy nhất: alt là tên sản phẩm, không có số thứ tự', () => {
    render(<Gallery images={[IMAGES[0]!]} alt="Tiêu" />);
    expect(screen.getByAltText('Tiêu')).toBeInTheDocument();
  });
});
