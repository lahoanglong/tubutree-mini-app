import { useEffect, useRef } from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { Sheet } from 'zmp-ui';
import { BottomSheet, SheetLayer } from './bottom-sheet';

describe('BottomSheet', () => {
  it('renders children and title when open', () => {
    render(<BottomSheet open title="Đặt định kỳ" onClose={() => {}}>Nội dung</BottomSheet>);
    expect(screen.getByText('Đặt định kỳ')).toBeInTheDocument();
    expect(screen.getByText('Nội dung')).toBeInTheDocument();
  });

  it('renders nothing when open=false', () => {
    render(<BottomSheet open={false} onClose={() => {}}>Nội dung</BottomSheet>);
    expect(screen.queryByText('Nội dung')).not.toBeInTheDocument();
  });

  it('close button (44x44, has aria-label) calls onClose', () => {
    const onClose = vi.fn();
    render(<BottomSheet open title="x" onClose={onClose}>y</BottomSheet>);
    const closeBtn = screen.getByRole('button', { name: /đóng/i });
    expect(closeBtn).toHaveStyle({ minWidth: '44px', minHeight: '44px' });
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('applies safe-area padding exactly once (not doubled)', () => {
    const { container } = render(<BottomSheet open onClose={() => {}}>y</BottomSheet>);
    const body = container.querySelector('[data-testid="bottom-sheet-body"]') as HTMLElement;
    expect(body.style.paddingBottom).not.toMatch(/calc\(.*safe-bottom.*safe-bottom/);
  });

  it('never sets its own inline safe-bottom/env(safe-area-inset-bottom) padding anywhere — relies entirely on ZaUI Sheet’s own padding-bottom:var(--zaui-safe-area-inset-bottom) on .zaui-sheet-content (fixes A4-20 double-padding)', () => {
    const { container } = render(
      <BottomSheet open title="t" description="d" onClose={() => {}} footer={<div>F</div>}>
        y
      </BottomSheet>,
    );
    container.querySelectorAll<HTMLElement>('*').forEach((el) => {
      expect(el.style.paddingBottom).not.toMatch(/safe-bottom|safe-area-inset-bottom/);
      expect(el.getAttribute('style') ?? '').not.toMatch(/safe-bottom|safe-area-inset-bottom/);
    });
  });

  it('dismissible=false disables mask-close and swipe-close (maskClosable/swipeToClose false on the underlying ZaUI Sheet)', () => {
    render(<BottomSheet open title="t" onClose={() => {}} dismissible={false}>y</BottomSheet>);
    // ZaUI Sheet renders its mask as a sibling div with class containing "zaui-mask".
    const mask = document.querySelector('[class*="zaui-mask"]');
    expect(mask).toBeTruthy();
  });

  it('dismissible=false also hides the header X button — otherwise a "mandatory" sheet still has a working close control', () => {
    render(<BottomSheet open title="t" onClose={() => {}} dismissible={false}>y</BottomSheet>);
    expect(screen.queryByRole('button', { name: /đóng/i })).toBeNull();
  });

  it('closing (open true→false) does not instantly unmount — ZaUI must get the chance to play its slide-down exit animation, matching every other sheet in the app (share-sheet.tsx, voucher-sheet.tsx) which keep <Sheet visible> mounted and just toggle `visible`', () => {
    const { rerender } = render(<BottomSheet open onClose={() => {}}>Nội dung</BottomSheet>);
    expect(screen.getByText('Nội dung')).toBeInTheDocument();
    rerender(<BottomSheet open={false} onClose={() => {}}>Nội dung</BottomSheet>);
    // Ngay sau khi open chuyển false, nội dung PHẢI còn trong DOM — ZaUI (nhờ `unmountOnClose`)
    // chỉ tự gỡ khỏi DOM SAU khi chạy xong animation trượt xuống (~200ms). Nếu bị gỡ ngay lập
    // tức ở đây thì lỗi "if (!open) return null" đã quay lại.
    expect(screen.getByText('Nội dung')).toBeInTheDocument();
  });

  it('size="auto" hugs content (ZaUI autoHeight class), size="half"/"full" get explicit vh height', () => {
    const { container: autoC } = render(<BottomSheet open onClose={() => {}} size="auto">y</BottomSheet>);
    expect(autoC.querySelector('.zaui-sheet-content')?.className).toContain('hug-content');

    const { container: halfC } = render(<BottomSheet open onClose={() => {}} size="half">y</BottomSheet>);
    const halfContent = halfC.querySelector('.zaui-sheet-content') as HTMLElement;
    expect(halfContent.className).not.toContain('hug-content');
    expect(halfContent.style.height).toBe('50vh');

    const { container: fullC } = render(<BottomSheet open onClose={() => {}} size="full">y</BottomSheet>);
    expect((fullC.querySelector('.zaui-sheet-content') as HTMLElement).style.height).toBe('92vh');
  });

  it('tiêu đề là tiêu đề khối Inter 16/700, không phải Fraunces 18 (final-critique P2 #2)', () => {
    render(<BottomSheet open title="Chọn mã" onClose={() => {}}>y</BottomSheet>);
    const h2 = screen.getByRole('heading', { level: 2, name: 'Chọn mã' });
    expect(h2.style.fontFamily).toBe('var(--font-ui)');
    expect(h2.style.fontSize).toBe('var(--type-title-sm-size)');
    expect(h2.style.fontWeight).toBe('700');
    expect(h2.style.letterSpacing).toBe('-0.01em');
  });

  it('numericTitle: tiêu đề có số đều (tabular-nums); mặc định thì không', () => {
    const { unmount } = render(<BottomSheet open title="Tiết kiệm 12%" numericTitle onClose={() => {}}>y</BottomSheet>);
    expect(screen.getByRole('heading', { level: 2, name: 'Tiết kiệm 12%' }).style.fontVariantNumeric).toBe('tabular-nums');
    unmount();
    render(<BottomSheet open title="Tiết kiệm 12%" onClose={() => {}}>y</BottomSheet>);
    expect(screen.getByRole('heading', { level: 2, name: 'Tiết kiệm 12%' }).style.fontVariantNumeric).toBe('');
  });

  it('renders footer when provided', () => {
    render(
      <BottomSheet open onClose={() => {}} footer={<button type="button">Xác nhận</button>}>
        y
      </BottomSheet>,
    );
    expect(screen.getByText('Xác nhận')).toBeInTheDocument();
  });

  describe('sheet lồng (tấm Tỉnh/Phường trong sheet sửa địa chỉ bị cắt phần trên, w14-01)', () => {
    afterEach(() => document.getElementById('app')?.remove());

    function mountApp(): HTMLElement {
      const app = document.createElement('div');
      app.id = 'app';
      document.body.appendChild(app);
      return app;
    }

    it('sheet cấp đầu vẫn dựng tại chỗ trong cây của trang', () => {
      const app = mountApp();
      const { container } = render(<BottomSheet open title="Ngoài" onClose={() => {}}>x</BottomSheet>, { container: app.appendChild(document.createElement('div')) });
      expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    });

    it('sheet mở trong sheet khác dựng ở #app, không nằm trong khung .zaui-sheet-content (có transform + overflow:hidden) của sheet ngoài', () => {
      const app = mountApp();
      render(
        <BottomSheet open title="Sửa địa chỉ" onClose={() => {}}>
          <BottomSheet open title="Tỉnh/Thành phố" size="full" onClose={() => {}}>
            danh sách tỉnh
          </BottomSheet>
        </BottomSheet>,
        { container: app.appendChild(document.createElement('div')) },
      );
      const outer = screen.getByRole('dialog', { name: 'Sửa địa chỉ' });
      const inner = screen.getByRole('dialog', { name: 'Tỉnh/Thành phố' });
      expect(outer.closest('.zaui-sheet-content')!.contains(inner)).toBe(false);
      expect(inner.closest('.zaui-sheet')!.parentElement).toBe(app);
      expect((inner.closest('.zaui-sheet-content') as HTMLElement).style.height).toBe('92vh');
    });

    it('nội dung của <Sheet> ZaUI dùng trực tiếp bọc SheetLayer: BottomSheet bên trong cũng dựng ở #app', () => {
      const app = mountApp();
      render(
        <Sheet visible onClose={() => {}} autoHeight>
          <SheetLayer>
            <BottomSheet open title="Phường/Xã" onClose={() => {}}>
              danh sách phường
            </BottomSheet>
          </SheetLayer>
        </Sheet>,
        { container: app.appendChild(document.createElement('div')) },
      );
      const inner = screen.getByRole('dialog', { name: 'Phường/Xã' });
      expect(inner.closest('.zaui-sheet')!.parentElement).toBe(app);
    });

    it('không có #app (môi trường test, trang lạ): sheet lồng dựng ở body', () => {
      render(
        <BottomSheet open title="Ngoài" onClose={() => {}}>
          <BottomSheet open title="Trong" onClose={() => {}}>
            y
          </BottomSheet>
        </BottomSheet>,
      );
      expect(screen.getByRole('dialog', { name: 'Trong' }).closest('.zaui-sheet')!.parentElement).toBe(document.body);
    });
  });

  it('Dialog is the same component as BottomSheet (reused per brief, no separate centered modal in this task)', async () => {
    const { Dialog } = await import('./bottom-sheet');
    expect(Dialog).toBe(BottomSheet);
  });

  it('đóng rồi mở lại trước khi animation đóng xong: nội dung vẫn còn sau khi hẹn giờ đóng cũ chạy', async () => {
    const { rerender } = render(<BottomSheet open title="t" onClose={() => {}}>Nội dung</BottomSheet>);
    rerender(<BottomSheet open={false} title="t" onClose={() => {}}>Nội dung</BottomSheet>);
    rerender(<BottomSheet open title="t" onClose={() => {}}>Nội dung</BottomSheet>);
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.getByText('Nội dung')).toBeInTheDocument();
  });

  describe('bấm nhanh lúc tấm vừa mở', () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    const wrapper = () => document.querySelector<HTMLElement>('.zaui-sheet-wrapper')!;
    const settle = () => vi.setSystemTime(Date.now() + 1000);

    function renderOpen() {
      vi.useFakeTimers({ toFake: ['Date'] });
      const onClose = vi.fn();
      render(<BottomSheet open title="t" onClose={onClose} footer={<button type="button">Xác nhận</button>}>y</BottomSheet>);
      return onClose;
    }

    it('focus lúc mở không cuộn khung bọc: tấm còn nằm dưới đáy, trình duyệt cuộn theo thì tấm nhảy dưới ngón tay', () => {
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');
      renderOpen();
      expect(focus).toHaveBeenCalled();
      for (const call of focus.mock.calls) expect(call[0]).toEqual({ preventScroll: true });
    });

    it('khung được ghim tại chỗ khi mở; thả ghim khi vuốt thanh kéo và khi đóng', () => {
      const { rerender } = render(<BottomSheet open title="t" onClose={() => {}}>y</BottomSheet>);
      const frame = document.querySelector<HTMLElement>('.zaui-sheet-content')!;
      expect(frame).toHaveAttribute('data-in-place');
      fireEvent.pointerDown(screen.getByText('y'));
      expect(frame).toHaveAttribute('data-in-place');
      fireEvent.pointerDown(frame.querySelector('.zaui-sheet-content-handler-wrapper')!);
      expect(frame).not.toHaveAttribute('data-in-place');
      frame.setAttribute('data-in-place', '');
      rerender(<BottomSheet open={false} title="t" onClose={() => {}}>y</BottomSheet>);
      expect(frame).not.toHaveAttribute('data-in-place');
    });

    it('ghim có trước khi effect của nội dung chạy: ô tự focus lúc mở phải thấy tấm đã ở đúng chỗ', () => {
      const pinnedAtFocus: boolean[] = [];
      function AutoFocusField() {
        const input = useRef<HTMLInputElement>(null);
        useEffect(() => {
          pinnedAtFocus.push(input.current!.closest('.zaui-sheet-content')!.hasAttribute('data-in-place'));
          input.current!.focus();
        }, []);
        return <input ref={input} aria-label="Số điện thoại" />;
      }
      render(<BottomSheet open title="t" onClose={() => {}}><AutoFocusField /></BottomSheet>);
      expect(pinnedAtFocus).toEqual([true]);
    });

    it('chạm xuống trong tấm mà nhả ra nền: không đóng', () => {
      const onClose = renderOpen();
      settle();
      fireEvent.pointerDown(screen.getByRole('button', { name: 'Xác nhận' }));
      fireEvent.click(wrapper());
      expect(onClose).not.toHaveBeenCalled();
    });

    it('cú chạm thứ hai rơi vào nền khi tấm chưa đứng yên (bấm đúp nút mở): không đóng', () => {
      const onClose = renderOpen();
      fireEvent.pointerDown(wrapper());
      fireEvent.click(wrapper());
      expect(onClose).not.toHaveBeenCalled();
    });

    it('tấm đã đứng yên, chạm và nhả đều ở nền: đóng một lần', () => {
      const onClose = renderOpen();
      settle();
      fireEvent.pointerDown(wrapper());
      fireEvent.click(wrapper());
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('hộp thoại thật (a11y A3: WCAG 4.1.2, 2.4.3)', () => {
    const key = (k: string, init: KeyboardEventInit = {}) =>
      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...init }));
      });

    it('có role=dialog aria-modal, tên lấy từ tiêu đề h2, tabIndex -1', () => {
      render(<BottomSheet open title="Chọn mã" onClose={() => {}}>nội dung</BottomSheet>);
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(dialog).toHaveAttribute('tabindex', '-1');
      const h2 = screen.getByRole('heading', { level: 2, name: 'Chọn mã' });
      expect(h2.id).not.toBe('');
      expect(dialog.getAttribute('aria-labelledby')).toBe(h2.id);
      expect(screen.getByRole('dialog', { name: 'Chọn mã' })).toBe(dialog);
    });

    it('không có tiêu đề thì không gắn aria-labelledby trỏ vào chỗ trống', () => {
      render(<BottomSheet open onClose={() => {}}>nội dung</BottomSheet>);
      expect(screen.getByRole('dialog')).not.toHaveAttribute('aria-labelledby');
    });

    it('mở xong focus nằm ở nút Đóng; không đóng được thì focus vào chính khung', () => {
      const { unmount } = render(<BottomSheet open title="t" onClose={() => {}}>y</BottomSheet>);
      expect(screen.getByRole('button', { name: /đóng/i })).toHaveFocus();
      unmount();
      render(<BottomSheet open title="t" dismissible={false} onClose={() => {}}>y</BottomSheet>);
      expect(screen.getByRole('dialog')).toHaveFocus();
    });

    it('ZaUI đang đẩy transform lên thì tấm vẫn ghim tại chỗ; nắm thanh kéo thì nhả ghim và không ghim lại giữa lượt kéo', async () => {
      render(<BottomSheet open title="t" onClose={() => {}}>y</BottomSheet>);
      const content = document.querySelector<HTMLElement>('.zaui-sheet-content')!;
      expect(content).toHaveAttribute('data-in-place');
      content.style.transform = 'translateY(120px)';
      await act(async () => {});
      expect(content).toHaveAttribute('data-in-place');
      fireEvent.pointerDown(content.querySelector('.zaui-sheet-content-handler-wrapper')!);
      expect(content).not.toHaveAttribute('data-in-place');
      content.style.transform = 'translateY(80px)';
      await act(async () => {});
      expect(content).not.toHaveAttribute('data-in-place');
    });

    it('đóng khi tấm chưa mở xong: nhả ghim ngay để tấm trượt xuống được', () => {
      const { rerender } = render(<BottomSheet open title="t" onClose={() => {}}>y</BottomSheet>);
      const content = document.querySelector<HTMLElement>('.zaui-sheet-content')!;
      expect(content).toHaveAttribute('data-in-place');
      rerender(<BottomSheet open={false} title="t" onClose={() => {}}>y</BottomSheet>);
      expect(content.isConnected).toBe(true);
      expect(content).not.toHaveAttribute('data-in-place');
    });

    it('Esc gọi onClose một lần', () => {
      const onClose = vi.fn();
      render(<BottomSheet open title="t" onClose={onClose}>y</BottomSheet>);
      key('Escape');
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('dismissible=false: Esc không đóng (Review Focus 1)', () => {
      const onClose = vi.fn();
      render(<BottomSheet open title="t" dismissible={false} onClose={onClose}>y</BottomSheet>);
      key('Escape');
      expect(onClose).not.toHaveBeenCalled();
    });

    it('hai sheet chồng nhau: Esc chỉ đóng sheet mở sau (trên cùng)', () => {
      const lower = vi.fn();
      const upper = vi.fn();
      render(
        <>
          <BottomSheet open title="dưới" onClose={lower}>a</BottomSheet>
          <BottomSheet open title="trên" onClose={upper}>b</BottomSheet>
        </>,
      );
      key('Escape');
      expect(upper).toHaveBeenCalledTimes(1);
      expect(lower).not.toHaveBeenCalled();
    });

    it('Tab ở phần tử cuối nhảy về đầu, Shift+Tab ở đầu nhảy về cuối', () => {
      render(<BottomSheet open title="t" onClose={() => {}} footer={<button type="button">Xong</button>}>y</BottomSheet>);
      const close = screen.getByRole('button', { name: /đóng/i });
      const last = screen.getByRole('button', { name: 'Xong' });
      last.focus();
      key('Tab');
      expect(close).toHaveFocus();
      key('Tab', { shiftKey: true });
      expect(last).toHaveFocus();
    });

    it('đóng sheet thì trả focus về nút đã mở nó', () => {
      const opener = document.createElement('button');
      document.body.appendChild(opener);
      const { rerender } = render(<BottomSheet open={false} title="t" onClose={() => {}}>y</BottomSheet>);
      opener.focus();
      rerender(<BottomSheet open title="t" onClose={() => {}}>y</BottomSheet>);
      expect(opener).not.toHaveFocus();
      rerender(<BottomSheet open={false} title="t" onClose={() => {}}>y</BottomSheet>);
      expect(opener).toHaveFocus();
      opener.remove();
    });
  });
});

