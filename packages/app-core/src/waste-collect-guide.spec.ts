import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { WasteItemDTO, WasteItemStatus } from '@tubutree/shared-types';
import { capSentence, itemRuleNotes, wasteCollectGuide, wastePickupWeightText } from './waste-collect-guide';

const item = (over: Partial<WasteItemDTO> & { id: string }): WasteItemDTO => ({
  code: over.id.toUpperCase(),
  name: `Món ${over.id}`,
  unitLabel: 'cái',
  unitsPerPoint: 1,
  pointsPerGroup: 10,
  dropsPerUnit: 1,
  dailyCapQty: null,
  monthlyCapQty: null,
  status: 'ACTIVE' as WasteItemStatus,
  prepInstructions: null,
  imageUrl: null,
  gramsPerUnit: null,
  hazardous: false,
  sortOrder: 0,
  warehouseOnly: false,
  ...over,
});

describe('capSentence (chuyển từ hai app, giữ nguyên chữ)', () => {
  it('trần tháng và ngày; món chỉ kho nhận thì nơi mang tới là kho; không trần thì null; omitDaily bỏ trần ngày', () => {
    const carton = item({ id: 'c', unitLabel: 'thùng', monthlyCapQty: 20, dailyCapQty: 5 });
    expect(capSentence(carton)).toBe('Tối đa 20 thùng mỗi tháng. Mỗi ngày mang tới điểm nhận tối đa 5 thùng');
    expect(capSentence({ ...carton, warehouseOnly: true })).toBe('Tối đa 20 thùng mỗi tháng. Mỗi ngày mang tới kho tối đa 5 thùng');
    expect(capSentence({ ...carton, dailyCapQty: null })).toBe('Tối đa 20 thùng mỗi tháng');
    expect(capSentence({ ...carton, monthlyCapQty: null })).toBe('Mỗi ngày mang tới điểm nhận tối đa 5 thùng');
    expect(capSentence(carton, true)).toBe('Tối đa 20 thùng mỗi tháng');
    expect(capSentence({ ...carton, monthlyCapQty: null, dailyCapQty: null })).toBeNull();
  });
  it('số lớn có dấu chấm nghìn', () => {
    expect(capSentence(item({ id: 'm', unitLabel: 'vỏ', monthlyCapQty: 1000 }))).toBe('Tối đa 1.000 vỏ mỗi tháng');
  });
});

describe('itemRuleNotes (chuyển từ hai app, giữ nguyên luật)', () => {
  it('thứ tự theo sortOrder, bỏ món ẩn và món không có điều kiện; điều kiện gồm chỉ kho nhận, cách chuẩn bị, trần', () => {
    const rows = itemRuleNotes([
      item({ id: 'b', name: 'Thùng', sortOrder: 2, warehouseOnly: true, prepInstructions: ' Dẹp phẳng ', monthlyCapQty: 20, unitLabel: 'thùng' }),
      item({ id: 'a', name: 'Vỏ sữa', sortOrder: 1, prepInstructions: 'Rửa sạch' }),
      item({ id: 'h', name: 'Ẩn', sortOrder: 0, status: 'HIDDEN', prepInstructions: 'x' }),
      item({ id: 'n', name: 'Không điều kiện', sortOrder: 3 }),
    ]);
    expect(rows).toEqual([
      { name: 'Vỏ sữa', notes: ['Rửa sạch'] },
      { name: 'Thùng', notes: ['Chỉ kho TP.HCM nhận', 'Dẹp phẳng', 'Tối đa 20 thùng mỗi tháng'] },
    ]);
  });
  it('không sửa mảng đầu vào (sắp xếp trên bản sao)', () => {
    const items = [item({ id: 'b', sortOrder: 2, prepInstructions: 'x' }), item({ id: 'a', sortOrder: 1, prepInstructions: 'y' })];
    itemRuleNotes(items);
    expect(items.map((i) => i.id)).toEqual(['b', 'a']);
  });
});

describe('wastePickupWeightText: số kg đến từ máy chủ, không gõ cứng', () => {
  it('có sàn và trần: "từ … kg đến … kg", dấu phẩy thập phân kiểu Việt', () => {
    expect(wastePickupWeightText({ pickup: { minWeightKg: 0.5, maxWeightKg: 10 } })).toBe('Mỗi lần thu từ 0,5 kg đến 10 kg');
  });
  it('đổi số máy chủ thì chữ đổi theo', () => {
    expect(wastePickupWeightText({ pickup: { minWeightKg: 1, maxWeightKg: 7 } })).toBe('Mỗi lần thu từ 1 kg đến 7 kg');
    expect(wastePickupWeightText({ pickup: { minWeightKg: 0, maxWeightKg: 12.5 } })).toBe('Mỗi lần thu tối đa 12,5 kg');
  });
  it('thiếu giới hạn (API cũ) hay số không hợp lệ: null, không hứa số nào; sàn lớn hơn trần thì chỉ nêu trần', () => {
    for (const bad of [undefined, null, {}, { pickup: { minWeightKg: 0.5, maxWeightKg: 0 } }, { pickup: { minWeightKg: 0.5, maxWeightKg: Number.NaN } }]) {
      expect(wastePickupWeightText(bad as never)).toBeNull();
    }
    expect(wastePickupWeightText({ pickup: { minWeightKg: 20, maxWeightKg: 10 } })).toBe('Mỗi lần thu tối đa 10 kg');
  });
  it('mã nguồn của module không chứa số kg gõ cứng', () => {
    const src = readFileSync(resolve(__dirname, 'waste-collect-guide.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(src).not.toMatch(/\b\d+(?:[.,]\d+)?\s*kg\b/i);
  });
});

describe('wasteCollectGuide(me): dựng từ me.items', () => {
  const me = {
    items: [
      item({ id: 'z', name: 'Pin cũ', sortOrder: 9, hazardous: true, status: 'COMING_SOON' }),
      item({ id: 'p', name: 'Pin đã nhận', sortOrder: 5, hazardous: true, status: 'ACTIVE', prepInstructions: 'Dán băng keo hai đầu' }),
      item({ id: 'a', name: 'Vỏ sữa', sortOrder: 1, monthlyCapQty: 100, unitLabel: 'vỏ' }),
      item({ id: 'b', name: 'Thùng carton', sortOrder: 2, warehouseOnly: true }),
      item({ id: 's', name: 'Hộp nhựa', sortOrder: 3, status: 'COMING_SOON' }),
      item({ id: 'h', name: 'Ẩn', sortOrder: 4, status: 'HIDDEN' }),
    ],
    laneLimits: { pickup: { minWeightKg: 0.5, maxWeightKg: 10 } },
  };

  it('món nguy hại CHƯA ACTIVE không có trong bất kỳ danh sách nào (kể cả khi máy chủ lỡ gửi); món nguy hại ACTIVE vẫn nhận, có cờ hazardous', () => {
    const g = wasteCollectGuide(me);
    const everywhere = [...g.accepted.map((i) => i.name), ...g.comingSoon];
    expect(everywhere).not.toContain('Pin cũ');
    expect(g.accepted.find((i) => i.name === 'Pin đã nhận')).toMatchObject({ hazardous: true, notes: ['Dán băng keo hai đầu'] });
  });

  it('đang nhận = ACTIVE theo thứ tự thẻ; sắp nhận chỉ nêu tên món không nguy hại; món ẩn bỏ', () => {
    const g = wasteCollectGuide(me);
    expect(g.accepted.map((i) => i.name)).toEqual(['Vỏ sữa', 'Thùng carton', 'Pin đã nhận']);
    expect(g.comingSoon).toEqual(['Hộp nhựa']);
  });

  it('điều kiện từng món dùng đúng luật itemRuleNotes; món không điều kiện vẫn được liệt kê với notes rỗng', () => {
    const g = wasteCollectGuide(me);
    expect(g.accepted[0]).toMatchObject({ id: 'a', notes: ['Tối đa 100 vỏ mỗi tháng'] });
    expect(g.accepted[1]).toMatchObject({ id: 'b', notes: ['Chỉ kho TP.HCM nhận'] });
    const noRule = wasteCollectGuide({ items: [item({ id: 'x', name: 'Trơn' })] });
    expect(noRule.accepted).toEqual([{ id: 'x', name: 'Trơn', notes: [], hazardous: false }]);
  });

  it('cân thu tận nhà lấy từ laneLimits; thiếu laneLimits thì null; không sửa me.items', () => {
    expect(wasteCollectGuide(me).pickupWeightText).toBe('Mỗi lần thu từ 0,5 kg đến 10 kg');
    expect(wasteCollectGuide({ items: me.items }).pickupWeightText).toBeNull();
    expect(me.items.map((i) => i.id)).toEqual(['z', 'p', 'a', 'b', 's', 'h']);
  });

  it('danh sách rỗng hay thiếu items: không ném, không món', () => {
    expect(wasteCollectGuide({ items: [] })).toEqual({ accepted: [], comingSoon: [], pickupWeightText: null });
    expect(wasteCollectGuide({} as never).accepted).toEqual([]);
  });
});

describe('wastePickupCardLine: dòng cân của thẻ Thu kèm đơn (W376)', () => {
  it('"Theo cân nặng đơn mua, tối đa X kg." từ số máy chủ; đổi số thì đổi chữ; thiếu hay không hợp lệ thì null (nơi gọi giữ chữ cũ)', async () => {
    const { wastePickupCardLine } = await import('./waste-collect-guide');
    expect(wastePickupCardLine({ pickup: { minWeightKg: 0.5, maxWeightKg: 10 } })).toBe('Theo cân nặng đơn mua, tối đa 10 kg.');
    expect(wastePickupCardLine({ pickup: { minWeightKg: 0.5, maxWeightKg: 7.5 } })).toBe('Theo cân nặng đơn mua, tối đa 7,5 kg.');
    for (const bad of [undefined, null, {}, { pickup: { minWeightKg: 0, maxWeightKg: 0 } }]) expect(wastePickupCardLine(bad as never)).toBeNull();
  });
});

describe('wasteCollectStripText: dải tóm tắt dưới ba bước (W376)', () => {
  it('tên tối đa 4 món rồi "và N món nữa"; không món thì null', async () => {
    const { wasteCollectStripText } = await import('./waste-collect-guide');
    const accepted = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `i${i}`, name: `Món ${i + 1}`, notes: [], hazardous: false }));
    expect(wasteCollectStripText({ accepted: accepted(3) })).toBe('Món 1, Món 2, Món 3');
    expect(wasteCollectStripText({ accepted: accepted(4) })).toBe('Món 1, Món 2, Món 3, Món 4');
    expect(wasteCollectStripText({ accepted: accepted(7) })).toBe('Món 1, Món 2, Món 3, Món 4 và 3 món nữa');
    expect(wasteCollectStripText({ accepted: accepted(3) }, 2)).toBe('Món 1, Món 2 và 1 món nữa');
    expect(wasteCollectStripText({ accepted: [] })).toBeNull();
  });
});
