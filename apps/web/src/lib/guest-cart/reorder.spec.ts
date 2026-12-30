// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { GuestReorderDTO } from '@tubutree/shared-types';
import { GUEST_CART_MAX_LINES, readGuestCart } from './store';
import { GUEST_CART_KEY } from '../guest-prebuilt';
import { GUEST_REORDER_NOTE_KEY, addReorderLines, saveGuestReorderNote, takeGuestReorderNote } from './reorder';

const line = (id: string, quantity: number, maxQty: number, variationName: string | null = null) => ({
  variationId: id,
  slug: `sp-${id}`,
  quantity,
  maxQty,
  productName: `Món ${id}`,
  variationName,
});
const dto = (lines: GuestReorderDTO['lines'], skipped: GuestReorderDTO['skipped'] = []): GuestReorderDTO => ({ lines, skipped });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('mua lại của khách: phân loại đặt bằng tên món', () => {
  it('lời báo món bỏ và món không thêm được chỉ nêu tên một lần', () => {
    localStorage.setItem(
      GUEST_CART_KEY,
      JSON.stringify(Array.from({ length: GUEST_CART_MAX_LINES }, (_, i) => ({ variationId: `x${i}`, slug: `x-${i}`, quantity: 1, addedAt: 1 }))),
    );
    const out = addReorderLines(dto([{ ...line('v9', 1, 5, 'Hoa ly trắng'), productName: 'Hoa ly trắng' }], [{ productName: 'Hoa ly trắng', variationName: 'Hoa ly trắng', reason: 'INACTIVE' }]));
    expect(out).toEqual({ kind: 'none', note: { skipped: [{ name: 'Hoa ly trắng', reason: 'INACTIVE' }, { name: 'Hoa ly trắng', reason: 'NOT_ADDED' }] } });
  });
});

describe('addReorderLines', () => {
  it('thêm món vào giỏ khách, món máy chủ bỏ vào lời báo kèm lý do', () => {
    const out = addReorderLines(
      dto([line('v1', 2, 5, 'Chai 500ml')], [
        { productName: 'Xà phòng', variationName: '100g', reason: 'OUT_OF_STOCK' },
        { productName: 'Nước lau sàn', variationName: null, reason: 'INACTIVE' },
      ]),
    );
    expect(out).toEqual({
      kind: 'added',
      note: { skipped: [{ name: 'Xà phòng (100g)', reason: 'OUT_OF_STOCK' }, { name: 'Nước lau sàn', reason: 'INACTIVE' }] },
    });
    expect(readGuestCart().map((l) => [l.variationId, l.quantity])).toEqual([['v1', 2]]);
  });

  it('số bị giảm theo tồn thì lời báo nêu tên và số còn, ghi rồi đọc lại giữ nguyên', () => {
    const out = addReorderLines(dto([{ ...line('v1', 2, 2), reducedFrom: 5 }]));
    const note = { skipped: [], reduced: [{ name: 'Món v1', quantity: 2, added: 2 }] };
    expect(out).toEqual({ kind: 'added', note });
    saveGuestReorderNote(note);
    expect(takeGuestReorderNote()).toEqual(note);
  });

  it('giỏ đã có sẵn: lời báo nói đúng số vừa thêm, kể cả 0 và khi máy chủ không cắt số', () => {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify([{ variationId: 'v1', slug: 'sp-v1', quantity: 3, addedAt: 1 }, { variationId: 'v2', slug: 'sp-v2', quantity: 2, addedAt: 1 }]));
    const out = addReorderLines(dto([{ ...line('v1', 3, 3), reducedFrom: 5 }, line('v2', 5, 5)]));
    expect(out).toEqual({ kind: 'added', note: { skipped: [], reduced: [{ name: 'Món v1', quantity: 3, added: 0 }, { name: 'Món v2', quantity: 5, added: 3 }] } });
  });

  it('cộng dồn món đã có nhưng kẹp theo tồn máy chủ báo; đã đủ số hàng còn thì vẫn tính là đã có, không báo bỏ', () => {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify([{ variationId: 'v1', slug: 'sp-v1', quantity: 2, addedAt: 1 }, { variationId: 'v2', slug: 'sp-v2', quantity: 3, addedAt: 1 }]));
    const out = addReorderLines(dto([line('v1', 2, 3), line('v2', 1, 3)]));
    expect(out).toEqual({ kind: 'added', note: { skipped: [], reduced: [{ name: 'Món v1', quantity: 3, added: 1 }, { name: 'Món v2', quantity: 3, added: 0 }] } });
    expect(readGuestCart().map((l) => [l.variationId, l.quantity])).toEqual([['v1', 3], ['v2', 3]]);
  });

  it('giỏ khách đủ 30 dòng: món mới vào lời báo "chưa thêm được"; không món nào vào giỏ thì kind none', () => {
    localStorage.setItem(
      GUEST_CART_KEY,
      JSON.stringify(Array.from({ length: GUEST_CART_MAX_LINES }, (_, i) => ({ variationId: `x${i}`, slug: `x-${i}`, quantity: 1, addedAt: 1 }))),
    );
    expect(addReorderLines(dto([line('v9', 1, 5)]))).toEqual({ kind: 'none', note: { skipped: [{ name: 'Món v9', reason: 'NOT_ADDED' }] } });
  });

  it('mọi món đều bị máy chủ bỏ: kind none với đủ danh sách, giỏ không đổi', () => {
    const out = addReorderLines(dto([], [{ productName: 'Xà phòng', variationName: null, reason: 'OUT_OF_STOCK' }]));
    expect(out).toEqual({ kind: 'none', note: { skipped: [{ name: 'Xà phòng', reason: 'OUT_OF_STOCK' }] } });
    expect(localStorage.getItem(GUEST_CART_KEY)).toBeNull();
  });
});

describe('đơn giá lần trước (cờ web.guest_reorder_enabled)', () => {
  it('món vào giỏ mang theo giá đã trả, kể cả khi không có món nào bị bỏ; ghi rồi đọc lại giữ nguyên', () => {
    const note = { skipped: [], paid: { v1: 110_000 } };
    expect(addReorderLines(dto([{ ...line('v1', 1, 5), paidPrice: 110_000 }, line('v2', 1, 5)]))).toEqual({ kind: 'added', note });
    saveGuestReorderNote(note, 1_000);
    expect(takeGuestReorderNote(2_000)).toEqual(note);
  });

  it('giá hỏng trong bộ nhớ bị bỏ, không còn gì để báo thì null', () => {
    for (const paid of [{ v1: '110000', v2: -1, v3: null }, [110_000], 'x', null]) {
      sessionStorage.setItem(GUEST_REORDER_NOTE_KEY, JSON.stringify({ skipped: [], paid, at: 1_000 }));
      expect(takeGuestReorderNote(2_000), JSON.stringify(paid)).toBeNull();
    }
  });
});

describe('lời báo mua lại (sessionStorage)', () => {
  it('ghi rồi đọc đúng một lần', () => {
    saveGuestReorderNote({ skipped: [{ name: 'Xà phòng', reason: 'OUT_OF_STOCK' }] }, 1_000);
    expect(takeGuestReorderNote(2_000)).toEqual({ skipped: [{ name: 'Xà phòng', reason: 'OUT_OF_STOCK' }] });
    expect(takeGuestReorderNote(2_000)).toBeNull();
  });

  it('quá 10 phút, giờ lùi, hỏng hay lý do lạ: null và xoá khỏi bộ nhớ', () => {
    saveGuestReorderNote({ skipped: [{ name: 'Xà phòng', reason: 'OUT_OF_STOCK' }] }, 0);
    expect(takeGuestReorderNote(10 * 60_000 + 1)).toBeNull();
    saveGuestReorderNote({ skipped: [{ name: 'Xà phòng', reason: 'OUT_OF_STOCK' }] }, 5_000);
    expect(takeGuestReorderNote(1_000)).toBeNull();
    sessionStorage.setItem(GUEST_REORDER_NOTE_KEY, '{oops');
    expect(takeGuestReorderNote()).toBeNull();
    expect(sessionStorage.getItem(GUEST_REORDER_NOTE_KEY)).toBeNull();
    sessionStorage.setItem(GUEST_REORDER_NOTE_KEY, JSON.stringify({ skipped: [{ name: 'A', reason: 'HACK' }, { name: ' ', reason: 'INACTIVE' }, { name: 'B', reason: 'INACTIVE' }], at: Date.now() }));
    expect(takeGuestReorderNote()).toEqual({ skipped: [{ name: 'B', reason: 'INACTIVE' }] });
  });
});
