import { buildFuwaPlan, nameKey, parseDescriptionProposals, parseManifest, parseProdSnapshot, parseSheetItems, renderPlanMarkdown } from './fuwa-sync-plan';

const SHEET = [
  'BẢNG GIÁ,,,,,',
  'NHÓM SP,STT,MÃ VẠCH,MÃ HÀNG,TÊN HÀNG,GIÁ BÁN LẺ,GIÁ CTV',
  'A,1,893,AA1,Nước A 100ml,"10.000",1',
  ',2,894,BB2,"Nước B 3,8L",20.000,2',
  ',3,895,CC3,Nước C 500ml,15.000,3',
  ',4,896,DD4,Nước D 1L,12.000,4',
  ',5,897,,Dòng thiếu mã,9.000,5',
  ',6,898,AA1,Nước A trùng,99.000,6',
  ',7,899,EE5,Nước E,không phải số,7',
].join('\n');

const PROD = [
  '## Lệch giá (cần sửa trong Pancake)',
  '| Mã | Tên | Giá bán lẻ (sheet) | Giá PROD đang bán | Niêm yết PROD | Chênh | Ghi chú |',
  '|---|---|---:|---:|---:|---:|---|',
  '| BB2 | Nước B | 20.000đ | 15.000đ | 21.000đ | -5.000đ | biến thể: x |',
  '| BB2 | Nước B | 20.000đ | 15.000đ | 21.000đ | -5.000đ | biến thể: y |',
  '',
  '## Không thấy trên PROD (cần tạo hoặc bật trong Pancake)',
  '| Mã | Tên | Giá bán lẻ (sheet) |',
  '|---|---|---:|',
  '| DD4 | Nước D | 12.000đ |',
  '',
  '## Mã ghép nhờ tên gần đúng (anh xem lại)',
  '| Mã sheet | Tên trong sheet | Ghép với sản phẩm PROD |',
  '|---|---|---|',
  '| CC3 | Nước C 500ml | Nước lau C 500ml |',
  '| GC*, GBH* | Nước giặt | Nước giặt hương |',
].join('\n');

const MANIFEST = [
  'tubu_slug,sheet_code,fit,local_files,flags',
  'a,AA1,OK,images/a/01.jpg | images/a/02.png,',
  'b,BB2,OK,images/b/01.jpg,"#1 thường có nhãn ""MUA NGAY"""',
  'c,CC3,PARTIAL,images/c/01.jpg,',
  'd,DD4,NONE,,',
].join('\n');

const DESC = ['# Đề xuất', '', '## Dòng A', 'Nguồn: x', 'Áp cho: Nước A 100ml; Nước A 500ml', '', '## Dòng B', 'Áp cho: Nước B 3,8L'].join('\n');

describe('parseSheetItems', () => {
  it('chỉ đọc mã, tên, giá bán lẻ; bỏ dòng thiếu mã, giá hỏng và SKU lặp (giữ dòng đầu)', () => {
    const r = parseSheetItems(SHEET);
    expect(r.items).toEqual([
      { sku: 'AA1', name: 'Nước A 100ml', retailPrice: 10000 },
      { sku: 'BB2', name: 'Nước B 3,8L', retailPrice: 20000 },
      { sku: 'CC3', name: 'Nước C 500ml', retailPrice: 15000 },
      { sku: 'DD4', name: 'Nước D 1L', retailPrice: 12000 },
    ]);
    expect(r.rejected).toBe(2);
  });
  it('không bao giờ đưa cột giá khác (CTV) vào kết quả', () => {
    expect(Object.keys(parseSheetItems(SHEET).items[0]!).sort()).toEqual(['name', 'retailPrice', 'sku']);
  });
  it('thiếu cột bắt buộc thì ném lỗi', () => {
    expect(() => parseSheetItems('a,b\n1,2')).toThrow(/MÃ HÀNG/);
  });
});

describe('parseProdSnapshot', () => {
  it('đọc ba bảng; dòng phân cách và tiêu đề bị bỏ; mã có dấu * tách theo dấu phẩy', () => {
    const p = parseProdSnapshot(PROD);
    expect(p.mismatched.map((m) => [m.sku, m.prodSelling, m.prodList])).toEqual([
      ['BB2', 15000, 21000],
      ['BB2', 15000, 21000],
    ]);
    expect(p.missing).toEqual(['DD4']);
    expect(p.fuzzy).toEqual(['CC3', 'GC*', 'GBH*']);
  });
  it('tệp rỗng → ba mảng rỗng', () => {
    expect(parseProdSnapshot('')).toEqual({ mismatched: [], missing: [], fuzzy: [] });
  });
});

describe('parseManifest / parseDescriptionProposals', () => {
  it('manifest: tách tệp theo " | ", thiếu cột bắt buộc thì ném lỗi', () => {
    expect(parseManifest(MANIFEST)[0]).toMatchObject({ sheetCode: 'AA1', fit: 'OK', files: ['images/a/01.jpg', 'images/a/02.png'] });
    expect(() => parseManifest('a,b\n1,2')).toThrow(/manifest/);
  });
  it('mô tả: mục nào có dòng "Áp cho" mới tính', () => {
    expect(parseDescriptionProposals(DESC)).toEqual([
      { title: 'Dòng A', appliesTo: ['Nước A 100ml', 'Nước A 500ml'] },
      { title: 'Dòng B', appliesTo: ['Nước B 3,8L'] },
    ]);
  });
});

describe('buildFuwaPlan', () => {
  const plan = buildFuwaPlan({
    sheet: parseSheetItems(SHEET).items,
    prod: parseProdSnapshot(PROD),
    manifest: parseManifest(MANIFEST),
    descriptions: parseDescriptionProposals(DESC),
  });
  const by = (sku: string) => plan.items.find((i) => i.sku === sku)!;

  it('giá: khớp / lệch (kèm số biến thể và chênh) / thiếu trên PROD / ghép theo tên', () => {
    expect(by('AA1').price).toMatchObject({ action: 'OK', delta: 0 });
    expect(by('BB2').price).toMatchObject({ action: 'FIX_IN_PANCAKE', prodSelling: 15000, delta: -5000, variants: 2 });
    expect(by('DD4').price).toMatchObject({ action: 'MISSING_ON_PROD', prodSelling: null });
    expect(by('CC3').price).toMatchObject({ action: 'OK', fuzzy: true });
  });
  it('ảnh: sẵn / nhãn quảng cáo / một phần / không nguồn', () => {
    expect(by('AA1').image.action).toBe('READY');
    expect(by('BB2').image.action).toBe('MAIN_NEEDS_CLEAN');
    expect(by('CC3').image.action).toBe('PARTIAL');
    expect(by('DD4').image).toMatchObject({ action: 'NO_SOURCE', files: 0 });
  });
  it('mô tả ghép theo tên không dấu, "3,8L" = "3.8l"', () => {
    expect(by('AA1').description).toEqual({ action: 'HAS_PROPOSAL', proposal: 'Dòng A' });
    expect(by('BB2').description.action).toBe('HAS_PROPOSAL');
    expect(by('CC3').description.action).toBe('NO_PROPOSAL');
    expect(nameKey('Nước B 3,8L')).toBe(nameKey('nuoc b 3.8l'));
  });
  it('tổng khớp từng dòng và luôn có cảnh báo chặn ghi thật', () => {
    expect(plan.totals).toMatchObject({ OK: 2, FIX_IN_PANCAKE: 1, MISSING_ON_PROD: 1, imgReady: 1, imgNeedsClean: 2, imgNoSource: 1, descProposal: 2, descNone: 2 });
    expect(plan.blockers.join(' ')).toMatch(/văn bản/);
  });
  it('markdown ghi rõ dry-run, không để | trong ô làm vỡ bảng', () => {
    const md = renderPlanMarkdown(buildFuwaPlan({ sheet: [{ sku: 'X|1', name: 'a|b', retailPrice: 1000 }], prod: parseProdSnapshot(''), manifest: [], descriptions: [] }), 'test');
    expect(md).toMatch(/DRY-RUN: không ghi PROD/);
    expect(md).toMatch(/\| X\/1 \| a\/b \|/);
  });
});
