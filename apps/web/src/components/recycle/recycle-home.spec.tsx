// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { headingProblems, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { makeRewardCatalog } from '@/components/loyalty/reward-fixtures';
import { ITEM_CARTON, ITEM_MILK, makeRequestSummary, makeWasteMe } from './recycle-fixtures';

// Chép ý recycle.spec.tsx (Mini App, §4.1): thẻ số dư, tiến độ quà, tác động, cách đổi, món nhận, yêu cầu đang xử lý, các thẻ
// trạng thái và thứ tự ưu tiên. Khác Mini App: khách chưa đủ điều kiện (eligibility khác OK, thường thiếu SĐT) thấy
// MiniAppOnlyNotice thay vì hộp chia sẻ SĐT (Q2); điều hướng là link; không có đường lách qua web.

const state = vi.hoisted(() => ({
  phase: 'authenticated' as string,
  me: null as unknown,
  rewards: null as unknown,
  catalogue: [] as unknown[],
  calls: [] as string[],
  fail: new Set<string>(),
  config: { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: false } } as Record<string, unknown>,
}));

vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => state.phase }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ retrySession: vi.fn() }) }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => state.config }));
vi.mock('@/lib/core-http', () => ({
  coreHttp: {
    get: async (path: string) => {
      state.calls.push(path);
      if (state.fail.has(path)) {
        state.fail.delete(path);
        throw new Error('mất mạng');
      }
      if (path === '/waste/me') return state.me;
      if (path === '/me/loyalty/rewards') return state.rewards;
      if (path === '/waste/catalogue') return state.catalogue;
      if (path === '/waste/points') return [{ id: 'p1', name: 'Kho thử', addressLine: '1 Đường Mẫu', communeName: 'Phường A', provinceName: 'TP.HCM' }];
      if (path === '/me/addresses') return [{ id: 'addr-1', phone: '0987654321', isDefault: true }];
      throw new Error(`chưa mock ${path}`);
    },
    patch: async (path: string, body: { phone: string }) => {
      state.calls.push(`PATCH ${path}:${body.phone}`);
      state.me = makeWasteMe({ balance: { pointsBalance: 9000, pointsConvertedBalance: 5000, redeemablePoints: 14_000 } });
      return { id: 'u1', phone: body.phone };
    },
    post: async () => {
      throw new Error('trang này không ghi dữ liệu');
    },
  },
}));

import { RecycleHome } from './recycle-home';
import { RecyclePageFooter } from './recycle-page-footer';

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<RecycleHome />);
  mounted.push(r);
  await flush(8);
  return r.container;
};
const link = (c: HTMLElement, href: string) => c.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);
/** Cách giao và câu đầy đủ từng bước nằm trong sheet "ⓘ Thể lệ" của khối Cách đổi (sheet dựng qua portal vào body). */
const openRules = async (c: HTMLElement) => {
  click(byText(c, '.tubu-waste-howto-head button', 'Thể lệ')!);
  await flush(3);
  const d = document.querySelector<HTMLElement>('[data-testid="waste-rules"]');
  if (!d) throw new Error('không mở được sheet Thể lệ');
  return d;
};
/** Dòng điều kiện của một món trong sheet ⓘ Thể lệ (w62-01: chuẩn bị, chỉ kho nhận, trần nằm ở đây thay vì trên thẻ). */
const itemRule = (rules: HTMLElement, name: string) => byText(rules.querySelector<HTMLElement>('[data-testid="waste-rules-items"]')!, 'li', name)!;
const closeRules = async () => {
  click(document.querySelector<HTMLElement>('[role="dialog"] button[aria-label="Đóng"]')!);
  await flush(3);
};

beforeEach(() => {
  state.phase = 'authenticated';
  state.calls = [];
  state.catalogue = [];
  state.fail = new Set();
  state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: false } };
  state.me = makeWasteMe({ balance: { pointsBalance: 9000, pointsConvertedBalance: 5000, redeemablePoints: 14_000 } });
  state.rewards = makeRewardCatalog({ redeemablePoints: 14_000 });
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  document.body.innerHTML = '';
});

describe('địa chỉ điểm nhận trong sheet Thể lệ', () => {
  it('nêu địa chỉ lấy từ /waste/points', async () => {
    const c = await mount();
    const rules = await openRules(c);
    await flush(6);
    expect(rules.querySelector('[data-testid="waste-point-addresses"]')?.textContent).toContain('1 Đường Mẫu, Phường A, TP.HCM');
  });
});

describe('hướng dẫn thu gom "Tubu thu gom những loại này" (W376, cờ waste.collect_guide_enabled)', () => {
  const guideMe = () => makeWasteMe({ laneLimits: { pickup: { minWeightKg: 0.5, maxWeightKg: 10 } } });
  const flagOn = () => {
    state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: false }, wasteCollectGuideEnabled: true };
  };

  it('cờ TẮT: dải 3 bước và sheet Thể lệ y như cũ (không dòng thu gom, mục điều kiện từng món còn, không mục hướng dẫn)', async () => {
    state.me = guideMe();
    const c = await mount();
    expect(c.querySelector('[data-testid="waste-collect-line"]')).toBeNull();
    const rules = await openRules(c);
    expect(rules.querySelector('[data-testid="waste-collect-guide"]')).toBeNull();
    expect(rules.querySelector('[data-testid="waste-rules-items"]')).not.toBeNull();
  });

  it('cờ BẬT: danh sách món chỉ hiện một lần (không thêm dòng "Tubu thu gom: …"); sheet có mục "Tubu thu gom những loại này" thay mục điều kiện từng món, kèm món sắp nhận và cân thu tận nhà lấy từ me.laneLimits', async () => {
    state.me = guideMe();
    flagOn();
    const c = await mount();
    expect(c.querySelector('[data-testid="waste-collect-line"]')).toBeNull();
    const rules = await openRules(c);
    const guide = rules.querySelector<HTMLElement>('[data-testid="waste-collect-guide"]')!;
    expect(guide.querySelector('h3')?.textContent).toBe('Tubu thu gom những loại này');
    expect(rules.querySelector('[data-testid="waste-rules-items"]')).toBeNull();
    expect(Array.from(guide.querySelectorAll('[data-testid="waste-collect-item"]')).map((li) => li.querySelector('p')?.textContent)).toEqual(
      expect.arrayContaining([ITEM_CARTON.name, ITEM_MILK.name]),
    );
    expect(guide.querySelector('[data-testid="waste-collect-pickup"]')?.textContent).toBe('Mỗi lần thu từ 0,5 kg đến 10 kg');
  });

  it('cờ BẬT, máy chủ đổi giới hạn (7 kg): chữ đổi theo; thiếu laneLimits (API cũ): không dòng cân, các mục khác vẫn có', async () => {
    state.me = makeWasteMe({ laneLimits: { pickup: { minWeightKg: 0, maxWeightKg: 7 } } });
    flagOn();
    let c = await mount();
    let rules = await openRules(c);
    expect(rules.querySelector('[data-testid="waste-collect-pickup"]')?.textContent).toBe('Mỗi lần thu tối đa 7 kg');
    await closeRules();
    mounted.pop()!.unmount();
    state.me = makeWasteMe({});
    c = await mount();
    rules = await openRules(c);
    expect(rules.querySelector('[data-testid="waste-collect-pickup"]')).toBeNull();
    expect(rules.querySelector('[data-testid="waste-collect-guide"]')).not.toBeNull();
  });

  it('cờ BẬT: món nguy hại chưa ACTIVE (Sắp nhận) không có ở mục hướng dẫn', async () => {
    state.me = makeWasteMe({ laneLimits: { pickup: { minWeightKg: 0.5, maxWeightKg: 10 } }, items: [ITEM_CARTON, { ...ITEM_MILK, id: 'item-pin', name: 'Pin cũ nguy hại', hazardous: true, status: 'COMING_SOON' }] });
    flagOn();
    const c = await mount();
    const rules = await openRules(c);
    expect(rules.querySelector('[data-testid="waste-collect-guide"]')?.textContent).not.toContain('Pin cũ nguy hại');
  });
});

describe('/doi-rac trang vào (§4.1)', () => {
  it('thẻ đầu trang: nhãn "Điểm Xanh của bạn", tổng hai lô, quy ra tiền, link "Đổi rác ngay"', async () => {
    const c = await mount();
    expect(c.textContent).toContain('Điểm Xanh của bạn');
    expect(c.textContent).toContain('14.000 điểm');
    expect(c.textContent).toContain('Dùng như 14.000đ khi mua sắm');
    expect(c.textContent).not.toContain('từ đổi rác');
    expect(link(c, '/doi-rac/tao')?.textContent).toContain('Đổi rác ngay');
  });

  it('tiến độ tới quà kế tiếp theo redeemablePoints của máy chủ + tương đương đơn vị món', async () => {
    const c = await mount();
    expect(c.textContent).toContain('Còn 6.000 điểm tới mã Miễn phí vận chuyển');
    expect(c.textContent).toContain('tương đương khoảng 6 thùng carton');
    expect(c.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('14000');
  });

  it('dòng tác động chỉ khi impactGrams làm tròn ra ít nhất 0,1 kg', async () => {
    state.me = makeWasteMe({ impactGrams: 1940 });
    let c = await mount();
    expect(c.textContent).toContain('Bạn đã gửi khoảng 1,9 kg bao bì cho Tubu');
    expect(c.textContent).toContain('Ước tính theo khối lượng trung bình');
    mounted.pop()!.unmount();
    for (const grams of [49, 0, null]) {
      state.me = makeWasteMe({ impactGrams: grams });
      c = await mount();
      expect(c.textContent).toContain('Điểm Xanh của bạn');
      expect(c.textContent).not.toContain('kg bao bì');
      mounted.pop()!.unmount();
    }
    state.me = makeWasteMe({ impactGrams: 50 });
    c = await mount();
    expect(c.textContent).toContain('Bạn đã gửi khoảng 0,1 kg bao bì cho Tubu');
  });

  it('ba cách đổi: chỉ cách đang bật ở cấu hình công khai; khoá đường kho ẩn Gửi về kho và Thu kèm đơn', async () => {
    state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } };
    state.me = makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: true }, shipLockedAt: '2026-10-01T00:00:00.000Z' });
    const c = await mount();
    const rules = await openRules(c);
    expect(rules.textContent).toContain('Mang tới điểm nhận');
    expect(rules.textContent).not.toContain('Gửi về kho Tubu HCM');
    expect(rules.textContent).not.toContain('Thu kèm đơn mua');
  });

  it('cờ pickup tắt → không có thẻ Thu kèm đơn; tiêu đề khối không đếm số thẻ', async () => {
    const c = await mount();
    expect(byText(c, 'h2', 'Cách đổi')).not.toBeNull();
    expect(c.textContent).not.toContain('Ba cách đổi');
    const rules = await openRules(c);
    expect(rules.textContent).toContain('Gửi về kho Tubu HCM');
    expect(rules.textContent).not.toContain('Thu kèm đơn mua');
  });

  it('khối Cách đổi: dải 3 bước có biểu tượng, nút chính ngay dưới; màn chính không còn danh sách cách giao hay hàng Thể lệ', async () => {
    const c = await mount();
    const strip = c.querySelector<HTMLElement>('[data-testid="waste-step-strip"]')!;
    expect(strip.tagName).toBe('OL');
    expect(Array.from(strip.querySelectorAll('li')).map((li) => li.getAttribute('data-step'))).toEqual(['pick', 'deliver', 'points']);
    expect(strip.querySelectorAll('svg')).toHaveLength(3);
    const how = strip.closest('section')!;
    expect(byText(how, 'h2', 'Cách đổi')).not.toBeNull();
    expect(link(how, '/doi-rac/tao')?.textContent).toBe('Đổi rác ngay');
    expect(c.textContent).not.toContain('Gửi về kho Tubu HCM');
    expect(link(c, '/doi-rac/quy-dinh')).toBeNull();
    const rules = await openRules(c);
    expect(rules.textContent).toContain('Mang tới điểm nhận hoặc gửi về kho Tubu');
    expect(rules.textContent).toContain('Miễn phí, nhận điểm khi người ở điểm xác nhận');
    expect(document.querySelector('[data-sheet-footer] a[href="/doi-rac/quy-dinh"]')?.textContent).toBe('Xem Thể lệ chương trình');
  });

  it('không cách giao nào mở với khách này → ẩn "Đổi rác ngay" nhưng vẫn hiện số dư', async () => {
    state.config = { isLoaded: true, waste: { enabled: true, dropoff: false, mailin: false, pickup: false } };
    const c = await mount();
    expect(c.textContent).toContain('Điểm Xanh của bạn');
    expect(link(c, '/doi-rac/tao')).toBeNull();
  });

  it('danh sách món: thẻ có tỉ lệ đổi, chuẩn bị nằm trong sheet ⓘ Thể lệ; món sắp nhận mờ, nhãn "Sắp nhận"', async () => {
    const c = await mount();
    expect(c.textContent).toContain('1 thùng = 1.000 điểm');
    expect(c.textContent).toContain('5 vỏ = 1.000 điểm');
    expect(c.textContent).not.toContain('Gấp phẳng, bỏ băng keo');
    expect(itemRule(await openRules(c), 'Thùng carton').textContent).toContain('Gấp phẳng, bỏ băng keo');
    await closeRules();
    const battery = Array.from(c.querySelectorAll<HTMLElement>('[data-item]')).find((e) => e.textContent?.includes('Pin đã dùng'))!;
    expect(battery.getAttribute('data-status')).toBe('COMING_SOON');
    expect(battery.textContent).toContain('Sắp nhận');
    expect(battery.className).not.toContain('opacity-');
    expect(battery.getAttribute('aria-disabled')).toBe('true');
  });

  it('yêu cầu đang xử lý: mã, cách giao, mini timeline; link tới /doi-rac/yeu-cau/:id; chữ "Yêu cầu của tôi" tới /doi-rac/yeu-cau', async () => {
    state.me = makeWasteMe({ openRequests: [makeRequestSummary({ method: 'MAIL_IN', status: 'IN_TRANSIT', pointName: 'Kho Tubu TP.HCM' })] });
    const c = await mount();
    expect(link(c, '/doi-rac/yeu-cau/req-1')?.textContent).toContain('TR-8K2M9');
    expect(c.querySelector('ol[aria-label="Tiến độ TR-8K2M9"]')).not.toBeNull();
    expect(link(c, '/doi-rac/yeu-cau')?.textContent).toContain('Yêu cầu của tôi');
  });

  it('yêu cầu vừa xong trong 7 ngày: thẻ "Vừa cộng X điểm" dẫn tới trang kết quả; không có thì không vẽ', async () => {
    const c0 = await mount();
    expect(c0.textContent).not.toContain('Vừa cộng');
    state.me = makeWasteMe({ recentCompleted: makeRequestSummary({ id: 'req-5', status: 'COMPLETED', pointsAwarded: 2500 }) });
    const c = await mount();
    expect(c.textContent).toContain('Vừa cộng 2.500 điểm');
    expect(link(c, '/doi-rac/xong/req-5')).not.toBeNull();
  });

  it('thẻ yêu cầu có một dòng trạng thái theo cách giao, kèm mini timeline', async () => {
    state.me = makeWasteMe({ openRequests: [makeRequestSummary({ method: 'MAIL_IN', status: 'IN_TRANSIT' })] });
    const c = await mount();
    expect(c.textContent).toContain('Đang vận chuyển');
    expect(c.querySelector('ol[aria-label="Tiến độ TR-8K2M9"]')).not.toBeNull();
  });

  it('thẻ yêu cầu liệt kê từng món dạng "Tên món: số lượng đơn vị", không lặp danh từ đơn vị', async () => {
    state.me = makeWasteMe({
      openRequests: [
        makeRequestSummary({
          lines: [
            { itemName: 'Thùng carton cũ', unitLabel: 'thùng', declaredQty: 3 },
            { itemName: 'Vỏ hộp sữa sạch', unitLabel: 'vỏ', declaredQty: 5 },
          ],
        }),
      ],
    });
    const c = await mount();
    expect(c.textContent).toContain('Thùng carton cũ: 3 thùng, Vỏ hộp sữa sạch: 5 vỏ');
  });

  it('không còn hàng tab ba mục; "Đổi quà" mở tab Đổi quà của Ưu đãi, "Quà của tôi" ngay dưới, mỗi lối đúng một lần', async () => {
    const c = await mount();
    expect(c.querySelector('[data-testid="ecosystem-nav-pills"]')).toBeNull();
    expect(link(c, '/kho-qua')).toBeNull();
    const redeem = c.querySelectorAll('a[href="/uu-dai?tab=rewards"]');
    const mine = c.querySelectorAll('a[href="/kho-qua/cua-toi"]');
    expect(redeem).toHaveLength(1);
    expect(mine).toHaveLength(1);
    expect(redeem[0]!.textContent).toContain('Đổi quà');
    expect(mine[0]!.textContent).toBe('Quà của tôi');
    expect(redeem[0]!.nextElementSibling).toBe(mine[0]);
  });

  it.each([
    ['chương trình tạm dừng', { programmeEnabled: false }],
    ['khách bị khoá', { blocked: true }],
    ['chưa có SĐT', { eligibility: 'NEED_PHONE', balance: null, monthUsage: null }],
  ] as const)('%s: vẫn có đủ hai lối Đổi quà và Quà của tôi (trước đây nhờ hàng tab)', async (_label, over) => {
    state.me = makeWasteMe(over);
    const c = await mount();
    expect(c.querySelectorAll('a[href="/uu-dai?tab=rewards"]')).toHaveLength(1);
    expect(c.querySelectorAll('a[href="/kho-qua/cua-toi"]')).toHaveLength(1);
  });

  it.each([true, false])('khách chưa đăng nhập, chương trình bật=%s: có lối xem quà, không có "Quà của tôi" (cần tài khoản)', async (enabled) => {
    state.phase = 'guest';
    state.config = { isLoaded: true, waste: { enabled, dropoff: enabled, mailin: enabled, pickup: false } };
    const c = await mount();
    expect(c.querySelectorAll('a[href="/uu-dai?tab=rewards"]')).toHaveLength(1);
    expect(link(c, '/kho-qua/cua-toi')).toBeNull();
  });

  it('thể lệ tới /doi-rac/quy-dinh; lối vào quầy chỉ khi có deskPoints', async () => {
    state.me = makeWasteMe({ deskPoints: [{ id: 'pt-1', name: 'Đại lý Cô Ba', kind: 'PARTNER' }] });
    const c = await mount();
    expect(link(c, '/doi-rac/quay')?.textContent).toContain('Nhận hàng tại điểm');
    expect(link(c, '/doi-rac/quy-dinh')).toBeNull();
    await openRules(c);
    expect(document.querySelector('[data-sheet-footer] a[href="/doi-rac/quy-dinh"]')?.textContent).toContain('Thể lệ chương trình');
  });

  it('không cách giao nào mở: không có khối Cách đổi, Thể lệ chương trình về lại hàng cuối trang', async () => {
    state.config = { isLoaded: true, waste: { enabled: true, dropoff: false, mailin: false, pickup: false } };
    const c = await mount();
    expect(c.querySelector('[data-testid="waste-step-strip"]')).toBeNull();
    expect(link(c, '/doi-rac/quy-dinh')?.textContent).toContain('Thể lệ chương trình');
  });

  it('đang chờ /waste/me: khung chờ nằm trong vùng aria-busy để chân trang gọn ẩn tới khi dữ liệu về (footer CLS)', async () => {
    state.me = new Promise(() => {});
    const c = await mount();
    expect(c.querySelector('[aria-busy="true"] [data-skeleton]')).not.toBeNull();
    expect(c.querySelector('[aria-busy="true"]')!.closest('[role="status"]')).toBeNull();
  });

  it('không có deskPoints → không có lối vào quầy', async () => {
    const c = await mount();
    expect(c.textContent).toContain('Điểm Xanh của bạn');
    expect(link(c, '/doi-rac/quay')).toBeNull();
  });

  it.each([
    ['chương trình tạm dừng', { programmeEnabled: false }],
    ['khách bị khoá', { blocked: true }],
  ] as const)('%s: có deskPoints thì vẫn có lối vào quầy, không thì không', async (_label, over) => {
    state.me = makeWasteMe({ ...over, deskPoints: [{ id: 'pt-1', name: 'Kho Tubu TP.HCM', kind: 'WAREHOUSE' }] });
    let c = await mount();
    expect(link(c, '/doi-rac/quay')?.textContent).toContain('Nhận hàng tại điểm');
    mounted.pop()!.unmount();
    state.me = makeWasteMe({ ...over, deskPoints: [] });
    c = await mount();
    expect(c.textContent).toMatch(/Chương trình đang tạm dừng|Tài khoản của bạn tạm không tham gia/);
    expect(link(c, '/doi-rac/quay')).toBeNull();
  });
});

describe('/doi-rac thẻ trạng thái và thứ tự ưu tiên (§4.1)', () => {
  it('chương trình tắt: ẩn thẻ đầu, ba cách, món, quà; hiện "Chương trình đang tạm dừng" và yêu cầu đang đi', async () => {
    state.me = makeWasteMe({ programmeEnabled: false, openRequests: [makeRequestSummary()] });
    const c = await mount();
    expect(c.textContent).toContain('Chương trình đang tạm dừng');
    for (const t of ['Điểm Xanh của bạn', 'Đổi rác ngay']) expect(c.textContent).not.toContain(t);
    expect(byText(c, 'h2', 'Cách đổi')).toBeNull();
    expect(byText(c, 'h2', 'Tubu nhận những món này')).toBeNull();
    expect(c.querySelector('[data-item]')).toBeNull();
    expect(link(c, '/uu-dai?tab=rewards')).not.toBeNull();
    expect(link(c, '/doi-rac/yeu-cau/req-1')).not.toBeNull();
  });

  it('chương trình tắt: yêu cầu Mang tới và Thu kèm đơn chưa gắn đọc "Đang tạm dừng", Gửi về kho giữ nhãn cũ', async () => {
    state.me = makeWasteMe({
      programmeEnabled: false,
      openRequests: [
        makeRequestSummary({ id: 'r-d', code: 'TR-DROP1' }),
        makeRequestSummary({ id: 'r-p', code: 'TR-PICK1', method: 'PICKUP' }),
        makeRequestSummary({ id: 'r-m', code: 'TR-MAIL1', method: 'MAIL_IN' }),
      ],
    });
    state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } };
    const c = await mount();
    expect(c.textContent?.split('Đang tạm dừng').length).toBe(3);
    expect(c.textContent).toContain('Chờ bạn gửi kiện');
    expect(c.textContent).not.toContain('Chờ bạn mang tới');
    expect(c.textContent).not.toContain('Chờ gắn vào đơn');
  });

  it('khách bị khoá: yêu cầu Mang tới đọc "Đang tạm dừng"', async () => {
    state.me = makeWasteMe({ blocked: true, openRequests: [makeRequestSummary()] });
    const c = await mount();
    expect(c.textContent).toContain('Đang tạm dừng');
    expect(c.textContent).not.toContain('Chờ bạn mang tới');
  });

  it('chương trình bật: Mang tới đọc "Chờ bạn mang tới"; Thu kèm đơn tạm dừng khi cờ pickup tắt', async () => {
    state.me = makeWasteMe({ openRequests: [makeRequestSummary(), makeRequestSummary({ id: 'r-p', code: 'TR-PICK1', method: 'PICKUP' })] });
    state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } };
    let c = await mount();
    expect(c.textContent).toContain('Chờ bạn mang tới');
    expect(c.textContent).toContain('Chờ gắn vào đơn');
    mounted.pop()!.unmount();
    state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: false } };
    c = await mount();
    expect(c.textContent).toContain('Chờ bạn mang tới');
    expect(c.textContent).toContain('Đang tạm dừng');
    expect(c.textContent).not.toContain('Chờ gắn vào đơn');
  });

  it('NEED_PHONE + chương trình bật + có deskPoints: thẻ lưu SĐT native trên Web (tự điền từ sổ địa chỉ, lưu 1 chạm mở ngay Đổi rác) kèm lối vào /doi-rac/quay', async () => {
    state.me = makeWasteMe({ eligibility: 'NEED_PHONE', balance: null, monthUsage: null, deskPoints: [{ id: 'pt-1', name: 'Đại lý Cô Ba', kind: 'PARTNER' }] });
    const c = await mount();
    expect(c.querySelector('[data-testid="web-recycle-phone-card"]')).not.toBeNull();
    expect(c.textContent).not.toContain('Tính năng này cần mở Tubu Tree trên Zalo.');
    expect(link(c, '/doi-rac/quay')?.textContent).toContain('Nhận hàng tại điểm');
    const phoneInput = c.querySelector<HTMLInputElement>('input[type="tel"]')!;
    expect(phoneInput.value).toBe('0987 654 321');
    click(byText(c, 'button', 'Xác nhận SĐT & Đổi rác ngay'));
    await flush(10);
    expect(state.calls).toContain('PATCH /me/contact-phone:0987654321');
    expect(c.textContent).toContain('Điểm Xanh của bạn');
  });

  it('khách bị khoá: thẻ khoá, yêu cầu RECEIVED ghi "Đang chờ Tubu xem lại"', async () => {
    state.me = makeWasteMe({ blocked: true, openRequests: [makeRequestSummary({ method: 'MAIL_IN', status: 'RECEIVED' })] });
    const c = await mount();
    expect(c.textContent).toContain('Tài khoản của bạn tạm không tham gia Đổi rác, liên hệ Tubu Tree');
    expect(c.textContent).toContain('Đang chờ Tubu xem lại');
    expect(link(c, '/doi-rac/tao')).toBeNull();
  });

  it('eligibility GUEST: hiện tổng quan chương trình + nút đăng nhập, không còn MiniAppOnlyNotice; NEED_PHONE: hiện thẻ xác nhận SĐT native trên Web', async () => {
    state.me = makeWasteMe({ eligibility: 'GUEST', balance: null, monthUsage: null });
    let c = await mount();
    expect(c.textContent).not.toContain('Tính năng này cần mở Tubu Tree trên Zalo.');
    expect(c.querySelector('a[href*="/dang-nhap"]')).not.toBeNull();
    expect(state.calls).not.toContain('/me/loyalty/rewards');
    mounted.pop()!.unmount();

    state.me = makeWasteMe({ eligibility: 'NEED_PHONE', balance: null, monthUsage: null });
    c = await mount();
    expect(c.querySelector('[data-testid="web-recycle-phone-card"]')).not.toBeNull();
    expect(c.textContent).not.toContain('Tính năng này cần mở Tubu Tree trên Zalo.');
    expect(link(c, '/doi-rac/yeu-cau')).toBeNull();
    expect(link(c, '/doi-rac/tao')).toBeNull();
  });

  it('NEED_PHONE + chương trình tắt: chỉ thẻ tạm dừng, không có thông báo Mini App', async () => {
    state.me = makeWasteMe({ programmeEnabled: false, eligibility: 'NEED_PHONE', balance: null, monthUsage: null });
    const c = await mount();
    expect(c.textContent).toContain('Chương trình đang tạm dừng');
    expect(c.textContent).not.toContain('Tính năng này cần mở Tubu Tree trên Zalo.');
  });

  it('khách chưa đăng nhập + chương trình tắt: chỉ thẻ tạm dừng, không gọi /waste/me', async () => {
    state.phase = 'guest';
    state.config = { isLoaded: true, waste: { enabled: false, dropoff: false, mailin: false, pickup: false } };
    const c = await mount();
    expect(c.textContent).toContain('Chương trình đang tạm dừng');
    expect(c.querySelector('a[href^="/dang-nhap"]')).toBeNull();
    expect(state.calls).not.toContain('/waste/me');
  });

  it('khách chưa đăng nhập + chương trình bật: mời đăng nhập, quay lại đúng /doi-rac', async () => {
    state.phase = 'guest';
    const c = await mount();
    expect(c.querySelector('a[href*="/dang-nhap"]')?.getAttribute('href')).toContain(encodeURIComponent('/doi-rac'));
    expect(state.calls).not.toContain('/waste/me');
  });

  it('khách chưa đăng nhập + chương trình bật: thấy chương trình trước (bước, món, kho TP.HCM, Thể lệ), nút đăng nhập sau kèm lý do SĐT', async () => {
    state.phase = 'guest';
    state.catalogue = [ITEM_CARTON, { ...ITEM_MILK, warehouseOnly: true }];
    const c = await mount();
    expect(state.calls).toContain('/waste/catalogue');
    expect(c.textContent).toContain('Đổi bao bì lấy Điểm Xanh');
    expect(c.querySelectorAll('[data-testid="waste-step-strip"] li')).toHaveLength(3);
    expect(c.querySelectorAll('[data-item]')).toHaveLength(2);
    expect(byText(c, '[data-item]', 'Vỏ hộp sữa')!.textContent).not.toContain('Chỉ kho TP.HCM nhận');
    const rules = await openRules(c);
    expect(itemRule(rules, 'Vỏ hộp sữa').textContent).toContain('Chỉ kho TP.HCM nhận');
    expect(itemRule(rules, 'Thùng carton').textContent).not.toContain('Chỉ kho TP.HCM nhận');
    expect(rules.querySelectorAll('ol li')).toHaveLength(3);
    expect(rules.textContent).not.toContain('Cách giao');
    expect(document.querySelector('[data-sheet-footer] a[href="/doi-rac/quy-dinh"]')).not.toBeNull();
    await closeRules();
    const login = c.querySelector('a[href*="/dang-nhap"]')!;
    expect(login.textContent).toContain('Đăng nhập để đổi rác');
    expect(c.textContent).toContain('Cần số điện thoại để cộng Điểm Xanh');
    expect(c.textContent!.indexOf('Tubu nhận những món này')).toBeLessThan(c.textContent!.indexOf('Đăng nhập để đổi rác'));
  });

  it('khách chưa đăng nhập, điện thoại: lý do cần SĐT nằm đầu trang, thanh dính đáy chỉ còn nút (không che nội dung)', async () => {
    state.phase = 'guest';
    const c = await mount();
    const note = [...c.querySelectorAll('p')].find((p) => p.textContent!.includes('Cần số điện thoại để cộng Điểm Xanh') && p.className.includes('md:hidden'));
    expect(note).toBeDefined();
    expect(note!.className).toContain('md:hidden');
    expect(c.textContent!.indexOf('Cần số điện thoại để cộng Điểm Xanh')).toBeLessThan(c.textContent!.indexOf('Đổi bao bì lấy Điểm Xanh'));
    const bar = c.querySelector('[data-sticky-bar], [aria-label="Đăng nhập để đổi rác"]');
    expect(bar).not.toBeNull();
    expect(bar!.textContent).toContain('Đăng nhập để đổi rác');
    expect(bar!.textContent).not.toContain('Cần số điện thoại');
  });

  it('khách chưa đăng nhập: danh mục rỗng thì không hiện tiêu đề món với danh sách trống', async () => {
    state.phase = 'guest';
    state.catalogue = [];
    const c = await mount();
    expect(c.textContent).not.toContain('Tubu nhận những món này');
    expect(c.querySelector('a[href*="/dang-nhap"]')).not.toBeNull();
  });

  it('khách chưa đăng nhập: danh mục lỗi thì vẫn thấy bước và nút đăng nhập', async () => {
    state.phase = 'guest';
    state.fail.add('/waste/catalogue');
    const c = await mount();
    expect(c.querySelectorAll('ol li')).toHaveLength(3);
    expect(c.querySelector('a[href*="/dang-nhap"]')).not.toBeNull();
  });

  it('lối vào quầy nằm trên cùng, trước thẻ điểm; món chỉ kho nhận ghi trong sheet Thể lệ; 0 điểm thì không dòng "Dùng như 0đ"', async () => {
    state.me = makeWasteMe({
      deskPoints: [{ id: 'pt-1', name: 'Đại lý Cô Ba', kind: 'PARTNER' }],
      items: [ITEM_CARTON, { ...ITEM_MILK, warehouseOnly: true }],
      balance: { pointsBalance: 0, pointsConvertedBalance: 0, redeemablePoints: 0 },
    });
    const c = await mount();
    expect(c.textContent!.indexOf('Nhận hàng tại điểm')).toBeLessThan(c.textContent!.indexOf('Điểm Xanh của bạn'));
    expect(c.textContent).not.toContain('Dùng như');
    expect(itemRule(await openRules(c), 'Vỏ hộp sữa').textContent).toContain('Chỉ kho TP.HCM nhận');
  });

  it('khách chưa đăng nhập + cấu hình chưa tải: mời đăng nhập, không nháy "tạm dừng"', async () => {
    state.phase = 'guest';
    state.config = { isLoaded: false, waste: { enabled: false, dropoff: false, mailin: false, pickup: false } };
    const c = await mount();
    expect(c.querySelector('a[href*="/dang-nhap"]')).not.toBeNull();
    expect(c.textContent).not.toContain('Chương trình đang tạm dừng');
  });

  it('khách chưa đăng nhập, gửi kho đã tắt: giới thiệu không hứa gửi về kho Tubu (XANH-02)', async () => {
    state.phase = 'guest';
    state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: false, pickup: false } };
    const c = await mount();
    expect(c.textContent).toContain('Mang bao bì sạch tới điểm nhận. Điểm Xanh dùng để đổi quà và mã giảm giá.');
    expect(c.textContent).not.toContain('gửi về kho Tubu');
  });

  it('khách chưa đăng nhập + cấu hình chưa tải: không hiện câu giới thiệu theo cờ mặc định', async () => {
    state.phase = 'guest';
    state.config = { isLoaded: false, waste: { enabled: false, dropoff: false, mailin: false, pickup: false } };
    const c = await mount();
    expect(c.textContent).not.toContain('Đổi bao bì sạch lấy Điểm Xanh');
    expect(c.textContent).not.toContain('Chọn cách giao đang mở khi tạo yêu cầu');
  });

  it('đang khôi phục phiên → "Đang tải…", không kẹt', async () => {
    state.phase = 'loading';
    const c = await mount();
    expect(c.textContent).toContain('Đang tải…');
  });

  it('phiên lỗi mạng → SessionUnavailable, không vẽ trang trống', async () => {
    state.phase = 'unavailable';
    const c = await mount();
    expect(c.textContent).toContain('Không kết nối được với Tubu Tree');
  });

  it('lỗi tải /waste/me → ErrorState, "Thử lại" tải lại được', async () => {
    state.fail.add('/waste/me');
    const c = await mount();
    expect(c.textContent).toContain('mất mạng');
    // Quà nằm ở API khác, vẫn xem được khi phần Đổi rác lỗi.
    expect(c.querySelectorAll('a[href="/uu-dai?tab=rewards"]')).toHaveLength(1);
    expect(c.querySelectorAll('a[href="/kho-qua/cua-toi"]')).toHaveLength(1);
    click(byText(c, 'button', 'Thử lại'));
    await flush(6);
    expect(c.textContent).toContain('Điểm Xanh của bạn');
  });

  it('một h1, không nút lồng nhau, vùng chạm đủ 44px, mọi điều khiển có tên', async () => {
    state.me = makeWasteMe({ openRequests: [makeRequestSummary()], deskPoints: [{ id: 'pt-1', name: 'Kho', kind: 'WAREHOUSE' }] });
    const c = await mount();
    expect(c.querySelectorAll('h1')).toHaveLength(1);
    expect(headingProblems(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
    expect(c.querySelector('a a, button button, a button, button a')).toBeNull();
  });
});

describe('/doi-rac — diện mạo Mini App ở điện thoại', () => {
  it('nút lịch sử là chữ gọn không xuống dòng; thẻ điểm không viền; hàng Kho quà nằm trong thẻ', async () => {
    const c = await mount();
    const history = link(c, '/doi-rac/yeu-cau') as HTMLAnchorElement;
    expect(history.textContent).toContain('Yêu cầu của tôi');
    expect(history.className).not.toContain('px-5');
    expect(history.className).toContain('whitespace-nowrap');
    const pointsCard = byText(c, 'p', 'Điểm Xanh của bạn')!.parentElement!;
    expect(pointsCard.className).toContain('max-md:border-transparent');
    const sideCol = c.querySelector<HTMLElement>('[data-recycle-col="side"]')!;
    const khoRow = link(sideCol, '/uu-dai?tab=rewards')!;
    const rows = khoRow.parentElement!;
    expect(rows.className).toContain('box-shadow:var(--elevation');
    expect(rows.className).not.toContain('max-md:bg-transparent');
    expect(khoRow.className).not.toContain('max-md:px-0');
  });

  it('tiêu đề chừa 48px cho nút lùi nổi vì thân trang được kéo lên ngang nút', async () => {
    const c = await mount();
    expect(c.querySelector('h1')!.parentElement!.className).toContain('max-md:pl-12');
    expect(c.querySelector('a[aria-label="Trang chủ"]')).toBeNull();
  });

  it('dải bước và cách giao là chữ phẳng, không viền để khách khỏi tưởng bấm được', async () => {
    const c = await mount();
    for (const li of Array.from(c.querySelectorAll<HTMLElement>('[data-testid="waste-step-strip"] li'))) {
      expect(li.className).not.toContain('border');
      expect(li.className).not.toContain('shadow');
    }
    const rules = await openRules(c);
    const row = byText(rules, 'p', 'Mang tới điểm nhận')!.parentElement!;
    expect(row.tagName).toBe('LI');
    expect(row.className).not.toContain('border');
    expect(row.className).not.toContain('shadow');
  });
});

describe('số đều của khung chính', () => {
  it('<main> dùng tabular-nums để điểm, số lượng và ngày không rung khi đổi', async () => {
    const c = await mount();
    expect(c.querySelector('main')?.className).toContain('tabular-nums');
  });
});

describe('/doi-rac — máy tính: hai cột cân đối từ lg', () => {
  const classes = (el: Element) => el.className.split(/\s+/);
  const before = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  it('hai cột chia theo thứ tự DOM của Mini: thẻ điểm, Cách đổi và yêu cầu đang xử lý bên trái; món nhận và lối vào Kho quà bên phải', async () => {
    state.me = makeWasteMe({ openRequests: [makeRequestSummary()] });
    const c = await mount();
    const layout = c.querySelector('[data-testid="recycle-home-layout"]') as HTMLElement;
    expect(classes(layout)).toEqual(expect.arrayContaining(['flex', 'flex-col', 'gap-4', 'lg:grid', 'lg:grid-cols-2', 'lg:items-start', 'lg:gap-6']));
    const [main, side] = Array.from(layout.children) as HTMLElement[];
    expect(layout.children).toHaveLength(2);
    for (const col of [main!, side!]) expect(classes(col)).toEqual(expect.arrayContaining(['contents', 'lg:flex', 'lg:flex-col', 'lg:gap-4']));

    const points = byText(c, 'p', 'Điểm Xanh của bạn')!;
    const requests = byText(c, 'h2', 'Yêu cầu đang xử lý')!;
    const methods = byText(c, 'h2', 'Cách đổi')!;
    const kho = link(side!, '/uu-dai?tab=rewards')!;
    expect(main!.contains(points) && main!.contains(methods) && main!.contains(requests)).toBe(true);
    expect(side!.contains(kho)).toBe(true);
    expect(side!.querySelector('[data-item]')).not.toBeNull();
    expect(before(points, methods) && before(methods, requests) && before(requests, kho)).toBe(true);
  });

  it('món nhận nằm thẳng trong cột phải (không còn lưới lồng trong cột nửa trang)', async () => {
    const c = await mount();
    const side = c.querySelector('[data-recycle-col="side"]')!;
    const items = byText(c, 'h2', 'Tubu nhận những món này')!.parentElement!;
    expect(items.parentElement).toBe(side);
  });

  it('yêu cầu đang xử lý: hai thẻ một hàng từ md, nhưng một hàng mỗi yêu cầu ở lg vì cột chỉ nửa khung; trang tạm dừng giữ hai thẻ', async () => {
    state.me = makeWasteMe({ openRequests: [makeRequestSummary(), makeRequestSummary({ id: 'r-p', code: 'TR-PICK1', method: 'PICKUP' })] });
    let c = await mount();
    let cards = byText(c, 'h2', 'Yêu cầu đang xử lý')!.nextElementSibling as HTMLElement;
    expect(classes(cards)).toEqual(expect.arrayContaining(['md:grid-cols-2', 'lg:grid-cols-1']));
    mounted.forEach((m) => m.unmount());
    mounted = [];
    state.me = makeWasteMe({ programmeEnabled: false, openRequests: [makeRequestSummary(), makeRequestSummary({ id: 'r-p', code: 'TR-PICK1', method: 'PICKUP' })] });
    c = await mount();
    cards = byText(c, 'h2', 'Yêu cầu đang xử lý')!.nextElementSibling as HTMLElement;
    expect(classes(cards)).toContain('md:grid-cols-2');
    expect(classes(cards)).not.toContain('lg:grid-cols-1');
    expect(c.querySelector('[data-testid="recycle-home-layout"]')).toBeNull();
  });
});

describe('/doi-rac: thẻ Shipper lấy tận nhà', () => {
  it('cờ pickup bật: thẻ nằm sau Thu kèm đơn, nói trừ phí ship bằng Điểm Xanh; cờ tắt hay khoá đường kho thì ẩn', async () => {
    state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } };
    state.me = makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: true } });
    let c = await mount();
    let rules = await openRules(c);
    expect(rules.textContent).toContain('Shipper lấy tận nhà');
    expect(rules.textContent).toContain('Bưu tá tới tận nhà lấy, trừ phí ship bằng Điểm Xanh');
    const text = rules.textContent!;
    const at = (n: string) => text.indexOf(n);
    const names = ['Mang tới điểm nhận', 'Gửi về kho Tubu HCM', 'Thu kèm đơn mua', 'Shipper lấy tận nhà'];
    expect(names.map(at).every((i) => i >= 0)).toBe(true);
    expect(names.map(at)).toEqual([...names.map(at)].sort((a, b) => a - b));
    await closeRules();

    state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: false } };
    state.me = makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: false } });
    c = await mount();
    rules = await openRules(c);
    expect(rules.textContent).not.toContain('Shipper lấy tận nhà');
    await closeRules();

    state.config = { isLoaded: true, waste: { enabled: true, dropoff: true, mailin: true, pickup: true } };
    state.me = makeWasteMe({ laneFlags: { dropoff: true, mailin: true, pickup: true }, shipLockedAt: '2026-10-01T00:00:00.000Z' });
    c = await mount();
    rules = await openRules(c);
    expect(rules.textContent).not.toContain('Shipper lấy tận nhà');
  });
});

describe('/doi-rac: khối dựng ở máy chủ (Câu hỏi thường gặp) nằm cuối <main> ở mọi trạng thái', () => {
  const withFooter = async () => {
    const r = render(
      <RecyclePageFooter footer={<section id="faq-slot">FAQ</section>}>
        <RecycleHome />
      </RecyclePageFooter>,
    );
    mounted.push(r);
    await flush(8);
    return r.container;
  };
  it.each(['loading', 'guest', 'authenticated'])('%s', async (phase) => {
    state.phase = phase;
    const c = await withFooter();
    const main = c.querySelector('main')!;
    expect(main.lastElementChild?.id).toBe('faq-slot');
    expect(c.querySelectorAll('#faq-slot')).toHaveLength(1);
  });
  it('không bọc RecyclePageFooter (màn cũ, spec khác) thì không thêm gì', async () => {
    state.phase = 'guest';
    const c = await mount();
    expect(c.querySelector('#faq-slot')).toBeNull();
  });
});

describe('/doi-rac một kiểu thẻ', () => {
  it('"Quà của tôi" và danh sách món là thẻ cả ở điện thoại; điều kiện trong sheet không dùng chữ 12px', async () => {
    const c = await mount();
    for (const el of [link(c, '/kho-qua/cua-toi')!, c.querySelector<HTMLElement>('[data-item]')!]) {
      const card = el.closest<HTMLElement>('.shadow-card');
      expect(card).not.toBeNull();
      expect(card!.className).not.toContain('max-md:bg-transparent');
    }
    const rules = await openRules(c);
    expect(rules.querySelectorAll('[data-testid="waste-rules-items"] li .text-xs')).toHaveLength(0);
  });
});
