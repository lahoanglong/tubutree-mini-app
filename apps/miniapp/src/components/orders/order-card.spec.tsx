import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import type { OrderView } from '../../services/shop-api';
import { describeNested, findNestedInteractive } from '../ui/nested-interactive';
import { OrderCard } from './order-card';

const ORDER = {
  id: 'o1', code: 'TUBU-777', status: 'DELIVERED', total: 149000, createdAt: '2026-09-20T08:00:00.000Z',
  items: [
    { id: 'i1', variationId: 'v1', productName: 'Nước rửa chén', productSlug: 'nrc', variationName: 'Chanh', unitPrice: 65000, quantity: 2, total: 130000, backorderedQty: 0, thumbnail: 'https://img.test/a.jpg' },
    { id: 'i2', variationId: 'v2', productName: 'Xà phòng', productSlug: null, variationName: '', unitPrice: 19000, quantity: 1, total: 19000, backorderedQty: 0 },
  ],
} as unknown as OrderView;

const openButton = () => screen.getByRole('button', { name: 'Đơn TUBU-777' });
const shell = () => screen.getByTestId('order-card');

describe('OrderCard', () => {
  it('ảnh SP đầu, từng món kèm phân loại và số lượng, "3 món", tổng tiền, trạng thái', () => {
    render(<OrderCard order={ORDER} onOpen={() => {}} onReorder={() => {}} />);
    const card = shell();
    expect(card.querySelector('img')).toHaveAttribute('src', 'https://img.test/a.jpg');
    expect(screen.getAllByTestId('order-card-item').map((l) => l.textContent)).toEqual(['Nước rửa chén · Chanh ×2', 'Xà phòng ×1']);
    expect(screen.queryByTestId('order-card-more')).toBeNull();
    expect(card).toHaveTextContent(/3 món/);
    expect(card).toHaveTextContent('149.000đ');
    expect(card).toHaveTextContent('Giao thành công');
  });

  it('đơn trên 2 món: kê 2 món đầu rồi "+n món"; tên dài bị cắt, dung tích và số lượng thì không', () => {
    const line = (n: number, productName: string) => ({ id: `i${n}`, variationId: `v${n}`, productName, variationName: '', unitPrice: 1, quantity: n, total: n });
    const items = [line(1, 'Bọt rửa bình sữa cho bé Pineboo 500ml'), line(2, 'Khăn'), line(3, 'Xơ mướp'), line(4, 'Túi')];
    render(<OrderCard order={{ ...ORDER, items } as unknown as OrderView} onOpen={() => {}} />);
    const lines = screen.getAllByTestId('order-card-item');
    expect(lines.map((l) => l.textContent)).toEqual(['Bọt rửa bình sữa cho bé Pineboo 500ml ×1', 'Khăn ×2']);
    expect(screen.getByTestId('order-card-more')).toHaveTextContent('+2 món');
    const [name, note] = Array.from(lines[0]!.children) as HTMLElement[];
    expect(name!.style.textOverflow).toBe('ellipsis');
    expect(note!.textContent).toBe('500ml ×1');
    expect(note!.style.flexShrink).toBe('0');
  });

  it('phân loại dài hiện đủ ở dòng riêng dưới tên, không cắt', () => {
    const items = [{ id: 'i1', variationId: 'v1', productName: 'Dầu Xả Visante', variationName: 'SUÔN MƯỢT BỒNG BỀNH - 100ml', unitPrice: 1, quantity: 1, total: 1 }];
    render(<OrderCard order={{ ...ORDER, items } as unknown as OrderView} onOpen={() => {}} />);
    const detail = screen.getByTestId('order-card-detail');
    expect(detail).toHaveTextContent('SUÔN MƯỢT BỒNG BỀNH - 100ml');
    expect(detail.style.whiteSpace).not.toBe('nowrap');
  });

  it('ngày tạo đơn hiện dd/MM/yyyy có đệm số 0 (qua formatDate, không phụ thuộc ICU của webview)', () => {
    render(<OrderCard order={ORDER} onOpen={() => {}} onReorder={() => {}} />);
    expect(shell()).toHaveTextContent('3 món · 20/09/2026');
  });

  it('nút mở đơn có tên "Đơn <mã>" và mô tả là tóm tắt (món, ngày, tổng) để trình đọc màn hình đọc được', () => {
    render(<OrderCard order={ORDER} onOpen={() => {}} onReorder={() => {}} />);
    expect(openButton()).toHaveAccessibleDescription(/Nước rửa chén · Chanh ×2.*Xà phòng ×1.*3 món.*149\.000đ/);
  });

  it('thẻ co nhẹ khi nhấn (`.tubu-press-card` 0,985, không phải 0,97 của nút); số món, ngày và tổng vẽ bằng số đều', () => {
    render(<OrderCard order={ORDER} onOpen={() => {}} onReorder={() => {}} />);
    expect(shell().className).toBe('tubu-press-card');
    const meta = Array.from(shell().querySelectorAll<HTMLElement>('div')).find((d) => d.textContent?.startsWith('3 món'))!;
    expect(meta.style.fontVariantNumeric).toBe('tabular-nums');
  });

  it('"Mua lại" gọi onReorder, KHÔNG mở chi tiết', () => {
    const onOpen = vi.fn();
    const onReorder = vi.fn();
    render(<OrderCard order={ORDER} onOpen={onOpen} onReorder={onReorder} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mua lại' }));
    expect(onReorder).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(openButton());
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('đơn đang giao → không có "Mua lại"; không ảnh → icon thay thế', () => {
    render(<OrderCard order={{ ...ORDER, status: 'SHIPPING', items: [{ ...ORDER.items[1]! }] } as OrderView} onOpen={() => {}} onReorder={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Mua lại' })).toBeNull();
    expect(shell().querySelector('img')).toBeNull();
  });

  it('không truyền onReorder → không có "Mua lại" dù đơn đã giao', () => {
    render(<OrderCard order={ORDER} onOpen={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Mua lại' })).toBeNull();
  });

  it('bàn phím: Tab tới nút mở đơn rồi Enter/Space mở chi tiết; Tab tiếp tới "Mua lại", Enter ở đó không mở chi tiết', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onReorder = vi.fn();
    render(<OrderCard order={ORDER} onOpen={onOpen} onReorder={onReorder} />);
    await user.tab();
    expect(openButton()).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledTimes(1);
    await user.keyboard(' ');
    expect(onOpen).toHaveBeenCalledTimes(2);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Mua lại' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onReorder).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  describe('đơn chờ thanh toán (D7 #2)', () => {
    // Hạn trong fixture phải còn ở tương lai so với "bây giờ" của test, nếu không nút bị ẩn vì đã quá hạn.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-09-21T08:00:00.000Z'));
    });
    afterEach(() => vi.useRealTimers());

    const PENDING = {
      ...ORDER, status: 'PENDING_PAYMENT', paymentMethod: 'COD', paymentStatus: 'UNPAID', paymentDeadline: '2026-09-21T10:30:00.000Z',
    } as unknown as OrderView;

    it('chuyển khoản chờ tiền: Mini App không có màn trả nên không có nút trả tiền', () => {
      render(<OrderCard order={{ ...PENDING, paymentMethod: 'BANK_TRANSFER' } as OrderView} onOpen={() => {}} onPay={() => {}} />);
      expect(screen.queryByRole('button', { name: 'Thanh toán ngay' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Xác nhận' })).toBeNull();
      expect(screen.queryByTestId('order-card-actions')).toBeNull();
    });

    it('COD chờ xác nhận trong Zalo: nút "Xác nhận" + hạn; bấm gọi onPay, KHÔNG mở chi tiết', () => {
      const onOpen = vi.fn();
      const onPay = vi.fn();
      render(<OrderCard order={PENDING} onOpen={onOpen} onReorder={() => {}} onPay={onPay} />);
      expect(shell()).toHaveTextContent(/Xác nhận trước \d{2}:\d{2} 21\/09\/2026/);
      fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
      expect(onPay).toHaveBeenCalledTimes(1);
      expect(onOpen).not.toHaveBeenCalled();
    });

    it('không có "Mua lại" ở đơn chờ thanh toán (chưa phải đơn đã xong)', () => {
      render(<OrderCard order={PENDING} onOpen={() => {}} onReorder={() => {}} onPay={() => {}} />);
      expect(screen.queryByRole('button', { name: 'Mua lại' })).toBeNull();
    });

    it('không truyền onPay, Ví hoặc manualHandling → không có nút xác nhận', () => {
      const { rerender } = render(<OrderCard order={PENDING} onOpen={() => {}} />);
      expect(screen.queryByRole('button', { name: 'Xác nhận' })).toBeNull();
      rerender(<OrderCard order={{ ...PENDING, paymentMethod: 'WALLET' } as OrderView} onOpen={() => {}} onPay={() => {}} />);
      expect(screen.queryByRole('button', { name: 'Xác nhận' })).toBeNull();
      rerender(<OrderCard order={{ ...PENDING, manualHandling: true } as OrderView} onOpen={() => {}} onPay={() => {}} />);
      expect(screen.queryByRole('button', { name: 'Xác nhận' })).toBeNull();
      expect(shell()).not.toHaveTextContent(/Xác nhận trước|Hạn /);
    });

    it('quá hạn xác nhận: không còn nút "Xác nhận" và không in hạn đã qua', () => {
      render(<OrderCard order={{ ...PENDING, paymentDeadline: '2026-09-21T07:59:00.000Z' } as OrderView} onOpen={() => {}} onPay={() => {}} />);
      expect(screen.queryByRole('button', { name: 'Xác nhận' })).toBeNull();
      expect(shell()).not.toHaveTextContent(/Xác nhận trước|Hạn /);
    });

    it('thiếu hạn thì chỉ có nút, không có chữ hạn', () => {
      render(<OrderCard order={{ ...PENDING, paymentDeadline: null } as OrderView} onOpen={() => {}} onPay={() => {}} />);
      expect(screen.getByRole('button', { name: 'Xác nhận' })).toBeInTheDocument();
      expect(shell()).not.toHaveTextContent(/Xác nhận trước|Hạn /);
    });

    it('nút xác nhận nổi trên lớp phủ của nút mở đơn và không lồng phần tử tương tác', () => {
      const { container } = render(<OrderCard order={PENDING} onOpen={() => {}} onPay={() => {}} />);
      let el: HTMLElement | null = screen.getByRole('button', { name: 'Xác nhận' });
      let lifted = false;
      while (el && el !== shell()) {
        if (el.style.zIndex === '1') lifted = true;
        el = el.parentElement;
      }
      expect(lifted).toBe(true);
      expect(findNestedInteractive(container).map(describeNested)).toEqual([]);
    });
  });

  describe('không lồng phần tử tương tác (axe nested-interactive)', () => {
    it('thẻ có "Mua lại": không phần tử bấm được nào chứa phần tử focus được khác', () => {
      const { container } = render(<OrderCard order={ORDER} onOpen={() => {}} onReorder={() => {}} />);
      expect(screen.getByRole('button', { name: 'Mua lại' })).toBeInTheDocument();
      expect(findNestedInteractive(container).map(describeNested)).toEqual([]);
    });

    it('vỏ thẻ không phải phần tử tương tác (không role, không tabindex): nút mở đơn là nút thật và "Mua lại" là anh em của nó', () => {
      render(<OrderCard order={ORDER} onOpen={() => {}} onReorder={() => {}} />);
      expect(shell()).not.toHaveAttribute('role');
      expect(shell()).not.toHaveAttribute('tabindex');
      expect(openButton().tagName).toBe('BUTTON');
      expect(openButton()).not.toContainElement(screen.getByRole('button', { name: 'Mua lại' }));
    });

    it('nút mở đơn không có định vị riêng (để ::after phủ đúng cả thẻ) còn vỏ thẻ là relative + isolation; "Mua lại" nổi trên lớp phủ bằng z-index', () => {
      render(<OrderCard order={ORDER} onOpen={() => {}} onReorder={() => {}} />);
      expect(openButton().className).toContain('tubu-tile-link');
      expect(openButton().style.position).toBe('');
      expect(shell().style.position).toBe('relative');
      expect(shell().style.isolation).toBe('isolate');
      let el: HTMLElement | null = screen.getByRole('button', { name: 'Mua lại' });
      let lifted = false;
      while (el && el !== shell()) {
        if (el.style.zIndex === '1') lifted = true;
        el = el.parentElement;
      }
      expect(lifted).toBe(true);
    });

    it('nút mở đơn cao ít nhất 44px (vùng chạm), không làm thẻ cao thêm', () => {
      render(<OrderCard order={ORDER} onOpen={() => {}} onReorder={() => {}} />);
      expect(parseInt(openButton().style.minHeight, 10)).toBeGreaterThanOrEqual(44);
    });

    it('tokens.css có lớp phủ .tubu-tile-link::after kín thẻ (dùng chung với thẻ sản phẩm)', () => {
      const css = readFileSync(resolve(__dirname, '../../css/tokens.css'), 'utf8');
      const after = /\.tubu-tile-link::after\s*\{([^}]*)\}/.exec(css);
      expect(after).not.toBeNull();
      for (const decl of ['position: absolute', 'top: 0', 'right: 0', 'bottom: 0', 'left: 0']) expect(after![1]).toContain(decl);
    });
  });

  describe('tubu-w21-02: nút "Đánh giá (n SP)" ở đơn đã nhận', () => {
    const withPending = (n?: number, status = 'DELIVERED') => ({ ...ORDER, status, pendingReviewCount: n }) as OrderView & { pendingReviewCount?: number };

    it('còn sản phẩm chờ đánh giá: nút nhẹ cùng hàng với "Mua lại", tên đọc rõ số sản phẩm và mã đơn; bấm gọi onReview, KHÔNG mở chi tiết qua lớp phủ', () => {
      const onOpen = vi.fn();
      const onReview = vi.fn();
      render(<OrderCard order={withPending(2)} onOpen={onOpen} onReorder={() => {}} onReview={onReview} />);
      const btn = screen.getByRole('button', { name: 'Đánh giá (2 SP) của đơn TUBU-777' });
      expect(btn).toHaveTextContent('Đánh giá (2 SP)');
      const actions = screen.getAllByTestId('order-card-actions');
      expect(actions).toHaveLength(1);
      expect(actions[0]).toContainElement(btn);
      expect(actions[0]).toContainElement(screen.getByRole('button', { name: 'Mua lại' }));
      fireEvent.click(btn);
      expect(onReview).toHaveBeenCalledTimes(1);
      expect(onOpen).not.toHaveBeenCalled();
      expect(screen.getByTestId('order-card-review').style.zIndex).toBe('1');
      expect(findNestedInteractive(shell()).map(describeNested)).toEqual([]);
    });

    it.each([
      ['API cũ chưa trả số', withPending(undefined)],
      ['đã đánh giá hết', withPending(0)],
      ['đơn đang giao', withPending(1, 'SHIPPING')],
    ])('%s: không có nút đánh giá', (_n, order) => {
      render(<OrderCard order={order} onOpen={() => {}} onReorder={() => {}} onReview={() => {}} />);
      expect(screen.queryByTestId('order-card-review')).toBeNull();
    });

    it('không truyền onReview: không có nút dù còn sản phẩm chờ đánh giá', () => {
      render(<OrderCard order={withPending(3)} onOpen={() => {}} onReorder={() => {}} />);
      expect(screen.queryByTestId('order-card-review')).toBeNull();
    });
  });
});
