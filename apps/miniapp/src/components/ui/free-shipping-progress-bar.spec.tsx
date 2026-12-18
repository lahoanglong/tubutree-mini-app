import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FreeShippingProgressBar } from './free-shipping-progress-bar';

describe('FreeShippingProgressBar (Mini)', () => {
  it('chưa đạt: dòng "Mua thêm {số còn thiếu} để được Miễn phí giao hàng", thanh progressbar đúng mức và tên truy cập', () => {
    render(<FreeShippingProgressBar base={50_000} threshold={200_000} />);
    const block = screen.getByTestId('freeship-progress');
    expect(block).toHaveAttribute('data-reached', 'false');
    expect(within(block).getByText('Mua thêm 150.000đ để được Miễn phí giao hàng')).toBeInTheDocument();
    const bar = screen.getByRole('progressbar');
    expect(bar).toBe(screen.getByTestId('freeship-bar'));
    expect(bar).toHaveAttribute('aria-valuenow', '25');
    expect(bar).toHaveAttribute('aria-valuemin', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '100');
    expect(bar).toHaveAccessibleName('Đã đạt 25% để được Miễn phí giao hàng');
    expect(screen.getByTestId('freeship-fill')).toHaveStyle({ width: '25%' });
  });

  it('chưa đạt nhưng gần đủ: thanh tối đa 99%, không đầy khi còn thiếu vài đồng', () => {
    render(<FreeShippingProgressBar base={199_999} threshold={200_000} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '99');
    expect(screen.getByText(/Mua thêm 1đ/)).toBeInTheDocument();
  });

  it('tubuOnly: câu nói rõ chỉ tính phần hàng Tubu Tree giao', () => {
    render(<FreeShippingProgressBar base={50_000} threshold={200_000} tubuOnly />);
    expect(screen.getByText('Thêm 150.000đ hàng Tubu để Miễn phí giao hàng')).toBeInTheDocument();
  });

  it('đạt ngưỡng: dòng chúc mừng, không còn thanh, data-reached=true', () => {
    render(<FreeShippingProgressBar base={200_000} threshold={200_000} />);
    expect(screen.getByTestId('freeship-progress')).toHaveAttribute('data-reached', 'true');
    expect(screen.getByText('Đơn hàng đã được Miễn phí giao hàng')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByTestId('freeship-bar')).toBeNull();
    expect(screen.queryByTestId('freeship-fill')).toBeNull();
  });

  it('đạt ngưỡng + tubuOnly: câu chúc mừng riêng của phần Tubu giao', () => {
    render(<FreeShippingProgressBar base={250_000} threshold={200_000} tubuOnly />);
    expect(screen.getByText('Hàng Tubu Tree đã được Miễn phí giao hàng')).toBeInTheDocument();
  });

  it('serverReached thắng số tính ở máy: đạt dù base chưa tới ngưỡng', () => {
    render(<FreeShippingProgressBar base={10_000} threshold={200_000} serverReached />);
    expect(screen.getByTestId('freeship-progress')).toHaveAttribute('data-reached', 'true');
    expect(screen.queryByTestId('freeship-bar')).toBeNull();
  });

  it('ngưỡng 0 (mọi đơn đều được miễn phí): đạt ngay', () => {
    render(<FreeShippingProgressBar base={0} threshold={0} />);
    expect(screen.getByTestId('freeship-progress')).toHaveAttribute('data-reached', 'true');
  });

  it('chữ trạng thái là vùng status để trình đọc màn hình nghe khi chuyển từ chưa đạt sang đạt', () => {
    const { rerender } = render(<FreeShippingProgressBar base={100_000} threshold={200_000} />);
    expect(screen.getByRole('status')).toHaveTextContent('Mua thêm 100.000đ');
    rerender(<FreeShippingProgressBar base={200_000} threshold={200_000} />);
    expect(screen.getByRole('status')).toHaveTextContent('Đơn hàng đã được Miễn phí giao hàng');
  });

  it('không có chữ cấm "Freeship" và không dấu chấm than trong chữ khách đọc', () => {
    const { container, rerender } = render(<FreeShippingProgressBar base={0} threshold={200_000} />);
    expect(container.textContent).not.toMatch(/freeship/i);
    expect(container.textContent).not.toContain('!');
    rerender(<FreeShippingProgressBar base={300_000} threshold={200_000} />);
    expect(container.textContent).not.toMatch(/freeship/i);
    expect(container.textContent).not.toContain('!');
  });

  it('chỉ token trong thuộc tính style: không số đo px, không màu thô (phần đầy chỉ đặt bề rộng %)', () => {
    const { container } = render(<FreeShippingProgressBar base={50_000} threshold={200_000} />);
    expect(container.querySelectorAll('[style*="px"]').length).toBe(0);
    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(screen.getByTestId('freeship-fill').getAttribute('style')).toBe('width: 25%;');
  });
});

describe('FreeShippingProgressBar (Mini): nút "Mua thêm" (W51B)', () => {
  it('chưa đạt + có onShopMore: nút phủ trong suốt nằm trong khối (không chữ riêng), tên truy cập nêu số còn thiếu và bắt đầu bằng chữ khách thấy, bấm gọi onShopMore đúng một lần', () => {
    const onShopMore = vi.fn();
    render(<FreeShippingProgressBar base={50_000} threshold={200_000} onShopMore={onShopMore} />);
    const block = screen.getByTestId('freeship-progress');
    const cta = within(block).getByTestId('freeship-shop-more-cta');
    expect(cta).toBeEmptyDOMElement();
    expect(cta).toHaveClass('tubu-freeship-hit');
    expect(cta).toHaveAccessibleName('Mua thêm: còn thiếu 150.000đ để được Miễn phí giao hàng');
    expect(cta.getAttribute('aria-label')!.startsWith('Mua thêm')).toBe(true);
    expect(screen.getByRole('status')).toHaveTextContent(/^Mua thêm 150\.000đ/);
    expect(within(block).getByRole('button')).toBe(cta);
    fireEvent.click(cta);
    expect(onShopMore).toHaveBeenCalledTimes(1);
  });

  it('nút đứng cạnh dòng chữ và thanh (không bọc): status và progressbar không nằm trong nút, nút là con trực tiếp của khối data-cta=true, có mũi tên ở cuối dòng chữ', () => {
    const { container } = render(<FreeShippingProgressBar base={50_000} threshold={200_000} onShopMore={() => {}} />);
    const block = screen.getByTestId('freeship-progress');
    const cta = screen.getByTestId('freeship-shop-more-cta');
    expect(block).toHaveAttribute('data-cta', 'true');
    expect(cta.parentElement).toBe(block);
    expect(cta.contains(screen.getByRole('status'))).toBe(false);
    expect(cta.contains(screen.getByRole('progressbar'))).toBe(false);
    const head = container.querySelector('.tubu-freeship-head')!;
    expect(within(head as HTMLElement).getByRole('status')).toHaveTextContent('Mua thêm 150.000đ');
    expect(head.querySelector('.tubu-freeship-chevron')).toHaveAttribute('aria-hidden', 'true');
    expect(head.contains(screen.getByTestId('freeship-bar'))).toBe(false);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
  });

  it('không truyền onShopMore: không nút, không mũi tên, không data-cta (dải chỉ để đọc); dòng chữ và thanh vẫn y như khi có nút', () => {
    const { container } = render(<FreeShippingProgressBar base={50_000} threshold={200_000} />);
    expect(screen.queryByTestId('freeship-shop-more-cta')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelector('.tubu-freeship-chevron')).toBeNull();
    expect(screen.getByTestId('freeship-progress')).not.toHaveAttribute('data-cta');
    expect(screen.getByRole('status')).toHaveTextContent('Mua thêm 150.000đ để được Miễn phí giao hàng');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
  });

  it('đạt ngưỡng: không còn nút dù có onShopMore, còn dòng chúc mừng, không còn thanh', () => {
    render(<FreeShippingProgressBar base={200_000} threshold={200_000} onShopMore={() => {}} />);
    expect(screen.queryByTestId('freeship-shop-more-cta')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Đơn hàng đã được Miễn phí giao hàng');
    expect(screen.queryByTestId('freeship-bar')).toBeNull();
  });

  it('đạt nhờ serverReached hoặc ngưỡng 0: cũng không có nút', () => {
    const a = render(<FreeShippingProgressBar base={10_000} threshold={200_000} serverReached onShopMore={() => {}} />);
    expect(screen.queryByTestId('freeship-shop-more-cta')).toBeNull();
    a.unmount();
    render(<FreeShippingProgressBar base={0} threshold={0} onShopMore={() => {}} />);
    expect(screen.queryByTestId('freeship-shop-more-cta')).toBeNull();
  });

  it('chuyển từ chưa đạt sang đạt: nút biến mất, vùng status giữ nguyên một phần tử để trình đọc màn hình nghe được câu chúc mừng', () => {
    const { rerender } = render(<FreeShippingProgressBar base={100_000} threshold={200_000} onShopMore={() => {}} />);
    const status = screen.getByRole('status');
    expect(screen.getByTestId('freeship-shop-more-cta')).toBeInTheDocument();
    rerender(<FreeShippingProgressBar base={200_000} threshold={200_000} onShopMore={() => {}} />);
    expect(screen.getByRole('status')).toBe(status);
    expect(status).toHaveTextContent('Đơn hàng đã được Miễn phí giao hàng');
    expect(screen.queryByTestId('freeship-shop-more-cta')).toBeNull();
  });

  it('thiếu vài đồng vẫn chưa đạt: nút còn, tên truy cập nêu đúng số lẻ; tubuOnly: tên truy cập nói rõ chỉ phần hàng Tubu Tree giao', () => {
    const { rerender } = render(<FreeShippingProgressBar base={199_999} threshold={200_000} onShopMore={() => {}} />);
    expect(screen.getByTestId('freeship-shop-more-cta')).toHaveAccessibleName('Mua thêm: còn thiếu 1đ để được Miễn phí giao hàng');
    rerender(<FreeShippingProgressBar base={50_000} threshold={200_000} tubuOnly onShopMore={() => {}} />);
    const tubuCta = screen.getByTestId('freeship-shop-more-cta');
    expect(screen.getByRole('status')).toHaveTextContent('Thêm 150.000đ hàng Tubu để Miễn phí giao hàng');
    expect(tubuCta).toHaveAccessibleName('Mua thêm: còn thiếu 150.000đ để được Miễn phí giao hàng cho phần hàng Tubu Tree giao');
  });

  it('chữ trong dải và tên truy cập của nút không có chữ cấm "Freeship" và không có dấu chấm than', () => {
    render(<FreeShippingProgressBar base={0} threshold={200_000} tubuOnly onShopMore={() => {}} />);
    const cta = screen.getByTestId('freeship-shop-more-cta');
    const label = `${screen.getByTestId('freeship-progress').textContent} ${cta.getAttribute('aria-label')}`;
    expect(label).not.toMatch(/freeship/i);
    expect(label).not.toContain('!');
  });

  it('nút phủ là <button type="button"> thuần: không style nội tuyến (kích thước và vị trí do freeship.css giữ), không màu thô', () => {
    render(<FreeShippingProgressBar base={50_000} threshold={200_000} onShopMore={() => {}} />);
    const cta = screen.getByTestId('freeship-shop-more-cta');
    expect(cta.tagName).toBe('BUTTON');
    expect(cta).toHaveAttribute('type', 'button');
    expect(cta.getAttribute('style')).toBeNull();
    expect(cta.outerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

describe('css/freeship.css: thanh Miễn phí giao hàng', () => {
  const css = readFileSync(resolve(__dirname, '../../css/freeship.css'), 'utf8');
  function loadSheet() {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
    return style.sheet!;
  }
  afterEach(() => document.head.querySelectorAll('style').forEach((s) => s.remove()));
  const styleRules = () => Array.from(loadSheet().cssRules).filter((r): r is CSSStyleRule => 'selectorText' in r);
  const rule = (sel: string) => styleRules().find((r) => r.selectorText === sel)!;

  it('số đều cho số tiền còn thiếu, rãnh --color-track, dải màu progress-fill-from → action-primary', () => {
    expect(rule('.tubu-freeship').style.getPropertyValue('font-variant-numeric')).toBe('tabular-nums');
    expect(rule('.tubu-freeship-track').style.getPropertyValue('background')).toBe('var(--color-track)');
    const fill = rule('.tubu-freeship-fill').style.getPropertyValue('background');
    expect(fill).toContain('linear-gradient(90deg');
    expect(fill).toContain('var(--color-progress-fill-from)');
    expect(fill).toContain('var(--color-action-primary-bg)');
  });

  it('W51B: có nút (chưa đạt) thì khối là mốc định vị cao tối thiểu 44px, nút trong suốt phủ kín khối (inset 0, không viền, không nền), hàng chữ flex, chữ không tràn', () => {
    const cta = rule(".tubu-freeship[data-cta='true']").style;
    expect(cta.getPropertyValue('position')).toBe('relative');
    expect(cta.getPropertyValue('min-height')).toBe('44px');
    const hit = rule('.tubu-freeship-hit').style;
    expect(hit.getPropertyValue('position')).toBe('absolute');
    expect(hit.getPropertyValue('border')).toMatch(/^0(px)?$/);
    expect(hit.getPropertyValue('background')).toBe('none');
    expect(hit.getPropertyValue('border-radius')).toBe('inherit');
    expect(css).toMatch(/\.tubu-freeship-hit \{[^}]*inset: 0;/);
    expect(rule('.tubu-freeship-head').style.getPropertyValue('display')).toBe('flex');
    expect(rule('.tubu-freeship-head .tubu-freeship-text').style.getPropertyValue('min-width')).toMatch(/^0(px)?$/);
  });

  it('dải gọn kiểu sàn: thanh mảnh 4px, không còn luật nút riêng, hàng chú giải mốc, nhãn mốc hay chiều cao tối thiểu 56px', () => {
    expect(rule('.tubu-freeship-track').style.getPropertyValue('height')).toBe('4px');
    expect(rule('.tubu-freeship').style.getPropertyValue('min-height')).toBe('');
    expect(css).not.toMatch(/tubu-freeship-(cta|legend|milestone)/);
  });

  it('phần đầy đầy dần bằng transition bề rộng (không đổi bố cục xung quanh)', () => {
    expect(rule('.tubu-freeship-fill').style.getPropertyValue('transition')).toContain('width');
  });

  it('đạt xanh ngọc theo token success (nền và chữ)', () => {
    expect(rule(".tubu-freeship[data-reached='true']").style.getPropertyValue('background')).toBe('var(--color-status-success-bg)');
    expect(rule(".tubu-freeship[data-reached='true'] .tubu-freeship-text").style.getPropertyValue('color')).toBe('var(--color-text-success)');
  });

  // W166: dòng chúc mừng là hộp gần trống nếu giữ chiều cao lúc chưa đạt; nay chiều cao tối thiểu chỉ gắn với data-cta (có nút), mà đạt ngưỡng thì không có nút nên không có data-cta.
  it('W166: đạt ngưỡng là dòng gọn: min-height chỉ có ở luật data-cta, không luật nào của trạng thái đạt giữ chiều cao', () => {
    const withMinHeight = styleRules().filter((r) => r.style.getPropertyValue('min-height'));
    expect(withMinHeight.map((r) => r.selectorText)).toEqual([".tubu-freeship[data-cta='true']"]);
    render(<FreeShippingProgressBar base={200_000} threshold={200_000} onShopMore={() => {}} />);
    expect(screen.getByTestId('freeship-progress')).not.toHaveAttribute('data-cta');
  });

  it('W166: dòng chúc mừng cao không quá 40px một dòng: 2 x đệm dọc + một dòng chữ caption tính từ token thật', () => {
    const tokens = readFileSync(resolve(__dirname, '../../../../../packages/design-tokens/src/tokens.css'), 'utf8');
    const px = (name: string) => parseFloat(new RegExp(`${name}:\\s*([\\d.]+)px`).exec(tokens)![1]!);
    const captionLh = parseFloat(/--type-caption-lh:\s*([\d.]+)/.exec(tokens)![1]!);
    // --space-inline-sm = --p-space-3
    expect(/--space-inline-sm:\s*var\(--p-space-3\)/.test(tokens)).toBe(true);
    const height = 2 * px('--p-space-3') + px('--type-caption-size') * captionLh;
    expect(height).toBeLessThanOrEqual(40);
    expect(height).toBeGreaterThan(30);
  });

  it('shimmer chạy trên phần đã đầy và TẮT khi prefers-reduced-motion: reduce', () => {
    expect(rule('.tubu-freeship-fill::after').style.getPropertyValue('animation')).toContain('tubu-freeship-shimmer');
    const media = Array.from(loadSheet().cssRules).filter((r) => r.constructor.name === 'CSSMediaRule' && /prefers-reduced-motion:\s*reduce/.test((r as CSSMediaRule).conditionText ?? (r as CSSMediaRule).media.mediaText));
    expect(media.length).toBeGreaterThan(0);
    const inner = Array.from((media[0] as CSSMediaRule).cssRules) as CSSStyleRule[];
    const off = inner.find((r) => r.selectorText === '.tubu-freeship-fill::after')!;
    expect(off.style.getPropertyValue('animation')).toBe('none');
    expect(off.style.getPropertyValue('display')).toBe('none');
    expect(inner.find((r) => r.selectorText === '.tubu-freeship-fill')!.style.getPropertyValue('transition')).toBe('none');
  });
});

describe('FreeShippingProgressBar (Mini): vùng báo cho trình đọc màn hình (W72A)', () => {
  it('dòng chữ là vùng polite khai rõ (WebView Zalo không phải bản nào cũng hiểu role=status ngầm), có mặt từ đầu, chỉ đổi chữ khi giỏ đổi', () => {
    const { rerender } = render(<FreeShippingProgressBar base={50_000} threshold={200_000} />);
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveAttribute('aria-atomic', 'true');
    rerender(<FreeShippingProgressBar base={250_000} threshold={200_000} />);
    expect(screen.getByRole('status')).toBe(status);
    expect(status).toHaveTextContent('Đơn hàng đã được Miễn phí giao hàng');
  });

  it('có nút "Mua thêm": vùng polite vẫn là chính dòng chữ, không gói cả nút', () => {
    render(<FreeShippingProgressBar base={50_000} threshold={200_000} onShopMore={() => undefined} />);
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(within(status).queryByRole('button')).toBeNull();
  });
});

describe('FreeShippingProgressBar (Mini): thanh tới mốc quà, vạch Miễn phí giao hàng (tubu-w13-01)', () => {
  const two = (base: number, extra: Partial<Parameters<typeof FreeShippingProgressBar>[0]> = {}) =>
    render(<FreeShippingProgressBar base={base} threshold={199_000} giftThreshold={299_000} onShopMore={() => {}} {...extra} />);
  // Các mốc không còn hàng nhãn dưới thanh: số đọc ở tên truy cập của thanh.
  const noLegend = () => {
    expect(screen.queryAllByTestId('freeship-milestone')).toHaveLength(0);
    expect(screen.queryByTestId('freeship-milestones')).toBeNull();
  };

  it('chưa Miễn phí giao hàng: thanh đo tới mốc quà, vạch mốc giao hàng ở 66,5%, hai mốc nằm ở tên truy cập của thanh, nút "Mua thêm" vẫn một', () => {
    two(100_000);
    expect(screen.getByTestId('freeship-progress')).toHaveAttribute('data-gift', 'locked');
    expect(screen.getByRole('status')).toHaveTextContent('Mua thêm 99.000đ để được Miễn phí giao hàng');
    const bar = screen.getByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', '33');
    expect(bar).toHaveAccessibleName('Đã đạt 33% chặng tới Quà dùng thử, mốc Miễn phí giao hàng ở 199.000đ');
    expect(screen.getByTestId('freeship-fill').getAttribute('style')).toBe('width: 33%;');
    expect(screen.getByTestId('freeship-mark').getAttribute('style')).toBe('left: 66.5%;');
    expect(screen.getByTestId('freeship-mark')).toHaveAttribute('aria-hidden', 'true');
    noLegend();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('đã Miễn phí giao hàng, chưa đủ quà: câu chúc mừng (không nói lại số còn thiếu tới quà), thanh còn, khối đánh dấu đã đạt, không nút', () => {
    two(250_000);
    const block = screen.getByTestId('freeship-progress');
    expect(block).toHaveAttribute('data-reached', 'true');
    expect(block).toHaveAttribute('data-gift', 'locked');
    expect(screen.getByRole('status')).toHaveTextContent('Đơn hàng đã được Miễn phí giao hàng');
    expect(block.textContent).not.toContain('49.000đ');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '83');
    expect(screen.getByRole('progressbar')).toHaveAccessibleName('Đã đạt 83% chặng tới Quà dùng thử, mốc Miễn phí giao hàng ở 199.000đ');
    noLegend();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('đủ mốc quà: co về dòng chúc mừng, không thanh, không vạch mốc', () => {
    two(299_000);
    expect(screen.getByTestId('freeship-progress')).toHaveAttribute('data-gift', 'reached');
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByTestId('freeship-mark')).toBeNull();
    noLegend();
  });

  it('giftThreshold null hay không cao hơn mốc giao hàng: một mốc, khối y như trước (không data-gift, không vạch)', () => {
    for (const giftThreshold of [null, 150_000]) {
      const { unmount } = two(100_000, { giftThreshold });
      expect(screen.getByTestId('freeship-progress')).not.toHaveAttribute('data-gift');
      expect(screen.queryByTestId('freeship-mark')).toBeNull();
      noLegend();
      expect(screen.getByRole('progressbar')).toHaveAccessibleName('Đã đạt 50% để được Miễn phí giao hàng');
      unmount();
    }
  });

  it('thuộc tính style chỉ có % (bề rộng phần đầy, vị trí vạch), không px, không màu thô', () => {
    const { container } = two(120_000, { onShopMore: undefined });
    expect(container.querySelectorAll('[style*="px"]').length).toBe(0);
    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

describe('css/freeship.css: thanh tới mốc quà', () => {
  const css = readFileSync(resolve(__dirname, '../../css/freeship.css'), 'utf8');
  it('phần đầy chạy mượt theo bề rộng, tắt khi giảm chuyển động; vạch mốc là khe cùng màu nền thẻ; khối đã đạt mà chưa đủ quà giữ nền thẻ', () => {
    expect(css).toMatch(/\.tubu-freeship-fill \{[^}]*transition: width var\(--dur-slow\)/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.tubu-freeship-fill \{\s*transition: none;/);
    expect(css).toMatch(/\.tubu-freeship-mark \{[^}]*width: 3px;[^}]*background: var\(--color-bg-surface\);/);
    expect(css).toMatch(/\.tubu-freeship\[data-reached='true'\]\[data-gift='locked'\] \{[^}]*background: var\(--color-bg-surface\);/);
  });
});

describe('FreeShippingProgressBar (Mini): một thanh mốc gộp nhắc mã sắp mở khoá (w47-01)', () => {
  const VOUCHER = { code: 'GIAM45', missing: 20_000, pct: 80, text: 'Mua thêm 20.000đ để mở mã GIAM45', barAria: 'Đã đạt 80% đơn tối thiểu của mã GIAM45' };

  it('mã gần hơn mốc Miễn phí giao hàng: thanh nói mã, đo theo mã, một nút "Mua thêm"', () => {
    const onShopMore = vi.fn();
    render(<FreeShippingProgressBar base={50_000} threshold={200_000} onShopMore={onShopMore} voucher={VOUCHER} />);
    const block = screen.getByTestId('freeship-progress');
    expect(block).toHaveAttribute('data-goal', 'voucher');
    expect(within(block).getByTestId('cart-voucher-unlock')).toHaveTextContent(VOUCHER.text);
    expect(screen.queryByText(/để được Miễn phí giao hàng/)).toBeNull();
    const bar = screen.getByRole('progressbar');
    expect(bar).toBe(screen.getByTestId('cart-voucher-unlock-bar'));
    expect(bar).toHaveAttribute('aria-valuenow', '80');
    expect(bar).toHaveAccessibleName(VOUCHER.barAria);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('freeship-shop-more-cta'));
    expect(onShopMore).toHaveBeenCalledTimes(1);
  });

  it('mốc Miễn phí giao hàng gần hơn (hoặc hoà): giữ thanh Miễn phí giao hàng, không nói mã', () => {
    render(<FreeShippingProgressBar base={190_000} threshold={200_000} voucher={{ ...VOUCHER, missing: 10_000 }} />);
    expect(screen.getByTestId('freeship-progress')).toHaveAttribute('data-goal', 'progress');
    expect(screen.getByText('Mua thêm 10.000đ để được Miễn phí giao hàng')).toBeInTheDocument();
    expect(screen.queryByTestId('cart-voucher-unlock')).toBeNull();
  });

  it('đã Miễn phí giao hàng, không mốc quà, còn mã sắp mở khoá: thanh nói mã (mốc còn thiếu duy nhất)', () => {
    render(<FreeShippingProgressBar base={250_000} threshold={200_000} voucher={VOUCHER} />);
    expect(screen.getByTestId('freeship-progress')).toHaveAttribute('data-goal', 'voucher');
    expect(screen.queryByText('Đơn hàng đã được Miễn phí giao hàng')).toBeNull();
  });
});
