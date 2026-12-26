// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerConfirm, byText, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { unlabeledFields } from '@/test-utils/a11y';

const mocks = vi.hoisted(() => ({
  places: vi.fn(),
  bySlugs: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  check: vi.fn(),
  remove: vi.fn(),
  restore: vi.fn(),
  articles: vi.fn(),
  copy: vi.fn(),
  on: { value: true },
}));
vi.mock('./articles-api', async (orig) => ({
  ...(await orig<typeof import('./articles-api')>()),
  listAdminPlaces: mocks.places,
  listPlacesBySlugs: mocks.bySlugs,
  createPlace: mocks.create,
  updatePlace: mocks.update,
  checkPlace: mocks.check,
  removePlace: mocks.remove,
  restorePlace: mocks.restore,
  listAdminArticles: mocks.articles,
  listAdminTopics: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/lib/copy-text', () => ({ copyText: mocks.copy }));
vi.mock('@/lib/use-public-config', async (orig) => ({ ...(await orig<typeof import('@/lib/use-public-config')>()), useArticlePlacesEnabled: () => mocks.on.value }));
vi.mock('./product-picker', () => ({ ProductPicker: () => null }));

import { ArticlesCard } from './articles-card';
import { PlacesCard } from './places-card';

const row = (id: string, status: 'fresh' | 'due' | 'unchecked', over: Record<string, unknown> = {}) => ({
  id,
  slug: `dia-diem-${id}`,
  name: `Địa điểm ${id}`,
  area: 'Đà Lạt',
  kind: 'Chợ',
  googlePlaceId: null,
  note: 'Ghi chú.',
  photoUrl: null,
  openingHours: null,
  mapsUrl: 'https://www.google.com/maps/search/?api=1&query=x',
  status,
  checkedAt: status === 'unchecked' ? null : '2026-09-01T02:00:00.000Z',
  expiresAt: status === 'unchecked' ? null : '2026-11-30T02:00:00.000Z',
  checkedByName: status === 'unchecked' ? null : 'Lan',
  deletedAt: null,
  ...over,
});
const page = (data: unknown[], dueCount = 0) => ({ data, meta: { page: 1, limit: 20, total: data.length }, dueCount });

let r: Rendered | null = null;
const mount = async (ui: React.ReactElement) => {
  r = render(ui);
  await flush();
  return r.container;
};

beforeEach(() => {
  for (const m of Object.values(mocks)) if (typeof m === 'function') m.mockReset();
  mocks.on.value = true;
  mocks.places.mockResolvedValue(page([row('a', 'fresh'), row('b', 'due')], 1));
  mocks.articles.mockResolvedValue([]);
  mocks.copy.mockResolvedValue(true);
});
afterEach(() => {
  r?.unmount();
  r = null;
});

describe('bảng Địa điểm', () => {
  it('ghi người kiểm, hạn kiểm và số địa điểm cần kiểm lại; lọc gửi view=due', async () => {
    const c = await mount(<PlacesCard role="ADMIN" />);
    expect(c.textContent).toContain('Kiểm 01/09/2026 bởi Lan · hạn 30/11/2026');
    expect(c.textContent).toContain('Quá hạn kiểm');
    click(byText(c, 'button', 'Cần kiểm lại (1)'));
    await flush();
    expect(mocks.places).toHaveBeenLastCalledWith({ view: 'due', page: 1, limit: 20 });
  });

  it('"Đã kiểm" hỏi xác nhận rồi gửi hạn mặc định 90 ngày', async () => {
    mocks.places.mockResolvedValue(page([row('b', 'due')], 1));
    mocks.check.mockResolvedValue(row('b', 'fresh'));
    const c = await mount(<PlacesCard role="ADMIN" />);
    click(byText(c, 'button', /^Đã kiểm$/));
    await flush();
    expect(mocks.check).not.toHaveBeenCalled();
    answerConfirm(true);
    await flush();
    expect(mocks.check).toHaveBeenCalledWith('b', 90);
  });

  it('trang cuối hết dòng thì lùi về trang còn dữ liệu', async () => {
    let total = 21;
    mocks.places.mockImplementation(async ({ page: n }: { page: number }) => ({ data: n === 1 ? [row('a', 'fresh')] : total > 20 ? [row('z', 'fresh')] : [], meta: { page: n, limit: 20, total }, dueCount: 0 }));
    mocks.remove.mockImplementation(async () => {
      total = 20;
      return row('z', 'fresh');
    });
    const c = await mount(<PlacesCard role="ADMIN" />);
    click(byText(c, 'button', 'Trang sau'));
    await flush();
    click(byText(c, 'button', /^Xoá$/));
    await flush();
    answerConfirm(true);
    await flush(12);
    expect(c.textContent).toContain('Địa điểm a');
    expect(c.textContent).not.toContain('Chưa có địa điểm nào');
  });

  it('nhân viên chỉ xem và chép thẻ', async () => {
    const c = await mount(<PlacesCard role="STAFF" />);
    for (const t of ['Thêm địa điểm', 'Sửa', 'Xoá']) expect(byText(c, 'button', new RegExp(`^${t}$`))).toBeNull();
    click(byText(c, 'button', 'Chép thẻ'));
    await flush();
    expect(mocks.copy).toHaveBeenCalledWith('<p>{{place:dia-diem-a}}</p>');
  });

  it('thêm địa điểm: slug tự điền, đủ ô bắt buộc mới lưu được, mọi ô có nhãn', async () => {
    mocks.create.mockResolvedValue(row('c', 'unchecked'));
    const c = await mount(<PlacesCard role="ADMIN" />);
    click(byText(c, 'button', 'Thêm địa điểm'));
    await flush();
    expect(unlabeledFields(c)).toEqual([]);
    const input = (label: string) => Array.from(c.querySelectorAll('label')).find((l) => l.textContent?.startsWith(label))!.querySelector('input, textarea');
    typeInto(input('Tên địa điểm'), 'Chợ Giả A');
    const save = () => byText(c, 'button', 'Lưu địa điểm') as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    typeInto(input('Khu vực'), 'Đà Lạt');
    typeInto(input('Loại'), 'Chợ');
    typeInto(input('Ghi chú'), 'Nên đi buổi sáng.');
    expect(save().disabled).toBe(false);
    click(save());
    await flush();
    expect(mocks.create.mock.calls[0]![0]).toMatchObject({ slug: 'cho-gia-a', name: 'Chợ Giả A', area: 'Đà Lạt', kind: 'Chợ', warnAck: [] });
  });
});

describe('Cẩm nang theo cờ địa điểm', () => {
  it('cờ tắt: không có bảng Địa điểm, không gọi API địa điểm', async () => {
    mocks.on.value = false;
    const c = await mount(<ArticlesCard role="ADMIN" board="places" />);
    expect(byText(c, 'button', 'Thêm địa điểm')).toBeNull();
    expect(mocks.places).not.toHaveBeenCalled();
  });

  it('cờ bật: mở bảng Địa điểm', async () => {
    const c = await mount(<ArticlesCard role="ADMIN" board="places" />);
    expect(byText(c, 'button', 'Thêm địa điểm')).not.toBeNull();
    expect(c.querySelector('[aria-label="Danh sách bài"]')).toBeNull();
  });

  it('cờ bật: soạn bài báo thẻ gõ sai và địa điểm chưa kiểm', async () => {
    mocks.bySlugs.mockResolvedValue(page([row('b', 'unchecked')]));
    const c = await mount(<ArticlesCard role="ADMIN" />);
    click(byText(c, 'button', 'Viết bài mới'));
    await flush();
    typeInto(c.querySelector('textarea[aria-label="Nội dung (HTML)"]'), '<p>{{place:dia-diem-b}}</p><p>{{place:go-sai}}</p>');
    await flush();
    expect(mocks.bySlugs).toHaveBeenLastCalledWith(['dia-diem-b', 'go-sai']);
    expect(c.textContent).toContain('Không có địa điểm: go-sai.');
    expect(c.textContent).toContain('Chưa kiểm nên khách chưa thấy: dia-diem-b.');
  });

  it.each(['<p>{{place:a}</p>', '<p>{{ place:a}}</p>', '<ul><li>{{place:a}}</li></ul>', '<p>{{place:a}} {{place:b}}</p>', '<p>{{place:SAI}}</p>'])('cờ bật: báo thẻ gõ sai hoặc đặt sai chỗ: %s', async (html) => {
    const c = await mount(<ArticlesCard role="ADMIN" />);
    click(byText(c, 'button', 'Viết bài mới'));
    await flush();
    typeInto(c.querySelector('textarea[aria-label="Nội dung (HTML)"]'), html);
    await flush();
    expect(c.textContent).toContain('khách không thấy. Mỗi thẻ phải đứng riêng một dòng');
  });
});
