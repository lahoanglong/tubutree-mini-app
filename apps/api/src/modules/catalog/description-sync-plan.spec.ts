import { parseDescriptionSections } from '@tubutree/shared-types';
import { ingredientNames, isChilledName, planDescriptionSync, type DescriptionSyncRow } from './description-sync-plan';

const row = (o: Partial<DescriptionSyncRow>): DescriptionSyncRow => ({
  id: 'p1', name: 'Nước rửa chén', brand: 'Fuwa3e', description: '<p>Sạch dầu mỡ</p>', shortDesc: null, ingredients: ['Chiết xuất bồ hòn'],
  certifications: ['ISO 9001'], storefrontId: null, fulfilment: 'TUBU', ...o,
});

describe('planDescriptionSync', () => {
  it('đổi mô tả cũ thành 5 mục, giữ chữ cũ làm Điểm nổi bật', () => {
    const plan = planDescriptionSync([row({})], 'core');
    expect(plan.changes).toHaveLength(1);
    const s = parseDescriptionSections(plan.changes[0]!.after)!;
    expect(s.highlights).toBe('Sạch dầu mỡ');
    expect(s.ingredients).toContain('Chiết xuất bồ hòn');
    expect(s.ingredients).toContain('ISO 9001');
    expect(s.faq.length).toBeGreaterThan(0);
  });
  it('chạy lại không đổi gì', () => {
    const first = planDescriptionSync([row({})], 'core').changes[0]!.after;
    const again = planDescriptionSync([row({ description: first })], 'core');
    expect(again.changes).toHaveLength(0);
    expect(again.alreadyStructured).toBe(1);
  });
  it('tách phạm vi lõi / đối tác', () => {
    const rows = [row({ id: 'a' }), row({ id: 'b', storefrontId: 's1' }), row({ id: 'c', fulfilment: 'MERCHANT' })];
    expect(planDescriptionSync(rows, 'core').changes.map((c) => c.id)).toEqual(['a']);
    expect(planDescriptionSync(rows, 'partner').changes.map((c) => c.id)).toEqual(['b', 'c']);
    expect(planDescriptionSync(rows, 'all').changes).toHaveLength(3);
  });
  it('hàng tươi ghi bảo quản lạnh; không có dữ liệu thì dùng câu chung, không bịa', () => {
    const p = planDescriptionSync([row({ name: 'Thịt ba rọi', description: '', ingredients: null, certifications: [] })], 'core');
    const s = parseDescriptionSections(p.changes[0]!.after)!;
    expect(s.storage).toContain('0–4°C');
    expect(s.ingredients).toContain('bao bì');
  });
  it('isChilledName: chỉ hàng tươi; hàng gia dụng, mỹ phẩm, hàng khô có chữ thực phẩm trong tên thì không', () => {
    for (const fresh of ['Thịt ba chỉ heo', 'Cá hồi phi lê', 'Rau muống', 'Bó hoa hồng', 'Sữa tươi thanh trùng', 'Củ cải trắng', 'Trứng gà ta hộp 10 quả', 'Hộp hoa hồng tươi', 'Thịt heo giả cầy']) expect([fresh, isChilledName(fresh)]).toEqual([fresh, true]);
    for (const dry of ['Sữa tắm bồ kết', 'Nước rửa rau củ quả', 'Nến thơm hương hoa nhài', 'Nước giặt của mẹ', 'Viên rửa chén hiệu quả cao', 'Cá cơm sấy khô', 'Bột rau má', 'Cải thìa giống', 'Cá ngừ đóng hộp', 'Sữa đặc có đường', 'Hoa sáp thơm', 'Hoa lụa', 'Nước hoà tan'.normalize('NFD')])
      expect([dry, isChilledName(dry)]).toEqual([dry, false]);
  });
  it('ingredientNames đọc mảng chữ và mảng {name}', () => {
    expect(ingredientNames(['A', { name: 'B' }, 3, null])).toEqual(['A', 'B']);
    expect(ingredientNames(null)).toEqual([]);
  });
});
