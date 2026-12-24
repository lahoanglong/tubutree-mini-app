import { codeKey, diffExcerpt, listPriceStockProblem, parseListText, parseOccasions, parseVisibility, undoTags } from './product-list-edit';

const rows = (t: string) => parseListText(t).rows.map((r) => [r.line, r.code, r.value]);

describe('parseListText', () => {
  it('nhận phẩy, tab, chấm phẩy; bỏ dòng trống; giữ số dòng của chữ đã dán', () => {
    expect(rows('lveb-a, Sinh nhật\n\nlveb-b\tNoel\r\nlveb-c;Tết')).toEqual([
      [1, 'lveb-a', 'Sinh nhật'],
      [3, 'lveb-b', 'Noel'],
      [4, 'lveb-c', 'Tết'],
    ]);
  });

  it('chỉ dấu ngăn đầu tiên tách cột: mô tả có dấu phẩy còn nguyên', () => {
    expect(rows('p1, Rau tươi, giao trong ngày; đóng túi')).toEqual([[1, 'p1', 'Rau tươi, giao trong ngày; đóng túi']]);
  });

  it('ô có xuống dòng chép từ Excel (trong ngoặc kép) là một giá trị, dòng sau vẫn đếm đúng', () => {
    expect(rows('p1\t"Dòng một\nDòng ""hai"""\np2\tNgắn')).toEqual([
      [1, 'p1', 'Dòng một\nDòng "hai"'],
      [3, 'p2', 'Ngắn'],
    ]);
  });

  it('mô tả mở đầu bằng ngoặc kép nhưng không phải ô Excel thì giữ nguyên văn', () => {
    expect(rows('p1, "Xanh" là chọn\np2, "chưa đóng')).toEqual([
      [1, 'p1', '"Xanh" là chọn'],
      [2, 'p2', '"chưa đóng'],
    ]);
  });

  it('bỏ dòng tiêu đề "mã món, giá trị"', () => {
    expect(rows('Mã món, Giá trị\np1, ẩn')).toEqual([[2, 'p1', 'ẩn']]);
  });

  it.each(['mã món, giá', 'SKU\tTồn kho', 'mã, Giá bán', 'slug;price'])('tiêu đề cột giá hoặc tồn kho bị chặn cả danh sách: %s', (head) => {
    expect(parseListText(`${head}\np1, 185000`).blocked).toMatch(/Pancake/);
  });

  it('ba cột trở lên (tab) báo lỗi ở đúng dòng, không ghi nhầm cột tên vào giá trị', () => {
    expect(parseListText('p1\tHoa hồng\tNoel').rows[0]).toMatchObject({ problem: expect.stringContaining('hai cột') });
  });

  it.each(['p1\t"Câu một.\nCâu hai."\t\np2\tNgắn', 'p1,"Câu một.\nCâu hai.",,\np2,Ngắn'])('ô nhiều dòng còn cột trống phía sau: vẫn đọc trọn ô (%j)', (t) => {
    expect(rows(t)).toEqual([[1, 'p1', 'Câu một.\nCâu hai.'], [3, 'p2', 'Ngắn']]);
  });

  it.each(['p1\t"Câu một.\nCâu hai."\tghi chú\np2\tNgắn', 'p1,"Câu một.\nCâu hai.",ghi chú\np2,Ngắn', 'p1\t"Câu một.\nCâu hai." thừa\np2\tNgắn'])('ô nhiều dòng còn chữ phía sau: báo lỗi cả ô, không lấy bản cụt (%j)', (t) => {
    const got = parseListText(t).rows;
    expect(got).toHaveLength(2);
    expect(got[0]).toMatchObject({ line: 1, code: 'p1', problem: expect.stringMatching(/hai cột/) });
    expect(got[1]).toMatchObject({ line: 3, code: 'p2', value: 'Ngắn', problem: null });
  });

  it.each(['p1,"Mô tả dài",185000', 'p1;"Mô tả dài";185000', 'p1, "Mô tả dài",ghi chú'])('CSV ba cột không tiêu đề, ô một dòng trong ngoặc kép: báo thừa cột, không kéo cột giá vào mô tả (%s)', (t) => {
    expect(parseListText(t).rows).toEqual([expect.objectContaining({ code: 'p1', problem: expect.stringContaining('hai cột') })]);
  });

  it('câu văn có ngoặc kép rồi phẩy cách vẫn giữ nguyên văn', () => {
    expect(rows('p1, "Xanh", rồi mới đẹp')).toEqual([[1, 'p1', '"Xanh", rồi mới đẹp']]);
  });

  it('ngoặc kép mở mà không đóng kéo theo dòng sau: câu lỗi nói rõ gồm những dòng nào', () => {
    expect(parseListText('a, "Hoa đẹp\nb, "Xinh" lắm\nc, ổn').rows).toEqual([
      expect.objectContaining({ line: 1, code: 'a', problem: expect.stringContaining('dòng 1 đến 2') }),
      expect.objectContaining({ line: 3, code: 'c', problem: null }),
    ]);
  });

  it('tiêu đề có hơn hai cột ngăn bằng phẩy: chặn cả danh sách', () => {
    expect(parseListText('mã món, tên, danh mục\np1, Hoa hồng, Hoa').blocked).toContain('hai cột');
    expect(parseListText('mã món, tên, giá\np1, Hoa hồng, 185000').blocked).toContain('Pancake');
  });
});

describe('giá trị từng loại', () => {
  it('thẻ dịp nhận tên dịp, khoá và thẻ; nhiều dịp một dòng', () => {
    expect(parseOccasions('Sinh nhật, noel')).toEqual({ tags: ['dip-sinh-nhat', 'dip-noel'] });
    expect(parseOccasions('dip-chia-buon')).toEqual({ tags: ['dip-chia-buon'] });
    expect(parseOccasions('khai truong|khai-truong')).toEqual({ tags: ['dip-khai-truong'] });
  });
  it('dịp lạ nói rõ chữ nào sai và các dịp dùng được', () => {
    const r = parseOccasions('Sinh nhật, Trung thu');
    expect(r).toEqual({ error: expect.stringMatching(/Trung thu.*Sinh nhật, Khai trương, Tết, Chia buồn, Noel/) });
  });
  it('ẩn / hiện', () => {
    expect([parseVisibility('Ẩn'), parseVisibility('đang hiện'), parseVisibility('hien'), parseVisibility('có')]).toEqual([false, true, true, null]);
  });
  it.each(['185000', '185.000đ', '12 000 VND', '35k'])('giá trị là số tiền hay số lượng thì nói do Pancake quản: %s', (v) => {
    expect(listPriceStockProblem(v)).toMatch(/Pancake/);
  });
  it('chữ có số không bị coi là giá', () => {
    expect(listPriceStockProblem('500ml, dùng 2 lần')).toBeNull();
  });
});

describe('codeKey', () => {
  it('nhận link trang sản phẩm', () => {
    expect(codeKey('https://tubutree.com/product/lveb-a?utm=1')).toBe('lveb-a');
    expect(codeKey(' CDL-01 ')).toBe('CDL-01');
  });
});

describe('diffExcerpt', () => {
  it('mô tả dài: cắt quanh chỗ khác nhau đầu tiên để thấy cái gì đổi', () => {
    const head = 'a'.repeat(1000);
    const d = diffExcerpt(`${head} Sinh nhật`, `${head} Chia buồn`);
    expect(d.before).toContain('Sinh nhật');
    expect(d.after).toContain('Chia buồn');
    expect(d.before.length).toBeLessThan(400);
  });
});

describe('undoTags', () => {
  it('thẻ chưa ai đụng: về đúng bản cũ, giữ thứ tự', () => {
    expect(undoTags(['a', 'b', 'c'], ['b', 'a'], ['a', 'b', 'c'])).toEqual(['b', 'a']);
  });
  it('sau lượt sửa có người gắn thẻ khác: chỉ gỡ phần của lượt này', () => {
    expect(undoTags(['a', 'dip-noel', 'moi'], ['a'], ['a', 'dip-noel'])).toEqual(['a', 'moi']);
    expect(undoTags(['moi'], ['dip-noel'], [])).toEqual(['moi', 'dip-noel']);
  });
});
