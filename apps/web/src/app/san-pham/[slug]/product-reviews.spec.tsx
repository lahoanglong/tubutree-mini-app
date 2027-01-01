// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { reviewListKey } from '@tubutree/app-core/commerce/review-filter';
import { byText, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { accessibleName, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { fillCopy } from '@tubutree/app-core/shop-copy';

// R8: mỗi lần mua (đơn) một đánh giá. Web theo đúng luật của Mini App: nút đầu mục viết cho đơn còn viết được, đánh
// giá đã có sửa ở đúng dòng của nó, chỉ đánh giá đầu tiên của sản phẩm được hứa Điểm Xanh.

const mocks = vi.hoisted(() => ({
  auth: { status: 'authenticated', initialized: true, sessionUnavailable: false } as Record<string, unknown>,
  search: '',
  list: null as unknown,
  /** Kết quả riêng của một chip (Error để báo lỗi, Promise để giữ ở trạng thái chờ); thiếu thì lọc `list` như máy chủ. */
  filtered: {} as Record<string, unknown>,
  /** Trang sau trang đầu theo `<chip>@<cursor>` (Error để báo lỗi). */
  pages: {} as Record<string, unknown>,
  /** Máy chủ giả có thứ tự (thay `list`/`pages`) cho ca nhiều trang. */
  serve: null as null | ((filter: number | string, cursor?: string) => unknown),
  listCalls: [] as unknown[],
  /** Lời gọi có `sort` (W162): chỉ ghi khi khác mặc định, để `listCalls` của các ca cũ không đổi. */
  sortCalls: [] as { filter: number | string; cursor: string | null; sort: string }[],
  /** Trả lời của máy chủ giả cho `sort` (khoá `<sort>` hoặc `<sort>@<cursor>`); thiếu thì sắp `list` theo sao. */
  sorted: {} as Record<string, unknown>,
  elig: null as unknown,
  mine: {} as Record<string, unknown>,
  myCalls: [] as string[],
  eligCalls: 0,
  saved: [] as { slug: string; body: Record<string, unknown> }[],
  saveResult: { id: 'new', updated: false, pointsEarned: 0 } as unknown,
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(mocks.search) }));
vi.mock('@/components/evidence-upload', () => ({
  EvidenceUpload: ({
    value,
    onChange,
    onBusyChange,
    disabled,
    label,
  }: {
    value: string[];
    onChange: (v: string[]) => void;
    onBusyChange?: (busy: boolean) => void;
    disabled?: boolean;
    label: string;
  }) => (
    <>
      <button type="button" className="min-h-11" aria-disabled={disabled || undefined} onClick={() => !disabled && onChange([...value, 'data:image/jpeg;base64,AAAA'])}>
        {label} ({value.length})
      </button>
      <button type="button" className="min-h-11" onClick={() => onBusyChange?.(true)}>
        Bắt đầu tải ảnh thử
      </button>
      <button
        type="button"
        className="min-h-11"
        onClick={() => {
          onChange([...value, 'data:image/jpeg;base64,XONG']);
          onBusyChange?.(false);
        }}
      >
        Tải xong ảnh thử
      </button>
    </>
  ),
}));
vi.mock('@/lib/reviews-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/reviews-client')>()),
  // Cờ chữ ký tải tắt: video đi tới Cloudinary (giả) như trước W217.
  requestReviewUploadSignature: async () => ({ enabled: false }),
  fetchProductReviews: async (_slug: string, filter: number | string = 'all', cursor?: string, sort?: string) => {
    if (sort && sort !== 'newest') {
      mocks.sortCalls.push({ filter, cursor: cursor ?? null, sort });
      const own = mocks.sorted[cursor ? `${sort}@${cursor}` : sort];
      if (own) return own;
      const all = mocks.list as { items: { rating: number; images: string[]; videoUrl: string | null }[] };
      const items = all.items
        .filter((r) => filter === 'all' || (filter === 'photo' ? r.images.length > 0 : filter === 'video' ? Boolean(r.videoUrl) : r.rating === filter))
        .sort((a, b) => (sort === 'rating_desc' ? b.rating - a.rating : a.rating - b.rating));
      return { ...all, items };
    }
    if (mocks.serve) {
      mocks.listCalls.push(cursor ? `${filter}@${cursor}` : filter);
      const out = await mocks.serve(filter, cursor);
      if (out instanceof Error) throw out;
      return out;
    }
    if (cursor) {
      mocks.listCalls.push(`${filter}@${cursor}`);
      const page = mocks.pages[`${filter}@${cursor}`];
      if (page instanceof Error) throw page;
      return page;
    }
    mocks.listCalls.push(filter);
    if (filter === 'all') return mocks.list;
    const own = mocks.filtered[String(filter)];
    if (own instanceof Error) throw own;
    if (own) return own;
    const all = mocks.list as { items: { rating: number; images: string[]; videoUrl: string | null }[] };
    const items = all.items.filter((r) => (filter === 'photo' ? r.images.length > 0 : filter === 'video' ? Boolean(r.videoUrl) : r.rating === filter));
    return { ...all, items };
  },
  fetchCanReview: async () => {
    mocks.eligCalls += 1;
    if (mocks.elig instanceof Error) throw mocks.elig;
    return mocks.elig;
  },
  fetchMyReview: async (id: string) => {
    mocks.myCalls.push(id);
    const r = mocks.mine[id];
    if (r instanceof Error) throw r;
    return r;
  },
  saveReview: async (slug: string, body: Record<string, unknown>) => {
    mocks.saved.push({ slug, body });
    if (mocks.saveResult instanceof Error) throw mocks.saveResult;
    return mocks.saveResult;
  },
}));

import { ProductReviews, Stars } from './product-reviews';

// Form viết/sửa và khung xem ảnh là chunk tải lười (next/dynamic): nạp sẵn để lần mở đầu tiên của tệp không phụ thuộc thời gian biên dịch mô-đun của vitest.
beforeAll(async () => {
  await Promise.all([import('./review-editor'), import('./review-video-upload'), import('@/components/review-media-lightbox')]);
});

const review = (id: string, rating: number, extra: Record<string, unknown> = {}) => ({
  id,
  rating,
  author: `Khách ${id}`,
  avatar: null,
  comment: `Nhận xét ${id}`,
  images: [],
  videoUrl: null,
  verifiedPurchase: true,
  createdAt: '2026-09-01T00:00:00.000Z',
  ...extra,
});
const LIST = {
  count: 3,
  average: 4.3,
  videoCount: 0,
  distribution: { '5': 2, '3': 1 },
  items: [review('a', 5), review('b', 5), review('c', 3, { images: ['/reviews/c/images/0?v=1'] })],
};
const O1 = { orderId: 'o1', code: 'TB0001', deliveredAt: '2026-08-01T00:00:00.000Z' };
const O2 = { orderId: 'o2', code: 'TB0002', deliveredAt: '2026-09-10T00:00:00.000Z' };
const REF_A = { id: 'a', orderId: 'o1', orderCode: 'TB0001', rating: 5, createdAt: '2026-08-05T00:00:00.000Z', isVisible: true };
const REF_B = { id: 'b', orderId: 'o2', orderCode: 'TB0002', rating: 5, createdAt: '2026-09-12T00:00:00.000Z', isVisible: true };
const MINE_A = { id: 'a', orderId: 'o1', rating: 4, comment: 'Dùng ổn', images: ['data:image/jpeg;base64,OLD'], videoUrl: 'https://res.cloudinary.com/x/v.mp4', isVisible: true };
const MINE_B = { id: 'b', orderId: 'o2', rating: 3, comment: 'Lần này hơi khô', images: [], videoUrl: null, isVisible: true };
const ELIG_NEW = { canReview: true, reason: null, rewardAvailable: true, purchaseCount: 1, reviewableOrders: [O1], myReviews: [] };
const ELIG_REPEAT = { canReview: true, reason: null, rewardAvailable: false, purchaseCount: 2, reviewableOrders: [O2], myReviews: [REF_A] };
const ELIG_ALL = { canReview: false, reason: 'ALL_REVIEWED', rewardAvailable: false, purchaseCount: 2, reviewableOrders: [], myReviews: [REF_B, REF_A] };
const REWARD_ALREADY_GIVEN = 'Đã cộng Điểm Xanh cho đánh giá đầu của món này, lần này không cộng nữa.';
const EDIT_HINT = 'Chỉ đánh giá đầu tiên của mỗi sản phẩm được cộng Điểm Xanh.';

let mounted: Rendered[] = [];
/**
 * Mặc định mở luôn danh sách đầy đủ (bấm "Xem thêm đánh giá" của phần thu gọn) vì phần lớn ca dưới đây kiểm danh sách, chip lọc và phân trang;
 * `collapsed` giữ phần thu gọn (tóm tắt + 2 đánh giá chọn sẵn) như lúc khách vừa vào trang.
 */
const mount = async ({ collapsed = false }: { collapsed?: boolean } = {}) => {
  const r = render(<ProductReviews slug="nuoc-rua-chen" />);
  mounted.push(r);
  await flush(8);
  const more = r.container.querySelector('[data-testid="reviews-more"]');
  if (!collapsed && more) {
    click(more);
    await flush(4);
  }
  return r.container;
};
const button = (c: HTMLElement, text: string | RegExp) => byText(c, 'button', text);
/** Bấm chip lọc rồi đợi kết quả máy chủ của chip đó. */
const pick = async (c: HTMLElement, text: string | RegExp) => {
  click(button(c, text));
  await flush(8);
};
const buttonNamed = (c: HTMLElement, name: string) => c.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
const form = (c: HTMLElement) => c.querySelector('form');
const configureVideo = () => {
  vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', 'demo');
  vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET', 'reviews');
};
const pickVideo = (c: HTMLElement) => {
  const input = c.querySelector<HTMLInputElement>('input[type="file"][accept="video/*"]')!;
  Object.defineProperty(input, 'files', { value: [new File(['x'], 'v.mp4', { type: 'video/mp4' })], configurable: true });
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
const star = (c: HTMLElement, n: number) => c.querySelector<HTMLButtonElement>(`[role="radiogroup"] button[aria-label="${n} sao"]`);

beforeEach(() => {
  mocks.auth = { status: 'authenticated', initialized: true, sessionUnavailable: false };
  mocks.search = '';
  mocks.list = structuredClone(LIST);
  mocks.filtered = {};
  mocks.pages = {};
  mocks.serve = null;
  mocks.listCalls = [];
  mocks.sortCalls = [];
  mocks.sorted = {};
  mocks.elig = structuredClone(ELIG_REPEAT);
  mocks.mine = { a: structuredClone(MINE_A), b: structuredClone(MINE_B) };
  mocks.myCalls = [];
  mocks.eligCalls = 0;
  mocks.saved = [];
  mocks.saveResult = { id: 'new', updated: false, pointsEarned: 0 };
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('ProductReviews (web) — danh sách công khai', () => {
  it('tiêu đề kèm số đánh giá, điểm trung bình, phân bổ sao và mọi đánh giá đang hiện; ảnh API ghép gốc API', async () => {
    const c = await mount();
    expect(c.querySelector('h2')?.textContent).toBe('Đánh giá (3)');
    expect(c.textContent).toContain('4,3');
    expect(c.querySelectorAll('li.border-t')).toHaveLength(3);
    expect(c.querySelector('[aria-label="Phân bổ số sao"]')?.textContent).toContain('5');
    expect(c.querySelector<HTMLImageElement>('button[aria-label="Xem ảnh đánh giá 1"] img')!.src).toMatch(/\/reviews\/c\/images\/0\?v=1$/);
  });

  describe('W42B: xem ảnh/video đánh giá toàn màn hình', () => {
    const lightbox = () => document.querySelector<HTMLElement>('[data-testid="review-lightbox"]');
    const closeLightbox = () => click(document.querySelector('[data-testid="review-lightbox"] button[aria-label="Đóng"]'));

    it('bấm ảnh mở lightbox ở đúng ảnh; × đóng', async () => {
      const c = await mount();
      expect(lightbox()).toBeNull();
      click(c.querySelector('button[aria-label="Xem ảnh đánh giá 1"]'));
      const box = lightbox()!;
      expect(box).not.toBeNull();
      expect(box.getAttribute('role')).toBe('dialog');
      expect(box.getAttribute('aria-modal')).toBe('true');
      expect(box.className).toContain('review-lightbox');
      expect(box.querySelector<HTMLImageElement>('img')!.src).toMatch(/\/reviews\/c\/images\/0\?v=1$/);
      expect(box.querySelector('[aria-live="polite"]')!.textContent).toBe('1 / 1');
      closeLightbox();
      expect(lightbox()).toBeNull();
    });

    it('chỉ có một tệp thì không có nút Trước/Sau; Esc đóng', async () => {
      const c = await mount();
      click(c.querySelector('button[aria-label="Xem ảnh đánh giá 1"]'));
      expect(lightbox()!.querySelector('button[aria-label="Tệp trước"]')).toBeNull();
      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(lightbox()).toBeNull();
    });
  });

  it('W40A: mục Đánh giá vẽ số đều (tabular-nums) và ngôi sao chọn co khi nhấn (tubu-press)', async () => {
    const c = await mount();
    expect(c.querySelector('section#danh-gia')!.className).toContain('tabular-nums');
    click(button(c, 'Viết đánh giá'));
    await flush();
    expect(star(c, 3)!.className).toContain('tubu-press');
  });

  it('ngôi sao chưa tô dùng --color-border-strong (đủ tương phản 3:1 với nền), không còn stone-200', async () => {
    const c = await mount();
    const cls = Array.from(c.querySelectorAll('svg')).map((s) => s.getAttribute('class') ?? '');
    expect(cls.some((k) => k.includes('--color-border-strong'))).toBe(true);
    expect(cls.some((k) => k.includes('stone-200'))).toBe(false);
  });

  it('hơn 5 đánh giá: hiện 5 rồi "Xem thêm đánh giá"; hiện hết mà không còn trang thì ẩn nút, không gọi trang kế', async () => {
    mocks.list = { ...LIST, count: 7, items: Array.from({ length: 7 }, (_, i) => review(`r${i}`, 5)) };
    const c = await mount();
    expect(c.querySelectorAll('li.border-t')).toHaveLength(5);
    click(button(c, 'Xem thêm đánh giá'));
    expect(c.querySelectorAll('li.border-t')).toHaveLength(7);
    expect(button(c, 'Xem thêm đánh giá')).toBeFalsy();
    expect(mocks.listCalls).toEqual(['all']);
  });

  // Phân trang con trỏ: mỗi trang máy chủ 100 dòng kèm nextCursor; mock dùng trang nhỏ để thấy chỗ nối.
  describe('"Xem thêm đánh giá": tải trang kế bằng nextCursor', () => {
    const FIRST = Array.from({ length: 6 }, (_, i) => review(`p${i}`, 5));
    const SECOND = [review('q0', 4), review('q1', 4), review('q2', 4)];
    const PAGED = { ...LIST, count: 9, distribution: { '5': 6, '4': 3 } };
    const shown = (c: HTMLElement) => Array.from(c.querySelectorAll('li.border-t p')).map((p) => p.textContent);
    const settle = async (c: HTMLElement, text: string) => {
      for (let n = 0; n < 40 && !c.textContent!.includes(text); n++) await flush();
    };

    it('hết dòng đã tải thì gọi trang kế đúng con trỏ, nối vào cuối, dòng cũ giữ nguyên; hết trang thì ẩn nút', async () => {
      mocks.list = { ...PAGED, items: FIRST, nextCursor: 'c1' };
      mocks.pages = { 'all@c1': { ...PAGED, items: SECOND, nextCursor: null } };
      const c = await mount();
      expect(shown(c)).toEqual(['Nhận xét p0', 'Nhận xét p1', 'Nhận xét p2', 'Nhận xét p3', 'Nhận xét p4']);
      click(button(c, 'Xem thêm đánh giá'));
      await settle(c, 'Nhận xét q2');
      expect(mocks.listCalls).toEqual(['all', 'all@c1']);
      expect(shown(c)).toEqual([...FIRST, ...SECOND].map((r) => `Nhận xét ${r.id}`));
      expect(button(c, 'Xem thêm đánh giá')).toBeFalsy();
    });

    it('chip lọc: trang kế gửi kèm chip và con trỏ của chip; đổi chip về trang đầu', async () => {
      mocks.list = { ...PAGED, items: FIRST, nextCursor: 'c1' };
      mocks.filtered = { '4': { ...PAGED, items: SECOND, nextCursor: 'k1' } };
      mocks.pages = { 'all@c1': { ...PAGED, items: SECOND, nextCursor: null }, '4@k1': { ...PAGED, items: [review('q9', 4)], nextCursor: null } };
      const c = await mount();
      click(button(c, 'Xem thêm đánh giá'));
      await settle(c, 'Nhận xét q2');
      await pick(c, '4 sao');
      expect(shown(c)).toEqual(['Nhận xét q0', 'Nhận xét q1', 'Nhận xét q2']);
      click(button(c, 'Xem thêm đánh giá'));
      await settle(c, 'Nhận xét q9');
      expect(mocks.listCalls).toContain('4@k1');
      expect(shown(c)).toEqual(['Nhận xét q0', 'Nhận xét q1', 'Nhận xét q2', 'Nhận xét q9']);
      await pick(c, 'Tất cả');
      expect(shown(c)).toEqual(['Nhận xét p0', 'Nhận xét p1', 'Nhận xét p2', 'Nhận xét p3', 'Nhận xét p4']);
      expect(button(c, 'Xem thêm đánh giá')).toBeTruthy();
    });

    /** Máy chủ giả có thứ tự: trang `size` dòng, con trỏ là id dòng cuối, như keyset của API. */
    const server = (rows: () => ReturnType<typeof review>[], size = 6) => (_f: number | string, cursor?: string) => {
      const all = rows();
      const start = cursor ? all.findIndex((r) => r.id === cursor) + 1 : 0;
      const items = all.slice(start, start + size);
      return { ...PAGED, count: all.length, items, nextCursor: start + size < all.length ? items.at(-1)!.id : null };
    };
    const ROWS = Array.from({ length: 15 }, (_, i) => review(`r${i}`, 5));
    const ids = (list: string[]) => list.map((id) => `Nhận xét ${id}`);

    it('nhiều trang: mỗi lần bấm tải thêm khi dòng đã tải không đủ; đang tải thì nút quay và không nhận bấm; trang cuối thì ẩn nút', async () => {
      let release: () => void = () => undefined;
      const base = server(() => ROWS);
      mocks.serve = (f, cursor) => (cursor === 'r5' ? new Promise((r) => (release = () => r(base(f, cursor)))) : base(f, cursor));
      const c = await mount();
      click(button(c, 'Xem thêm đánh giá'));
      await flush(4);
      const busy = button(c, 'Xem thêm đánh giá')!;
      expect(busy.getAttribute('aria-busy')).toBe('true');
      expect(busy.querySelector('svg.animate-spin')).not.toBeNull();
      click(busy);
      await flush(4);
      expect(mocks.listCalls).toEqual(['all', 'all@r5']);
      await act(async () => release());
      await settle(c, 'Nhận xét r9');
      expect(shown(c)).toEqual(ids(ROWS.slice(0, 10).map((r) => r.id)));
      expect(button(c, 'Xem thêm đánh giá')!.querySelector('svg.animate-spin')).toBeNull();
      click(button(c, 'Xem thêm đánh giá'));
      await settle(c, 'Nhận xét r14');
      expect(mocks.listCalls).toEqual(['all', 'all@r5', 'all@r11']);
      expect(shown(c)).toEqual(ids(ROWS.map((r) => r.id)));
      expect(button(c, 'Xem thêm đánh giá')).toBeFalsy();
    });

    it('trang đầu tải lại có đánh giá mới (dòng cuối đổi): các trang sau tải lại từ con trỏ mới, đủ số dòng đang hiện', async () => {
      let rows = ROWS;
      mocks.serve = server(() => rows);
      const c = await mount();
      click(button(c, 'Xem thêm đánh giá'));
      await settle(c, 'Nhận xét r9');
      click(button(c, 'Xem thêm đánh giá'));
      await settle(c, 'Nhận xét r14');
      rows = [review('moi', 5), ...ROWS];
      try {
        await act(async () => {
          focusManager.setFocused(false);
          focusManager.setFocused(true);
        });
        const want = ids(['moi', ...ROWS.slice(0, 14).map((r) => r.id)]);
        for (let n = 0; n < 60 && JSON.stringify(shown(c)) !== JSON.stringify(want); n++) await flush();
        expect(shown(c)).toEqual(want);
        expect(mocks.listCalls).toEqual(expect.arrayContaining(['all@r4', 'all@r10']));
      } finally {
        focusManager.setFocused(undefined);
      }
    });

    it('lỗi tải lại nền khi còn dòng đã tải chưa hiện: vẫn có nút "Xem thêm đánh giá", không thay bằng báo lỗi', async () => {
      let fail = false;
      const ok = server(() => ROWS);
      mocks.serve = (f, cursor) => (cursor && fail ? new Error('mất mạng') : ok(f, cursor));
      const c = await mount();
      click(button(c, 'Xem thêm đánh giá'));
      await settle(c, 'Nhận xét r9');
      fail = true;
      try {
        await act(async () => {
          focusManager.setFocused(false);
          focusManager.setFocused(true);
        });
        for (let n = 0; n < 40 && mocks.listCalls.filter((x) => x === 'all@r5').length < 2; n++) await flush();
        await flush(8);
        expect(mocks.listCalls.filter((x) => x === 'all@r5')).toHaveLength(2);
        expect(shown(c)).toHaveLength(10);
        expect(c.textContent).not.toContain('Không tải được đánh giá.');
        expect(button(c, 'Xem thêm đánh giá')).toBeTruthy();
      } finally {
        focusManager.setFocused(undefined);
      }
    });

    it('trang kế tải lỗi: dòng đang hiện giữ nguyên, "Không tải được đánh giá." kèm Thử lại; thử lại thì nối trang kế', async () => {
      mocks.list = { ...PAGED, items: FIRST, nextCursor: 'c1' };
      mocks.pages = { 'all@c1': new Error('mất mạng') };
      const c = await mount();
      click(button(c, 'Xem thêm đánh giá'));
      await settle(c, 'Không tải được đánh giá.');
      expect(shown(c)).toEqual(FIRST.map((r) => `Nhận xét ${r.id}`));
      mocks.pages = { 'all@c1': { ...PAGED, items: SECOND, nextCursor: null } };
      click(button(c, 'Thử lại'));
      await settle(c, 'Nhận xét q2');
      expect(shown(c)).toHaveLength(9);
      expect(c.textContent).not.toContain('Không tải được đánh giá.');
    });
  });

  it('lọc 2 sao và 1 sao: chỉ còn đúng đánh giá mức đó; mức không có đánh giá (số 0) không có chip', async () => {
    mocks.list = { ...LIST, count: 4, distribution: { '5': 1, '2': 2, '1': 1 }, items: [review('s5', 5), review('s2', 2), review('s2b', 2), review('s1', 1)] };
    const c = await mount();
    await pick(c, '2 sao');
    expect(c.querySelectorAll('li.border-t')).toHaveLength(2);
    expect(button(c, '2 sao')!.getAttribute('aria-pressed')).toBe('true');
    await pick(c, '1 sao');
    expect(c.querySelectorAll('li.border-t')).toHaveLength(1);
    expect(c.textContent).toContain('Nhận xét s1');
    expect(button(c, '4 sao')).toBeFalsy();
    expect(button(c, '3 sao')).toBeFalsy();
  });

  it('hàng chip lọc như Mini App: Tất cả (chọn sẵn), các mức sao có đánh giá (mức số 0 ẩn), Có ảnh; chọn chip thì chỉ còn đánh giá khớp', async () => {
    const c = await mount();
    const chips = () => Array.from(c.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'));
    expect(chips().map((b) => b.textContent)).toEqual(['Tất cả(3)', '5 sao(2)', '3 sao(1)', 'Có ảnh']);
    expect(chips()[0]!.getAttribute('aria-pressed')).toBe('true');
    await pick(c, '5 sao');
    expect(c.querySelectorAll('li.border-t')).toHaveLength(2);
    expect(button(c, '5 sao')!.getAttribute('aria-pressed')).toBe('true');
    await pick(c, 'Có ảnh');
    expect(c.querySelectorAll('li.border-t')).toHaveLength(1);
    expect(button(c, '4 sao')).toBeFalsy();
  });

  it('chip "Có ảnh" luôn hiện; chọn khi không có đánh giá ảnh nào: trạng thái rỗng', async () => {
    mocks.list = { ...LIST, count: 1, distribution: { '5': 1 }, items: [review('a', 5)] };
    const c = await mount();
    await pick(c, 'Có ảnh');
    expect(c.querySelectorAll('li.border-t')).toHaveLength(0);
    // Như Mini App: trạng thái rỗng dùng EmptyState inline (hình kính lúp), không phải một dòng chữ nhỏ.
    for (let n = 0; n < 40 && !c.textContent!.includes('Không có đánh giá khớp bộ lọc.'); n++) await flush();
    expect(c.textContent).toContain('Không có đánh giá khớp bộ lọc.');
    const empty = c.querySelector<HTMLElement>('.tubu-rise')!;
    expect(empty.querySelector('svg')).not.toBeNull();
    expect(empty.textContent).toBe('Không có đánh giá khớp bộ lọc.');
    expect(c.querySelector('p.text-center')).toBeNull();
  });

  it('chip "Có video" chỉ có khi sản phẩm có video; đổi bộ lọc đưa danh sách về 5 dòng đầu', async () => {
    mocks.list = { ...LIST, count: 8, videoCount: 1, items: Array.from({ length: 8 }, (_, i) => review(`r${i}`, 5, i === 6 ? { videoUrl: 'https://cdn/v.mp4' } : {})) };
    const c = await mount();
    expect(button(c, /^Có video/)!.textContent).toBe('Có video(1)');
    click(button(c, 'Xem thêm đánh giá'));
    expect(c.querySelectorAll('li.border-t')).toHaveLength(8);
    await pick(c, '5 sao');
    expect(c.querySelectorAll('li.border-t')).toHaveLength(5);
    await pick(c, /^Có video/);
    expect(c.querySelectorAll('li.border-t')).toHaveLength(1);
  });

  // Đánh giá video cuối cùng bị ẩn lúc khách đang xem chip "Có video", rồi danh sách tải lại nền (ở app thật: làm mới `['reviews', slug]` sau khi khách viết hoặc sửa
  // đánh giá). Test dùng đổi focus làm cách gọi tải lại nền; hành vi kiểm là chip không được biến mất (danh sách trống mà không chip nào sáng).
  it('đang chọn "Có video" mà video cuối cùng bị ẩn: chip ở lại ghi (0) và còn sáng, "Tất cả" mới bỏ chip', async () => {
    const withVideo = { ...LIST, count: 3, videoCount: 1, items: [review('a', 5), review('b', 5), review('v', 4, { videoUrl: 'https://cdn/v.mp4' })] };
    const gone = { ...LIST, count: 2, videoCount: 0, items: [review('a', 5), review('b', 5)] };
    let videoGone = false;
    mocks.serve = (filter) => {
      const src = videoGone ? gone : withVideo;
      return filter === 'video' ? { ...src, items: src.items.filter((r) => r.videoUrl) } : src;
    };
    const c = await mount();
    await pick(c, /^Có video/);
    expect(c.querySelectorAll('li.border-t')).toHaveLength(1);
    videoGone = true;
    try {
      await act(async () => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      await flush(8);
    } finally {
      focusManager.setFocused(undefined);
    }
    const chip = button(c, /^Có video/);
    expect(chip?.textContent).toBe('Có video(0)');
    expect(chip?.getAttribute('aria-pressed')).toBe('true');
    expect(c.textContent).toContain('Không có đánh giá khớp bộ lọc.');
    await pick(c, 'Tất cả');
    expect(button(c, /^Có video/)).toBeFalsy();
  });

  // Sản phẩm 123 đánh giá: trang đầu chỉ có 100 dòng 5 sao mới nhất. Số trên chip phải là số máy chủ đếm trên mọi đánh giá.
  it('chip ghi số máy chủ đếm (count, distribution, videoCount), không đếm 100 dòng đã tải; "Có ảnh" không ghi số', async () => {
    mocks.list = { ...LIST, count: 123, distribution: { '5': 120, '1': 3 }, videoCount: 2, items: Array.from({ length: 100 }, (_, i) => review(`n${i}`, 5)) };
    const c = await mount();
    const chips = Array.from(c.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')).map((b) => b.textContent);
    expect(chips).toEqual(['Tất cả(123)', '5 sao(120)', '1 sao(3)', 'Có ảnh', 'Có video(2)']);
  });

  it('API cũ chưa trả videoCount: chip "Có video" đếm trên các đánh giá đã tải thay vì biến mất; bấm thì hỏi máy chủ bộ lọc video', async () => {
    const { videoCount: _omit, ...old } = LIST;
    mocks.list = { ...old, items: [review('a', 5), review('v', 4, { videoUrl: 'https://cdn/v.mp4' })] };
    const c = await mount();
    expect(button(c, /^Có video/)?.textContent).toBe('Có video(1)');
    await pick(c, /^Có video/);
    expect(mocks.listCalls).toEqual(['all', 'video']);
    expect(c.querySelectorAll('li.border-t')).toHaveLength(1);
  });

  it('gửi máy chủ đúng chip: "Tất cả" không kèm bộ lọc, chip sao kèm số sao, "Có ảnh" kèm photo', async () => {
    const c = await mount();
    expect(mocks.listCalls).toEqual(['all']);
    await pick(c, '3 sao');
    await pick(c, 'Có ảnh');
    expect(mocks.listCalls).toEqual(['all', 3, 'photo']);
  });

  // Lỗi gốc: danh sách đầy đủ chỉ có 100 đánh giá mới nhất. Sản phẩm 120 đánh giá 5 sao mới + 3 đánh giá 1 sao cũ thì lọc 1 sao
  // trên 100 dòng đó ra rỗng dù phân bố sao ghi 3.
  it('100 dòng mới nhất toàn 5 sao: chip "1 sao" chờ máy chủ (không báo rỗng tạm), rồi hiện đủ 3 đánh giá 1 sao cũ', async () => {
    mocks.list = { ...LIST, count: 123, distribution: { '5': 120, '1': 3 }, items: Array.from({ length: 100 }, (_, i) => review(`n${i}`, 5)), nextCursor: 'c-n99' };
    let answer: (v: unknown) => void = () => undefined;
    mocks.filtered = { '1': new Promise((r) => (answer = r)) };
    const c = await mount();
    expect(button(c, 'Xem thêm đánh giá')).toBeTruthy();
    await pick(c, '1 sao');
    expect(c.querySelector('[aria-busy="true"]')?.textContent).toBe('Đang tải đánh giá…');
    expect(c.textContent).not.toContain('Không có đánh giá khớp bộ lọc.');
    expect(c.querySelectorAll('li.border-t')).toHaveLength(0);
    await act(async () => answer({ ...LIST, count: 123, items: [review('cu1', 1), review('cu2', 1), review('cu3', 1)], nextCursor: null }));
    await flush(8);
    expect(c.querySelectorAll('li.border-t')).toHaveLength(3);
    expect(c.textContent).toContain('Nhận xét cu3');
    expect(c.textContent).not.toContain('Không có đánh giá khớp bộ lọc.');
    expect(button(c, 'Xem thêm đánh giá')).toBeFalsy();
    expect(c.querySelector('h2')?.textContent).toBe('Đánh giá (123)');
  });

  it('chip lọc tải lỗi: "Không tải được đánh giá." kèm Thử lại, thống kê vẫn còn; thử lại thì hiện kết quả', async () => {
    mocks.filtered = { '3': new Error('mất mạng') };
    const c = await mount();
    await pick(c, '3 sao');
    expect(c.textContent).toContain('Không tải được đánh giá.');
    // Lỗi hiện sau khi bấm chip, không có gì khác báo cho trình đọc màn hình: phải là role=alert.
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Không tải được đánh giá.');
    expect(c.textContent).not.toContain('Không có đánh giá khớp bộ lọc.');
    expect(c.querySelector('h2')?.textContent).toBe('Đánh giá (3)');
    mocks.filtered = {};
    click(button(c, 'Thử lại'));
    await flush(8);
    expect(c.querySelectorAll('li.border-t')).toHaveLength(1);
    expect(c.textContent).toContain('Nhận xét c');
  });

  it('điện thoại: dải trắng riêng; "Viết đánh giá" và "Xem thêm đánh giá" là nút chữ thương hiệu, không viền như Mini App', async () => {
    mocks.list = { ...LIST, count: 7, items: Array.from({ length: 7 }, (_, i) => review(`r${i}`, 5)) };
    const c = await mount();
    const section = c.querySelector('section#danh-gia')!;
    expect(section.getAttribute('data-section')).toBe('pdp-reviews');
    expect(section.className).toContain('max-md:bg-[var(--color-bg-surface)]');
    for (const name of ['Viết đánh giá', 'Xem thêm đánh giá']) {
      const b = button(c, name)!;
      expect(b.className).toContain('max-md:bg-transparent');
      expect(b.className).toContain('max-md:border-transparent');
    }
  });

  it('chưa có đánh giá: khối chỉ còn tiêu đề và một dòng "Chưa có đánh giá" (không hình minh hoạ, không lời mời dài); khách có lần mua vẫn có nút viết', async () => {
    mocks.list = { count: 0, average: 0, distribution: {}, items: [] };
    const c = await mount();
    const empty = c.querySelector('[data-testid="pdp-reviews-empty"]')!;
    expect(empty.textContent).toBe('Chưa có đánh giá');
    expect(c.textContent).not.toContain('Hãy là người đầu tiên');
    expect(c.querySelector('svg')).toBeNull();
    expect(c.querySelector('[aria-label="Phân bổ số sao"]')).toBeNull();
    expect(c.querySelector('[data-testid="review-write"]')!.textContent).toBe('Viết đánh giá');
    expect(c.querySelector('h2')!.className).toContain('font-ui');
    expect(c.querySelector('h2')!.className).not.toContain('font-display');
  });

  it('chưa có đánh giá và khách chưa mua: chỉ một dòng, không thêm câu "cần mua để đánh giá"', async () => {
    mocks.list = { count: 0, average: 0, distribution: {}, items: [] };
    mocks.elig = { canReview: false, reason: 'NOT_PURCHASED' };
    const c = await mount();
    expect(c.querySelector('[data-testid="pdp-reviews-empty"]')).not.toBeNull();
    expect(c.textContent).not.toContain('Mua và nhận hàng để đánh giá');
    expect(c.querySelectorAll('button, a')).toHaveLength(0);
  });

  it('khách chưa đăng nhập: không hỏi can-review, không có nút hay liên kết "Viết đánh giá" (chỉ khách có lần mua đánh giá được)', async () => {
    mocks.auth = { status: 'idle', initialized: true, sessionUnavailable: false };
    mocks.search = 'danh-gia=o2';
    const c = await mount();
    expect(mocks.eligCalls).toBe(0);
    expect(byText(c, 'a', 'Viết đánh giá')).toBeNull();
    expect(button(c, 'Viết đánh giá')).toBeNull();
    expect(byText(c, 'a', 'Đăng nhập để đánh giá')).toBeNull();
    expect(form(c)).toBeNull();
  });

  it('thu gọn mặc định: tóm tắt sao + chip lọc + 2 đánh giá chọn sẵn + "Xem thêm đánh giá" (như Mini App); bấm thì mở danh sách đầy đủ và tiêu điểm về hàng chip', async () => {
    const c = await mount({ collapsed: true });
    expect(c.querySelector('[aria-label="Phân bổ số sao"]')).not.toBeNull();
    expect(c.querySelectorAll('[data-testid="review-picked"] li')).toHaveLength(2);
    expect(button(c, '5 sao')).not.toBeNull();
    const more = c.querySelector<HTMLButtonElement>('[data-testid="reviews-more"]')!;
    expect(more.textContent).toBe('Xem thêm đánh giá');
    click(more);
    await flush(4);
    expect(c.querySelector('[data-testid="review-picked"]')).toBeNull();
    expect(c.querySelectorAll('li.border-t')).toHaveLength(3);
    expect(button(c, '5 sao')).not.toBeNull();
    expect(document.activeElement).toBe(c.querySelector('[role="group"][aria-label="Lọc đánh giá"]'));
    expect(smallTouchTargets(c)).toEqual([]);
  });

  it('thu gọn: 2 đánh giá mở sẵn là đúng 2 dòng đầu máy chủ trả, để bấm "Xem thêm" danh sách không đổi chỗ', async () => {
    const items = [review('first', 5), review('second', 4), review('photo', 5, { images: ['/reviews/photo/images/0?v=1'], createdAt: '2026-12-31T00:00:00.000Z' })];
    mocks.list = { ...LIST, count: 3, items };
    const c = await mount({ collapsed: true });
    const picked = [...c.querySelectorAll('[data-testid="review-picked"] li')].map((li) => li.textContent);
    click(c.querySelector<HTMLButtonElement>('[data-testid="reviews-more"]')!);
    await flush(4);
    expect([...c.querySelectorAll('li.border-t')].slice(0, 2).map((li) => li.textContent)).toEqual(picked);
  });

  it('thu gọn, không còn chip nào đáng lọc: "Xem thêm đánh giá" đưa tiêu điểm tới danh sách', async () => {
    const items = [review('a', 5), review('b', 5), review('c', 5)];
    mocks.list = { average: 5, count: 3, photoCount: 3, videoCount: 0, distribution: { 5: 3 }, items };
    const c = await mount({ collapsed: true });
    click(c.querySelector<HTMLButtonElement>('[data-testid="reviews-more"]')!);
    await flush(4);
    expect(document.activeElement).toBe(c.querySelector('li.border-t')!.parentElement);
  });

  it('thu gọn: bấm chip mở danh sách đầy đủ theo chip đó, tiêu điểm ở lại chip vừa bấm', async () => {
    const c = await mount({ collapsed: true });
    const chip = button(c, '5 sao')!;
    chip.focus();
    click(chip);
    await flush(6);
    expect(c.querySelector('[data-testid="review-picked"]')).toBeNull();
    expect(button(c, '5 sao')!.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).not.toBe(c.querySelector('[role="group"][aria-label="Lọc đánh giá"]'));
  });

  it('chỉ có 1–2 đánh giá: thu gọn đã hiện đủ nên không có "Xem thêm đánh giá"', async () => {
    mocks.list = { ...LIST, count: 2, items: LIST.items.slice(0, 2) };
    const c = await mount({ collapsed: true });
    expect(c.querySelectorAll('[data-testid="review-picked"] li')).toHaveLength(2);
    expect(c.querySelector('[data-testid="reviews-more"]')).toBeNull();
  });

  it('bấm ảnh trong đánh giá chọn sẵn (chưa mở danh sách) vẫn mở xem ảnh', async () => {
    mocks.list = { ...LIST, items: [review('c', 5, { images: ['/reviews/c/images/0?v=1'] }), review('a', 5), review('b', 4)] };
    const c = await mount({ collapsed: true });
    click(c.querySelector('button[aria-label="Xem ảnh đánh giá 1"]'));
    expect(document.querySelector('[data-testid="review-lightbox"]')).not.toBeNull();
    click(document.querySelector('[data-testid="review-lightbox"] button[aria-label="Đóng"]'));
  });

  it('chưa mua và nhận sản phẩm: không có nút viết hay sửa, nói rõ lý do', async () => {
    mocks.elig = { canReview: false, reason: 'NOT_PURCHASED' };
    const c = await mount();
    expect(c.textContent).toContain('Mua và nhận hàng để đánh giá');
    expect(button(c, /Viết đánh giá|Sửa đánh giá/)).toBeNull();
  });
});

describe('ProductReviews (web) — mỗi lần mua một đánh giá', () => {
  it('đã đánh giá đơn cũ, còn đơn mới: "Viết đánh giá" ở đầu mục; dòng của mình có nhãn "Của bạn", mã đơn và nút sửa riêng', async () => {
    const c = await mount();
    expect(button(c, 'Viết đánh giá')).not.toBeNull();
    expect(byText(c, 'span', /^Của bạn$/)).not.toBeNull();
    expect(c.querySelectorAll('li.border-t')[0]!.textContent).toContain('Đơn TB0001');
    expect(buttonNamed(c, 'Sửa đánh giá đơn TB0001')).not.toBeNull();
  });

  it('viết cho lần mua mới: gửi kèm đơn còn viết được, nói rõ đơn nào và không hứa điểm khi đã nhận thưởng', async () => {
    const c = await mount();
    click(button(c, 'Viết đánh giá'));
    await flush();
    const f = form(c)!;
    expect(f.textContent).toContain('Bạn đã mua sản phẩm này 2 lần, mỗi lần mua được viết một đánh giá. Đánh giá này cho đơn TB0002.');
    expect(f.textContent).toContain(REWARD_ALREADY_GIVEN);
    expect(f.textContent).not.toMatch(/\+\d+ Điểm Xanh|Lần đầu đánh giá/);
    click(button(c, 'Gửi đánh giá'));
    await flush();
    expect(mocks.saved).toEqual([
      { slug: 'nuoc-rua-chen', body: { rating: 5, comment: undefined, images: undefined, videoUrl: undefined, orderId: 'o2' } },
    ]);
    expect(c.querySelector('[role="status"]')?.textContent).toBe('Đã gửi đánh giá của bạn');
    expect(form(c)).toBeNull();
  });

  it('đánh giá đầu tiên: câu gợi ý nêu điều kiện lần đầu rồi mới nêu điểm; được cộng thì báo đúng số điểm', async () => {
    configureVideo();
    mocks.elig = structuredClone(ELIG_NEW);
    mocks.saveResult = { id: 'a', updated: false, pointsEarned: 10 };
    const c = await mount();
    click(button(c, 'Viết đánh giá'));
    await flush();
    expect(form(c)!.textContent).toContain('Lần đầu đánh giá sản phẩm này: thêm video +15.000 / ảnh +10.000 Điểm Xanh (chỉ chữ +5.000). Chỉ đánh giá được khi đã mua và nhận hàng.');
    click(button(c, 'Ảnh đánh giá (0)'));
    expect(form(c)!.textContent).toContain('Lần đầu đánh giá sản phẩm này, bạn nhận +10.000 Điểm Xanh cho đánh giá có ảnh! Thêm video để được +15.000.');
    click(star(c, 4));
    typeInto(c.querySelector('textarea'), '  Dùng êm  ');
    click(button(c, 'Gửi đánh giá'));
    await flush();
    expect(mocks.saved[0]!.body).toEqual({
      rating: 4,
      comment: 'Dùng êm',
      images: ['data:image/jpeg;base64,AAAA'],
      videoUrl: undefined,
      orderId: 'o1',
    });
    expect(c.querySelector('[role="status"]')?.textContent).toBe('Cảm ơn đánh giá của bạn! Đã cộng 10 Điểm Xanh');
  });

  it('tải video lên: gửi kèm videoUrl và câu thưởng đổi sang mức video (+15.000)', async () => {
    configureVideo();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ secure_url: 'https://res.cloudinary.com/demo/v.mp4', duration: 30 }) }));
    mocks.elig = structuredClone(ELIG_NEW);
    mocks.saveResult = { id: 'a', updated: false, pointsEarned: 15 };
    const c = await mount();
    click(button(c, 'Viết đánh giá'));
    await flush(6);
    pickVideo(c);
    await flush(6);
    expect(form(c)!.textContent).toContain('Tuyệt! Lần đầu đánh giá sản phẩm này, đánh giá có video nhận +15.000 Điểm Xanh!');
    click(button(c, 'Gửi đánh giá'));
    await flush();
    expect(mocks.saved[0]!.body).toMatchObject({ videoUrl: 'https://res.cloudinary.com/demo/v.mp4', orderId: 'o1' });
  });

  it('bản build chưa cấu hình Cloudinary: không có ô chọn video và câu thưởng không mời video', async () => {
    vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', '');
    vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET', '');
    mocks.elig = structuredClone(ELIG_NEW);
    const c = await mount();
    click(button(c, 'Viết đánh giá'));
    await flush(6);
    expect(c.querySelector('input[type="file"][accept="video/*"]')).toBeNull();
    expect(form(c)!.textContent).toContain('Lần đầu đánh giá sản phẩm này: thêm ảnh +10.000 Điểm Xanh (chỉ chữ +5.000).');
    expect(form(c)!.textContent).not.toContain('video +15.000');
    click(button(c, 'Ảnh đánh giá (0)'));
    expect(form(c)!.textContent).toContain('bạn nhận +10.000 Điểm Xanh cho đánh giá có ảnh!');
    expect(form(c)!.textContent).not.toContain('Thêm video');
  });

  it('đang tải video: nút Gửi khoá (bấm hay gửi form cũng không lưu); tải xong mới gửi và kèm videoUrl', async () => {
    configureVideo();
    let finishUpload!: (res: unknown) => void;
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise((resolve) => (finishUpload = resolve))));
    mocks.elig = structuredClone(ELIG_NEW);
    mocks.saveResult = { id: 'a', updated: false, pointsEarned: 15 };
    const c = await mount();
    click(button(c, 'Viết đánh giá'));
    await flush(6);
    pickVideo(c);
    await flush(4);
    const submit = form(c)!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.disabled).toBe(true);
    expect(submit.textContent).toBe('Đang tải video…');
    click(submit);
    act(() => {
      form(c)!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(mocks.saved).toEqual([]);

    finishUpload({ ok: true, json: async () => ({ secure_url: 'https://res.cloudinary.com/demo/v.mp4', duration: 30 }) });
    await flush(6);
    expect(submit.disabled).toBe(false);
    expect(submit.textContent).toBe('Gửi đánh giá');
    click(submit);
    await flush();
    expect(mocks.saved).toHaveLength(1);
    expect(mocks.saved[0]!.body).toMatchObject({ videoUrl: 'https://res.cloudinary.com/demo/v.mp4', orderId: 'o1' });
  });

  it('tải video lỗi: nút Gửi mở lại để gửi đánh giá không video', async () => {
    configureVideo();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }));
    mocks.elig = structuredClone(ELIG_NEW);
    const c = await mount();
    click(button(c, 'Viết đánh giá'));
    await flush(6);
    pickVideo(c);
    await flush(6);
    expect(c.querySelector('[role="alert"]')?.textContent).toBe('Tải video thất bại, thử lại.');
    const submit = form(c)!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.disabled).toBe(false);
    click(submit);
    await flush();
    expect(mocks.saved[0]!.body).toMatchObject({ videoUrl: undefined, orderId: 'o1' });
  });

  it('nút "Sửa" của dòng mình: điền theo GET /reviews/:id, giữ ảnh và video cũ, lưu gửi đúng đơn của đánh giá đó', async () => {
    mocks.saveResult = { id: 'a', updated: true, pointsEarned: 10 };
    const c = await mount();
    click(buttonNamed(c, 'Sửa đánh giá đơn TB0001'));
    await flush();
    expect(mocks.myCalls).toEqual(['a']);
    const f = form(c)!;
    expect(f.getAttribute('aria-label')).toBe('Sửa đánh giá');
    expect(star(c, 4)!.getAttribute('aria-checked')).toBe('true');
    expect(c.querySelector('textarea')!.value).toBe('Dùng ổn');
    expect(button(c, 'Ảnh đánh giá (1)')).not.toBeNull();
    expect(f.textContent).toContain('Bạn đang sửa đánh giá cho đơn TB0001.');
    expect(f.textContent).toContain('Video đã gửi kèm đánh giá này được giữ nguyên.');
    expect(f.textContent).toContain(EDIT_HINT);
    click(star(c, 2));
    click(button(c, 'Lưu đánh giá'));
    await flush();
    expect(mocks.saved[0]!.body).toEqual({
      rating: 2,
      comment: 'Dùng ổn',
      images: ['data:image/jpeg;base64,OLD'],
      videoUrl: 'https://res.cloudinary.com/x/v.mp4',
      orderId: 'o1',
    });
    expect(c.querySelector('[role="status"]')?.textContent).toBe('Đã cập nhật đánh giá của bạn');
  });

  it('mọi lần mua đã có đánh giá: đầu mục là "Sửa đánh giá của bạn" mở đánh giá mới nhất', async () => {
    mocks.elig = structuredClone(ELIG_ALL);
    const c = await mount();
    expect(button(c, 'Viết đánh giá')).toBeNull();
    click(button(c, 'Sửa đánh giá của bạn'));
    await flush();
    expect(mocks.myCalls).toEqual(['b']);
    expect(c.querySelector('textarea')!.value).toBe('Lần này hơi khô');
  });

  it('không tải được đánh giá để sửa → báo lỗi và "Thử lại", không mở form trống', async () => {
    mocks.mine.a = new Error('mất mạng');
    const c = await mount();
    click(buttonNamed(c, 'Sửa đánh giá đơn TB0001'));
    await flush();
    expect(form(c)).toBeNull();
    expect(c.textContent).toContain('Không tải được đánh giá để sửa.');
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Không tải được đánh giá để sửa.');
    mocks.mine.a = structuredClone(MINE_A);
    click(button(c, 'Thử lại'));
    await flush();
    expect(c.querySelector('textarea')!.value).toBe('Dùng ổn');
  });

  it('gửi lỗi → báo lỗi của máy chủ, form vẫn mở để gửi lại', async () => {
    mocks.saveResult = new Error('Đơn này chưa giao tới bạn hoặc không có sản phẩm này nên chưa đánh giá được.');
    const c = await mount();
    click(button(c, 'Viết đánh giá'));
    await flush();
    click(button(c, 'Gửi đánh giá'));
    await flush();
    expect(c.querySelector('[role="alert"]')?.textContent).toBe('Đơn này chưa giao tới bạn hoặc không có sản phẩm này nên chưa đánh giá được.');
    expect(form(c)).not.toBeNull();
  });

  it('can-review chưa về: không có nút viết hay sửa', async () => {
    mocks.elig = new Promise(() => undefined);
    const c = await mount();
    expect(mocks.eligCalls).toBe(1);
    expect(button(c, /Viết đánh giá|Sửa/)).toBeNull();
    expect(form(c)).toBeNull();
  });

  // Gửi không kèm đơn thì máy chủ (giữ đường cho bản app cũ) sửa đè đánh giá mới nhất khi mọi lần mua đã có đánh giá.
  it('form viết mới đang mở mà can-review làm mới thành ALL_REVIEWED (vừa đánh giá ở thiết bị khác) → vẫn gửi kèm đúng đơn chốt lúc mở', async () => {
    try {
      const c = await mount();
      click(button(c, 'Viết đánh giá'));
      await flush();
      mocks.elig = structuredClone(ELIG_ALL);
      act(() => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      await flush();
      expect(mocks.eligCalls).toBe(2);
      expect(form(c)!.textContent).toContain('Đánh giá này cho đơn TB0002.');
      click(button(c, 'Gửi đánh giá'));
      await flush();
      expect(mocks.saved).toHaveLength(1);
      expect(mocks.saved[0]!.body.orderId).toBe('o2');
    } finally {
      focusManager.setFocused(undefined);
    }
  });

  it('truy cập: nút và ô nhập có tên, vùng chạm 44px (cả khi form đang mở)', async () => {
    const c = await mount();
    click(button(c, 'Viết đánh giá'));
    await flush();
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
  });
});

// R5-BUYER-2: admin ẩn đánh giá của khách (isVisible=false). Đánh giá ẩn không nằm trong danh sách công khai nên khách phải
// được nói thẳng là nó đang chờ Tubu xem xét, và lưu lại không được báo "Đã cập nhật" như thể đã đổi được gì.
describe('ProductReviews (web) — đánh giá bị Tubu ẩn (R5-BUYER-2)', () => {
  const HIDDEN_REF = { ...REF_A, isVisible: false };
  const ELIG_HIDDEN = { canReview: false, reason: 'ALL_REVIEWED', rewardAvailable: false, purchaseCount: 1, reviewableOrders: [], myReviews: [HIDDEN_REF] };
  const HIDDEN_NOTICE = 'Đánh giá cho đơn TB0001 của bạn đang được Tubu xem xét nên chưa hiện công khai. Sửa nội dung không làm nó hiện lại.';
  const SAVED_HIDDEN = 'Đã lưu. Đánh giá đang được Tubu xem xét nên chưa hiện công khai.';

  beforeEach(() => {
    mocks.list = { ...structuredClone(LIST), count: 2, items: LIST.items.filter((i) => i.id !== 'a') };
    mocks.elig = structuredClone(ELIG_HIDDEN);
    mocks.mine = { a: { ...structuredClone(MINE_A), isVisible: false } };
    mocks.saveResult = { id: 'a', updated: true, pointsEarned: 0, isVisible: false };
  });

  it('có đánh giá đang ẩn: nói rõ đang chờ Tubu xem xét, kèm đơn; vẫn có nút sửa', async () => {
    const c = await mount();
    const notice = byText(c, 'p', HIDDEN_NOTICE);
    expect(notice).not.toBeNull();
    expect(notice!.getAttribute('role')).toBe('status');
    expect(button(c, 'Sửa đánh giá của bạn')).not.toBeNull();
  });

  it('đánh giá đang hiện: không có câu nào về việc bị ẩn', async () => {
    mocks.elig = structuredClone(ELIG_ALL);
    const c = await mount();
    expect(c.textContent).not.toContain('chưa hiện công khai');
  });

  it('form sửa đánh giá ẩn nhắc lại rằng lưu không làm nó hiện; lưu xong báo "đang chờ Tubu xem xét", không báo "Đã cập nhật"', async () => {
    const c = await mount();
    click(button(c, 'Sửa đánh giá của bạn'));
    await flush();
    expect(form(c)!.textContent).toContain('Đánh giá đang chờ Tubu xem xét nên chưa hiện công khai.');
    click(button(c, 'Lưu đánh giá'));
    await flush();
    const statuses = [...c.querySelectorAll('[role="status"]')].map((n) => n.textContent);
    expect(statuses).toContain(SAVED_HIDDEN);
    expect(c.textContent).not.toContain('Đã cập nhật đánh giá của bạn');
  });

  it('máy chủ báo isVisible=false trong phản hồi lưu (can-review chưa có cờ) cũng báo đang chờ xem xét', async () => {
    mocks.elig = { ...structuredClone(ELIG_ALL), myReviews: [REF_A] };
    const c = await mount();
    click(button(c, 'Sửa đánh giá của bạn'));
    await flush();
    click(button(c, 'Lưu đánh giá'));
    await flush();
    expect(c.textContent).toContain(SAVED_HIDDEN);
    expect(c.textContent).not.toContain('Đã cập nhật đánh giá của bạn');
  });
});

// R5-BUYER-3: can-review lỗi thì khách không biết vì sao không có nút viết/sửa — phải nói và cho thử lại.
describe('ProductReviews (web) — can-review lỗi (R5-BUYER-3)', () => {
  it('báo "Chưa kiểm tra được quyền đánh giá" kèm Thử lại; thử lại được thì có nút viết đánh giá', async () => {
    mocks.elig = new Error('500');
    const c = await mount();
    const alert = c.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Chưa kiểm tra được quyền đánh giá.');
    expect(button(c, /Viết đánh giá|Sửa/)).toBeNull();

    mocks.elig = structuredClone(ELIG_NEW);
    click(button(c, 'Thử lại'));
    await flush();
    expect(button(c, 'Viết đánh giá')).not.toBeNull();
    expect(c.textContent).not.toContain('Chưa kiểm tra được quyền đánh giá.');
    expect(mocks.eligCalls).toBe(2);
  });

  it('khách chưa đăng nhập không hỏi can-review nên không có dòng lỗi', async () => {
    mocks.auth = { status: 'idle', initialized: true, sessionUnavailable: false };
    mocks.elig = new Error('500');
    const c = await mount();
    expect(c.textContent).not.toContain('Chưa kiểm tra được quyền đánh giá.');
    expect(mocks.eligCalls).toBe(0);
  });
});

describe('ProductReviews (web) — mở từ chi tiết đơn (?danh-gia=<đơn>)', () => {
  it('đơn chưa đánh giá → mở sẵn form viết cho đúng đơn đó', async () => {
    mocks.search = 'danh-gia=o2';
    const c = await mount();
    expect(form(c)?.getAttribute('aria-label')).toBe('Viết đánh giá');
    click(button(c, 'Gửi đánh giá'));
    await flush();
    expect(mocks.saved[0]!.body.orderId).toBe('o2');
  });

  it('đơn đã đánh giá → mở sửa đúng đánh giá của đơn đó', async () => {
    mocks.search = 'danh-gia=o1';
    const c = await mount();
    expect(mocks.myCalls).toEqual(['a']);
    expect(form(c)?.getAttribute('aria-label')).toBe('Sửa đánh giá');
  });

  it('đơn không có trong can-review → không mở gì', async () => {
    mocks.search = 'danh-gia=o9';
    const c = await mount();
    expect(form(c)).toBeNull();
    expect(button(c, 'Viết đánh giá')).not.toBeNull();
  });

  // Còn giữ ?danh-gia= thì quay lại hay tải lại trang mở lại form (lúc đó đã thành form sửa của đánh giá vừa gửi).
  describe('đã dùng tham số thì gỡ khỏi URL', () => {
    const PAGE = '/san-pham/nuoc-rua-chen';
    const visit = (search: string) => {
      window.history.replaceState(null, '', `${PAGE}${search}#danh-gia`);
      mocks.search = new URLSearchParams(search).toString();
    };
    afterEach(() => window.history.replaceState(null, '', '/'));

    it('mở form từ tham số → URL bỏ ?danh-gia= (giữ tham số khác và #danh-gia) bằng replaceState; tải lại trang không mở lại form', async () => {
      visit('?utm_source=zalo&danh-gia=o2');
      const lengthBefore = window.history.length;
      const c = await mount();
      expect(form(c)?.getAttribute('aria-label')).toBe('Viết đánh giá');
      expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe(`${PAGE}?utm_source=zalo#danh-gia`);
      expect(window.history.length).toBe(lengthBefore);

      click(button(c, 'Gửi đánh giá'));
      await flush();
      expect(mocks.saved[0]!.body.orderId).toBe('o2');

      mounted.forEach((m) => m.unmount());
      mounted = [];
      mocks.search = window.location.search.slice(1);
      mocks.elig = { ...structuredClone(ELIG_ALL), myReviews: [{ ...REF_B, id: 'new' }, REF_A] };
      const again = await mount();
      expect(form(again)).toBeNull();
      expect(mocks.myCalls).toEqual([]);
    });

    it('mở sửa từ tham số cũng gỡ tham số; đơn không có trong can-review cũng gỡ (đã dùng xong)', async () => {
      visit('?danh-gia=o1');
      const c = await mount();
      expect(form(c)?.getAttribute('aria-label')).toBe('Sửa đánh giá');
      expect(window.location.search).toBe('');
      mounted.forEach((m) => m.unmount());
      mounted = [];

      visit('?danh-gia=o9');
      await mount();
      expect(window.location.search).toBe('');
    });

    it('khách chưa đăng nhập: giữ tham số để đăng nhập xong quay lại đúng đơn', async () => {
      mocks.auth = { status: 'idle', initialized: true, sessionUnavailable: false };
      visit('?danh-gia=o2');
      await mount();
      expect(window.location.search).toBe('?danh-gia=o2');
    });
  });
});

describe('ProductReviews — lần dựng đầu khớp HTML máy chủ', () => {
  it('cache đã có đánh giá (dải "Đánh giá nhanh" nạp trước): lần dựng đầu chưa hiện số đánh giá, không lệch lúc hydrate', () => {
    mocks.list = LIST;
    const client = new QueryClient();
    client.setQueryData(['reviews', 'nuoc-rua-chen'], LIST);
    const html = renderToString(
      <QueryClientProvider client={client}>
        <ProductReviews slug="nuoc-rua-chen" />
      </QueryClientProvider>,
    );
    expect(html).toContain('Đánh giá');
    expect(html).not.toContain('(3)');
    expect(html).not.toContain('Nhận xét a');
    expect(html).toContain('Đang tải');
  });
});

describe('Stars: tên đọc theo vi-VN (G3 MINOR)', () => {
  it('điểm trung bình 4.4 đọc "4,4 trên 5 sao" như số đang hiện, không "4.4"', () => {
    const r = render(<Stars value={4.4} />);
    mounted.push(r);
    expect(r.container.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('4,4 trên 5 sao');
  });
  it('điểm trung bình tròn đọc "5,0 trên 5 sao" như số đang hiện, không "5"', () => {
    const r = render(<Stars value={5} />);
    mounted.push(r);
    expect(r.container.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('5,0 trên 5 sao');
  });
  it('điểm một khách chấm (spoken="score") là số nguyên: "5 trên 5 sao", không "5,0"', () => {
    const r = render(<Stars value={5} small spoken="score" />);
    mounted.push(r);
    expect(r.container.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('5 trên 5 sao');
  });
});

describe('ProductReviews (web) — form đánh giá dùng được bằng bàn phím, lỗi nói rõ và được focus (W27)', () => {
  /** Bắn keydown; trả false khi trang chặn mặc định (như fireEvent). keyCode gắn tay vì KeyboardEventInit của jsdom bỏ qua. */
  const key = (el: Element | null, init: KeyboardEventInit & { keyCode?: number }) => {
    if (!el) throw new Error('key: không thấy phần tử');
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    if (init.keyCode !== undefined) Object.defineProperty(e, 'keyCode', { value: init.keyCode });
    let ok = true;
    act(() => {
      ok = el.dispatchEvent(e);
    });
    return ok;
  };
  const tabStops = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[role="radiogroup"] [role="radio"]')).map((r) => r.tabIndex);
  const openNew = async () => {
    mocks.elig = structuredClone(ELIG_NEW);
    const c = await mount();
    click(button(c, 'Viết đánh giá'));
    await flush();
    return c;
  };

  it('hàng sao một điểm dừng Tab (sao đang chọn); mũi tên đổi sao và chuyển focus, đi vòng ở hai đầu; Home, End', async () => {
    const c = await openNew();
    expect(tabStops(c)).toEqual([-1, -1, -1, -1, 0]);
    star(c, 5)!.focus();
    key(star(c, 5), { key: 'ArrowLeft' });
    expect(star(c, 4)!.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(star(c, 4));
    key(star(c, 4), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(star(c, 3));
    key(star(c, 3), { key: 'End' });
    expect(star(c, 5)!.getAttribute('aria-checked')).toBe('true');
    key(star(c, 5), { key: 'ArrowRight' });
    expect(star(c, 1)!.getAttribute('aria-checked')).toBe('true');
    key(star(c, 1), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(star(c, 2));
    key(star(c, 2), { key: 'Home' });
    expect(star(c, 1)!.getAttribute('aria-checked')).toBe('true');
    expect(tabStops(c)).toEqual([0, -1, -1, -1, -1]);
    key(star(c, 1), { key: 'ArrowRight', altKey: true });
    expect(star(c, 1)!.getAttribute('aria-checked')).toBe('true');
  });

  it('Enter của bộ gõ tiếng Việt (isComposing, keyCode 229) không bấm nút sao hay nút Gửi; ô nhận xét để bộ gõ tự xử lý', async () => {
    const c = await openNew();
    expect(key(star(c, 3), { key: 'Enter', keyCode: 229 })).toBe(false);
    expect(key(button(c, 'Gửi đánh giá'), { key: 'Enter', isComposing: true })).toBe(false);
    expect(key(star(c, 3), { key: 'Enter', keyCode: 13 })).toBe(true);
    expect(key(c.querySelector('textarea'), { key: 'Enter', keyCode: 229 })).toBe(true);
    expect(mocks.saved).toEqual([]);
  });

  it('Ctrl+Enter hoặc ⌘+Enter trong ô nhận xét gửi đánh giá; lúc bộ gõ đang chốt chữ thì không', async () => {
    const c = await openNew();
    const box = c.querySelector('textarea')!;
    expect(box.getAttribute('aria-keyshortcuts')).toBe('Control+Enter Meta+Enter');
    typeInto(box, 'Dùng êm');
    key(box, { key: 'Enter', ctrlKey: true, isComposing: true });
    key(box, { key: 'Enter', metaKey: true, keyCode: 229 });
    key(box, { key: 'Enter', keyCode: 13 });
    await flush();
    expect(mocks.saved).toEqual([]);
    expect(key(box, { key: 'Enter', metaKey: true, keyCode: 13 })).toBe(false);
    await flush();
    expect(mocks.saved.map((s) => s.body.comment)).toEqual(['Dùng êm']);
  });

  it('bấm Gửi hai lần cùng nhịp rồi Ctrl+Enter: chỉ một lần gửi', async () => {
    let finish!: (v: unknown) => void;
    mocks.saveResult = new Promise((r) => (finish = r));
    const c = await openNew();
    const submit = button(c, 'Gửi đánh giá')!;
    act(() => {
      submit.click();
      submit.click();
    });
    key(c.querySelector('textarea'), { key: 'Enter', ctrlKey: true });
    await flush();
    expect(mocks.saved).toHaveLength(1);
    finish({ id: 'a', updated: false, pointsEarned: 0 });
    await flush();
    expect(c.querySelector('[role="status"]')?.textContent).toBe('Đã gửi đánh giá của bạn');
  });

  it('đang gửi: nút Gửi báo aria-busy + aria-disabled nhưng không `disabled` (giữ focus); bấm thêm không gửi lần nữa', async () => {
    let finish!: (v: unknown) => void;
    mocks.saveResult = new Promise((r) => (finish = r));
    const c = await openNew();
    const submit = c.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.hasAttribute('aria-busy')).toBe(false);
    expect(submit.hasAttribute('aria-disabled')).toBe(false);
    submit.focus();
    click(submit);
    await flush();
    expect(submit.textContent).toBe('Đang gửi…');
    expect(submit.getAttribute('aria-busy')).toBe('true');
    expect(submit.getAttribute('aria-disabled')).toBe('true');
    expect(submit.disabled).toBe(false);
    expect(document.activeElement).toBe(submit);
    click(submit);
    await flush();
    expect(mocks.saved).toHaveLength(1);
    finish({ id: 'a', updated: false, pointsEarned: 0 });
    await flush();
    expect(form(c)).toBeNull();
  });

  it('gửi lỗi: nút Gửi hết bận (bỏ aria-busy và aria-disabled), nhãn về "Gửi đánh giá" để gửi lại', async () => {
    let fail!: (e: Error) => void;
    mocks.saveResult = new Promise((_, reject) => (fail = reject));
    const c = await openNew();
    const submit = c.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    click(submit);
    await flush();
    expect(submit.getAttribute('aria-busy')).toBe('true');
    fail(new Error('Đơn này chưa giao tới bạn hoặc không có sản phẩm này nên chưa đánh giá được.'));
    await flush();
    expect(submit.hasAttribute('aria-busy')).toBe(false);
    expect(submit.hasAttribute('aria-disabled')).toBe(false);
    expect(submit.textContent).toBe('Gửi đánh giá');
  });

  it('gửi xong làm mới số dư Điểm Xanh (khoá [\'loyalty\']) như Mini App và thẻ nhắc đánh giá trong hộp thông báo (khoá [\'review-reminder\']): không để số dư hay thẻ cũ', async () => {
    mocks.elig = structuredClone(ELIG_NEW);
    mocks.saveResult = { id: 'a', updated: false, pointsEarned: 15 };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const invalidate = vi.spyOn(qc, 'invalidateQueries');
    const r = render(<ProductReviews slug="nuoc-rua-chen" />, qc);
    mounted.push(r);
    await flush(8);
    click(button(r.container, 'Viết đánh giá'));
    await flush();
    expect(invalidate).not.toHaveBeenCalled();
    click(button(r.container, 'Gửi đánh giá'));
    await flush();
    expect(mocks.saved).toHaveLength(1);
    const keys = invalidate.mock.calls.map(([f]) => JSON.stringify(f?.queryKey));
    expect(keys).toContain(JSON.stringify(['loyalty']));
    expect(keys).toContain(JSON.stringify(['reviews', 'nuoc-rua-chen']));
    expect(keys).toContain(JSON.stringify(['review-reminder']));
  });

  it('lỗi máy chủ: câu lỗi role=alert được focus để trình đọc đọc ngay; sửa xong gửi lại được', async () => {
    mocks.saveResult = new Error('Đơn này chưa giao tới bạn hoặc không có sản phẩm này nên chưa đánh giá được.');
    const c = await openNew();
    click(button(c, 'Gửi đánh giá'));
    await flush();
    const alert = c.querySelector<HTMLElement>('[role="alert"]')!;
    expect(alert.textContent).toBe('Đơn này chưa giao tới bạn hoặc không có sản phẩm này nên chưa đánh giá được.');
    expect(document.activeElement).toBe(alert);
    mocks.saveResult = { id: 'a', updated: false, pointsEarned: 0 };
    click(button(c, 'Gửi đánh giá'));
    await flush();
    expect(mocks.saved).toHaveLength(2);
    expect(c.querySelector('[role="status"]')?.textContent).toBe('Đã gửi đánh giá của bạn');
  });

  it('nhận xét quá 2.000 ký tự (dán vào): không gửi, báo số ký tự, focus ô nhận xét; sửa chữ thì lỗi tắt', async () => {
    const c = await openNew();
    const box = c.querySelector('textarea')!;
    typeInto(box, 'a'.repeat(2001));
    click(button(c, 'Gửi đánh giá'));
    await flush();
    expect(mocks.saved).toEqual([]);
    const alert = c.querySelector<HTMLElement>('[role="alert"]')!;
    expect(alert.textContent).toBe('Nhận xét tối đa 2.000 ký tự, bạn đang có 2.001 ký tự.');
    expect(document.activeElement).toBe(box);
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(box.getAttribute('aria-describedby')).toBe(alert.id);
    typeInto(box, 'a'.repeat(2000));
    expect(c.querySelector('[role="alert"]')).toBeNull();
    expect(box.hasAttribute('aria-invalid')).toBe(false);
    click(button(c, 'Gửi đánh giá'));
    await flush();
    expect(mocks.saved).toHaveLength(1);
  });

  it('sửa đánh giá lưu số sao lệch (0): điểm dừng Tab ở sao đầu, báo chọn 1–5 sao và focus sao đầu; chọn sao thì lưu được', async () => {
    mocks.mine.a = { ...structuredClone(MINE_A), rating: 0 };
    mocks.saveResult = { id: 'a', updated: true, pointsEarned: 0 };
    const c = await mount();
    click(buttonNamed(c, 'Sửa đánh giá đơn TB0001'));
    await flush();
    expect(tabStops(c)).toEqual([0, -1, -1, -1, -1]);
    click(button(c, 'Lưu đánh giá'));
    await flush();
    expect(mocks.saved).toEqual([]);
    const group = c.querySelector('[role="radiogroup"]')!;
    const alert = c.querySelector<HTMLElement>('[role="alert"]')!;
    expect(alert.textContent).toBe('Chọn từ 1 đến 5 sao để gửi đánh giá.');
    expect(group.getAttribute('aria-invalid')).toBe('true');
    expect(group.getAttribute('aria-describedby')).toBe(alert.id);
    expect(document.activeElement).toBe(star(c, 1));
    click(star(c, 4));
    expect(c.querySelector('[role="alert"]')).toBeNull();
    click(button(c, 'Lưu đánh giá'));
    await flush();
    expect(mocks.saved[0]!.body).toMatchObject({ rating: 4, orderId: 'o1' });
  });
});

describe('ProductReviews (web): "Thử lại" trả refetch nên nút báo bận tới khi tải lại xong (W79B, Mini ↔ web)', () => {
  const FIRST = Array.from({ length: 6 }, (_, i) => review(`p${i}`, 5));
  const SECOND = [review('q0', 4), review('q1', 4), review('q2', 4)];
  const PAGED = { ...LIST, count: 9, distribution: { '5': 6, '4': 3 }, items: FIRST };
  // Lần đầu của khoá bị gọi thì lỗi, các lần sau chờ cổng rồi trả dữ liệu: nút Thử lại đang bấm phải còn aria-busy lúc chờ.
  const failOnceThenHold = (matches: (filter: number | string, cursor?: string) => boolean, data: (filter: number | string, cursor?: string) => unknown) => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let failed = false;
    mocks.serve = async (filter, cursor) => {
      if (!matches(filter, cursor)) return data(filter, cursor);
      if (!failed) {
        failed = true;
        return new Error('mất mạng');
      }
      await gate;
      return data(filter, cursor);
    };
    return release;
  };
  const expectBusyThenDone = async (c: HTMLElement, release: () => void, doneText: string) => {
    const retry = button(c, 'Thử lại') as HTMLButtonElement;
    click(retry);
    await flush(1);
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(retry.disabled).toBe(false);
    await act(async () => release());
    await flush(8);
    expect(c.textContent).toContain(doneText);
  };

  it('danh sách đầu lỗi (reviewsQ)', async () => {
    const release = failOnceThenHold((f, cur) => f === 'all' && !cur, () => structuredClone(LIST));
    const c = await mount();
    expect(c.textContent).toContain('Không tải được đánh giá.');
    await expectBusyThenDone(c, release, 'Nhận xét a');
  });

  it('chip lọc lỗi (filteredQ)', async () => {
    const release = failOnceThenHold((f) => f === 3, () => ({ ...LIST, items: [review('c', 3)] }));
    mocks.serve = ((inner) => async (f: number | string, cur?: string) => (f === 'all' ? structuredClone(LIST) : inner(f, cur)))(mocks.serve!);
    const c = await mount();
    await pick(c, '3 sao');
    expect(c.textContent).toContain('Không tải được đánh giá.');
    await expectBusyThenDone(c, release, 'Nhận xét c');
  });

  it('trang kế lỗi (retryMore)', async () => {
    const release = failOnceThenHold(
      (_f, cur) => cur === 'c1',
      () => ({ ...PAGED, items: SECOND, nextCursor: null }),
    );
    const inner = mocks.serve!;
    mocks.serve = async (f, cur) => (cur ? inner(f, cur) : { ...PAGED, items: FIRST, nextCursor: 'c1' });
    const c = await mount();
    click(button(c, 'Xem thêm đánh giá'));
    await flush(8);
    expect(c.textContent).toContain('Không tải được đánh giá.');
    await expectBusyThenDone(c, release, 'Nhận xét q2');
  });

  // Đã có đánh giá cũ trong bộ nhớ đệm rồi lần làm mới lỗi: thẻ lỗi ở lại suốt lúc tải lại nên quan sát được aria-busy, và lần gọi thứ hai của refetch()
  // sẽ huỷ lần đầu rồi tải lại (khi đã có dữ liệu) nên bỏ khoá thì số lần gọi máy chủ thành 2.
  // can-review (eligQ) chỉ hiện thẻ lỗi khi chưa có dữ liệu: bấm Thử lại là thẻ biến mất ngay, nên khoá của nó không quan sát được từ ngoài.
  it('đánh giá của mình khi sửa (myQ): làm mới lỗi, chạm đúp Thử lại chỉ tải một lần, nút aria-busy tới khi xong', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const r = render(<ProductReviews slug="nuoc-rua-chen" />, client);
    mounted.push(r);
    const c = r.container;
    await flush(8);
    click(buttonNamed(c, 'Sửa đánh giá đơn TB0001'));
    await flush(8);
    expect(c.querySelector('textarea')!.value).toBe('Dùng ổn');
    mocks.mine.a = new Error('mất mạng');
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['my-review'] });
    });
    await flush(2);
    expect(c.textContent).toContain('Không tải được đánh giá để sửa.');
    let release!: () => void;
    mocks.mine.a = new Promise((res) => (release = () => res(structuredClone(MINE_A))));
    const before = mocks.myCalls.length;
    const retry = button(c, 'Thử lại') as HTMLButtonElement;
    await act(async () => {
      retry.click();
      retry.click();
    });
    await flush(1);
    expect(mocks.myCalls.length - before).toBe(1);
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(retry.disabled).toBe(false);
    await act(async () => release());
    await flush(8);
    expect(c.querySelector('textarea')!.value).toBe('Dùng ổn');
  });
});

describe('ProductReviews (web): danh sách đã có dữ liệu mà tải lại nền lỗi thì giữ danh sách cũ (W98B)', () => {
  it('giữ các đánh giá đang xem, không thay bằng "Không tải được đánh giá." kèm Thử lại', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const r = render(<ProductReviews slug="nuoc-rua-chen" />, client);
    mounted.push(r);
    const c = r.container;
    await flush(8);
    expect(c.textContent).toContain('Nhận xét a');
    mocks.serve = async () => new Error('mất mạng');
    const before = mocks.listCalls.length;
    await act(async () => {
      await client.invalidateQueries({ queryKey: reviewListKey('nuoc-rua-chen', 'all') });
    });
    await flush(4);
    expect(mocks.listCalls.length).toBeGreaterThan(before);
    expect(c.textContent).toContain('Nhận xét a');
    expect(c.textContent).not.toContain('Không tải được đánh giá.');
    expect(button(c, 'Thử lại')).toBeNull();
  });
});

describe('ProductReviews (web): tải ảnh và gửi đánh giá không chồng nhau (W85A, Mini ↔ web)', () => {
  beforeEach(() => {
    mocks.elig = structuredClone(ELIG_NEW);
  });
  const openForm = async () => {
    const c = await mount();
    click(button(c, 'Viết đánh giá'));
    await flush(6);
    return c;
  };
  const submitOf = (c: HTMLElement) => form(c)!.querySelector<HTMLButtonElement>('button[type="submit"]')!;

  it('đang xử lý ảnh: nút Gửi khoá và đổi nhãn; bấm, gửi form hay Ctrl+Enter đều không lưu; xong thì gửi kèm ảnh vừa xử lý', async () => {
    const c = await openForm();
    click(button(c, 'Bắt đầu tải ảnh thử'));
    const submit = submitOf(c);
    expect(submit.disabled).toBe(true);
    expect(submit.textContent).toBe('Đang tải ảnh…');
    click(submit);
    act(() => {
      form(c)!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    act(() => {
      c.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await flush();
    expect(mocks.saved).toEqual([]);

    click(button(c, 'Tải xong ảnh thử'));
    expect(submit.disabled).toBe(false);
    expect(submit.textContent).toBe('Gửi đánh giá');
    click(submit);
    await flush();
    expect(mocks.saved).toHaveLength(1);
    expect(mocks.saved[0]!.body).toMatchObject({ images: ['data:image/jpeg;base64,XONG'], orderId: 'o1' });
  });

  it('đang xử lý ảnh: nút Huỷ khoá (form không đóng), xong thì Huỷ đóng được', async () => {
    const c = await openForm();
    const cancel = button(c, 'Huỷ') as HTMLButtonElement;
    expect(cancel.disabled).toBe(false);
    click(button(c, 'Bắt đầu tải ảnh thử'));
    expect(cancel.disabled).toBe(true);
    click(cancel);
    expect(form(c)).not.toBeNull();

    click(button(c, 'Tải xong ảnh thử'));
    expect(cancel.disabled).toBe(false);
    click(cancel);
    expect(form(c)).toBeNull();
  });

  it('đang tải cả ảnh lẫn video: nhãn nói video; video xong mà ảnh còn xử lý thì vẫn khoá; xong cả hai mới gửi được', async () => {
    configureVideo();
    let finishUpload!: (res: unknown) => void;
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise((resolve) => (finishUpload = resolve))));
    const c = await openForm();
    click(button(c, 'Bắt đầu tải ảnh thử'));
    pickVideo(c);
    await flush(4);
    const submit = submitOf(c);
    expect(submit.textContent).toBe('Đang tải video…');
    expect(submit.disabled).toBe(true);

    finishUpload({ ok: true, json: async () => ({ secure_url: 'https://res.cloudinary.com/demo/v.mp4', duration: 30 }) });
    await flush(6);
    expect(submit.textContent).toBe('Đang tải ảnh…');
    expect(submit.disabled).toBe(true);

    click(button(c, 'Tải xong ảnh thử'));
    expect(submit.textContent).toBe('Gửi đánh giá');
    expect(submit.disabled).toBe(false);
  });

  it('đang mở form viết mà ảnh còn xử lý: "Sửa" của đánh giá trong danh sách bị chặn, form không bị dựng lại nên ảnh vừa xử lý xong vẫn vào đúng form cũ', async () => {
    mocks.elig = structuredClone(ELIG_REPEAT);
    const c = await mount();
    const edit = () => buttonNamed(c, 'Sửa đánh giá đơn TB0001')!;
    expect(edit().getAttribute('aria-disabled')).toBeNull();
    click(button(c, 'Viết đánh giá'));
    await flush(6);
    expect(form(c)!.getAttribute('aria-label')).toBe('Viết đánh giá');
    click(button(c, 'Bắt đầu tải ảnh thử'));
    const submit = submitOf(c);
    expect(submit.textContent).toBe('Đang tải ảnh…');

    expect(edit().getAttribute('aria-disabled')).toBe('true');
    expect(edit().disabled).toBe(false);
    click(edit());
    await flush(6);
    expect(mocks.myCalls).toEqual([]);
    expect(form(c)!.getAttribute('aria-label')).toBe('Viết đánh giá');
    expect(submit.isConnected).toBe(true);
    expect(submit.textContent).toBe('Đang tải ảnh…');
    expect(submit.disabled).toBe(true);

    click(button(c, 'Tải xong ảnh thử'));
    expect(button(c, 'Ảnh đánh giá (1)')).not.toBeNull();
    click(submit);
    await flush();
    expect(mocks.saved).toHaveLength(1);
    expect(mocks.saved[0]!.body).toMatchObject({ images: ['data:image/jpeg;base64,XONG'], orderId: 'o2' });
  });

  it('form đã đóng: "Sửa" của đánh giá trong danh sách mở lại được', async () => {
    mocks.elig = structuredClone(ELIG_REPEAT);
    const c = await mount();
    click(button(c, 'Viết đánh giá'));
    await flush(6);
    expect(buttonNamed(c, 'Sửa đánh giá đơn TB0001')!.getAttribute('aria-disabled')).toBe('true');
    click(button(c, 'Huỷ'));
    expect(form(c)).toBeNull();
    expect(buttonNamed(c, 'Sửa đánh giá đơn TB0001')!.getAttribute('aria-disabled')).toBeNull();
    click(buttonNamed(c, 'Sửa đánh giá đơn TB0001'));
    await flush(6);
    expect(mocks.myCalls).toEqual(['a']);
    expect(form(c)!.getAttribute('aria-label')).toBe('Sửa đánh giá');
  });

  it('đang gửi: ô thêm ảnh báo khoá và không thêm được ảnh; Huỷ khoá; nút Gửi không đổi nhãn sang "Đang tải ảnh…"', async () => {
    let release!: (v: unknown) => void;
    mocks.saveResult = new Promise((resolve) => (release = resolve));
    const c = await openForm();
    const add = button(c, 'Ảnh đánh giá (0)') as HTMLButtonElement;
    click(add);
    expect(button(c, 'Ảnh đánh giá (1)')).not.toBeNull();
    const submit = submitOf(c);
    click(submit);
    await flush(2);
    expect(mocks.saved).toHaveLength(1);
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect((button(c, 'Huỷ') as HTMLButtonElement).disabled).toBe(true);
    expect(submit.textContent).toBe('Đang gửi…');
    click(add);
    expect(button(c, 'Ảnh đánh giá (1)')).not.toBeNull();
    await act(async () => release({ id: 'new', updated: false, pointsEarned: 0 }));
    await flush(4);
  });
});

describe('ProductReviews (web): video đang tải thì form không gửi, không đóng, không bị đổi sang đánh giá khác (W85B, Mini ↔ web: videoBusy cấp trang)', () => {
  const submitOf = (c: HTMLElement) => form(c)!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  /** Giữ lượt tải video tới khi gọi hàm trả về; trả lời về như Cloudinary. */
  const holdVideo = () => {
    let finish!: (res: unknown) => void;
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise((resolve) => (finish = resolve))));
    return async () => {
      finish({ ok: true, json: async () => ({ secure_url: 'https://res.cloudinary.com/demo/v.mp4', duration: 30 }) });
      await flush(6);
    };
  };
  const openNew = async (elig: unknown = ELIG_NEW) => {
    mocks.elig = structuredClone(elig);
    configureVideo();
    const c = await mount();
    click(button(c, 'Viết đánh giá'));
    await flush(6);
    return c;
  };

  it('Gửi khoá và đổi nhãn; bấm, gửi form hay Ctrl+Enter đều không lưu; video xong thì gửi kèm video', async () => {
    const finish = holdVideo();
    const c = await openNew();
    pickVideo(c);
    await flush(4);
    const submit = submitOf(c);
    expect(submit.textContent).toBe('Đang tải video…');
    expect(submit.disabled).toBe(true);
    click(submit);
    act(() => {
      form(c)!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    act(() => {
      c.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await flush();
    expect(mocks.saved).toEqual([]);

    await finish();
    expect(submit.textContent).toBe('Gửi đánh giá');
    expect(submit.disabled).toBe(false);
    click(submit);
    await flush();
    expect(mocks.saved).toHaveLength(1);
    expect(mocks.saved[0]!.body).toMatchObject({ videoUrl: 'https://res.cloudinary.com/demo/v.mp4', orderId: 'o1' });
  });

  it('Huỷ khoá (form không đóng) lúc video còn lên, xong thì Huỷ đóng được', async () => {
    const finish = holdVideo();
    const c = await openNew();
    const cancel = button(c, 'Huỷ') as HTMLButtonElement;
    expect(cancel.disabled).toBe(false);
    pickVideo(c);
    await flush(4);
    expect(cancel.disabled).toBe(true);
    click(cancel);
    expect(form(c)).not.toBeNull();

    await finish();
    expect(cancel.disabled).toBe(false);
    click(cancel);
    expect(form(c)).toBeNull();
  });

  it('"Sửa" của đánh giá trong danh sách bị chặn lúc video còn lên: form không bị dựng lại nên video xong vẫn vào đúng form cũ', async () => {
    const finish = holdVideo();
    const c = await openNew(ELIG_REPEAT);
    const edit = () => buttonNamed(c, 'Sửa đánh giá đơn TB0001')!;
    expect(edit().getAttribute('aria-disabled')).toBe('true');
    expect(form(c)!.getAttribute('aria-label')).toBe('Viết đánh giá');
    pickVideo(c);
    await flush(4);
    expect(submitOf(c).textContent).toBe('Đang tải video…');
    expect(edit().getAttribute('aria-disabled')).toBe('true');
    expect(edit().disabled).toBe(false);
    click(edit());
    await flush(6);
    expect(mocks.myCalls).toEqual([]);
    expect(form(c)!.getAttribute('aria-label')).toBe('Viết đánh giá');

    const submit = submitOf(c);
    await finish();
    expect(submit.isConnected).toBe(true);
    click(submit);
    await flush();
    expect(mocks.saved).toHaveLength(1);
    expect(mocks.saved[0]!.body).toMatchObject({ videoUrl: 'https://res.cloudinary.com/demo/v.mp4', orderId: 'o2' });
  });

  it('video tải lỗi: nhả khoá, Gửi và Huỷ dùng lại được', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('mạng')));
    const c = await openNew();
    pickVideo(c);
    await flush(6);
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Tải video thất bại');
    expect(submitOf(c).disabled).toBe(false);
    expect((button(c, 'Huỷ') as HTMLButtonElement).disabled).toBe(false);
  });
});

// W162: ô "Sắp xếp" dưới hàng chip. Mặc định giữ nguyên thứ tự và lời gọi cũ; đổi thứ tự hỏi máy chủ (không sắp lại ở máy khách, vì thứ tự theo sao
// không thể suy ra từ 100 dòng mới nhất) và gộp được với chip lọc.
describe('ProductReviews (web) — sắp xếp đánh giá (W162)', () => {
  const sortSelect = (c: HTMLElement) => c.querySelector<HTMLSelectElement>('select[aria-label="Sắp xếp đánh giá"]')!;
  const choose = async (c: HTMLElement, value: string) => {
    const sel = sortSelect(c);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, value);
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush(8);
  };
  const order = (c: HTMLElement) => [...c.querySelectorAll('li')].map((li) => li.textContent ?? '').filter((t) => /Nhận xét/.test(t)).map((t) => /Nhận xét (\w)/.exec(t)![1]);

  it('ô có đủ 4 lựa chọn, mặc định "Có ảnh, hữu ích"; chưa đổi thì màn không tự truyền thứ tự', async () => {
    const c = await mount();
    const sel = sortSelect(c);
    expect([...sel.options].map((o) => [o.value, o.textContent])).toEqual([
      ['top', 'Có ảnh, hữu ích'],
      ['newest', 'Mới nhất'],
      ['rating_desc', 'Sao cao nhất'],
      ['rating_asc', 'Sao thấp nhất'],
    ]);
    expect(sel.value).toBe('top');
    expect(mocks.listCalls).toEqual(['all']);
    expect(mocks.sortCalls).toEqual([]);
  });

  it('chọn "Sao cao nhất": hỏi máy chủ với sort=rating_desc và vẽ đúng thứ tự máy chủ trả; "Sao thấp nhất" đảo lại', async () => {
    const c = await mount();
    expect(order(c)).toEqual(['a', 'b', 'c']);
    await choose(c, 'rating_asc');
    expect(mocks.sortCalls.at(-1)).toEqual({ filter: 'all', cursor: null, sort: 'rating_asc' });
    expect(order(c)).toEqual(['c', 'a', 'b']);
    await choose(c, 'rating_desc');
    expect(mocks.sortCalls.at(-1)).toEqual({ filter: 'all', cursor: null, sort: 'rating_desc' });
    expect(order(c)).toEqual(['a', 'b', 'c']);
  });

  it('thống kê (điểm, số đánh giá, phân bố, số trên chip) không đổi theo thứ tự', async () => {
    const c = await mount();
    const before = c.textContent!.match(/4[,.]3|3 đánh giá/g);
    await choose(c, 'rating_asc');
    expect(c.textContent!.match(/4[,.]3|3 đánh giá/g)).toEqual(before);
    expect(button(c, /5 sao/)?.textContent).toContain('2');
  });

  it('gộp với chip lọc: chip 5 sao + Sao thấp nhất gửi cả hai; đổi chip giữ thứ tự đã chọn', async () => {
    const c = await mount();
    await choose(c, 'rating_asc');
    await pick(c, '5 sao');
    expect(mocks.sortCalls.at(-1)).toEqual({ filter: 5, cursor: null, sort: 'rating_asc' });
    expect(sortSelect(c).value).toBe('rating_asc');
    await pick(c, 'Có ảnh');
    expect(mocks.sortCalls.at(-1)).toEqual({ filter: 'photo', cursor: null, sort: 'rating_asc' });
  });

  it('về lại "Mới nhất" (và Tất cả): quay về danh sách mặc định, không gửi sort', async () => {
    const c = await mount();
    await choose(c, 'rating_desc');
    const calls = mocks.sortCalls.length;
    await choose(c, 'newest');
    expect(mocks.sortCalls).toHaveLength(calls);
    expect(order(c)).toEqual(['a', 'b', 'c']);
  });

  it('truy cập: nhóm chip lọc có tên "Lọc đánh giá", ô Sắp xếp có nhãn và tên đọc từ shop-copy, mọi điều khiển có tên và vùng chạm 44px', async () => {
    const c = await mount();
    const group = c.querySelector<HTMLElement>('[role="group"]')!;
    expect(group.getAttribute('aria-label')).toBe(fillCopy('review.filterGroup'));
    expect(group.getAttribute('aria-label')).toBe('Lọc đánh giá');
    expect(group.querySelectorAll('button').length).toBeGreaterThan(1);
    const sel = sortSelect(c);
    expect(sel.getAttribute('aria-label')).toBe(fillCopy('review.sort.aria'));
    expect(sel.closest('label')!.querySelector('span')!.textContent).toBe(fillCopy('review.sort.label'));
    expect(accessibleName(sel)).toBe('Sắp xếp đánh giá');
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
  });

  it('trang sau của thứ tự theo sao mang đúng con trỏ và sort', async () => {
    mocks.list = { ...LIST, count: 123, distribution: { '5': 120, '3': 3 }, items: Array.from({ length: 100 }, (_, i) => review(`n${i}`, 5)), nextCursor: 'c-n99' };
    mocks.sorted = {
      rating_desc: { ...(mocks.list as object), items: Array.from({ length: 100 }, (_, i) => review(`s${i}`, 5)), nextCursor: 'cur-s99' },
      'rating_desc@cur-s99': { ...(mocks.list as object), items: [review('t0', 3)], nextCursor: null },
    };
    const c = await mount();
    await choose(c, 'rating_desc');
    for (let i = 0; i < 25; i++) {
      const more = button(c, 'Xem thêm đánh giá');
      if (!more) break;
      click(more);
      await flush(6);
    }
    expect(mocks.sortCalls.map((x) => [x.cursor, x.sort])).toContainEqual(['cur-s99', 'rating_desc']);
    expect(mocks.sortCalls.every((x) => x.sort === 'rating_desc')).toBe(true);
    // Dựng 100 đánh giá rồi lặp "Xem thêm" tới 25 lần: quá 5 giây mặc định trên runner CI chậm (07/12, 1/1131 tệp đỏ vì quá giờ). Chỉ nới giờ, không đổi ca.
  }, 30_000);
});

