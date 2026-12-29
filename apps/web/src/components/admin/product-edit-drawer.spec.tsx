// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, byText, click, confirmDialog, flush, mockFetch, render, typeInto, type Rendered } from '@/test-utils/dom';
import { fivePartStory } from '@tubutree/app-core/commerce/story-fixture';
import type { CategoryOption, ProductDetail } from '@/lib/product-categories';
import { AdminToastProvider } from './admin-toast';
import { ProductEditDrawer } from './product-edit-drawer';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  document.body.innerHTML = '';
  document.body.style.overflow = '';
  vi.unstubAllGlobals();
});

const product = (over: Partial<ProductDetail> = {}): ProductDetail => ({
  id: 'p1',
  name: 'Nước rửa chén',
  brand: 'Tubu Tree',
  description: 'Mô tả cũ',
  shortDesc: null,
  images: [],
  isActive: true,
  isFeatured: false,
  categoryIds: ['a'],
  basePrice: 50000,
  salePrice: null,
  managedByPancake: true,
  partnerOwned: false,
  cannotShowReason: null,
  ...over,
});
const CATS: CategoryOption[] = [
  { id: 'a', name: 'Nhà bếp' },
  { id: 'b', name: 'Giặt tẩy' },
];

function mount(opts: { cached?: ProductDetail; server: ProductDetail; toast?: boolean }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  if (opts.cached) client.setQueryData(['admin-product', 'p1'], opts.cached);
  const m = mockFetch({
    '/admin/catalog-products/p1': (init) => (init?.method === 'PATCH' ? { body: { ...opts.server, ...JSON.parse(String(init.body)) } } : { body: opts.server }),
  });
  vi.stubGlobal('fetch', vi.fn(m.fn));
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const drawer = <ProductEditDrawer id="p1" categories={CATS} onClose={onClose} onSaved={onSaved} />;
  const r = render(opts.toast ? <AdminToastProvider>{drawer}</AdminToastProvider> : drawer, client);
  mounted.push(r);
  return { m, onClose, onSaved, client };
}
const patches = (m: ReturnType<typeof mockFetch>) => m.calls.filter((c) => c.init?.method === 'PATCH').map((c) => JSON.parse(String(c.init!.body)));
const textarea = () => document.querySelector('textarea')!;
const saveBtn = () => byText(document.body, 'button[type="submit"]', 'Lưu') as HTMLButtonElement;
const esc = () => act(() => void document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));

describe('ProductEditDrawer: không ghi đè bằng bản cache cũ', () => {
  it('mở lại từ cache cũ [A] khi bản mới là [A,B]: sửa mô tả rồi Lưu chỉ gửi mô tả, không gỡ danh mục B', async () => {
    const { m } = mount({ cached: product({ categoryIds: ['a'] }), server: product({ categoryIds: ['a', 'b'] }) });
    await flush(6);
    expect(saveBtn().disabled).toBe(true);
    typeInto(textarea(), 'Mô tả mới');
    click(saveBtn());
    await flush(6);
    expect(patches(m)).toEqual([{ description: 'Mô tả mới' }]);
  });

  it('bản vừa Pancake cập nhật mô tả: Lưu một trường khác không đè lại mô tả cũ', async () => {
    const { m } = mount({ cached: product({ description: 'Cũ' }), server: product({ description: 'Pancake vừa sửa' }) });
    await flush(6);
    click(document.querySelector('input[type="checkbox"]:not(:checked)'));
    click(saveBtn());
    await flush(6);
    expect(patches(m)).toEqual([{ isFeatured: true }]);
  });

  it('lưu xong thì nút Lưu tắt lại (bản gốc cập nhật theo lần lưu), lưu tiếp không gửi lại trường cũ', async () => {
    const { m } = mount({ server: product() });
    await flush(6);
    typeInto(textarea(), 'Mô tả mới');
    click(saveBtn());
    await flush(8);
    expect(saveBtn().disabled).toBe(true);
    click(document.querySelector('input[type="checkbox"]:not(:checked)'));
    click(saveBtn());
    await flush(8);
    expect(patches(m)).toEqual([{ description: 'Mô tả mới' }, { isFeatured: true }]);
  });

  it('gõ tiếp trong lúc PATCH đang bay: bản gốc chỉ ghi nhận phần đã gửi, Lưu vẫn bật cho phần gõ thêm', async () => {
    const server = product();
    let release: () => void = () => {};
    const gate = new Promise<void>((res) => (release = res));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const sent: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          sent.push(String(init.body));
          await gate;
          return new Response(JSON.stringify({ ...server, ...JSON.parse(String(init.body)) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify(server), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }),
    );
    mounted.push(render(<ProductEditDrawer id="p1" categories={CATS} onClose={vi.fn()} onSaved={vi.fn()} />, client));
    await flush(6);
    typeInto(textarea(), 'A');
    click(saveBtn());
    await flush(4);
    typeInto(textarea(), 'AB');
    release();
    await flush(10);
    expect(sent).toEqual(['{"description":"A"}']);
    expect(textarea().value).toBe('AB');
    expect(saveBtn().disabled).toBe(false);
  });
});

describe('ProductEditDrawer: hỏi lại trước khi bỏ thay đổi chưa lưu', () => {
  it('chưa sửa gì: Esc, bấm nền, nút Đóng đều đóng ngay', async () => {
    const { onClose } = mount({ server: product() });
    await flush(6);
    esc();
    expect(onClose).toHaveBeenCalledTimes(1);
    click(document.querySelector('[data-drawer-backdrop]'));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(confirmDialog()).toBeNull();
  });

  it('đã sửa: Esc và bấm nền hiện hộp "Bỏ thay đổi chưa lưu?"; Tiếp tục sửa giữ ngăn kéo, Bỏ thay đổi mới đóng', async () => {
    const { onClose } = mount({ server: product() });
    await flush(6);
    typeInto(textarea(), 'Mô tả dài đang gõ');
    esc();
    await flush(2);
    expect(onClose).not.toHaveBeenCalled();
    expect(confirmDialog()!.textContent).toContain('Bỏ thay đổi chưa lưu');
    answerConfirm(false);
    await flush(2);
    expect(onClose).not.toHaveBeenCalled();
    expect(textarea().value).toBe('Mô tả dài đang gõ');
    click(document.querySelector('[data-drawer-backdrop]'));
    await flush(2);
    expect(confirmDialog()).not.toBeNull();
    answerConfirm(true);
    await flush(2);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('nút Đóng trong form và nút X cũng hỏi khi đã sửa', async () => {
    const { onClose } = mount({ server: product() });
    await flush(6);
    typeInto(textarea(), 'x');
    click(byText(document.body, '[data-drawer-footer] button[type="button"]', 'Đóng'));
    await flush(2);
    expect(confirmDialog()).not.toBeNull();
    answerConfirm(false);
    await flush(2);
    click(document.querySelector('button[aria-label="Đóng"]'));
    await flush(2);
    expect(confirmDialog()).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('bôi đen chữ trong ô mô tả rồi thả chuột ra nền không đóng ngăn kéo', async () => {
    const { onClose } = mount({ server: product() });
    await flush(6);
    const backdrop = document.querySelector('[data-drawer-backdrop]')!;
    act(() => void textarea().dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    act(() => void backdrop.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })));
    act(() => void backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('ProductEditDrawer: trần ô mô tả khớp DTO', () => {
  it('mô tả Pancake dài 5400 ký tự mở ra nguyên vẹn, sửa một chữ vẫn lưu được; ô cho gõ tới 6000 và 400 như DTO', async () => {
    const long = 'a'.repeat(5400);
    const { m } = mount({ server: product({ description: long, shortDesc: 'b'.repeat(350) }) });
    await flush(6);
    expect(textarea().value).toHaveLength(5400);
    expect(textarea().maxLength).toBe(6000);
    expect((document.querySelector('input[maxlength="400"]') as HTMLInputElement | null)?.value).toHaveLength(350);
    typeInto(textarea(), `${long}!`);
    click(saveBtn());
    await flush(6);
    expect(patches(m)).toEqual([{ description: `${long}!` }]);
  });
});

describe('ProductEditDrawer: câu chuyện sản phẩm', () => {
  const withData = () =>
    product({ slug: 'dau-goi', ingredients: [{ name: 'Bồ kết', benefit: 'Làm sạch dịu nhẹ' }], variations: [{ id: 'v1', name: '300ml' }, { id: 'v2', name: '500ml' }] });

  it('soạn một phần rồi Lưu chỉ gửi storyConfig', async () => {
    const { m } = mount({ server: withData() });
    await flush();
    typeInto(document.querySelector<HTMLInputElement>('input[aria-label="Câu của phần Món là gì"]')!, 'Dầu gội bồ kết.');
    expect(saveBtn().disabled).toBe(false);
    click(saveBtn());
    await flush();
    const sent = patches(m);
    expect(sent).toHaveLength(1);
    expect(Object.keys(sent[0])).toEqual(['storyConfig']);
    expect(sent[0].storyConfig.version).toBe(1);
  });

  it('không đổi gì ở câu chuyện thì Lưu không gửi storyConfig', async () => {
    const { m } = mount({ server: withData() });
    await flush();
    typeInto(textarea(), 'Mô tả mới');
    click(saveBtn());
    await flush();
    expect(patches(m)[0]).not.toHaveProperty('storyConfig');
  });

  it('Xoá câu chuyện gửi storyConfig null để xoá cấu hình đã lưu', async () => {
    const saved = { version: 1, enabled: true, scenes: [] };
    const { m } = mount({ server: { ...withData(), storyConfig: saved as never } });
    await flush();
    click(byText(document.body, 'button', 'Xoá câu chuyện'));
    click(saveBtn());
    await flush();
    expect(patches(m)[0]).toEqual({ storyConfig: null });
  });

  it('câu chuyện dùng ô ảnh của món: mở ra không tính là đã sửa; đổi ảnh thì Lưu gửi kèm câu chuyện, ảnh ở dạng đường dẫn đã lưu', async () => {
    const saved = fivePartStory();
    if (saved.scenes[0]!.kind === 'ingredient_assembly') saved.scenes[0]!.steps[0]!.photoUrl = '/public-image/product/p1/0?v=0123456789abcdef';
    const { m } = mount({ server: { ...withData(), images: ['https://cdn.test/a.jpg'], storyConfig: saved } });
    await flush();
    expect(saveBtn().disabled).toBe(true);
    typeInto(document.querySelector<HTMLInputElement>('input[value="https://cdn.test/a.jpg"]')!, 'https://cdn.test/b.jpg');
    click(saveBtn());
    await flush();
    const sent = patches(m)[0];
    expect(Object.keys(sent).sort()).toEqual(['images', 'storyConfig']);
    expect(sent.storyConfig.scenes[0].steps[0].photoUrl).toBe('/public-image/product/p1/0?v=0123456789abcdef');
  });

  const threePhotos = (slot: number) => {
    const storyConfig = fivePartStory();
    if (storyConfig.scenes[0]!.kind === 'ingredient_assembly') storyConfig.scenes[0]!.steps[0]!.photoUrl = `/public-image/product/p1/${slot}?v=0123456789abcdef`;
    return { ...withData(), images: ['https://cdn.test/a.jpg', 'https://cdn.test/b.jpg', 'https://cdn.test/c.jpg'], storyConfig };
  };
  const firstPhotoField = () => document.querySelector<HTMLInputElement>('input[value="https://cdn.test/a.jpg"]')!;

  it('bỏ ảnh đứng trước: phần câu chuyện vẫn giữ đúng ảnh của mình, gửi kèm ô mới', async () => {
    const { m } = mount({ server: threePhotos(1) });
    await flush();
    typeInto(firstPhotoField(), '');
    click(saveBtn());
    await flush();
    const sent = patches(m)[0];
    expect(sent.images).toEqual(['https://cdn.test/b.jpg', 'https://cdn.test/c.jpg']);
    expect(sent.storyConfig.scenes[0].steps[0].photoUrl).toBe('/public-image/product/p1/0?v=0123456789abcdef');
    expect(saveBtn().disabled).toBe(true);
  });

  it('bỏ đúng ảnh mà một phần đang dùng: phần đó không nhận ảnh kế bên', async () => {
    const { m } = mount({ server: threePhotos(0) });
    await flush();
    typeInto(firstPhotoField(), '');
    click(saveBtn());
    await flush();
    expect(patches(m)[0].storyConfig.scenes[0].steps[0]).not.toHaveProperty('photoUrl');
    expect(saveBtn().disabled).toBe(true);
  });

  it('xoá trống ô ảnh rồi dán link mới vào cùng ô: phần dùng ô đó vẫn dùng ô đó', async () => {
    const { m } = mount({ server: threePhotos(0) });
    await flush();
    const field = firstPhotoField();
    typeInto(field, '');
    typeInto(field, 'https://cdn.test/d.jpg');
    click(saveBtn());
    await flush();
    expect(patches(m)[0].storyConfig.scenes[0].steps[0].photoUrl).toBe('/public-image/product/p1/0?v=0123456789abcdef');
  });

  it('bỏ ảnh ở ô số 10 trở lên mà một phần đang dùng: vẫn lưu được', async () => {
    const images = Array.from({ length: 12 }, (_, i) => `https://cdn.test/${i}.jpg`);
    const { m } = mount({ server: { ...threePhotos(10), images } });
    await flush();
    typeInto(document.querySelector<HTMLInputElement>('input[value="https://cdn.test/10.jpg"]')!, '');
    expect(saveBtn().disabled).toBe(false);
    click(saveBtn());
    await flush();
    expect(patches(m)[0].storyConfig.scenes[0].steps[0]).not.toHaveProperty('photoUrl');
  });

  it('câu chuyện trỏ ảnh đã mất từ trước: mở ra không tính là đã sửa, sửa trường khác không xoá ảnh của phần', async () => {
    const { m } = mount({ server: threePhotos(7) });
    await flush();
    expect(saveBtn().disabled).toBe(true);
    typeInto(firstPhotoField(), '');
    click(saveBtn());
    await flush();
    expect(patches(m)[0]).not.toHaveProperty('storyConfig');
  });

  it('đã lưu việc bỏ ảnh rồi dán ảnh khác vào ô trống: phần cũ không tự nhận ảnh mới', async () => {
    const { m } = mount({ server: threePhotos(0) });
    await flush();
    const field = firstPhotoField();
    typeInto(field, '');
    click(saveBtn());
    await flush();
    typeInto(field, 'https://cdn.test/d.jpg');
    click(saveBtn());
    await flush();
    expect(patches(m)[1]).toEqual({ images: ['https://cdn.test/d.jpg', 'https://cdn.test/b.jpg', 'https://cdn.test/c.jpg'] });
  });

  it('cấu hình sai chặn nút Lưu', async () => {
    const bad = { version: 1, enabled: true, scenes: [{ kind: 'hud_callouts', closing: '', points: [{ id: 'a', xPct: Number.NaN, yPct: 1, label: 'x', side: 'left' }] }] };
    mount({ server: { ...withData(), storyConfig: bad as never } });
    await flush();
    typeInto(textarea(), 'Mô tả mới');
    expect(saveBtn().disabled).toBe(true);
  });
});

describe('ProductEditDrawer: chân dính đáy', () => {
  const footer = () => document.querySelector<HTMLElement>('[data-drawer-footer]')!;
  const scroller = () => document.querySelector<HTMLElement>('[role="dialog"] .overflow-y-auto')!;
  const reason = () => footer().querySelector<HTMLElement>('[data-testid="save-lock-reason"]')!;

  it('Lưu và Đóng nằm ở chân dính, ngoài vùng cuộn có Story Studio; Lưu vẫn gửi form khi bấm', async () => {
    const { m } = mount({ server: product() });
    await flush(6);
    expect(footer().contains(saveBtn())).toBe(true);
    expect(footer().contains(byText(document.body, 'button', 'Đóng'))).toBe(true);
    expect(scroller().contains(saveBtn())).toBe(false);
    expect(scroller().querySelector('form')!.id).toBe(saveBtn().getAttribute('form'));
    typeInto(textarea(), 'Mô tả mới');
    click(saveBtn());
    await flush(6);
    expect(patches(m)).toEqual([{ description: 'Mô tả mới' }]);
  });

  it('Lưu khoá vì chưa sửa gì: có chữ lý do ngay cạnh nút, nối bằng aria-describedby; sửa xong thì lý do biến mất', async () => {
    mount({ server: product() });
    await flush(6);
    expect(saveBtn().disabled).toBe(true);
    expect(reason().textContent).toContain('Chưa có thay đổi nào');
    expect(saveBtn().getAttribute('aria-describedby')).toBe(reason().id);
    typeInto(textarea(), 'Mô tả mới');
    expect(saveBtn().disabled).toBe(false);
    expect(reason().textContent).toBe('');
    expect(saveBtn().hasAttribute('aria-describedby')).toBe(false);
  });

  it('Lưu khoá vì cấu hình câu chuyện sai: lý do nêu lỗi của cấu hình thay vì "chưa sửa gì"', async () => {
    const bad = { version: 1, enabled: true, scenes: [{ kind: 'hud_callouts', closing: '', points: [{ id: 'a', xPct: Number.NaN, yPct: 1, label: 'x', side: 'left' }] }] };
    mount({ server: { ...product({ slug: 'dau-goi' }), storyConfig: bad as never } });
    await flush(6);
    typeInto(textarea(), 'Mô tả mới');
    expect(saveBtn().disabled).toBe(true);
    expect(reason().textContent).toContain('không hợp lệ');
    expect(reason().textContent).not.toContain('Chưa có thay đổi nào');
    expect(saveBtn().getAttribute('aria-describedby')).toBe(reason().id);
  });

  it('lưu xong: thông báo "Đã lưu." nằm trong chân, không kèm lý do khoá', async () => {
    mount({ server: product() });
    await flush(6);
    typeInto(textarea(), 'Mô tả mới');
    click(saveBtn());
    await flush(8);
    expect(footer().textContent).toContain('Đã lưu.');
    expect(saveBtn().disabled).toBe(true);
    expect(reason().textContent).toBe('');
  });

  it('lỗi từ máy chủ hiện role=alert trong chân, gần nút vừa bấm', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === 'PATCH'
          ? new Response(JSON.stringify({ message: 'Không lưu được' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
          : new Response(JSON.stringify(product()), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      ),
    );
    mounted.push(render(<ProductEditDrawer id="p1" categories={CATS} onClose={vi.fn()} onSaved={vi.fn()} />, client));
    await flush(6);
    typeInto(textarea(), 'Mô tả mới');
    click(saveBtn());
    await flush(8);
    expect(footer().querySelector('[role="alert"]')).not.toBeNull();
  });

  it('đang tải: hiện khung xương trong ngăn thay cho dòng chữ "Đang tải…"', async () => {
    mount({ server: product() });
    expect(document.querySelector('[role="status"][aria-busy="true"][aria-label="Đang tải sản phẩm"]')).not.toBeNull();
    await flush(6);
    expect(document.querySelector('[aria-label="Đang tải sản phẩm"]')).toBeNull();
  });
});

describe('ProductEditDrawer: toast', () => {
  const toastRegion = () => document.querySelector('[data-admin-toast-region]')!;
  const footer = () => document.querySelector<HTMLElement>('[data-drawer-footer]')!;
  const reason = () => footer().querySelector<HTMLElement>('[data-testid="save-lock-reason"]')!;

  it('có AdminToastProvider: "Đã lưu." lên toast (thấy cả khi ngăn cuộn xa), chân ngăn không vẽ lại lần hai', async () => {
    mount({ server: product(), toast: true });
    await flush(6);
    typeInto(textarea(), 'Mô tả mới');
    click(saveBtn());
    await flush(8);
    expect(toastRegion().textContent).toContain('Đã lưu.');
    expect(footer().textContent).not.toContain('Đã lưu.');
    expect(reason().textContent).toBe('');
  });

  it('có AdminToastProvider: LỖI vẫn ở chân ngăn (role=alert cạnh nút Lưu), không nhân đôi thành toast', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === 'PATCH'
          ? new Response(JSON.stringify({ message: 'Không lưu được' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
          : new Response(JSON.stringify(product()), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      ),
    );
    mounted.push(render(<AdminToastProvider><ProductEditDrawer id="p1" categories={CATS} onClose={vi.fn()} onSaved={vi.fn()} /></AdminToastProvider>));
    await flush(6);
    typeInto(textarea(), 'Mô tả mới');
    click(saveBtn());
    await flush(8);
    expect(footer().querySelector('[role="alert"]')).not.toBeNull();
    expect(toastRegion().querySelectorAll('[data-admin-toast]')).toHaveLength(0);
  });
});

describe('ProductEditDrawer: video YouTube', () => {
  const yt = () => document.querySelector('[data-testid="product-youtube-videos"]') as HTMLTextAreaElement;

  it('hiện link đã lưu mỗi dòng một link; sửa rồi Lưu chỉ gửi danh sách link (bỏ dòng trống)', async () => {
    const { m } = mount({ server: product({ youtubeVideos: ['https://www.youtube.com/watch?v=aaaaaaaaaaa'] }) });
    await flush(6);
    expect(yt().value).toBe('https://www.youtube.com/watch?v=aaaaaaaaaaa');
    typeInto(yt(), 'https://www.youtube.com/watch?v=aaaaaaaaaaa\n\n https://youtu.be/bbbbbbbbbbb ');
    click(saveBtn());
    await flush(6);
    expect(patches(m)).toEqual([{ youtubeVideos: ['https://www.youtube.com/watch?v=aaaaaaaaaaa', 'https://youtu.be/bbbbbbbbbbb'] }]);
  });

  it('không đụng ô video thì Lưu không gửi youtubeVideos; API cũ không trả trường này vẫn mở được', async () => {
    const { m } = mount({ server: product() });
    await flush(6);
    expect(yt().value).toBe('');
    typeInto(textarea(), 'Mô tả mới');
    click(saveBtn());
    await flush(6);
    expect(patches(m)).toEqual([{ description: 'Mô tả mới' }]);
  });

  it('hàng đối tác không có ô video; còn video Pancake thì nói rõ sửa bên Pancake', async () => {
    mount({ server: product({ partnerOwned: true }) });
    await flush(6);
    expect(yt()).toBeNull();
    mounted.forEach((r) => r.unmount());
    mounted = [];
    document.body.innerHTML = '';
    mount({ server: product({ fileVideoCount: 2 }) });
    await flush(6);
    expect(document.body.textContent).toContain('còn 2 video từ Pancake');
  });
});

describe('ProductEditDrawer: tồn web theo phân loại', () => {
  const stockBox = () => document.querySelector('[data-testid="product-web-stock"]');
  const rows = () => [...stockBox()!.querySelectorAll('li')].map((li) => li.textContent);

  it('hiện số tồn của mọi phân loại, nói rõ phân loại đang tắt, không có ô sửa', async () => {
    mount({
      server: product({
        webStock: [
          { id: 'v1', name: '300ml', sku: 'A-300', stock: 1250, isActive: true },
          { id: 'v2', name: '500ml', sku: 'A-500', stock: 0, isActive: true },
          { id: 'v3', name: '5L', sku: 'A-5L', stock: 3, isActive: false },
        ],
      }),
    });
    await flush(6);
    expect(rows()).toEqual(['300ml · SKU A-3001.250', '500ml · SKU A-5000', '5L · SKU A-5L (đang tắt)3']);
    expect(stockBox()!.querySelector('input, select, textarea, button')).toBeNull();
  });

  it('phân loại chưa đặt tên (đồng bộ ghi tên món): không in lại tên món, hai dòng phân biệt bằng SKU', async () => {
    mount({
      server: product({
        webStock: [
          { id: 'v1', name: 'Nước rửa chén', sku: 'NRC-1', stock: 4, isActive: true },
          { id: 'v2', name: 'Nước rửa chén', sku: 'NRC-2', stock: 0, isActive: true },
        ],
      }),
    });
    await flush(6);
    expect(rows()).toEqual(['Mặc định · SKU NRC-14', 'Mặc định · SKU NRC-20']);
  });

  it('một phân loại chưa đặt tên: chỉ ghi "Số lượng"', async () => {
    mount({ server: product({ webStock: [{ id: 'v1', name: 'Nước rửa chén', sku: 'NRC-1', stock: 4, isActive: true }] }) });
    await flush(6);
    expect(rows()).toEqual(['Số lượng4']);
  });

  it('tải lại nền khi ngăn đang mở thì số tồn đổi theo', async () => {
    const one = (stock: number) => product({ webStock: [{ id: 'v1', name: '300ml', sku: 'A-300', stock, isActive: true }] });
    const opts = { server: one(9) };
    const { client } = mount(opts);
    await flush(6);
    expect(rows()).toEqual(['300ml · SKU A-3009']);
    opts.server = one(2);
    await act(() => client.invalidateQueries());
    await flush(6);
    expect(rows()).toEqual(['300ml · SKU A-3002']);
  });

  it('bản cache cũ không được hiện: số tồn lấy theo bản vừa tải', async () => {
    mount({
      cached: product({ webStock: [{ id: 'v1', name: '300ml', sku: 'A-300', stock: 9, isActive: true }] }),
      server: product({ webStock: [{ id: 'v1', name: '300ml', sku: 'A-300', stock: 2, isActive: true }] }),
    });
    await flush(6);
    expect(rows()).toEqual(['300ml · SKU A-3002']);
  });

  it('món không có phân loại thì nói rõ', async () => {
    mount({ server: product({ webStock: [] }) });
    await flush(6);
    expect(stockBox()!.textContent).toContain('Món này chưa có phân loại');
  });

  it('API cũ chưa trả số thì không hiện khối', async () => {
    mount({ server: product() });
    await flush(6);
    expect(stockBox()).toBeNull();
  });
});
