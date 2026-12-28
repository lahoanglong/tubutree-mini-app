// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { click, flush, render } from '@/test-utils/dom';
import { FLOWER_OCCASIONS } from '@tubutree/app-core/flower-zone';
import { ApiError } from '@/lib/client-api';
import { FlowerConcierge } from './flower-concierge';
import { FlowerOrderFields } from './flower-order-fields';

const post = vi.fn();
vi.mock('@/lib/core-http', () => ({ coreHttp: { post: (...a: unknown[]) => post(...a) } }));
vi.mock('@/components/catalog/wishlist-heart', () => ({ WishlistHeart: () => null }));

const byText = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!;
const flower = { id: 'p1', name: 'Bó hồng đỏ', slug: 'bo-hong-do', thumbnail: null, price: 480_000, variationId: 'v1' };

beforeEach(() => {
  post.mockReset();
  window.sessionStorage.clear();
});
afterEach(() => vi.useRealTimers());

const ALL = FLOWER_OCCASIONS.map((o) => o.key);

describe('FlowerConcierge', () => {
  it('chỉ mời dịp còn mẫu đang bán; dịp đầu trong danh sách được chọn sẵn', async () => {
    post.mockResolvedValue({ products: [flower], overBudget: false });
    const { container } = render(<FlowerConcierge occasions={['khai-truong', 'noel']} />);
    const chips = [...container.querySelectorAll('[role="group"]')][0]!.querySelectorAll('button');
    expect([...chips].map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['Khai trương', 'true'], ['Noel', 'false']]);
    await act(async () => { click(byText(container, 'Gợi ý hoa')); });
    await flush();
    expect(post).toHaveBeenCalledWith('/ai-advisor/flower-pick', expect.objectContaining({ occasion: 'khai-truong' }));
  });

  it('không dịp nào còn mẫu: không vẽ hộp', () => {
    expect(render(<FlowerConcierge occasions={[]} />).container.innerHTML).toBe('');
  });

  it('gửi dịp + ngân sách đã chọn và hiện mẫu với giá, link tới trang sản phẩm', async () => {
    post.mockResolvedValue({ products: [flower], overBudget: false });
    const { container } = render(<FlowerConcierge occasions={ALL} />);
    await act(async () => { click(byText(container, 'Khai trương')); click(byText(container, '800.000')); });
    await act(async () => { click(byText(container, 'Gợi ý hoa')); });
    await flush();
    expect(post).toHaveBeenCalledWith('/ai-advisor/flower-pick', { occasion: 'khai-truong', budget: 800_000 });
    const picks = container.querySelector('[data-testid="flower-concierge-picks"]')!;
    expect(picks.textContent).toContain('Bó hồng đỏ');
    expect(picks.querySelector('a')?.getAttribute('href')).toBe('/san-pham/bo-hong-do');
  });

  it('mẫu vượt ngân sách thì nói rõ; không có mẫu thì mời nâng ngân sách', async () => {
    post.mockResolvedValueOnce({ products: [flower], overBudget: true });
    const { container } = render(<FlowerConcierge occasions={ALL} />);
    await act(async () => { click(byText(container, 'Gợi ý hoa')); });
    await flush();
    expect(container.textContent).toContain('cao hơn ngân sách tối đa 20%');
    post.mockResolvedValueOnce({ products: [], overBudget: false });
    await act(async () => { click(byText(container, 'Gợi ý hoa')); });
    await flush();
    expect(container.textContent).toContain('nâng ngân sách');
  });

  it('chưa đăng nhập (401) → mời đăng nhập, quay lại /hoa-tuoi', async () => {
    post.mockRejectedValue(new ApiError('x', 401));
    const { container } = render(<FlowerConcierge occasions={ALL} />);
    await act(async () => { click(byText(container, 'Gợi ý hoa')); });
    await flush();
    expect(container.querySelector('[role="alert"] a')?.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fhoa-tuoi');
  });

  it('gập sẵn: chỉ dòng tiêu đề; lời mời đăng nhập của "Viết lời chúc" nằm ngay dưới nút đó, không ở cuối khối', async () => {
    post.mockRejectedValue(new ApiError('x', 401));
    const { container } = render(<FlowerConcierge occasions={ALL} />);
    const fold = container.querySelector('details[data-testid="flower-concierge"]') as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(fold.querySelector('summary')?.textContent).toBe('Trợ lý chọn hoa');
    const cardBtn = byText(container, 'Viết lời chúc');
    await act(async () => { click(cardBtn); });
    await flush();
    expect(cardBtn.nextElementSibling?.getAttribute('role')).toBe('alert');
    expect(cardBtn.nextElementSibling?.querySelector('a')?.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fhoa-tuoi');
  });

  it('lỗi khác → câu báo chung, không lộ chi tiết', async () => {
    post.mockRejectedValue(new Error('boom'));
    const { container } = render(<FlowerConcierge occasions={ALL} />);
    await act(async () => { click(byText(container, 'Gợi ý hoa')); });
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Trợ lý đang bận, bạn thử lại sau ít phút nhé.');
  });

  it('viết thiệp: gửi giọng + tên, "Dùng lời chúc này" điền vào ô lời chúc của form đặt hoa', async () => {
    post.mockResolvedValue({ cards: ['Chúc Mai sinh nhật vui.', 'Mai tuổi mới thật hạnh phúc.', 'Sinh nhật vui vẻ Mai!'], source: 'ai' });
    const { container } = render(
      <>
        <FlowerConcierge occasions={ALL} />
        <FlowerOrderFields />
      </>,
    );
    const to = container.querySelector('input[maxlength="60"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(to, 'Mai');
      to.dispatchEvent(new Event('input', { bubbles: true }));
      click(byText(container, 'Vui tươi'));
    });
    await act(async () => { click(byText(container, 'Viết lời chúc')); });
    await flush();
    expect(post).toHaveBeenCalledWith('/ai-advisor/flower-card', { occasion: 'sinh-nhat', tone: 'vui', recipient: 'Mai' });
    expect(container.querySelector('[data-testid="flower-concierge-card"]')?.textContent).toContain('Chúc Mai sinh nhật vui.');
    expect(container.querySelectorAll('[data-testid="flower-concierge-card"] blockquote')).toHaveLength(3);
    const useBtns = [...container.querySelectorAll('[data-testid="flower-concierge-card"] button')];
    await act(async () => { (useBtns[1] as HTMLButtonElement).click(); });
    expect((container.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Mai tuổi mới thật hạnh phúc.');
  });

  it('thiệp là câu mẫu (AI tắt) → báo bạn sửa lại', async () => {
    post.mockResolvedValue({ cards: ['Chúc mừng sinh nhật!', 'Sinh nhật vui vẻ!', 'Tuổi mới nhiều niềm vui!'], source: 'template' });
    const { container } = render(<FlowerConcierge occasions={ALL} />);
    await act(async () => { click(byText(container, 'Viết lời chúc')); });
    await flush();
    expect(container.textContent).toContain('câu chúc mẫu');
  });
});
