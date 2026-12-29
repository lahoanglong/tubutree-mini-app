import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { VoucherView } from '@tubutree/app-core/commerce/voucher';
import { VoucherTicket } from './voucher-ticket';

const view = (patch: Partial<VoucherView> = {}): VoucherView => ({
  id: 'FUWA3E',
  code: 'FUWA3E',
  title: 'Giảm 15%, tối đa 45k',
  kind: 'discount',
  condition: 'Đơn từ 250k',
  expiry: 'Còn 2 ngày',
  name: null,
  quota: null,
  state: 'collectable',
  ...patch,
});
const q = (id: string) => screen.queryByTestId(id);

describe('VoucherTicket line: cả dòng là một nút chép mã', () => {
  it('một nút duy nhất có đủ mức giảm, mã, điều kiện, hạn, số lượt và chữ của nút; bấm gọi onClick một lần', () => {
    const onClick = vi.fn();
    render(<VoucherTicket voucher={view({ state: 'saved', name: 'cho 3 đơn', quota: 'Còn 3 lượt' })} variant="line" primary={{ label: 'Sao chép mã', onClick }} />);
    const button = screen.getByRole('button', { name: /Sao chép mã/ });
    for (const part of ['Giảm 15%, tối đa 45k', 'FUWA3E', 'Đơn từ 250k', 'Còn 2 ngày', 'Còn 3 lượt', 'cho 3 đơn']) expect(button).toHaveTextContent(part);
    expect(q('voucher-code')).toHaveTextContent(/^FUWA3E$/);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('chỉ tên admin được cắt: mức giảm, mã, điều kiện, hạn và số lượt không nằm trong khối cắt chữ', () => {
    render(<VoucherTicket voucher={view({ state: 'saved', name: 'cho 3 đơn', quota: 'Còn 3 lượt' })} variant="line" primary={{ label: 'Sao chép mã', onClick: vi.fn() }} />);
    const cut = Array.from(screen.getByRole('button').querySelectorAll<HTMLElement>('span')).filter((e) => e.style.overflow === 'hidden').map((e) => e.textContent);
    expect(cut).toEqual(['cho 3 đơn']);
  });

  it('đang bận thì khoá bằng aria-disabled; hết lượt thì không còn nút, chữ trạng thái vẫn đọc được', () => {
    const onClick = vi.fn();
    const { unmount } = render(<VoucherTicket voucher={view({ state: 'saved' })} variant="line" primary={{ label: 'Sao chép mã', onClick, busy: true }} />);
    expect(screen.getByRole('button')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
    unmount();
    render(<VoucherTicket voucher={view({ state: 'soldout' })} variant="line" primary={{ label: 'Sao chép mã', onClick }} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(q('voucher-stamp')).toBeInTheDocument();
  });
});

describe('VoucherTicket', () => {
  it.each(['collectable', 'saved'] as const)('trạng thái %s: đúng một nút chính, bấm gọi onClick một lần', (state) => {
    const onClick = vi.fn();
    render(<VoucherTicket voucher={view({ state })} variant="ticket" primary={{ label: 'Dùng ngay', onClick }} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['used', 'Đã dùng'],
    ['expired', 'Đã hết hạn'],
    ['soldout', 'Đã hết lượt'],
  ] as const)('trạng thái %s: không có nút dù truyền primary, có dấu chữ "%s"', (state, stamp) => {
    render(<VoucherTicket voucher={view({ state })} variant="ticket" primary={{ label: 'Dùng ngay', onClick: vi.fn() }} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(stamp)).toBeVisible();
    expect(screen.getByRole('group')).toHaveAccessibleName(`Giảm 15%, tối đa 45k, ${stamp}`);
  });

  it('ineligible: nút aria-disabled mô tả bằng reason, bấm không gọi onClick', () => {
    const onClick = vi.fn();
    render(<VoucherTicket voucher={view({ state: 'ineligible' })} variant="ticket" reason="Mua thêm 50k để dùng" primary={{ label: 'Dùng ngay', onClick }} />);
    const btn = screen.getByRole('button', { name: 'Dùng ngay' });
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).toHaveAccessibleDescription('Mua thêm 50k để dùng');
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('ineligible không có reason: mô tả bằng điều kiện của mã', () => {
    render(<VoucherTicket voucher={view({ state: 'ineligible' })} variant="ticket" primary={{ label: 'Dùng ngay', onClick: vi.fn() }} />);
    expect(screen.getByRole('button')).toHaveAccessibleDescription(/Đơn từ 250k/);
  });

  it.each(['ticket', 'row'] as const)('ineligible không có reason (%s): điều kiện chỉ hiện một lần, không dòng lý do lặp', (variant) => {
    render(<VoucherTicket voucher={view({ state: 'ineligible' })} variant={variant} primary={{ label: 'Dùng ngay', onClick: vi.fn() }} />);
    expect(q('voucher-reason')).toBeNull();
    expect(document.body.textContent!.split('Đơn từ 250k')).toHaveLength(2);
  });

  it('ineligible có reason: dòng lý do hiện, nút mô tả bằng đúng lý do (không kèm điều kiện)', () => {
    render(<VoucherTicket voucher={view({ state: 'ineligible' })} variant="ticket" reason="Mua thêm 50k để dùng" primary={{ label: 'Dùng ngay', onClick: vi.fn() }} />);
    expect(q('voucher-reason')).toHaveTextContent('Mua thêm 50k để dùng');
    expect(screen.getByRole('button')).toHaveAccessibleDescription('Mua thêm 50k để dùng');
  });

  it('busy: aria-disabled + aria-busy, bấm hai lần không gọi', () => {
    const onClick = vi.fn();
    render(<VoucherTicket voucher={view()} variant="ticket" primary={{ label: 'Lưu mã', onClick, busy: true }} />);
    const btn = screen.getByRole('button', { name: 'Lưu mã' });
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('không đơn tối thiểu và không hạn: không dòng trống, dòng meta không có dấu "·" thừa', () => {
    render(<VoucherTicket voucher={view({ condition: '', expiry: '' })} variant="ticket" />);
    expect(q('voucher-expiry')).toBeNull();
    expect(q('voucher-meta')).toBeNull();
    expect(q('voucher-foot')!.textContent).toBe('FUWA3E');
  });

  it('ticket: meta chỉ còn điều kiện; hạn dùng, số lượt và mã cùng một hàng đáy theo thứ tự đó', () => {
    render(<VoucherTicket voucher={view({ quota: 'Còn 3 lượt' })} variant="ticket" />);
    expect(q('voucher-meta')!.textContent).toBe('Đơn từ 250k');
    const foot = q('voucher-foot')!;
    expect(foot.style.display).toBe('flex');
    expect(foot.style.flexWrap).toBe('wrap');
    expect(Array.from(foot.querySelectorAll('[data-testid]')).map((n) => n.getAttribute('data-testid'))).toEqual(['voucher-expiry', 'voucher-quota', 'voucher-code']);
    expect(q('voucher-expiry')!.textContent).toBe('Còn 2 ngày');
    expect(q('voucher-code')!.textContent).toBe('FUWA3E');
  });

  it('ticket và row: mã là một khối không ngắt giữa chừng, điều kiện không nowrap/ellipsis (hẹp thì xuống dòng, không cắt điều kiện hay mã)', () => {
    const { rerender } = render(<VoucherTicket voucher={view({ condition: 'Đơn từ 500k', code: 'CHUADU' })} variant="ticket" primary={{ label: 'Dùng ngay', onClick: vi.fn() }} />);
    const code = q('voucher-code')!;
    expect(code.textContent).toBe('CHUADU');
    expect(code.style.display).toBe('inline-block');
    expect(q('voucher-foot')!.contains(code)).toBe(true);
    const meta = q('voucher-meta')!;
    expect(meta.textContent).toBe('Đơn từ 500k');
    expect(meta.style.whiteSpace).toBe('');
    expect(meta.style.textOverflow).toBe('');
    rerender(<VoucherTicket voucher={view({ condition: 'Đơn từ 500k', code: 'CHUADU' })} variant="row" primary={{ label: 'Dùng ngay', onClick: vi.fn() }} />);
    expect(q('voucher-meta')!.textContent).toBe('Đơn từ 500k · CHUADU');
    expect(q('voucher-code')!.style.display).toBe('inline-block');
  });

  it.each(['ticket', 'row'] as const)('%s: mã 40 ký tự dài hơn cả hàng thì xuống dòng trong cột chữ, không khối bọc nào cấm ngắt', (variant) => {
    render(<VoucherTicket voucher={view({ code: 'WELCOME-CMWMWMWMWM0123456789MWMWMWMWMWMW' })} variant={variant} primary={{ label: 'Dùng ngay', onClick: vi.fn() }} />);
    const code = q('voucher-code')!;
    expect(code.style.maxWidth).toBe('100%');
    expect(code.style.overflowWrap).toBe('anywhere');
    for (let el = code; el !== q('voucher-body'); el = el.parentElement!) expect(el.style.whiteSpace).not.toBe('nowrap');
  });

  it('chip: mã (nếu có) ở hàng riêng ngay sau điều kiện, không nằm trong dòng meta; không có mã thì không vẽ hàng mã; ticket và row giữ mã trong meta/hàng đáy', () => {
    const { rerender } = render(<VoucherTicket voucher={view()} variant="chip" />);
    const meta = q('voucher-meta')!;
    expect(meta.textContent).toBe('Đơn từ 250k');
    const code = q('voucher-code')!;
    expect(code.textContent).toBe('FUWA3E');
    expect(meta.contains(code)).toBe(false);
    expect(meta.compareDocumentPosition(code) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(q('voucher-foot')).toBeNull();
    rerender(<VoucherTicket voucher={view({ code: '' })} variant="chip" />);
    expect(q('voucher-code')).toBeNull();
    rerender(<VoucherTicket voucher={view({ condition: '' })} variant="chip" />);
    expect(q('voucher-meta')).toBeNull();
    expect(q('voucher-code')!.textContent).toBe('FUWA3E');
    rerender(<VoucherTicket voucher={view()} variant="row" />);
    expect(q('voucher-meta')!.textContent).toBe('Đơn từ 250k · FUWA3E');
  });

  it('ticket: tên admin đặt ở hàng riêng dưới nhãn, trước điều kiện (tối đa hai dòng), meta chỉ còn điều kiện và mã; row đặt tên sau điều kiện', () => {
    const { rerender } = render(<VoucherTicket voucher={view({ name: 'Chào bạn mới' })} variant="ticket" />);
    expect(q('voucher-name')!.textContent).toBe('Chào bạn mới');
    expect(q('voucher-meta')!.textContent).toBe('Đơn từ 250k');
    rerender(<VoucherTicket voucher={view({ name: 'Chào bạn mới', condition: '' })} variant="ticket" />);
    expect(q('voucher-meta')).toBeNull();
    expect(q('voucher-foot')!.textContent).toBe('Còn 2 ngày ·FUWA3E');
    rerender(<VoucherTicket voucher={view()} variant="ticket" />);
    expect(q('voucher-name')).toBeNull();
    rerender(<VoucherTicket voucher={view({ name: 'Chào bạn mới' })} variant="row" />);
    expect(q('voucher-name')).toBeNull();
    expect(q('voucher-meta')!.textContent).toBe('Đơn từ 250k · Chào bạn mới · FUWA3E');
    rerender(<VoucherTicket voucher={view({ name: 'Chào bạn mới', condition: '' })} variant="row" />);
    expect(q('voucher-meta')!.textContent).toBe('Chào bạn mới · FUWA3E');
  });

  it('row: tên đã cắt ("cho 3 đơn") đứng sau điều kiện, không dẫn đầu dòng meta; ticket giữ tên ở hàng riêng', () => {
    const voucher = view({ title: 'Giảm 20k', condition: 'Đơn từ 100k', code: 'GIAM20', id: 'GIAM20', name: 'cho 3 đơn' });
    const { rerender } = render(<VoucherTicket voucher={voucher} variant="row" />);
    expect(q('voucher-meta')!.textContent).toBe('Đơn từ 100k · cho 3 đơn · GIAM20');
    expect(q('voucher-meta')!.textContent!.startsWith('cho')).toBe(false);
    rerender(<VoucherTicket voucher={{ ...voucher, condition: '' }} variant="row" />);
    expect(q('voucher-meta')!.textContent).toBe('cho 3 đơn · GIAM20');
    rerender(<VoucherTicket voucher={voucher} variant="ticket" />);
    expect(q('voucher-name')!.textContent).toBe('cho 3 đơn');
    expect(q('voucher-meta')!.textContent).toBe('Đơn từ 100k');
  });

  it('ticket: tên admin 40 ký tự ở hàng riêng (clamp 2, ngắt cả từ dài), không đẩy nút chính', () => {
    const NAME = 'Quà tri ân khách hàng thân thiết mùa thu';
    expect(NAME).toHaveLength(40);
    render(<VoucherTicket voucher={view({ name: NAME, quota: 'Còn 3 lượt', code: 'NHANLOCXANH2026' })} variant="ticket" primary={{ label: 'Lưu mã', onClick: vi.fn() }} />);
    const name = q('voucher-name')!;
    expect(name.textContent).toBe(NAME);
    expect(name.style.getPropertyValue('-webkit-line-clamp')).toBe('2');
    expect(name.style.whiteSpace).not.toBe('nowrap');
    expect(name.style.textOverflow).toBe('');
    expect(name.style.overflow).toBe('hidden');
    expect(name.style.minWidth).toBe('0px');
    expect(name.style.overflowWrap).toBe('anywhere');
    const button = screen.getByRole('button', { name: 'Lưu mã' });
    expect(button.style.flex).toBe('0 0 auto');
    expect(button.style.whiteSpace).toBe('nowrap');
    expect(button.closest('[style*="overflow: hidden"]')).toBe(button.closest('[role="group"]'));
  });

  it('ticket: tên admin ở phần tử riêng ngay dưới nhãn, trước hàng điều kiện (không chung hàng, không dấu "·" giữa), điều kiện rồi hàng đáy; mã nằm ở hàng đáy', () => {
    render(<VoucherTicket voucher={view({ name: 'Quà tri ân khách hàng thân thiết' })} variant="ticket" />);
    const meta = q('voucher-meta')!;
    const name = q('voucher-name')!;
    expect(meta.contains(name)).toBe(false);
    expect(name.contains(meta)).toBe(false);
    expect(name.parentElement).toBe(meta.parentElement);
    expect(name.previousElementSibling!.textContent).toBe('Giảm 15%, tối đa 45k');
    expect(name.nextElementSibling).toBe(meta);
    expect(meta.nextElementSibling).toBe(q('voucher-foot'));
    expect(name.style.display).toBe('-webkit-box');
    expect(name.style.color).toBe(meta.style.color);
    expect(name.style.fontSize).toBe(meta.style.fontSize);
    expect(meta.textContent).toBe('Đơn từ 250k');
    expect(name.parentElement!.textContent).not.toContain('·Quà');
    expect(q('voucher-foot')!.contains(q('voucher-code'))).toBe(true);
  });

  it('chip không vẽ tên: dòng meta chỉ còn điều kiện', () => {
    render(<VoucherTicket voucher={view({ name: 'Chào bạn mới' })} variant="chip" />);
    expect(q('voucher-meta')!.textContent).toBe('Đơn từ 250k');
  });

  it('chip: chữ phụ dài được hai dòng (không nowrap) để mã ở cuối câu không bị cắt thành "…"; tiêu đề vẫn một dòng', () => {
    const sub = 'Giảm 15% đơn từ 250.000đ với mã BEPXANH15';
    const { container } = render(<VoucherTicket voucher={view({ condition: sub })} variant="chip" />);
    const meta = q('voucher-meta')!;
    expect(meta.textContent).toBe(sub);
    expect(meta.style.whiteSpace).toBe('');
    expect(meta.style.getPropertyValue('-webkit-line-clamp') || (meta.style as unknown as Record<string, string>).WebkitLineClamp).toBe('2');
    expect(container.querySelector<HTMLElement>('[data-testid="voucher-body"] > span')!.style.whiteSpace).toBe('nowrap');
  });

  it('chip: phụ đề dài hơn 2 dòng bị cắt ở dòng thứ hai nhưng mã ở hàng riêng vẫn nguyên vẹn (không "…", không nằm trong phần bị cắt)', () => {
    const sub = 'Tri ân khách hàng thân thiết của thương hiệu nhân dịp khai trương gian hàng mới, áp dụng cho mọi sản phẩm trong kho và mọi đơn từ 250.000đ trở lên với mã NHANLOCXANH2026';
    const { container } = render(<VoucherTicket voucher={view({ condition: sub, code: 'NHANLOCXANH2026' })} variant="chip" primary={{ label: 'Sao chép', onClick: vi.fn() }} />);
    const meta = q('voucher-meta')!;
    expect(meta.textContent).toBe(sub);
    expect(meta.style.overflow).toBe('hidden');
    expect(meta.style.getPropertyValue('-webkit-line-clamp') || (meta.style as unknown as Record<string, string>).WebkitLineClamp).toBe('2');
    const code = q('voucher-code')!;
    expect(code.textContent).toBe('NHANLOCXANH2026');
    expect(code.style.whiteSpace).toBe('');
    expect(code.style.overflowWrap).toBe('anywhere');
    expect(code.style.textOverflow).toBe('');
    expect(meta.contains(code)).toBe(false);
    // Không tổ tiên nào của mã (tới vỏ chip) cắt nội dung: mã không thể bị che bởi line-clamp hay overflow của dòng phụ đề.
    for (let el: HTMLElement | null = code.parentElement; el && el !== container; el = el.parentElement) {
      expect(el.style.overflow, `tổ tiên ${el.tagName} cắt nội dung`).not.toBe('hidden');
    }
  });

  it('quota "Còn 3 lượt" nằm sau dòng hạn, tông cảnh báo; không quota thì không dòng', () => {
    const { rerender } = render(<VoucherTicket voucher={view({ quota: 'Còn 3 lượt' })} variant="ticket" />);
    const quota = q('voucher-quota')!;
    expect(quota.textContent).toBe('Còn 3 lượt');
    expect(q('voucher-expiry')!.compareDocumentPosition(quota) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(quota.style.color).toBe('var(--color-status-warning-fg)');
    rerender(<VoucherTicket voucher={view()} variant="ticket" />);
    expect(q('voucher-quota')).toBeNull();
  });

  it('quota không vẽ ở chip hay ở mã không còn nhận được', () => {
    const { rerender } = render(<VoucherTicket voucher={view({ quota: 'Còn 3 lượt' })} variant="chip" />);
    expect(q('voucher-quota')).toBeNull();
    rerender(<VoucherTicket voucher={view({ quota: 'Còn 3 lượt', state: 'soldout' })} variant="ticket" />);
    expect(q('voucher-quota')).toBeNull();
  });

  it('expiring: dòng hạn tông cảnh báo; không thì chữ phụ', () => {
    const { rerender } = render(<VoucherTicket voucher={view()} variant="ticket" expiring />);
    expect(q('voucher-expiry')!.style.color).toBe('var(--color-status-warning-fg)');
    rerender(<VoucherTicket voucher={view()} variant="ticket" />);
    expect(q('voucher-expiry')!.style.color).toBe('var(--color-text-tertiary)');
  });

  it('tiêu đề rất dài vẫn còn nút: thân co được (min-width 0), nút không co', () => {
    render(<VoucherTicket voucher={view({ title: 'Giảm 15%, tối đa 45k cho mọi đơn hàng mỹ phẩm thiên nhiên của thương hiệu' })} variant="ticket" primary={{ label: 'Lưu mã', onClick: vi.fn() }} />);
    expect(q('voucher-body')!.style.minWidth).toBe('0px');
    expect(screen.getByRole('button', { name: 'Lưu mã' }).style.flex).toBe('0 0 auto');
  });

  it('onDetail: thân là nút anh em của nút chính (không lồng), bấm thân không gọi primary', () => {
    const onDetail = vi.fn();
    const onClick = vi.fn();
    const { container } = render(<VoucherTicket voucher={view()} variant="ticket" onDetail={onDetail} primary={{ label: 'Lưu mã', onClick }} />);
    expect(container.querySelector('button button')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(q('voucher-body')!.tagName).toBe('BUTTON');
    fireEvent.click(q('voucher-body')!);
    expect(onDetail).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('wholeTap: bấm cuống hay thân phiếu là dùng nút, bấm đúng nút chỉ chạy một lần, bấm chữ mã thì không; vẫn chỉ có một nút', () => {
    const onClick = vi.fn();
    render(<VoucherTicket voucher={view({ state: 'saved' })} variant="ticket" wholeTap primary={{ label: 'Dùng ngay', onClick }} />);
    const btn = screen.getByRole('button');
    expect(btn.children).toHaveLength(0);
    fireEvent.click(q('voucher-stub')!);
    expect(onClick).toHaveBeenCalledTimes(1);
    fireEvent.click(q('voucher-body')!);
    expect(onClick).toHaveBeenCalledTimes(2);
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(3);
    fireEvent.click(q('voucher-code')!);
    expect(onClick).toHaveBeenCalledTimes(3);
  });

  it('wholeTap: đang khoá, mã hết hạn, hoặc phiếu không bật thì bấm ngoài nút không gọi gì', () => {
    const onClick = vi.fn();
    const { rerender } = render(<VoucherTicket voucher={view({ state: 'saved' })} variant="ticket" wholeTap primary={{ label: 'Dùng ngay', onClick, disabled: true }} />);
    fireEvent.click(q('voucher-stub')!);
    rerender(<VoucherTicket voucher={view({ state: 'expired' })} variant="ticket" wholeTap primary={{ label: 'Dùng ngay', onClick }} />);
    fireEvent.click(q('voucher-stub')!);
    rerender(<VoucherTicket voucher={view({ state: 'saved' })} variant="ticket" primary={{ label: 'Dùng ngay', onClick }} />);
    fireEvent.click(q('voucher-stub')!);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('wholeTap: mã dài xuống dòng trong cột chữ, không tràn lên nút', () => {
    render(<VoucherTicket voucher={view({ state: 'saved', code: 'REWARD-FRESHIP-ABCDEFGH' })} variant="ticket" wholeTap primary={{ label: 'Dùng ngay', onClick: vi.fn() }} />);
    for (let el = q('voucher-code')!; el !== q('voucher-foot'); el = el.parentElement!) expect(el.style.whiteSpace).not.toBe('nowrap');
    expect(q('voucher-code')!.style.overflowWrap).toBe('anywhere');
    expect(q('voucher-code')!.style.display, 'chữ inline để kéo chọn được từ dòng đầu').toBe('');
  });

  it('wholeTap: kéo chọn chữ rồi thả, hoặc đang chọn mà bấm ra ngoài thì không Dùng ngay; bấm đúng nút vẫn chạy', () => {
    const onClick = vi.fn();
    render(<VoucherTicket voucher={view({ state: 'saved' })} variant="ticket" wholeTap primary={{ label: 'Dùng ngay', onClick }} />);
    const stub = q('voucher-stub')!;
    const select = () => getSelection()!.selectAllChildren(q('voucher-code')!);
    const clear = () => getSelection()!.removeAllRanges();
    clear();
    fireEvent.pointerDown(stub);
    select();
    fireEvent.click(stub);
    expect(onClick).not.toHaveBeenCalled();
    fireEvent.pointerDown(stub);
    clear();
    fireEvent.click(stub);
    expect(onClick).not.toHaveBeenCalled();
    fireEvent.pointerDown(stub);
    fireEvent.click(stub);
    expect(onClick).toHaveBeenCalledTimes(1);
    select();
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(2);
    clear();
  });

  it('wholeTap: con trỏ đi quá 8px là kéo, không phải bấm; phiếu không co khi nhấn vì chữ xê dịch thì không kéo chọn được', () => {
    const onClick = vi.fn();
    const { container } = render(<VoucherTicket voucher={view({ state: 'saved' })} variant="ticket" wholeTap primary={{ label: 'Dùng ngay', onClick }} />);
    getSelection()!.removeAllRanges();
    const stub = q('voucher-stub')!;
    const at = (type: string, clientX: number) => fireEvent(stub, new MouseEvent(type, { bubbles: true, clientX, clientY: 40 }));
    at('pointerdown', 20);
    at('click', 120);
    expect(onClick).not.toHaveBeenCalled();
    at('pointerdown', 20);
    at('click', 24);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.tubu-press-card')).toBeNull();
  });

  it('cuống ba loại dùng đúng biến màu', () => {
    const { rerender } = render(<VoucherTicket voucher={view({ kind: 'discount' })} variant="ticket" />);
    expect(q('voucher-stub')!.style.background).toBe('var(--color-voucher-stub-bg)');
    rerender(<VoucherTicket voucher={view({ kind: 'freeship' })} variant="ticket" />);
    expect(q('voucher-stub')!.style.background).toBe('var(--color-voucher-ship-bg)');
    rerender(<VoucherTicket voucher={view({ kind: 'shop' })} variant="ticket" />);
    expect(q('voucher-stub')!.style.background).toBe('var(--color-voucher-shop-stub-bg)');
  });

  it('đã dùng: cuống xám (--color-bg-chip)', () => {
    render(<VoucherTicket voucher={view({ state: 'used' })} variant="ticket" />);
    expect(q('voucher-stub')!.style.background).toBe('var(--color-bg-chip)');
  });

  it('ticket cao tối thiểu 88px, có cuống; chip cao tối thiểu 44px không cuống; row cao tối thiểu 56px không cuống', () => {
    const { container, rerender } = render(<VoucherTicket voucher={view()} variant="ticket" />);
    expect((container.firstElementChild as HTMLElement).style.minHeight).toBe('88px');
    expect(q('voucher-stub')).not.toBeNull();
    rerender(<VoucherTicket voucher={view()} variant="chip" />);
    expect((container.firstElementChild as HTMLElement).style.minHeight).toBe('44px');
    expect(q('voucher-stub')).toBeNull();
    rerender(<VoucherTicket voucher={view()} variant="row" />);
    expect((container.firstElementChild as HTMLElement).style.minHeight).toBe('56px');
    expect(q('voucher-stub')).toBeNull();
  });

  it.each(['ticket', 'chip', 'row'] as const)('%s: mọi nút có vùng chạm 44px', (variant) => {
    render(<VoucherTicket voucher={view()} variant={variant} onDetail={() => {}} primary={{ label: 'Lưu', onClick: vi.fn() }} />);
    for (const b of screen.getAllByRole('button')) {
      expect(b.className.includes('tubu-hit-44') || b.style.minHeight === '44px', b.textContent ?? '').toBe(true);
    }
  });

  it('icon cuống aria-hidden', () => {
    render(<VoucherTicket voucher={view({ kind: 'freeship' })} variant="ticket" />);
    expect(q('voucher-stub')!.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
  describe('chọn mã (K3): selected, saving, ariaLabel, reason cho mã còn dùng được', () => {
    it('selected: hiện chữ "Đang dùng" (không chỉ màu)', () => {
      render(<VoucherTicket voucher={view({ state: 'saved' })} variant="row" selected primary={{ label: 'Bỏ chọn', onClick: vi.fn() }} />);
      expect(q('voucher-selected')).toHaveTextContent('Đang dùng');
    });

    it('không selected: không có dòng "Đang dùng"', () => {
      render(<VoucherTicket voucher={view({ state: 'saved' })} variant="row" primary={{ label: 'Dùng', onClick: vi.fn() }} />);
      expect(q('voucher-selected')).toBeNull();
    });

    it('saving: hiện mức giảm cho đơn này, tông thành công', () => {
      render(<VoucherTicket voucher={view({ state: 'saved' })} variant="row" saving="Giảm 30.000đ cho đơn này" primary={{ label: 'Dùng', onClick: vi.fn() }} />);
      expect(q('voucher-saving')).toHaveTextContent('Giảm 30.000đ cho đơn này');
      expect(q('voucher-saving')!.style.color).toBe('var(--color-status-success-fg)');
    });

    it('primary.disabled: nút aria-disabled (không aria-busy), bấm không gọi onClick', () => {
      const onClick = vi.fn();
      render(<VoucherTicket voucher={view({ state: 'saved' })} variant="row" primary={{ label: 'Dùng', onClick, disabled: true }} />);
      const btn = screen.getByRole('button', { name: 'Dùng' });
      expect(btn).toHaveAttribute('aria-disabled', 'true');
      expect(btn).not.toHaveAttribute('aria-busy');
      fireEvent.click(btn);
      expect(onClick).not.toHaveBeenCalled();
    });

    it('primary.ariaLabel thành tên của nút', () => {
      render(<VoucherTicket voucher={view({ state: 'saved' })} variant="row" primary={{ label: 'Dùng', ariaLabel: 'Dùng mã FUWA3E', onClick: vi.fn() }} />);
      expect(screen.getByRole('button', { name: 'Dùng mã FUWA3E' })).toBeInTheDocument();
    });

    it('reason với mã còn dùng được (saved): hiện chữ, nút vẫn bấm được, mô tả bằng lý do', () => {
      const onClick = vi.fn();
      render(<VoucherTicket voucher={view({ state: 'saved' })} variant="row" reason="Mua thêm 130k để dùng" primary={{ label: 'Sao chép', onClick }} />);
      expect(q('voucher-reason')).toHaveTextContent('Mua thêm 130k để dùng');
      const btn = screen.getByRole('button', { name: 'Sao chép' });
      expect(btn).not.toHaveAttribute('aria-disabled');
      expect(btn).toHaveAccessibleDescription('Mua thêm 130k để dùng');
      fireEvent.click(btn);
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it.each(['used', 'expired', 'soldout'] as const)('reason không hiện khi %s (nhãn trạng thái đã nói đủ)', (state) => {
      render(<VoucherTicket voucher={view({ state })} variant="row" reason="Mua thêm 130k để dùng" />);
      expect(q('voucher-reason')).toBeNull();
    });

    it('phiếu chưa đủ điều kiện không làm mờ cả thẻ: không phần tử nào có opacity < 1', () => {
      const { container } = render(<VoucherTicket voucher={view({ state: 'ineligible' })} variant="row" reason="Mua thêm 50k để dùng" primary={{ label: 'Chưa đủ', onClick: vi.fn() }} />);
      const dimmed = [container, ...Array.from(container.querySelectorAll<HTMLElement>('*'))].filter((el) => el.style.opacity !== '' && Number(el.style.opacity) < 1);
      expect(dimmed).toEqual([]);
    });
  });
});
