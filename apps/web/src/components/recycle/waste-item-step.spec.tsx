// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byText, click, render, type Rendered } from '@/test-utils/dom';
import { unnamedControls } from '@/test-utils/a11y';
import { ITEM_BATTERY, ITEM_CARTON, ITEM_MILK } from './recycle-fixtures';
import { WasteItemStep } from './waste-item-step';

// Chép ý phần WasteItemStep của recycle-new.spec.tsx (Mini App, §4.2): quy tắc, chuẩn bị, câu trần, bộ đếm kẹp theo trần còn lại.

let mounted: Rendered[] = [];
const mount = (props: Partial<Parameters<typeof WasteItemStep>[0]> = {}) => {
  const onChange = vi.fn();
  const r = render(<WasteItemStep items={[ITEM_BATTERY, ITEM_MILK, ITEM_CARTON]} lines={{}} onChange={onChange} {...props} />);
  mounted.push(r);
  return { c: r.container, onChange };
};
const card = (c: HTMLElement, name: string) => byText(c, '[data-item]', name)!;
const btn = (el: HTMLElement, label: string) => el.querySelector<HTMLElement>(`button[aria-label^="${label}"]`)!;
/** Điều kiện nhận của một món trong sheet ⓘ Thể lệ (w62-01): mở sheet nếu chưa mở, trả về dòng của món đó. */
const itemRules = (c: HTMLElement, name: string) => {
  if (!document.body.querySelector('[data-testid="waste-rules-items"]')) click(byText(c, 'button', 'Thể lệ')!);
  return byText(document.body.querySelector<HTMLElement>('[data-testid="waste-rules-items"]')!, 'li', name)!;
};

afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('WasteItemStep (web)', () => {
  it('thẻ món chỉ còn hình, tên, tỉ lệ, bộ đếm; chuẩn bị và câu trần nằm trong sheet ⓘ Thể lệ; xếp theo sortOrder', () => {
    const { c } = mount();
    expect(Array.from(c.querySelectorAll('[data-item]')).map((e) => e.getAttribute('data-status'))).toEqual(['ACTIVE', 'ACTIVE', 'COMING_SOON']);
    const carton = card(c, 'Thùng carton');
    expect(carton.textContent).toContain('1 thùng = 1.000 điểm');
    expect(carton.textContent).not.toContain('Gấp phẳng, bỏ băng keo');
    expect(carton.textContent).not.toContain('Tối đa 20 thùng mỗi tháng');
    expect(carton.querySelector('[data-item-media] svg, [data-item-media] img')).not.toBeNull();
    const rules = itemRules(c, 'Thùng carton').textContent!;
    expect(rules).toContain('Gấp phẳng, bỏ băng keo');
    expect(rules).toContain('Tối đa 20 thùng mỗi tháng. Mỗi ngày mang tới điểm nhận tối đa 10 thùng');
  });
  it('món sắp nhận mờ đi, có nhãn và không có bộ đếm; món ẩn không hiện', () => {
    const { c } = mount({ items: [ITEM_CARTON, ITEM_BATTERY, { ...ITEM_MILK, status: 'HIDDEN' }] });
    const battery = card(c, 'Pin đã dùng');
    expect(battery.textContent).toContain('Sắp nhận');
    expect(battery.textContent).not.toContain('Đợt này Tubu chưa nhận pin');
    expect(battery.className).not.toContain('opacity-');
    expect(battery.getAttribute('aria-disabled')).toBe('true');
    expect(card(c, 'Pin đã dùng').querySelector('span.text-stone-500')?.textContent).toBe('Pin đã dùng');
    expect(card(c, 'Thùng carton').hasAttribute('aria-disabled')).toBe(false);
    expect(btn(battery, 'Tăng số lượng')).toBeNull();
    expect(c.textContent).not.toContain('Vỏ hộp sữa');
    expect(itemRules(c, 'Pin đã dùng').textContent).toContain('Đợt này Tubu chưa nhận pin');
  });
  it('món chỉ mang tới (pin): trần ngày đã bớt thì thẻ có một dòng "Hôm nay còn…"; còn nguyên trần thì thẻ không có dòng đó; câu trần ở sheet', () => {
    const pin = { ...ITEM_BATTERY, status: 'ACTIVE' as const, hazardous: true, dailyCapQty: 20, monthlyCapQty: 50, monthRemainingQty: 50, dayRemainingQty: 12 };
    const { c } = mount({ items: [ITEM_CARTON, pin] });
    const t = card(c, 'Pin đã dùng').textContent!;
    expect(t).toContain('Hôm nay còn nhận được 12 viên (tối đa 20 viên mỗi ngày)');
    expect(t).not.toContain('Mỗi ngày mang tới');
    expect(itemRules(c, 'Pin đã dùng').textContent).toContain('Mỗi ngày mang tới điểm nhận tối đa 20 viên');
    expect(itemRules(c, 'Thùng carton').textContent).toContain('Mỗi ngày mang tới điểm nhận tối đa 10 thùng');
    mounted.forEach((m) => m.unmount());
    mounted = [];
    const full = mount({ items: [{ ...pin, dayRemainingQty: 20 }] });
    const ft = card(full.c, 'Pin đã dùng').textContent!;
    expect(ft).not.toContain('Hôm nay còn nhận được');
    expect(ft).not.toContain('Mỗi ngày mang tới');
  });
  it('trần tháng đã bớt hoặc hết: thẻ món nói lý do dưới câu trần', () => {
    const { c } = mount({ items: [{ ...ITEM_CARTON, monthRemainingQty: 3 }, { ...ITEM_MILK, monthRemainingQty: 0 }] });
    expect(card(c, 'Thùng carton').textContent).toContain('Tháng này còn 3 thùng');
    expect(card(c, 'Vỏ hộp sữa').textContent).toContain('Tháng này bạn đã đủ trần cho món này');
  });
  it('trần tháng còn nguyên: không có dòng "Tháng này còn"', () => {
    const { c } = mount({ items: [ITEM_CARTON] });
    expect(c.textContent).not.toContain('Tháng này còn');
  });
  it('bấm + gọi onChange với số mới; − về 0 gọi onChange(id, 0)', () => {
    const { c, onChange } = mount({ lines: { 'item-carton': 2 } });
    click(btn(card(c, 'Thùng carton'), 'Tăng số lượng'));
    expect(onChange).toHaveBeenLastCalledWith('item-carton', 3);
    click(btn(card(c, 'Thùng carton'), 'Giảm số lượng'));
    expect(onChange).toHaveBeenLastCalledWith('item-carton', 1);
  });
  it('bộ đếm kẹp theo phần trần tháng còn lại, cộng phần allowance của yêu cầu đang sửa', () => {
    const limited = { ...ITEM_CARTON, monthRemainingQty: 1 };
    const { c, onChange } = mount({ items: [limited], lines: { 'item-carton': 1 } });
    const plus = btn(card(c, 'Thùng carton'), 'Tăng số lượng');
    expect(plus.getAttribute('aria-disabled')).toBe('true');
    click(plus);
    expect(onChange).not.toHaveBeenCalled();
    const { c: c2 } = mount({ items: [limited], lines: { 'item-carton': 1 }, allowance: { 'item-carton': 2 } });
    expect(btn(card(c2, 'Thùng carton'), 'Tăng số lượng').getAttribute('aria-disabled')).toBe('false');
  });
  it('món nhóm: "thêm N vỏ nữa được +1.000 điểm" và thanh tiến độ theo phần dư', () => {
    const { c } = mount({ lines: { 'item-milk': 2 } });
    const milk = card(c, 'Vỏ hộp sữa');
    expect(milk.textContent).toContain('thêm 3 vỏ nữa được +1.000 điểm');
    expect(milk.querySelector<HTMLElement>('[data-testid="progress-fill"]')?.style.width).toBe('40%');
  });
  it('mọi điều khiển có tên', () => {
    const { c } = mount();
    expect(unnamedControls(c)).toEqual([]);
  });
});

describe('WasteItemStep — biểu tượng món', () => {
  it('Vỏ chai Tubu dùng biểu tượng hộp trung tính, không phải ly rượu', () => {
    const { c } = mount({ items: [{ ...ITEM_CARTON, code: 'TUBU_BOTTLE', name: 'Vỏ chai Tubu', imageUrl: null }] });
    const icon = c.querySelector('[data-item-icon="bottle"] svg')!;
    expect(icon.getAttribute('class')).toContain('lucide-container');
    expect(icon.getAttribute('class')).not.toContain('wine');
  });
});

describe('WasteItemStep — diện mạo Mini App ở điện thoại', () => {
  it('món chưa có ảnh dùng biểu tượng theo loại món; chữ phụ cỡ caption', () => {
    const { c } = mount({ items: [{ ...ITEM_CARTON, imageUrl: null }] });
    const media = c.querySelector('[data-item-media]')!;
    expect(media.querySelector('[data-item-icon="package"]')).not.toBeNull();
    expect(card(c, 'Thùng carton').querySelector('p')!.className).toContain('max-md:text-[length:var(--type-caption-size)]');
  });

  describe('chọn sơ sơ (TB-67, cờ waste.simple_pick_enabled)', () => {
    const tick = (c: HTMLElement, name: string) => card(c, name).querySelector<HTMLInputElement>('input[type="checkbox"]');

    it('cờ tắt (mặc định): không có ô tick, DOM thẻ món y như trước', () => {
      const off = mount();
      const base = off.c.innerHTML;
      expect(off.c.querySelector('input[type="checkbox"]')).toBeNull();
      const explicit = mount({ simplePick: false });
      expect(explicit.c.innerHTML).toBe(base);
      // Cờ bật chỉ THÊM ô tick: bỏ các ô tick đi thì DOM thẻ món y như bản tắt.
      const on = mount({ simplePick: true });
      on.c.querySelectorAll('label:has(input[type="checkbox"])').forEach((el) => el.remove());
      expect(on.c.innerHTML).toBe(base);
    });
    it('cờ bật: tick món chưa chọn khai sẵn MỘT nhóm (unitsPerPoint), bỏ tick về 0', () => {
      const { c, onChange } = mount({ simplePick: true });
      click(tick(c, 'Vỏ hộp sữa'));
      expect(onChange).toHaveBeenLastCalledWith('item-milk', 5);
      mounted.pop()!.unmount();
      const on = mount({ simplePick: true, lines: { 'item-milk': 5 } });
      expect(tick(on.c, 'Vỏ hộp sữa')!.checked).toBe(true);
      click(tick(on.c, 'Vỏ hộp sữa'));
      expect(on.onChange).toHaveBeenLastCalledWith('item-milk', 0);
    });
    it('khách đã gõ số khác một nhóm (23): tick hiện chưa chọn và bị khoá, không xoá hay ghi đè số đã gõ, nhãn nói số đang khai', () => {
      const { c, onChange } = mount({ simplePick: true, lines: { 'item-milk': 23 } });
      const t = tick(c, 'Vỏ hộp sữa')!;
      expect(t.checked).toBe(false);
      expect(t.disabled).toBe(true);
      click(t);
      expect(onChange).not.toHaveBeenCalled();
      const visible = t.closest('label')!.textContent!;
      expect(visible).toBe('Chọn nhanh (đang khai 23 vỏ, chỉnh ở ô số lượng)');
      expect(t.getAttribute('aria-label')).toBe(`${visible}, Vỏ hộp sữa`);
    });
    it('trần còn lại ít hơn MỘT nhóm: ô tick khoá (khai sẽ trị 0 điểm); đủ một nhóm thì khai đúng một nhóm', () => {
      const short = mount({ simplePick: true, items: [{ ...ITEM_MILK, monthRemainingQty: 3 }] });
      expect(tick(short.c, 'Vỏ hộp sữa')!.disabled).toBe(true);
      const none = mount({ simplePick: true, items: [{ ...ITEM_MILK, monthRemainingQty: 0 }] });
      expect(tick(none.c, 'Vỏ hộp sữa')!.disabled).toBe(true);
      const exact = mount({ simplePick: true, items: [{ ...ITEM_MILK, monthRemainingQty: 5 }] });
      click(tick(exact.c, 'Vỏ hộp sữa'));
      expect(exact.onChange).toHaveBeenLastCalledWith('item-milk', 5);
    });
    it('đang khai đúng một nhóm mà trần còn lại đã tụt dưới nhóm: vẫn bỏ tick về 0 được', () => {
      const { c, onChange } = mount({ simplePick: true, lines: { 'item-milk': 5 }, items: [{ ...ITEM_MILK, monthRemainingQty: 3 }] });
      const t = tick(c, 'Vỏ hộp sữa')!;
      expect(t.checked).toBe(true);
      expect(t.disabled).toBe(false);
      expect(t.getAttribute('aria-label')).toBe('Chọn nhanh 5 vỏ, Vỏ hộp sữa');
      click(t);
      expect(onChange).toHaveBeenLastCalledWith('item-milk', 0);
    });
    it('món sắp nhận không có ô tick; ô tick có tên cho trình đọc màn hình và vùng chạm đủ lớn', () => {
      const { c } = mount({ simplePick: true });
      expect(tick(c, 'Pin đã dùng')).toBeNull();
      expect(tick(c, 'Vỏ hộp sữa')!.closest('label')!.className).toContain('min-h-11');
      expect(unnamedControls(c)).toEqual([]);
      expect(tick(c, 'Vỏ hộp sữa')!.getAttribute('aria-label')).toBe('Chọn nhanh 5 vỏ, Vỏ hộp sữa');
      expect(tick(c, 'Thùng carton')!.getAttribute('aria-label')).not.toBe(tick(c, 'Vỏ hộp sữa')!.getAttribute('aria-label'));
    });
    it('hết chỗ: nhãn nói rõ hạn mức chưa đủ một nhóm; tên đọc bắt đầu bằng chữ thấy được', () => {
      const { c } = mount({ simplePick: true, items: [{ ...ITEM_MILK, monthRemainingQty: 0 }] });
      const t = tick(c, 'Vỏ hộp sữa')!;
      const visible = t.closest('label')!.textContent!;
      expect(visible).toBe('Chọn nhanh (hạn mức còn lại chưa đủ một nhóm)');
      expect(t.getAttribute('aria-label')).toBe(`${visible}, Vỏ hộp sữa`);
    });
    it('bộ đếm vẫn có để chỉnh lại sau khi tick', () => {
      const { c } = mount({ simplePick: true, lines: { 'item-milk': 5 } });
      expect(btn(card(c, 'Vỏ hộp sữa'), 'Tăng')).not.toBeNull();
    });
  });
});

describe('WasteItemStep (web): không có món nào', () => {
  it('nói rõ và cho về trang Đổi rác', () => {
    const { c } = mount({ items: [{ ...ITEM_MILK, status: 'HIDDEN' }] });
    expect(c.textContent).toContain('Hiện chưa có món nào để đổi');
    expect(c.querySelector('a[href="/doi-rac"]')).not.toBeNull();
  });
});

