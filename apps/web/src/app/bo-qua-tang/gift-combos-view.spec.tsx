// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BundleDTO, GiftLanding } from '@tubutree/app-core/api/bundle';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { QueryClient } from '@tanstack/react-query';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { ApiError } from '@/lib/client-api';
import { coreHttp } from '@/lib/core-http';
import { readGuestCart } from '@/lib/guest-cart/store';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// Trang Bộ quà tặng & combo khởi đầu (web): combo thật với giá tính từ giá món, hai mốc đọc từ máy chủ, thêm cả combo một chạm, trạng thái trống.

const mocks = vi.hoisted(() => ({ get: vi.fn(), addAll: vi.fn(), push: vi.fn(), phase: 'authenticated' as string, referralCode: 'CTV123' as string | null, quiz: false, tet: undefined as boolean | undefined }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: mocks.referralCode ? { id: 'u1', referralCode: mocks.referralCode } : null, status: 'authenticated', initialized: true }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('@/lib/shop-combo', () => ({ addAllToCart: mocks.addAll }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/use-public-config', async (orig) => ({ ...(await orig<typeof import('@/lib/use-public-config')>()), usePublicConfig: () => ({ greenStarterQuizEnabled: mocks.quiz, seasonalTheme: null, tetPageEnabled: mocks.tet, isLoaded: true, isPending: false }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }), usePathname: () => '/bo-qua-tang' }));

import GiftCombosView from './gift-combos-view';

const card = (id: string, price: number): ProductCard => ({
  id, slug: `sp-${id}`, brand: 'Tubu', name: `Sản phẩm ${id}`, thumbnail: null, basePrice: price, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${id}`,
});
const combo = (id: string, a: [string, number], b: [string, number], pct = 10): BundleDTO => ({
  id, kind: 'BUNDLE_PCT', title: `Combo ${id}`, pct, endAt: new Date(Date.now() + 86_400_000).toISOString(), anchorProductId: null,
  items: [a, b].map(([pid, price]) => ({ productId: pid, variationId: `v-${pid}`, maxQty: 1, addonPrice: null, inStock: true, product: card(pid, price) })),
});
const landing = (over: Partial<GiftLanding> = {}): GiftLanding => ({
  combos: [combo('c1', ['a', 120_000], ['b', 85_000]), combo('c2', ['c', 300_000], ['d', 100_000], 15)],
  freeshipThreshold: 199_000,
  giftTrialMinOrder: 299_000,
  ...over,
});

let mounted: Rendered[] = [];
const mount = async (initial?: GiftLanding) => {
  const r = render(<GiftCombosView initial={initial} initialFetchedAt={Date.now()} />);
  mounted.push(r);
  await flush(8);
  return r.container;
};
// Chữ hiện ra trên nút là "+ Thêm"; nút thêm cả bộ tìm theo tên đọc "Thêm cả combo …".
const addAllButtons = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLButtonElement>('button')).filter((b) => /^Thêm cả combo/.test(b.getAttribute('aria-label') ?? ''));

beforeEach(() => {
  mocks.get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/bundles/gift-landing') return landing();
    throw new Error(`đường dẫn lạ ${path}`);
  });
  mocks.addAll.mockReset().mockResolvedValue({});
  mocks.push.mockReset();
  mocks.phase = 'authenticated';
  mocks.tet = undefined;
  localStorage.clear();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('lối vào trang quà Tết', () => {
  const link = (c: HTMLElement) => c.querySelector('a[href="/tet"]');
  const mountWith = async (props: { bare?: boolean; tetPageOpen?: boolean }) => {
    const r = render(<GiftCombosView initial={landing()} initialFetchedAt={Date.now()} {...props} />);
    mounted.push(r);
    await flush(8);
    return r.container;
  };

  it('trang Tết mở: có liên kết "Xem quà Tết" tới /tet, đứng trên danh sách combo', async () => {
    mocks.tet = true;
    const c = await mountWith({});
    expect(link(c)?.textContent).toContain('Xem quà Tết');
    const list = c.querySelector('[data-testid="gift-combos-list"]')!;
    expect(link(c)!.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('trang Tết tắt: không có liên kết nào tới /tet', async () => {
    expect(link(await mountWith({}))).toBeNull();
  });

  it('cấu hình máy chủ đã về thì thắng giá trị dựng sẵn: admin tắt trang thì liên kết mất', async () => {
    mocks.tet = false;
    expect(link(await mountWith({ tetPageOpen: true }))).toBeNull();
  });

  it('khối combo nằm trong trang khác (bare, như /tet): không tự dẫn về /tet', async () => {
    mocks.tet = true;
    expect(link(await mountWith({ bare: true }))).toBeNull();
  });
});

describe('GiftCombosView có bộ lọc quà (trang /tet)', () => {
  const named = (id: string, names: [string, string], price: number): BundleDTO => {
    const b = combo(id, [`${id}1`, price], [`${id}2`, price]);
    return { ...b, items: b.items.map((it, i) => ({ ...it, product: { ...it.product, name: names[i]! } })) };
  };
  const mixed = () => landing({ combos: [named('sach', ['Nước lau sàn', 'Nước rửa chén'], 150_000), named('ngon', ['Cà phê rang xay', 'Trà gừng'], 400_000)] });
  const mountFiltered = async (data: GiftLanding) => {
    mocks.get.mockResolvedValue(data);
    const r = render(<GiftCombosView initial={data} initialFetchedAt={Date.now()} bare filters />);
    mounted.push(r);
    await flush(8);
    return r.container;
  };
  const titles = (c: HTMLElement) => Array.from(c.querySelectorAll('[data-testid="gift-combos-list"] h3')).map((h) => h.textContent);
  const chip = (c: HTMLElement, text: string | RegExp) => Array.from(c.querySelectorAll<HTMLButtonElement>('[data-testid="gift-filters"] button')).find((b) => (typeof text === 'string' ? b.textContent === text : text.test(b.textContent ?? '')))!;

  it('không bật filters (trang Bộ quà tặng): không có bộ lọc', async () => {
    expect((await mount(mixed())).querySelector('[data-testid="gift-filters"]')).toBeNull();
  });

  it('chọn tầm giá rồi chạm lại để bỏ; nút báo aria-pressed; đủ vùng chạm và tên đọc', async () => {
    const c = await mountFiltered(mixed());
    expect(titles(c)).toEqual(['Combo sach', 'Combo ngon']);
    click(chip(c, /^Dưới/));
    await flush(4);
    expect(titles(c)).toEqual(['Combo sach']);
    expect(chip(c, /^Dưới/).getAttribute('aria-pressed')).toBe('true');
    click(chip(c, /^Dưới/));
    await flush(4);
    expect(titles(c)).toEqual(['Combo sach', 'Combo ngon']);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
  });

  it('hai điều kiện không có combo chung: nói rõ, có nút bỏ lọc trả lại cả danh sách', async () => {
    const c = await mountFiltered(mixed());
    click(chip(c, /^Dưới/));
    click(chip(c, 'Đối tác, đồng nghiệp'));
    await flush(4);
    expect(titles(c)).toEqual([]);
    const none = c.querySelector('[data-testid="gift-filters-none"]')!;
    expect(none.textContent).toContain('Chưa có combo hợp');
    click(none.querySelector('button'));
    await flush(4);
    expect(titles(c)).toEqual(['Combo sach', 'Combo ngon']);
  });

  it('một combo, hay mọi combo cùng tầm giá và cùng người nhận: không hỏi gì', async () => {
    const c = await mountFiltered(landing({ combos: [named('sach', ['Nước lau sàn', 'Nước rửa chén'], 150_000)] }));
    expect(c.querySelector('[data-testid="gift-filters"]')).toBeNull();
    expect(titles(c)).toEqual(['Combo sach']);
  });

  it('đang thêm combo mà lọc làm thẻ đó ẩn, rồi thêm lỗi: lời lỗi hiện ở vùng báo chung', async () => {
    let fail!: (e: Error) => void;
    mocks.addAll.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    const c = await mountFiltered(mixed());
    click(addAllButtons(c)[0]!);
    click(chip(c, 'Đối tác, đồng nghiệp'));
    await flush(4);
    expect(titles(c)).toEqual(['Combo ngon']);
    fail(new Error('mạng'));
    await flush(8);
    expect(c.querySelector('[data-testid="gift-combos-status"]')!.textContent).toBe('Chưa thêm được combo, giỏ vẫn như cũ. Bạn thử lại nhé.');
  });

  it('có bộ lọc thì không hỏi thêm bài "Bộ khởi đầu" (cùng một câu hỏi chọn combo)', async () => {
    mocks.quiz = true;
    const c = await mountFiltered(mixed());
    mocks.quiz = false;
    expect(c.querySelector('[data-testid="starter-quiz"]')).toBeNull();
    expect(c.querySelector('[data-testid="gift-filters"]')).not.toBeNull();
  });
});

describe('GiftCombosView (/bo-qua-tang): chia sẻ (tubu-w119)', () => {
  const shareBtn = (c: HTMLElement) => Array.from(c.querySelectorAll('button')).find((b) => b.textContent?.includes('Chia sẻ'))!;
  afterEach(() => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    mocks.referralCode = 'CTV123';
  });

  it('nút Chia sẻ ở đầu trang: hộp chia sẻ nhận tên trang và link /bo-qua-tang kèm mã giới thiệu của người chia sẻ', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    const c = await mount(landing());
    click(shareBtn(c));
    await flush(4);
    expect(share).toHaveBeenCalledTimes(1);
    const arg = share.mock.calls[0]![0] as { title: string; url: string; text: string };
    expect(arg.title).toBe('Bộ quà tặng & combo khởi đầu');
    expect(arg.url).toBe(`${window.location.origin}/bo-qua-tang?ref=CTV123`);
    expect(arg.text.length).toBeGreaterThan(0);
  });

  it('chưa đăng nhập: link thường, không mang mã nào', async () => {
    mocks.referralCode = null;
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    const c = await mount(landing());
    click(shareBtn(c));
    await flush(4);
    expect((share.mock.calls[0]![0] as { url: string }).url).toBe(`${window.location.origin}/bo-qua-tang`);
  });
});

describe('GiftCombosView (/bo-qua-tang)', () => {
  it('tiêu đề trang là h1, mỗi combo một thẻ với giá cả bộ tính từ giá thật của món', async () => {
    const c = await mount(landing());
    expect(c.querySelector('h1')!.textContent).toBe('Bộ quà tặng & combo khởi đầu');
    expect(Array.from(c.querySelectorAll('h3')).map((h) => h.textContent)).toEqual(['Combo c1', 'Combo c2']);
    const text = c.textContent!;
    // c1: 205.000đ − (12.000 + 8.500) = 184.500đ; c2: 400.000đ − 15% = 340.000đ.
    expect(text).toContain('184.500đ');
    expect(text).toContain('Tiết kiệm 20.500đ');
    expect(text).toContain('340.000đ');
    expect(text).toContain('Tiết kiệm 60.000đ');
    expect(c.querySelector('[data-testid="gift-combos-list"]')!.className).toContain('tabular-nums');
  });

  it('hai mốc đọc từ máy chủ: Miễn phí giao hàng và quà dùng thử 0đ', async () => {
    const c = await mount(landing());
    const callouts = Array.from(c.querySelectorAll('[data-testid="gift-combos-callout"]')).map((el) => el.textContent);
    expect(callouts).toEqual(['Miễn phí giao hàng từ 199.000đ', 'Quà 0đ cho đơn từ 299.000đ']);
  });

  it('mốc đổi hay quà hết thì chữ đổi theo, không ghi cứng', async () => {
    const c = await mount(landing({ freeshipThreshold: 250_000, giftTrialMinOrder: null }));
    const callouts = Array.from(c.querySelectorAll('[data-testid="gift-combos-callout"]')).map((el) => el.textContent);
    expect(callouts).toEqual(['Miễn phí giao hàng từ 250.000đ']);
  });

  it('tạm ngưng đặt hàng: không còn mốc miễn phí giao và quà 0đ; mở bán thì còn', async () => {
    const calloutsWith = async (paused: boolean) => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      client.setQueryData(publicConfigQuery(coreHttp).queryKey, { orderingPaused: paused } as never);
      const r = render(<GiftCombosView initial={landing()} initialFetchedAt={Date.now()} />, client);
      mounted.push(r);
      await flush(8);
      expect(r.container.querySelector('[data-testid="gift-combos-list"]')).not.toBeNull();
      return r.container.querySelectorAll('[data-testid="gift-combos-callout"]').length;
    };
    expect(await calloutsWith(true)).toBe(0);
    expect(await calloutsWith(false)).toBe(2);
  });

  const cues = (c: HTMLElement) =>Array.from(c.querySelectorAll<HTMLElement>('[data-testid="gift-combos-cue"]'));

  it('"Thêm cả combo" thêm đúng món của combo đó một chạm, báo ngay dưới thẻ vừa bấm (role=status)', async () => {
    const c = await mount(landing());
    click(addAllButtons(c)[1]!);
    await flush();
    expect(mocks.addAll).toHaveBeenCalledWith([{ variationId: 'v-c', quantity: 1 }, { variationId: 'v-d', quantity: 1 }]);
    expect(cues(c).map((el) => [el.getAttribute('role'), el.textContent])).toEqual([
      ['status', ''],
      ['status', 'Đã thêm cả combo vào giỏ'],
    ]);
  });

  it('sau khi thêm: câu còn thiếu tới Miễn phí giao hàng, rồi quà dùng thử 0đ, đọc từ giỏ máy chủ trả về', async () => {
    mocks.addAll.mockResolvedValueOnce({ items: [{ stock: 5, total: 150_000 }], freeship: false, freeshipThreshold: 199_000 });
    const c = await mount(landing());
    click(addAllButtons(c)[0]!);
    await flush();
    expect(cues(c)[0]!.textContent).toBe('Đã thêm cả combo vào giỏMua thêm 49.000đ để được Miễn phí giao hàng');
    const giftTrial = { base: 220_000, minOrder: 299_000, nextMinOrder: 299_000, shortfall: 79_000, options: [{ variationId: 'g1' }], selectedVariationId: null, declined: false };
    mocks.addAll.mockResolvedValueOnce({ items: [{ stock: 5, total: 220_000 }], freeship: true, freeshipThreshold: 199_000, giftTrial });
    click(addAllButtons(c)[1]!);
    await flush();
    expect(cues(c).map((el) => el.textContent)).toEqual(['', 'Đã thêm cả combo vào giỏ🎁 Thêm 79.000đ để nhận quà dùng thử 0đ']);
  });

  it('thêm lỗi: lời lỗi ngay dưới thẻ đó, không có câu mốc', async () => {
    mocks.addAll.mockRejectedValueOnce(new Error('mạng'));
    const c = await mount(landing());
    click(addAllButtons(c)[0]!);
    await flush();
    expect(cues(c)[0]!.textContent).toBe('Chưa thêm được combo, giỏ vẫn như cũ. Bạn thử lại nhé.');
    expect(cues(c)[0]!.querySelector('.text-danger-fg')).not.toBeNull();
  });

  it('máy chủ từ chối vì món hết hàng, danh sách tải lại không còn bộ đó: lời từ chối vẫn hiện ở vùng báo chung của trang', async () => {
    mocks.addAll.mockRejectedValueOnce(new ApiError('Sản phẩm Sản phẩm a đã hết hàng', 409));
    const c = await mount(landing());
    const status = () => c.querySelector<HTMLElement>('[data-testid="gift-combos-status"]')!;
    expect(status().textContent).toBe('');
    mocks.get.mockResolvedValue(landing({ combos: [combo('c2', ['c', 300_000], ['d', 100_000], 15)] }));
    click(addAllButtons(c)[0]!);
    await flush(8);
    expect(cues(c)).toHaveLength(1);
    expect(status().getAttribute('role')).toBe('status');
    expect(status().textContent).toBe('Sản phẩm Sản phẩm a đã hết hàng');
    expect(status().querySelector('.text-danger-fg')).not.toBeNull();
  });

  it('"Tiết kiệm" là số máy chủ (cùng hàm giỏ trừ): bộ bị kẹp trần hứa đúng số kẹp, nhãn % là mức thật', async () => {
    const c = await mount(landing({ combos: [{ ...combo('c1', ['a', 120_000], ['b', 85_000], 50), saving: 30_000 }] }));
    const text = c.querySelector('[data-testid="gift-combos-list"]')!.textContent!;
    expect(text).toContain('Tiết kiệm 30.000đ');
    expect(text).toContain('175.000đ');
    expect(text).not.toContain('Combo -');
    // Giỏ cắt phần giảm theo dòng, không theo %: thẻ không ghi giá trong bộ của từng món.
    const lines = [...c.querySelectorAll('[data-testid="combo-item-price"]')].map((r) => r.textContent!);
    expect(lines[0]).toContain('120.000đ');
    expect(lines[0]).not.toContain('60.000đ');
  });

  it('số máy chủ khớp phép % từng món: thẻ ghi giá lẻ và giá trong bộ của từng món (cộng lại bằng giá cả bộ)', async () => {
    const c = await mount(landing({ combos: [{ ...combo('c1', ['a', 120_000], ['b', 85_000], 10), saving: 20_500 }] }));
    const rows = [...c.querySelectorAll('[data-testid="combo-item-price"]')].map((r) => r.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('108.000đ');
    expect(rows[1]).toContain('76.500đ');
  });

  it('khách chưa đăng nhập: chuyển sang đăng nhập kèm đường quay lại, không gọi giỏ', async () => {
    mocks.phase = 'guest';
    const c = await mount(landing());
    click(addAllButtons(c)[0]!);
    await flush();
    expect(mocks.addAll).not.toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith(expect.stringContaining('/dang-nhap'));
  });

  it('khách chưa đăng nhập, cờ giỏ khách bật: combo vào giỏ trình duyệt, báo đã thêm, không dòng "còn thiếu tới Miễn phí giao hàng" (chưa có giỏ máy chủ), không sang đăng nhập', async () => {
    mocks.phase = 'guest';
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/bundles/gift-landing') return landing();
      if (path === '/config/public') return { webGuestCartEnabled: true };
      throw new Error(`đường dẫn lạ ${path}`);
    });
    const c = await mount(landing());
    click(addAllButtons(c)[0]!);
    await flush();
    expect(mocks.addAll).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(readGuestCart().map(({ variationId, slug }) => ({ variationId, slug }))).toEqual([
      { variationId: 'v-a', slug: 'sp-a' },
      { variationId: 'v-b', slug: 'sp-b' },
    ]);
    const cue = c.querySelector('[data-testid="gift-combos-cue"]')!;
    expect(cue.textContent).toBe('Đã thêm cả combo vào giỏ');
  });

  it('0 combo: trạng thái trống có lối sang sản phẩm, mốc vẫn hiện', async () => {
    const c = await mount(landing({ combos: [] }));
    expect(c.textContent).toContain('Chưa có combo nào đang mở bán');
    expect(c.querySelector('a[href="/san-pham"]')).not.toBeNull();
    expect(addAllButtons(c)).toHaveLength(0);
    expect(c.querySelectorAll('[data-testid="gift-combos-callout"]')).toHaveLength(2);
  });

  it('không có dữ liệu máy chủ thì tự tải; nút đủ 44px và có tên đọc', async () => {
    const c = await mount(undefined);
    expect(mocks.get).toHaveBeenCalledWith('/bundles/gift-landing', { anonymous: true });
    expect(addAllButtons(c)).toHaveLength(2);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
  });
});

describe('GiftCombosView: bài hỏi "Bộ khởi đầu nhà xanh" (cờ catalog.green_starter_quiz_enabled)', () => {
  const named = (id: string, name: string, price: number): ProductCard => ({ ...card(id, price), name });
  const withNames = (b: BundleDTO, names: [string, string]): BundleDTO => ({ ...b, items: b.items.map((it, i) => ({ ...it, product: named(it.productId, names[i]!, it.product.basePrice) })) });
  const quizLanding = (): GiftLanding => ({
    combos: [withNames(combo('c1', ['a', 120_000], ['b', 85_000]), ['Túi vải', 'Hộp thủy tinh']), withNames(combo('c2', ['c', 300_000], ['d', 100_000], 15), ['Nước giặt enzyme', 'Xả vải'])],
    freeshipThreshold: 199_000,
    giftTrialMinOrder: null,
  });
  const titles = (c: HTMLElement) => Array.from(c.querySelectorAll('[data-testid="gift-combos-list"] h3, [data-testid="gift-combos-list"] [class*="title"]')).map((e) => e.textContent ?? '');
  const chip = (c: HTMLElement, label: string) => Array.from(c.querySelectorAll<HTMLButtonElement>('[data-testid="starter-quiz"] button')).find((b) => (b.textContent ?? '').trim() === label)!;

  afterEach(() => {
    mocks.quiz = false;
  });

  it('cờ tắt: không có bài hỏi', async () => {
    mocks.quiz = false;
    const c = await mount(quizLanding());
    expect(c.querySelector('[data-testid="starter-quiz"]')).toBeNull();
  });

  // Tên bài hỏi cùng cấp với tên combo (h3 dưới h2 của danh sách): combo đứng sau không bị đọc thành phần con của bài hỏi.
  const order = (c: HTMLElement) => Array.from(c.querySelectorAll('[data-testid="gift-combos-list"] h3')).map((e) => (e.id === 'starter-quiz-title' ? 'HỎI' : e.textContent));

  it('một combo: không có gì để xếp nên không hỏi', async () => {
    mocks.quiz = true;
    const c = await mount({ ...quizLanding(), combos: quizLanding().combos.slice(0, 1) });
    expect(c.querySelector('[data-testid="starter-quiz"]')).toBeNull();
    expect(addAllButtons(c)).toHaveLength(1);
  });

  const fiveCombos = (): GiftLanding => ({
    ...quizLanding(),
    combos: [
      ...quizLanding().combos,
      withNames(combo('c3', ['e', 90_000], ['f', 60_000]), ['Bàn chải tre', 'Khăn xô']),
      withNames(combo('c4', ['g', 95_000], ['h', 65_000]), ['Bình thủy tinh', 'Ống hút tre']),
      withNames(combo('c5', ['i', 95_000], ['k', 65_000]), ['Nước giặt bồ hòn', 'Túi lưới']),
    ],
  });

  it('cờ bật: ba combo đứng trước bài hỏi; chọn Giặt giũ thì combo hợp hiện ngay dưới câu hỏi, đủ năm combo; Xem tất cả trả lại thứ tự admin', async () => {
    mocks.quiz = true;
    const c = await mount(fiveCombos());
    expect(order(c)).toEqual(['Combo c1', 'Combo c2', 'Combo c3', 'HỎI', 'Combo c4', 'Combo c5']);
    const quiz = c.querySelector('[data-testid="starter-quiz"]');
    click(chip(c, 'Giặt giũ'));
    await flush(4);
    expect(order(c)).toEqual(['Combo c1', 'Combo c3', 'Combo c4', 'HỎI', 'Combo c2', 'Combo c5']);
    // Cùng một nút DOM: khách dùng bàn phím không bị mất tiêu điểm khi danh sách xếp lại.
    expect(c.querySelector('[data-testid="starter-quiz"]')).toBe(quiz);
    expect(c.querySelector('[data-testid="starter-quiz-status"]')!.textContent).toContain('Gợi ý cho nhà bạn');
    click(Array.from(c.querySelectorAll<HTMLButtonElement>('[data-testid="starter-quiz"] button')).find((b) => /Xem tất cả/.test(b.textContent ?? ''))!);
    await flush(4);
    expect(order(c)).toEqual(['Combo c1', 'Combo c2', 'Combo c3', 'HỎI', 'Combo c4', 'Combo c5']);
  });

  it('danh sách xếp lại phía trên làm câu hỏi dịch đi: trang cuộn bù đúng khoảng đó', async () => {
    mocks.quiz = true;
    const c = await mount(quizLanding());
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined);
    const tops = [500, 300];
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: tops.shift() ?? 300 }) as DOMRect);
    click(chip(c, 'Giặt giũ'));
    await flush(4);
    expect(scrollBy).toHaveBeenCalledWith(0, -200);
    rect.mockRestore();
    scrollBy.mockRestore();
  });

  it('không combo nào hợp: giữ nguyên danh sách và báo bằng chữ', async () => {
    mocks.quiz = true;
    const c = await mount(quizLanding());
    click(chip(c, 'Bếp'));
    await flush(4);
    expect(c.querySelector('[data-testid="starter-quiz-status"]')!.textContent).toContain('Chưa có combo hợp');
    expect(addAllButtons(c)).toHaveLength(2);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
  });
});
