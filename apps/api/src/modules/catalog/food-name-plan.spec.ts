import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanChodeliName, foodNameRollback, foodNameWrites, measuresIn, nameKey, planFoodNames, unclearCodes, type FoodNameItem, type FoodNameRow } from './food-name-plan';

/** Tên 784 món đang bán của gian cho-deli, đọc từ API công khai ngày 23/12/2026. */
const NAMES = JSON.parse(readFileSync(join(__dirname, '../../../test/fixtures/chodeli/names-23-12.json'), 'utf8')) as string[];
const rows = (names: string[]): FoodNameRow[] => names.map((name, i) => ({ id: `p${i}`, slug: `cdl-${i}`, sku: `CDL-${i}`, name }));
const item = (before: string, after: string, id = 'p1'): FoodNameItem => ({ id, slug: `cdl-${id}`, sku: null, before, after, codes: [], missingAnimal: null });

describe('cleanChodeliName', () => {
  it.each([
    ['HS, Cá lóc LS, 0.7-0.9kg/c', 'Cá lóc LS, 0.7-0.9kg/c'],
    ['BN, Gân vụn (kg)', 'Gân vụn (kg)'],
    ['HS, Cá Basa, KĐ, LS, 600gr - 1.5kg (KCN)', 'Cá Basa, KĐ, LS, 600gr - 1.5kg (KCN)'],
    ['HN, Óc heo nóng (bộ)', 'Óc heo nóng (bộ)'],
    ['GN, Vịt Bọng LS, 2.3 - 2.8kg/c', 'Vịt Bọng LS, 2.3 - 2.8kg/c'],
    ['HS, HS, Cá điêu hồng,1-1.2kg/c', 'Cá điêu hồng,1-1.2kg/c'],
  ])('%s', (before, after) => expect(cleanChodeliName(before)).toBe(after));

  it.each(['Mì Hảo Hảo (TCC, Chua Ngọt, Sate Hành, Xào HS, Chay, Kim Chi) 75g', 'HNK, Sữa (hộp)', 'Bò viên (kg)', 'HS', 'HS, ', 'HS, HS,'])('giữ nguyên: %s', (name) =>
    expect(cleanChodeliName(name)).toBe(name),
  );
});

describe('784 tên thật', () => {
  const plan = planFoodNames(rows(NAMES));

  it('đổi đúng 182 món, không tên nào trùng', () => {
    expect(NAMES).toHaveLength(784);
    expect(plan.items).toHaveLength(182);
    expect(plan.duplicates).toEqual([]);
  });
  it('tên mới là đúng phần đuôi của tên cũ, chỉ mất mã kho ở đầu', () => {
    for (const i of plan.items) {
      expect(i.before.endsWith(i.after)).toBe(true);
      expect(i.before.slice(0, -i.after.length)).toMatch(/^(?:(?:HS|HN|GN|BN), )+$/);
    }
  });
  it('không món nào mất số trọng lượng hay đơn vị', () => {
    for (const i of plan.items) {
      expect(measuresIn(i.before).length).toBeGreaterThan(0);
      expect(measuresIn(i.after)).toEqual(measuresIn(i.before));
    }
  });
  it('chạy lần hai không đổi gì', () => {
    expect(planFoodNames(rows(NAMES.map(cleanChodeliName))).items).toEqual([]);
  });
  it('liệt kê đủ mã chưa rõ nghĩa, không dịch', () => {
    expect([...new Set(plan.items.flatMap((i) => i.codes))].sort()).toEqual(['KCN', 'KĐ', 'LS', 'NH', 'tề']);
  });
});

describe('planFoodNames', () => {
  it('báo món bỏ mã xong không còn biết là thịt con gì', () => {
    const plan = planFoodNames(rows(['HN, Mỡ (kg)', 'GN, Mỡ gà (kg)', 'BN, Tái thăn (kg)', 'GN, Phile có da (kg)', 'HS, Thịt hến (kg)']));
    expect(plan.items.map((i) => i.missingAnimal)).toEqual(['heo', null, 'bò', 'gà', null]);
  });
  it('báo tên trùng, kể cả khác hoa thường, khoảng trắng và kiểu gõ dấu', () => {
    const plan = planFoodNames(rows(['HN, Thăn chuột (kg)', 'thăn  chuột (kg)'.normalize('NFD'), 'Cà tím (kg)', 'cà tím (kg)']));
    expect(plan.duplicates).toEqual([['cdl-0', 'cdl-1']]);
  });
  it('không đổi món chưa duyệt: bộ đồng bộ sẽ ghi lại tên từ ERP', () => {
    const plan = planFoodNames([{ ...rows(['HN, Mỡ (kg)'])[0]!, approvalStatus: 'PENDING_REVIEW' }]);
    expect([plan.items, plan.notApproved]).toEqual([[], ['cdl-0']]);
  });
});

describe('measuresIn, unclearCodes, nameKey', () => {
  it('đọc số và đơn vị, coi c/con/cái và g/gr là một', () => {
    expect(measuresIn('Cá ngừ LS, 1kg-1kg2/c')).toEqual(['1', 'kg', '1', 'kg', '2', 'c']);
    expect(measuresIn('Cá bớp, 600gr/con')).toEqual(measuresIn('Cá bớp, 600g/c'));
  });
  it('nhận mã viết hoa lẫn thường', () => {
    expect(unclearCodes('Mực lá LS, Kđ, 3-4c/kg')).toEqual(['LS', 'KĐ']);
    expect(unclearCodes('Má đùi gà Tươi (tề) (kg)'.normalize('NFD'))).toEqual(['tề']);
  });
  it('khoá so tên bỏ qua kiểu gõ dấu', () => expect(nameKey(' Cá  Lóc '.normalize('NFD'))).toBe('cá lóc'));
});

describe('foodNameWrites: chỉ ghi tệp chủ đã duyệt', () => {
  it('nhận đúng tên script đề xuất', () => {
    expect(foodNameWrites([item('HN, Mỡ (kg)', 'Mỡ (kg)')], { allowEdited: false })).toEqual([{ id: 'p1', slug: 'cdl-p1', from: 'HN, Mỡ (kg)', to: 'Mỡ (kg)' }]);
  });
  it('tên chủ sửa tay chỉ nhận khi có allowEdited', () => {
    const edited = [item('HN, Mỡ (kg)', 'Mỡ heo (kg)')];
    expect(() => foodNameWrites(edited, { allowEdited: false })).toThrow(/sửa tay/);
    expect(foodNameWrites(edited, { allowEdited: true })[0]!.to).toBe('Mỡ heo (kg)');
  });
  it.each([
    ['mất cân nặng', item('HS, Cá lóc, 1-1.2kg/c', 'Cá lóc, 1kg/c'), /số đo/],
    ['mất đơn vị', item('HN, Mỡ (kg)', 'Mỡ'), /số đo/],
    ['còn mã kho', item('HS, HS, Cá (kg)', 'HS, Cá (kg)'), /mã kho/],
    ['rỗng', item('HN, Mỡ (kg)', '  '), /rỗng/],
    ['thừa khoảng trắng', item('HN, Mỡ (kg)', 'Mỡ (kg) '), /khoảng trắng/],
    ['món ngoài gian Chợ Deli', { ...item('HN, Mỡ (kg)', 'Mỡ (kg)'), slug: 'nuoc-rua-chen' }, /ngoài gian/],
  ])('từ chối cả tệp khi %s', (_why, bad, why) =>
    expect(() => foodNameWrites([item('HN, Tim heo (kg)', 'Tim heo (kg)', 'ok'), bad], { allowEdited: true })).toThrow(why),
  );
  it('từ chối hai món cùng tên và món lặp', () => {
    expect(() => foodNameWrites([item('HN, Mỡ (kg)', 'Mỡ (kg)', 'a'), item('BN, Mỡ (kg)', 'Mỡ (kg)', 'b')], { allowEdited: false })).toThrow(/trùng/);
    expect(() => foodNameWrites([item('HN, Mỡ (kg)', 'Mỡ (kg)'), item('HN, Mỡ (kg)', 'Mỡ (kg)')], { allowEdited: false })).toThrow(/trùng/);
  });
  it('lùi trả đúng tên cũ', () => {
    expect(foodNameRollback([item('HN, Mỡ (kg)', 'Mỡ heo (kg)')])).toEqual([{ id: 'p1', slug: 'cdl-p1', from: 'Mỡ heo (kg)', to: 'HN, Mỡ (kg)' }]);
  });
});
