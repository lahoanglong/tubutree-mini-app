import { parseDescriptionSections } from '@tubutree/shared-types';
import { planDescriptionSync, type DescriptionSyncRow } from './description-sync-plan';
import { approvedFoodWrites, attachErpStorage, checkFoodDescription, draftFoodDescription, foodRollbackWrites, isTemplateDescription, planFoodDescriptions, type FoodDescriptionRow } from './food-description-plan';

const TEMPLATE = [
  '• Điểm nổi bật: Thu hoạch mới mỗi ngày từ nhà vườn Đà Lạt & vùng nguyên liệu sạch, nhặt gọn tươi xanh không dập úa.',
  '• Quy cách & Giao hàng: Cà tím (kg). Đặt trước 21:00 hôm nay, giao tươi tận nhà ngày mai (D+1) tại nội thành TP.HCM.',
  '• Hướng dẫn bảo quản: Giữ trong túi/hộp thoáng khí ở ngăn rau củ 4–8°C, rửa sạch ngay trước khi nấu để giữ độ giòn ngọt.',
  '• Gợi ý chế biến: Luộc chấm kho quẹt, xào tỏi lửa lớn, nấu canh thanh nhiệt hoặc trộn salad.',
  '• Cam kết chất lượng: Đổi trả nhanh trong ngày nếu sản phẩm không đúng độ tươi cam kết.',
].join('\n');

const SHORT = 'Rau củ quả tươi mỗi ngày Chợ Deli — Thu hoạch mới mỗi ngày từ nhà vườn Đà Lạt & vùng nguyên liệu sạch, nhặt gọn tươi xanh không dập úa.';

const row = (name: string, o: Partial<FoodDescriptionRow> = {}): FoodDescriptionRow => ({
  id: 'p1', slug: 'cdl-x', sku: 'CDL-X', name, description: TEMPLATE, shortDesc: SHORT, ...o,
});
const sections = (name: string, storage?: string) => parseDescriptionSections(draftFoodDescription(name, { storage }).text);

describe('draftFoodDescription: chỉ nói điều đọc được từ tên', () => {
  it('hải sản có cỡ và sơ chế: giải mã LS, Kđ, c/kg và tính cân mỗi con', () => {
    const s = sections('HS, Mực lá LS, Kđ, 5-8c/kg')!;
    expect(s.highlights).toBe('Đã làm sạch, bỏ đầu.\nMỗi con khoảng 125–200g.');
    expect(s.faq).toEqual([{ q: 'Một kg được mấy con?', a: 'Khoảng 5–8 con.' }]);
    expect([s.ingredients, s.usage, s.storage]).toEqual(['', '', '']);
  });
  it('cỡ kg mỗi con, kể cả kiểu viết 1kg2', () => {
    expect(sections('HS, Cá ngừ LS, 1kg-1kg2/c')!.faq).toEqual([{ q: 'Mỗi con nặng bao nhiêu?', a: 'Khoảng 1–1,2kg.' }]);
    expect(sections('HS, Cá lóc LS, Kđ, 0.6-1kg/c')!.faq[0]!.a).toBe('Khoảng 0,6–1kg.');
    expect(sections('GN, Đùi gà góc tư tháo khớp, 300gr-400gr/c (kg)')!.faq[0]!).toEqual({ q: 'Mỗi cái nặng bao nhiêu?', a: 'Khoảng 300–400g.' });
  });
  it('mã HN, BN, GN là hàng nóng: tươi, không cấp đông (bảng mã ERP); (kg) là giá tính theo kg', () => {
    const s = sections('HN, Ba rọi rút sườn không da (kg)')!;
    expect(s.highlights).toBe('Hàng tươi, không cấp đông.\nĐã rút sườn, không da.');
    expect(s.faq).toEqual([{ q: 'Giá tính theo đơn vị nào?', a: 'Giá tính cho 1 kg.' }]);
  });
  it('hàng thùng: nói rõ bán nguyên thùng, số lượng và tổng', () => {
    const s = sections('Tương Ớt Chinsu 250g, 24 chai/thùng (Thùng)')!;
    expect(s.highlights).toBe('Mỗi chai 250g, bán nguyên thùng.');
    expect(s.faq).toEqual([{ q: 'Một thùng có bao nhiêu chai?', a: '24 chai, tổng 6kg.' }]);
    expect(sections('Dầu Olita 5 Lít, 4 can/thùng (Thùng)')!.faq[0]!.a).toBe('4 can, tổng 20 lít.');
    expect(sections('Cà Phê Sữa G7 3in1 50 Gói x 16g, 10 túi/thùng (Thùng)')!.highlights).toBe('Mỗi túi 50 gói, mỗi gói 16g, bán nguyên thùng.');
    expect(sections('Nấm Kim châm, 150g* 40 (6kg) (Thùng)')!.faq[0]).toEqual({ q: 'Một thùng có bao nhiêu phần?', a: '40 phần, tổng 6kg.' });
  });
  it('lốc gồm nhiều gói: không suy ra tổng cân', () => {
    const s = sections('Bún Tươi Hằng Nga 200g, 10 lốc/thùng (Thùng)')!;
    expect(s.highlights).toBe('Loại 200g, bán nguyên thùng.');
    expect(s.faq[0]!.a).toBe('10 lốc.');
  });
  // Mục Hướng dẫn sử dụng làm trang tự thêm ô "Cách dùng" (lặp) và "Hạn dùng: In trên bao bì" (thịt cân ký không có bao bì); đề mục Thành phần có chữ
  // "Chứng nhận an toàn" mà không có chứng nhận nào.
  it('độ đạm, đường và cách dùng ghi trên tên nằm trong Điểm nổi bật, không mở mục riêng', () => {
    expect(sections('Nước Mắm Hồng Hạnh Cốt Nhỉ 40 Độ Đạm 500ml, 12 chai/thùng (Thùng)')!.highlights).toBe('Mỗi chai 500ml, bán nguyên thùng.\nĐộ đạm: 40.');
    expect(sections('Sữa Tươi Tiệt Trùng Vinamilk Không Đường 1 Lít, 12 hộp/thùng (Thùng)')!.highlights).toContain('Không đường.');
    const s = sections('Hành Ấn lột, để xay (kg)')!;
    expect([s.highlights, s.usage, s.ingredients]).toEqual(['Đã lột sẵn.\nDùng để xay.', '', '']);
    expect(sections('HN, Huyết heo nóng luộc (kg)')!.highlights).toBe('Đã luộc.');
    expect(sections('HN, Sườn đông lạnh (kg)')!.highlights).toBe('Hàng đông lạnh.');
    expect(sections('Đậu phộng chưa rang (kg)')!.highlights).toBe('Chưa rang.');
    for (const name of ['Bông bí tách nhụy (kg)', 'Bông bí tách nhuỵ (kg)']) expect(sections(name)!.highlights).toBe('Đã tách nhuỵ.');
  });
  it('các loại ghi trong ngoặc; tên có chữ viết tắt không rõ thì bỏ', () => {
    expect(sections('Phở Đệ Nhất (Bò, Gà) 68g, 30 gói/thùng (Thùng)')!.highlights).toContain('Các loại: Bò, Gà.');
    expect(sections('Mì Hảo Hảo (TCC, Chua Ngọt, Xào HS) 75g, 30 gói/thùng (Thùng)')!.highlights).not.toContain('Các loại');
  });
  it('tên chỉ có món và đơn vị: không đủ nguồn, trả rỗng', () => {
    for (const n of ['Cà tím (kg)', 'Trứng vịt lộn', 'Bông sen hồng', 'Đường An Khê 50kg/bao', 'HS, Cá bớp, 4-5kg/con']) expect([n, draftFoodDescription(n).text]).toEqual([n, '']);
  });
  it('tên tự mâu thuẫn về cân nặng thì không đoán', () => {
    const d = draftFoodDescription('Sa tế Tôm 90g 100g, 72 hủ/thùng (Thùng)');
    expect(d.text).toBe('');
    expect(d.conflict).toContain('90g');
    expect(draftFoodDescription('Me cục 500gr/cục (kg)').conflict).toBeTruthy();
  });
  it('chữ NFD cho cùng kết quả', () => {
    const n = 'HS, Mực lá LS, Kđ, 5-8c/kg';
    expect(draftFoodDescription(n.normalize('NFD')).text).toBe(draftFoodDescription(n).text);
  });
  it('cột bảo quản của ERP mở được mục Bảo quản, và không bị sửa chữ', () => {
    const s = sections('Cà tím (kg)', 'Ngăn mát 4-8°C, dùng trong 3 ngày')!;
    expect(s.storage).toBe('Ngăn mát 4-8°C, dùng trong 3 ngày');
    expect(s.faq).toHaveLength(1);
  });
  it.each([
    ['Ngăn mát 0-4°C\nDùng trong 2 ngày', 'Ngăn mát 0-4°C\nDùng trong 2 ngày'],
    ['- Ngăn mát 0-4°C\r\n- Dùng trong 2 ngày', 'Ngăn mát 0-4°C\nDùng trong 2 ngày'],
    ['Cấp đông:\n-18°C', 'Cấp đông: -18°C'],
    ['Ngăn mát.\nBáo NCC đổi nếu dập', 'Ngăn mát.'],
  ])('cột ERP nhiều dòng hay gạch đầu dòng vẫn soạn được và qua bộ kiểm; ghi chú nội bộ bị bỏ: %j', (storage, out) => {
    const item = planFoodDescriptions([row('Cà tím (kg)', { storage })]).items[0]!;
    expect(parseDescriptionSections(item.after.description)!.storage).toBe(out);
  });
});

describe('checkFoodDescription', () => {
  const name = 'HS, Mực lá LS, Kđ, 5-8c/kg';
  const ok = () => draftFoodDescription(name);
  const codes = (text: string) => checkFoodDescription(text, { name, derived: ok().derived }).map((p) => p.code);
  it('bản soạn sạch thì qua', () => expect(codes(ok().text)).toEqual([]));
  it.each([
    ['Tốt cho sức khoẻ tim mạch.', 'suc-khoe'],
    ['Thanh nhiệt, bổ dưỡng.', 'suc-khoe'],
    ['Giúp hỗ trợ điều trị cảm.', 'suc-khoe'],
    ['Giúp tăng cường miễn dịch.'.normalize('NFD'), 'suc-khoe'],
    ['Thu hoạch từ nhà vườn Đà Lạt.', 'nguon-goc'],
    ['Hàng nhập khẩu chính hãng.', 'nguon-goc'],
    ['Dùng trong 24 giờ.', 'han-dung'],
    ['Bảo quản 0–4°C.', 'han-dung'],
    ['Đạt chuẩn vệ sinh an toàn thực phẩm.', 'chung-nhan'],
    ['Mỗi con 999g.', 'so-la'],
    ['Bổ\u00a0dưỡng.', 'suc-khoe'],
    ['Thanh\u200b nhiệt.', 'suc-khoe'],
    ['Giàu đạm, giàu canxi.', 'suc-khoe'],
    ['Xương chắc khoẻ.', 'suc-khoe'],
    ['Không chất bảo quản.', 'chung-nhan'],
    ['Để được hai ngày trong tủ lạnh.', 'han-dung'],
    ['Hàng Nhật.', 'nguon-goc'],
    ['Sản xuất tại Việt Nam.', 'nguon-goc'],
    ['Cá lưới ở Phú Quốc.', 'nguon-goc'],
  ])('chặn câu bịa: %s', (line, code) => {
    expect(codes(ok().text.replace('Đã làm sạch, bỏ đầu.', line))).toContain(code);
  });
  it('chặn mục rỗng, thiếu cặp hỏi đáp và mô tả dưới 2 mục', () => {
    expect(codes(`${ok().text}\n\n## Hướng dẫn sử dụng\n`)).toContain('muc-rong');
    expect(codes(`${ok().text}\n\nHỏi: Còn gì nữa?`)).toContain('muc-rong');
    expect(codes('## Điểm nổi bật\nĐã làm sạch.')).toContain('thieu-muc');
    expect(codes('')).toContain('thieu-muc');
    expect(codes(ok().text.replace(/Đã làm sạch[^#]*/, '-\n\n'))).toContain('muc-rong');
  });
  it('đề mục tự chế bị chặn, và chữ của nó vẫn bị soát', () => {
    expect(codes(`${ok().text}\n\n## Tốt cho sức khoẻ\nĐã làm sạch.`)).toEqual(expect.arrayContaining(['de-muc-la', 'suc-khoe']));
  });
  it('nhiệt độ và số ngày chỉ được nói khi có trong cột bảo quản ERP', () => {
    const storage = 'Ngăn mát 0-4°C, dùng trong 2 ngày';
    const d = draftFoodDescription('Cà tím (kg)', { storage });
    expect(checkFoodDescription(d.text, { name: 'Cà tím (kg)', storage, derived: d.derived })).toEqual([]);
  });
});

describe('planFoodDescriptions', () => {
  it('chia món đã đủ, thiếu, không đủ nguồn; món không đủ nguồn để trống', () => {
    const p = planFoodDescriptions([row('HS, Mực lá LS, Kđ, 5-8c/kg', { id: 'a' }), row('Cà tím (kg)', { id: 'b' })]);
    expect(p.items.map((i) => [i.id, i.status])).toEqual([['a', 'thieu'], ['b', 'khong-du-nguon']]);
    expect(p.items[0]!.missing).toEqual(['ingredients', 'usage', 'storage']);
    expect(p.items[1]!.after).toEqual({ shortDesc: null, description: '' });
    expect(p.counts).toEqual({ total: 2, du: 0, thieu: 1, khongDuNguon: 1, giuNguyen: 0 });
  });
  it('chữ người viết tay được giữ nguyên, không ghi đè', () => {
    const p = planFoodDescriptions([row('Cà tím (kg)', { description: 'Cà tím dài, ruột dẻo, chị Hai chọn từng trái.' })]);
    expect(p.items[0]!.status).toBe('giu-nguyen');
    expect(p.items[0]!.after).toEqual(p.items[0]!.before);
  });
  it('mô tả ngắn người viết được giữ, cả ở lần đầu lẫn khi chạy lại sau đợt ghi', () => {
    const mine = 'Mực lá câu trong đêm, chị Hai tự chọn.';
    const first = planFoodDescriptions([row('HS, Mực lá LS, Kđ, 5-8c/kg', { shortDesc: mine })]).items[0]!;
    expect(first.after.shortDesc).toBe(mine);
    expect(first.after.description).toContain('Đã làm sạch');
    const again = planFoodDescriptions([row('HS, Mực lá LS, Kđ, 5-8c/kg', { ...first.after, shortDesc: mine })]).items[0]!;
    expect(again.changed).toBe(false);
  });
  it('bản đã có mục Bảo quản: chạy lại vẫn đếm là thiếu mục, không đổi; mục Bảo quản khác cột ERP có thể do admin sửa nên giữ nguyên', () => {
    const first = planFoodDescriptions([row('Cà tím (kg)', { storage: 'Ngăn mát.' })]).items[0]!;
    const again = planFoodDescriptions([row('Cà tím (kg)', { ...first.after, storage: 'Ngăn mát.' })]).items[0]!;
    expect([again.status, again.changed]).toEqual(['thieu', false]);
    const next = planFoodDescriptions([row('Cà tím (kg)', { ...first.after, storage: 'Nơi thoáng.' })]).items[0]!;
    expect([next.status, next.changed]).toEqual(['giu-nguyen', false]);
  });
  it('lần chạy không có cột ERP không xoá mục Bảo quản đã ghi', () => {
    const first = planFoodDescriptions([row('Cà tím (kg)', { storage: 'Ngăn mát.' })]).items[0]!;
    const again = planFoodDescriptions([row('Cà tím (kg)', first.after)]).items[0]!;
    expect([again.status, again.changed]).toEqual(['giu-nguyen', false]);
  });
  it('nhận ra câu mẫu 17/12 dù khác tên món; thêm một câu lạ thì không còn là câu mẫu', () => {
    expect(isTemplateDescription(TEMPLATE)).toBe(true);
    expect(isTemplateDescription('')).toBe(true);
    expect(isTemplateDescription(`${TEMPLATE}\nGiao kèm túi đá.`)).toBe(false);
  });
  it('chạy lại trên kết quả vừa ghi thì không đổi gì', () => {
    const first = planFoodDescriptions([row('HS, Mực lá LS, Kđ, 5-8c/kg')]).items[0]!;
    const again = planFoodDescriptions([row('HS, Mực lá LS, Kđ, 5-8c/kg', first.after)]).items[0]!;
    expect(again.after).toEqual(first.after);
    expect(again.changed).toBe(false);
  });
  it('câu bảo quản ERP có hứa hẹn sức khoẻ thì bỏ câu đó và báo lại', () => {
    const p = planFoodDescriptions([row('Cà tím (kg)', { storage: 'Ngăn mát. Giúp thanh nhiệt.' })]);
    expect(p.items[0]!.after.description).toContain('Ngăn mát.');
    expect(p.items[0]!.after.description).not.toContain('thanh nhiệt');
    expect(p.items[0]!.dropped).toEqual(['Giúp thanh nhiệt.']);
  });
});

describe('attachErpStorage', () => {
  it('khớp SKU với 8 ký tự cuối của Product.id; hai món ERP trùng đuôi thì không gắn món nào', () => {
    const rows = [row('Cà tím (kg)', { sku: 'CDL-AB12CD34' }), row('Bí nụ (kg)', { sku: 'CDL-ZZ99ZZ99' }), row('Bí đỏ (kg)', { sku: null })];
    const erp = [{ id: 'cmx000ab12cd34', storage: 'Ngăn mát.' }, { id: 'cmx1zz99zz99', storage: 'A.' }, { id: 'cmx2zz99zz99', storage: 'B.' }];
    expect(attachErpStorage(rows, erp).map((r) => r.storage ?? null)).toEqual(['Ngăn mát.', null, null]);
  });
  it('khớp cả SKU đầy đủ `CDL-<Product.id>` mà bộ đồng bộ đối tác ghi', () => {
    expect(attachErpStorage([row('Cà tím (kg)', { sku: 'CDL-cmx000ab12cd34' })], [{ id: 'cmx000ab12cd34', storage: 'Ngăn mát.' }])[0]!.storage).toBe('Ngăn mát.');
  });
});

describe('approvedFoodWrites: chỉ ghi đúng tệp chủ đã duyệt', () => {
  const plan = () => planFoodDescriptions([row('HS, Mực lá LS, Kđ, 5-8c/kg', { id: 'a' }), row('Cà tím (kg)', { id: 'b' }), row('Bí nụ (kg)', { id: 'c', description: 'Chữ tay.' })]).items;
  it('mặc định chỉ ghi món có mô tả mới; món để trống cần cờ riêng; chữ người viết không bao giờ ghi', () => {
    expect(approvedFoodWrites(plan(), { clearEmpty: false, allowEdited: false }).map((w) => w.id)).toEqual(['a']);
    expect(approvedFoodWrites(plan(), { clearEmpty: true, allowEdited: false }).map((w) => w.id)).toEqual(['a', 'b']);
  });
  it('chữ sửa lúc duyệt vẫn phải qua bộ kiểm; sai một món thì không ghi món nào', () => {
    const items = plan();
    items[0]!.after.description = items[0]!.after.description.replace('Đã làm sạch, bỏ đầu.', 'Bổ dưỡng, tốt cho tim mạch.');
    expect(() => approvedFoodWrites(items, { clearEmpty: false, allowEdited: true })).toThrow(/suc-khoe/);
  });
  it('chữ khác bản máy soạn thì phải có cờ riêng, vì không bộ lọc nào bắt được mọi câu bịa', () => {
    const items = plan();
    items[0]!.after.description = items[0]!.after.description.replace('bỏ đầu', 'bỏ đầu, giữ da');
    expect(() => approvedFoodWrites(items, { clearEmpty: false, allowEdited: false })).toThrow(/sửa tay/);
    expect(approvedFoodWrites(items, { clearEmpty: false, allowEdited: true })).toHaveLength(1);
  });
  it('mô tả ngắn sửa tay bị soát đủ: nguồn gốc, hạn dùng, số lạ', () => {
    const items = plan();
    items[0]!.after.shortDesc = 'Thu hoạch từ nhà vườn, dùng trong 24 giờ, 999g mỗi con';
    expect(() => approvedFoodWrites(items, { clearEmpty: false, allowEdited: true })).toThrow(/nguon-goc.*han-dung.*so-la/);
  });
  it('món ngoài gian cdl- bị từ chối', () => {
    const other = plan();
    other[0]!.slug = 'nuoc-rua-chen';
    expect(() => approvedFoodWrites(other, { clearEmpty: false, allowEdited: false })).toThrow(/cdl-/);
  });
  it('lùi: đảo đúng những món đã đổi, trả nguyên chữ cũ, không qua bộ kiểm chữ', () => {
    const items = plan();
    const back = foodRollbackWrites(items);
    expect(back.map((b) => b.id)).toEqual(['a', 'b']);
    expect(back[0]).toMatchObject({ before: items[0]!.after, after: { description: TEMPLATE, shortDesc: SHORT } });
  });
});

describe('planDescriptionSync không đụng gian Chợ Deli', () => {
  const r: DescriptionSyncRow = {
    id: 'p1', slug: 'cdl-ca-tim', name: 'Cà tím (kg)', brand: 'Chợ Deli', description: TEMPLATE, shortDesc: null, ingredients: null, certifications: [], storefrontId: 's', fulfilment: 'MERCHANT',
  };
  it('scope partner và all bỏ qua món cdl-: câu chung của hàng Tubu (lưu hành hợp pháp, đổi trả 24 giờ) không có nguồn cho gian này', () => {
    for (const scope of ['partner', 'all'] as const) {
      const p = planDescriptionSync([r], scope);
      expect([p.changes.length, p.outOfScope]).toEqual([0, 1]);
    }
  });
});
