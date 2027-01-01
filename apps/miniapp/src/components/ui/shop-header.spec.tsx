import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SHOP_COVER_HEIGHT, SHOP_COVER_HEIGHT_COMPACT, ShopHeader } from './shop-header';

const cover = () => screen.getByTestId('shop-cover');

describe('ShopHeader compact: đầu shop thấp để món lên trước', () => {
  const stats = [
    { label: 'Sản phẩm', value: '17', spoken: '17 sản phẩm' },
    { label: 'Đánh giá', value: '4,6', spoken: '4,6 sao' },
    { label: 'Theo dõi', value: '12', spoken: '12 người theo dõi' },
  ];

  it('không có ảnh bìa: không vẽ bìa, chừa 56px cho nút lùi và nút giỏ nổi', () => {
    render(<ShopHeader compact title="Sachi" />);
    expect(screen.queryByTestId('shop-cover')).toBeNull();
    expect(screen.getByTestId('shop-header-compact').style.paddingTop).toBe('calc(56px + var(--space-stack-sm))');
  });

  it('có ảnh bìa: bìa thấp hơn bìa thường, không chừa chỗ trống trên đầu', () => {
    render(<ShopHeader compact title="Sachi" coverUrl="https://x.vn/bia.jpg" />);
    expect(cover()).toHaveStyle({ height: `${SHOP_COVER_HEIGHT_COMPACT}px` });
    expect(cover().style.background).toContain('https://x.vn/bia.jpg');
    expect(SHOP_COVER_HEIGHT_COMPACT).toBeLessThan(SHOP_COVER_HEIGHT);
    expect(screen.getByTestId('shop-header-compact').style.paddingTop).toBe('var(--space-stack-sm)');
  });

  it('số liệu là một dòng chữ cạnh huy hiệu, không lặp số sản phẩm của tab', () => {
    render(<ShopHeader compact title="Sachi" badges={<span>Chính hãng</span>} stats={stats} />);
    expect(screen.getAllByTestId('shop-stat').map((e) => e.textContent)).toEqual(['4,6 sao', '12 người theo dõi']);
    expect(screen.getByTestId('shop-meta').textContent).toBe('Chính hãng4,6 sao · 12 người theo dõi');
  });

  it('lời nhắn giữ ít nhất 60% bề ngang, không đủ chỗ thì nút xuống hàng', () => {
    render(<ShopHeader compact title="Sachi" note="Chăm sóc tóc & da chiết xuất sâm thiên nhiên" action={<button type="button">Theo dõi</button>} />);
    const row = screen.getByTestId('shop-note-row');
    expect(row.style.flexWrap).toBe('wrap');
    expect((row.firstElementChild as HTMLElement).style.flex).toBe('1 1 60%');
  });

  it('actionInNameRow: nút ngang hàng tên, lời nhắn một hàng riêng trọn bề ngang', () => {
    render(<ShopHeader compact actionInNameRow title="Visante" badges={<span>Chính hãng</span>} note="Chăm sóc tóc & da" action={<button type="button">Theo dõi</button>} />);
    const action = screen.getByTestId('shop-name-action');
    expect(action).toHaveTextContent('Theo dõi');
    // Nút đứng cạnh tên trong cùng một hàng co giãn: chỉ xuống hàng khi tên quá dài.
    const row = screen.getByTestId('shop-name-row');
    expect(row.style.flexWrap).toBe('wrap');
    expect(action.parentElement).toBe(row);
    expect((row.firstElementChild as HTMLElement).style.flex).toBe('1 0 auto');
    expect((row.firstElementChild as HTMLElement).style.maxWidth).toBe('100%');
    expect(action.style.marginLeft).toBe('auto');
    expect(screen.getByTestId('shop-note').parentElement!.style.gridColumn).toBe('1 / -1');
    expect(screen.getByTestId('shop-meta').style.gridColumn).toBe('2');
    expect(screen.queryByTestId('shop-note-row')).toBeNull();
  });

  it('không huy hiệu, không số nào: không để lại dòng trống', () => {
    render(<ShopHeader compact title="Sachi" stats={[{ label: 'Sản phẩm', value: '0', spoken: '0 sản phẩm' }]} />);
    expect(screen.queryByTestId('shop-meta')).toBeNull();
  });

  it('khẩu hiệu ngắn hiện đủ, ghi chú dài có "Xem thêm"', () => {
    render(<ShopHeader compact title="Sachi" note="Giặt xả & rửa bình sữa thực vật an toàn cho bé" />);
    expect(screen.getByTestId('shop-note').textContent).toBe('Giặt xả & rửa bình sữa thực vật an toàn cho bé');
    expect(screen.getByTestId('shop-note').style.overflow).toBe('');
    expect(screen.queryByRole('button', { name: 'Xem thêm' })).toBeNull();
    cleanup();
    render(<ShopHeader compact title="Sachi" note={'Mình bán đồ sống xanh chọn lọc. '.repeat(4)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }));
    expect(screen.getByRole('button', { name: 'Thu gọn' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('tên vẫn là h1 cắt 2 dòng, nút hành động và dấu duyệt vẫn có', () => {
    render(<ShopHeader compact verified title="Sachi" action={<button type="button">Theo dõi</button>} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Sachi' }).style.getPropertyValue('-webkit-line-clamp')).toBe('2');
    expect(screen.getByRole('button', { name: 'Theo dõi' })).toBeVisible();
    expect(screen.getByRole('img', { name: 'Đã được Tubu Tree duyệt' })).toBeInTheDocument();
  });

  it('không truyền compact thì đầu shop giữ như cũ, kể cả bìa phẳng', () => {
    render(<ShopHeader title="Sachi" />);
    expect(cover()).toBeInTheDocument();
    expect(screen.queryByTestId('shop-header-compact')).toBeNull();
  });
});

describe('ShopHeader', () => {
  it('chưa có ảnh bìa: bìa phẳng màu token, không gradient', () => {
    render(<ShopHeader title="Gian hàng Lan" />);
    expect(cover().style.background).toContain('var(--color-bg-cover)');
    expect(cover().style.background).not.toContain('gradient');
  });

  it('có ảnh bìa: URL được đặt trong ngoặc kép và ký tự phá chuỗi bị mã hoá', () => {
    render(<ShopHeader title="Shop" coverUrl={'https://x.vn/a") ,url("evil.png'} />);
    const bg = cover().style.background;
    expect(bg).toContain('%22evil.png');
    expect(bg).not.toContain('"evil');
  });

  it('avatar chưa có ảnh: nền chủ đạo và biểu tượng lá, không chữ cái; có ảnh thì ảnh không alt (tên đã ở h1)', () => {
    const { unmount } = render(<ShopHeader title="Gian hàng Lan" />);
    expect(screen.getByTestId('shop-avatar').querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('shop-avatar')).not.toHaveTextContent('G');
    unmount();
    render(<ShopHeader title="Gian hàng Lan" avatarUrl="/a.png" />);
    const img = screen.getByTestId('shop-avatar').querySelector('img');
    expect(img).toHaveAttribute('src', '/a.png');
    expect(img).toHaveAttribute('alt', '');
  });

  it('verified: dấu tích có tên "Đã được Tubu Tree duyệt"; không verified thì không có', () => {
    const { unmount } = render(<ShopHeader title="Shop" verified />);
    expect(screen.getByRole('img', { name: 'Đã được Tubu Tree duyệt' })).toBeInTheDocument();
    unmount();
    render(<ShopHeader title="Shop" />);
    expect(screen.queryByRole('img', { name: 'Đã được Tubu Tree duyệt' })).toBeNull();
  });

  it('titleAs đổi thẻ tiêu đề (đầu xem trước trong trình dựng không thêm h1 thứ hai); mặc định h1', () => {
    const { unmount } = render(<ShopHeader title="Gian hàng Lan" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Gian hàng Lan' })).toBeInTheDocument();
    unmount();
    render(<ShopHeader title="Gian hàng Lan" titleAs="h2" />);
    expect(screen.getByRole('heading', { level: 2, name: 'Gian hàng Lan' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  });

  it('tên là h1; tên dài có dấu cắt 2 dòng, không tràn ngang', () => {
    const long = 'Gian hàng Nguyễn Thị Phương Thảo - Sản phẩm xanh sạch từ vườn nhà Đà Lạt';
    render(<ShopHeader title={long} />);
    const h1 = screen.getByRole('heading', { level: 1, name: long });
    expect(h1.style.overflow).toBe('hidden');
    expect(h1.style.getPropertyValue('-webkit-line-clamp')).toBe('2');
    expect(h1.style.minWidth).toBe('0px');
  });

  it('badges và action hiện trong đầu shop', () => {
    render(<ShopHeader title="Shop" badges={<span>Chính hãng</span>} action={<button type="button">Theo dõi</button>} />);
    expect(screen.getByText('Chính hãng')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Theo dõi' })).toBeVisible();
  });

  it('ghi chú dài: cắt 2 dòng, nút "Xem thêm" mở hết rồi "Thu gọn"; ghi chú ngắn không có nút', () => {
    const note = 'Mình bán đồ sống xanh chọn lọc, dùng thử kỹ rồi mới giới thiệu cho bạn bè. '.repeat(3);
    const { unmount } = render(<ShopHeader title="Shop" note={note} />);
    const more = screen.getByRole('button', { name: 'Xem thêm' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('shop-note').style.getPropertyValue('-webkit-line-clamp')).toBe('2');
    fireEvent.click(more);
    expect(screen.getByRole('button', { name: 'Thu gọn' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('shop-note').style.getPropertyValue('-webkit-line-clamp')).toBe('');
    unmount();
    render(<ShopHeader title="Shop" note="Đồ xanh chọn lọc" />);
    expect(screen.queryByRole('button', { name: 'Xem thêm' })).toBeNull();
  });

  it('note rỗng hoặc null: không vẽ dòng ghi chú', () => {
    render(<ShopHeader title="Shop" note={null} />);
    expect(screen.queryByTestId('shop-note')).toBeNull();
  });
});
