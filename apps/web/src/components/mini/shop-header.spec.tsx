// @vitest-environment jsdom
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { click } from '@/test-utils/dom';
import { mount } from './harness';
import { SHOP_COVER_HEIGHT, SHOP_COVER_HEIGHT_COMPACT, ShopHeader } from './shop-header';

const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe('ShopHeader (web)', () => {
  it('titleAs đổi thẻ tiêu đề (đầu xem trước trong trình dựng không thêm h1 thứ hai); mặc định h1', () => {
    const a = mount(<ShopHeader title="Gian hàng Lan" />);
    expect(a.container.querySelectorAll('h1')).toHaveLength(1);
    a.unmount();
    const b = mount(<ShopHeader title="Gian hàng Lan" titleAs="h2" />);
    expect(b.container.querySelectorAll('h1')).toHaveLength(0);
    expect(b.container.querySelector('h2')!.textContent).toBe('Gian hàng Lan');
  });

  it('chưa có ảnh bìa: bìa phẳng màu token, không gradient, không thẻ img', () => {
    mount(<ShopHeader title="Gian hàng Lan" />);
    expect(q('shop-cover')!.style.background).toContain('var(--color-bg-cover)');
    expect(q('shop-cover')!.style.background).not.toContain('gradient');
    expect(q('shop-cover')!.querySelector('img')).toBeNull();
  });

  it('có ảnh bìa: là thẻ img phủ kín khung (absolute, object-fit cover), eager + fetchpriority high, không dùng nền CSS', () => {
    mount(<ShopHeader title="Shop" coverUrl="https://res.cloudinary.com/tubutree/image/upload/v1/cover.jpg" />);
    const cover = q('shop-cover')!;
    const img = cover.querySelector('img')!;
    expect(cover.style.background).not.toContain('url(');
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('loading')).toBe('eager');
    expect(img.getAttribute('fetchpriority')).toBe('high');
    expect(img.style.position).toBe('absolute');
    expect(img.style.objectFit).toBe('cover');
    expect(img.getAttribute('src')).toContain('/img?w=960&u=');
    expect(img.getAttribute('srcset')).toMatch(/ 320w, .* 480w, .* 640w, .* 960w$/);
    expect(img.getAttribute('sizes')).toBe('(max-width: 1023px) 100vw, 500px');
  });

  it('ảnh bìa host lạ: dùng nguyên URL làm src (thuộc tính, không thoát khỏi chuỗi), không srcset', () => {
    mount(<ShopHeader title="Shop" coverUrl={'https://x.vn/a") ,url("evil.png'} />);
    const img = q('shop-cover')!.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('https://x.vn/a") ,url("evil.png');
    expect(img.hasAttribute('srcset')).toBe(false);
  });

  it('avatar chưa có ảnh: biểu tượng lá, không chữ cái; có ảnh thì ảnh không alt', () => {
    const a = mount(<ShopHeader title="Gian hàng Lan" />);
    expect(q('shop-avatar')!.querySelector('svg')).not.toBeNull();
    expect(q('shop-avatar')!.textContent).not.toContain('G');
    a.unmount();
    mount(<ShopHeader title="Gian hàng Lan" avatarUrl="/a.png" />);
    const img = q('shop-avatar')!.querySelector('img');
    expect(img?.getAttribute('src')).toBe('/a.png');
    expect(img?.getAttribute('alt')).toBe('');
  });

  it('avatar đi qua bộ đổi cỡ 160w kèm width/height', () => {
    mount(<ShopHeader title="Gian hàng Lan" avatarUrl="https://res.cloudinary.com/tubutree/image/upload/v1/av.jpg" />);
    const img = q('shop-avatar')!.querySelector('img')!;
    expect(img.getAttribute('src')).toContain('/img?w=160&u=');
    expect(img.getAttribute('width')).toBe('56');
    expect(img.getAttribute('height')).toBe('56');
  });

  it('gian hàng CTV: ảnh trên host khác (Pancake, cloud khác) giữ URL gốc; thương hiệu (admin nhập) thì mọi host https đi qua bộ đổi cỡ', () => {
    mount(<ShopHeader title="Shop" coverUrl="https://content.pancake.vn/a/cover.jpg" avatarUrl="https://evil.example/av.jpg" />);
    expect(q('shop-cover')!.querySelector('img')!.getAttribute('src')).toBe('https://content.pancake.vn/a/cover.jpg');
    expect(q('shop-avatar')!.querySelector('img')!.getAttribute('src')).toBe('https://evil.example/av.jpg');
    document.body.replaceChildren();
    mount(<ShopHeader title="Hiệu" imageSource="brand" coverUrl="https://content.pancake.vn/a/cover.jpg" avatarUrl="https://content.pancake.vn/a/av.jpg" />);
    expect(q('shop-cover')!.querySelector('img')!.getAttribute('src')).toContain('/img?w=');
    expect(q('shop-avatar')!.querySelector('img')!.getAttribute('src')).toContain('/img?w=160&u=');
  });

  it('verified: dấu tích có tên "Đã được Tubu Tree duyệt"; không verified thì không có', () => {
    const a = mount(<ShopHeader title="Shop" verified />);
    expect(document.querySelector('[role="img"][aria-label="Đã được Tubu Tree duyệt"]')).not.toBeNull();
    a.unmount();
    mount(<ShopHeader title="Shop" />);
    expect(document.querySelector('[role="img"][aria-label="Đã được Tubu Tree duyệt"]')).toBeNull();
  });

  it('tên là h1; tên dài cắt 2 dòng, không tràn ngang', () => {
    const long = 'Gian hàng Nguyễn Thị Phương Thảo - Sản phẩm xanh sạch từ vườn nhà Đà Lạt';
    mount(<ShopHeader title={long} />);
    const h1 = document.querySelector('h1')!;
    expect(h1.textContent).toBe(long);
    expect(h1.style.overflow).toBe('hidden');
    expect(h1.style.getPropertyValue('-webkit-line-clamp')).toBe('2');
    expect(h1.style.minWidth).toBe('0px');
  });

  it('mặc định (ngoài StoreLayout) không có lớp md: nào: bố cục điện thoại giữ ở mọi khổ, bìa và avatar không rời nhau', () => {
    mount(<ShopHeader title="Shop" verified badges={<span>Chính hãng</span>} action={<button type="button">Theo dõi</button>} note="Đồ xanh" />);
    const root = q('shop-cover')!.parentElement!;
    const lgClasses = Array.from(root.querySelectorAll<HTMLElement>('*'))
      .concat(root)
      .flatMap((el) => (typeof el.className === 'string' ? el.className.split(/\s+/) : []))
      .filter((c) => c.startsWith('md:'));
    expect(lgClasses).toEqual([]);
    expect(q('shop-cover')!.className.split(/\s+/)).toContain(`h-[${SHOP_COVER_HEIGHT}px]`);
    expect(q('shop-avatar')!.parentElement!.parentElement!.className.split(/\s+/)).toContain('-mt-7');
  });

  it('inStoreGrid: từ md gốc là contents: bìa cột trái cao hai hàng, thông tin cột phải, avatar và nút nằm trên hàng tên, không đè mép bìa', () => {
    mount(<ShopHeader inStoreGrid title="Shop" badges={<span>Chính hãng</span>} action={<button type="button">Theo dõi</button>} note="Đồ xanh" />);
    const cover = q('shop-cover')!;
    const root = cover.parentElement!;
    expect(root.className.split(/\s+/)).toContain('md:contents');
    const coverCls = cover.className.split(/\s+/);
    expect(coverCls).toEqual(expect.arrayContaining(['md:col-start-1', 'md:row-span-2', 'md:row-start-1', 'md:h-auto', `h-[${SHOP_COVER_HEIGHT}px]`]));
    const info = cover.nextElementSibling as HTMLElement;
    expect(info.className.split(/\s+/)).toEqual(expect.arrayContaining(['md:col-start-2', 'md:row-start-1', 'md:grid']));
    const avatarRow = q('shop-avatar')!.parentElement!.parentElement!;
    expect(avatarRow.className.split(/\s+/)).toEqual(expect.arrayContaining(['-mt-7', 'md:contents']));
    expect(q('shop-avatar')!.parentElement!.className.split(/\s+/)).toContain('md:col-start-1');
    const nameCell = document.querySelector('h1')!.parentElement!;
    expect(nameCell.className.split(/\s+/)).toEqual(expect.arrayContaining(['md:col-start-2', 'md:row-start-1', 'md:mt-0']));
    // Không còn style nội tuyến nào đè được lớp md: ở phần tử xếp lưới.
    for (const el of [cover, info, nameCell, avatarRow]) expect(el.style.display).toBe('');
    expect(info.style.padding).toBe('');
  });

  it('khung nút (action) có position: bìa là phần tử định vị nên không có thì bìa đè 18px đầu nút ở khổ md (hàng avatar lùi -mt-7)', () => {
    mount(<ShopHeader title="Shop" action={<button type="button">Chia sẻ gian hàng</button>} />);
    const wrapper = document.querySelector('button')!.parentElement!;
    expect(wrapper.className.split(/\s+/)).toContain('relative');
  });

  it('badges và action hiện trong đầu shop', () => {
    mount(<ShopHeader title="Shop" badges={<span>Chính hãng</span>} action={<button type="button">Theo dõi</button>} />);
    expect(document.body.textContent).toContain('Chính hãng');
    expect(Array.from(document.querySelectorAll('button')).some((b) => b.textContent === 'Theo dõi')).toBe(true);
  });

  it('ghi chú dài: cắt 2 dòng, "Xem thêm" mở hết rồi "Thu gọn"; ngắn không có nút', () => {
    const note = 'Mình bán đồ sống xanh chọn lọc, dùng thử kỹ rồi mới giới thiệu cho bạn bè. '.repeat(3);
    const a = mount(<ShopHeader title="Shop" note={note} />);
    const more = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Xem thêm')!;
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(q('shop-note')!.style.getPropertyValue('-webkit-line-clamp')).toBe('2');
    click(more);
    const less = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Thu gọn')!;
    expect(less.getAttribute('aria-expanded')).toBe('true');
    expect(q('shop-note')!.style.getPropertyValue('-webkit-line-clamp')).toBe('');
    a.unmount();
    mount(<ShopHeader title="Shop" note="Đồ xanh chọn lọc" />);
    expect(Array.from(document.querySelectorAll('button')).some((b) => b.textContent === 'Xem thêm')).toBe(false);
  });

  it('note rỗng hoặc null: không vẽ dòng ghi chú', () => {
    mount(<ShopHeader title="Shop" note={null} />);
    expect(q('shop-note')).toBeNull();
  });

  it('render phía máy chủ (trang server truyền dữ liệu thuần) ra h1 và ghi chú đã cắt', () => {
    const html = renderToString(<ShopHeader title="Shop Lan" note="Đồ xanh" badges={<span>Mẫu</span>} />);
    expect(html).toContain('<h1');
    expect(html).toContain('Shop Lan');
    expect(html).toContain('Đồ xanh');
  });
});

describe('ShopHeader compact (web): cùng đầu shop gọn với Mini App', () => {
  const stats = [
    { label: 'Sản phẩm', value: '17', spoken: '17 sản phẩm' },
    { label: 'Đánh giá', value: '4,6', spoken: '4,6 sao' },
    { label: 'Theo dõi', value: '12', spoken: '12 người theo dõi' },
  ];
  const cls = (id: string) => q(id)!.className.split(/\s+/);

  it('không có ảnh bìa: không vẽ bìa; điện thoại chừa 64px cho nút lùi và giỏ nổi, từ md không chừa', () => {
    mount(<ShopHeader compact title="Sachi" />);
    expect(q('shop-cover')).toBeNull();
    expect(cls('shop-header-compact')).toEqual(expect.arrayContaining(['pt-16', 'md:pt-0']));
  });

  it('lời nhắn giữ ít nhất 60% bề ngang, không đủ chỗ thì nút xuống hàng', () => {
    mount(<ShopHeader compact title="Sachi" note="Chăm sóc tóc & da chiết xuất sâm thiên nhiên" action={<button type="button">Theo dõi</button>} />);
    const row = q('shop-note-row')!;
    expect(row.className.split(/\s+/)).toEqual(expect.arrayContaining(['flex-wrap', 'col-span-3', 'md:contents']));
    expect(row.firstElementChild!.className).toContain('flex-[1_1_60%]');
  });

  it('actionInNameRow: nút ngang hàng tên, lời nhắn một hàng riêng trọn bề ngang', () => {
    mount(<ShopHeader compact actionInNameRow title="Visante" badges={<span>Chính hãng</span>} note="Chăm sóc tóc & da" action={<button type="button">Theo dõi</button>} />);
    // Nút đứng cạnh tên trong cùng một hàng co giãn: chỉ xuống hàng khi tên quá dài.
    expect(cls('shop-name-row')).toEqual(expect.arrayContaining(['flex', 'flex-wrap', 'col-start-2', 'row-start-1']));
    expect(q('shop-name-row')!.firstElementChild!.className).toContain('flex-[1_0_auto]');
    expect(q('shop-name-row')!.firstElementChild!.className).toContain('max-w-full');
    expect(q('shop-name-action')!.parentElement).toBe(q('shop-name-row'));
    expect(cls('shop-name-action')).toContain('ml-auto');
    expect(q('shop-name-action')!.textContent).toBe('Theo dõi');
    expect(q('shop-note')!.parentElement!.className.split(/\s+/)).toContain('col-span-2');
    expect(q('shop-note-row')).toBeNull();
    expect(cls('shop-meta')).toEqual(expect.arrayContaining(['col-start-2', 'row-start-2']));
    expect(q('shop-avatar')!.parentElement!.className.split(/\s+/)).toEqual(expect.arrayContaining(['col-start-1', 'row-start-1', 'md:row-start-1']));
  });

  it('có ảnh bìa: bìa thấp hơn bìa thường, ảnh vẫn qua bộ đổi cỡ và có bản rộng cho máy tính', () => {
    mount(<ShopHeader compact imageSource="brand" title="Sachi" coverUrl="https://content.pancake.vn/a/cover.jpg" />);
    expect(cls('shop-cover')).toEqual(expect.arrayContaining([`h-${SHOP_COVER_HEIGHT_COMPACT / 4}`, 'md:h-28']));
    expect(SHOP_COVER_HEIGHT_COMPACT).toBeLessThan(SHOP_COVER_HEIGHT);
    expect(cls('shop-header-compact')).not.toContain('pt-16');
    const img = q('shop-cover')!.querySelector('img')!;
    expect(img.getAttribute('src')).toContain('/img?w=');
    expect(img.getAttribute('srcset')).toMatch(/ 1920w$/);
  });

  it('số liệu là một dòng chữ cạnh huy hiệu, không lặp số sản phẩm của tab', () => {
    mount(<ShopHeader compact title="Sachi" badges={<span>Chính hãng</span>} stats={stats} />);
    expect(Array.from(document.querySelectorAll('[data-testid="shop-stat"]')).map((e) => e.textContent)).toEqual(['4,6 sao', '12 người theo dõi']);
    expect(q('shop-meta')!.textContent).toBe('Chính hãng4,6 sao · 12 người theo dõi');
  });

  it('không huy hiệu, không số nào: không để lại dòng trống', () => {
    mount(<ShopHeader compact title="Sachi" stats={[{ label: 'Sản phẩm', value: '0', spoken: '0 sản phẩm' }]} />);
    expect(q('shop-meta')).toBeNull();
  });

  it('khẩu hiệu ngắn hiện đủ, ghi chú dài có "Xem thêm"', () => {
    const a = mount(<ShopHeader compact title="Sachi" note="Giặt xả & rửa bình sữa thực vật an toàn cho bé" />);
    expect(q('shop-note')!.style.overflow).toBe('');
    expect(document.querySelector('button')).toBeNull();
    a.unmount();
    mount(<ShopHeader compact title="Sachi" note={'Mình bán đồ sống xanh chọn lọc. '.repeat(4)} />);
    click(document.querySelector('button')!);
    expect(document.querySelector('button')!.textContent).toBe('Thu gọn');
  });

  it('không truyền compact thì đầu shop giữ như cũ, kể cả bìa phẳng', () => {
    mount(<ShopHeader title="Sachi" />);
    expect(q('shop-cover')).not.toBeNull();
    expect(q('shop-header-compact')).toBeNull();
  });
});
