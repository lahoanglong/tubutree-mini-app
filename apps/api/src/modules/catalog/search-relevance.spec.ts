import { Prisma } from '@prisma/client';
import {
  accentedWordRegex,
  DIALECT_GROUPS,
  dialectVariants,
  expandQuery,
  occasionTags,
  relevanceMatchSql,
  telexFold,
  wordRegex,
} from './search-relevance';
import { foldVietnamese } from './search-text';

const sqlText = (s: Prisma.Sql) => s.sql;

describe('dialectVariants: từ vùng miền hai chiều, khớp nguyên từ', () => {
  it('"thit ba chi" thêm biến thể "thit ba roi" (và ngược lại)', () => {
    expect(dialectVariants('thit ba chi')).toEqual([{ query: 'thit ba roi', phrase: 'ba roi' }]);
    expect(dialectVariants('ba roi rut suon')).toEqual([{ query: 'ba chi rut suon', phrase: 'ba chi' }]);
  });

  it('"bong hong" thêm "hoa hong"', () => {
    expect(dialectVariants('bong hong do')).toEqual([{ query: 'hoa hong do', phrase: 'hoa hong' }]);
  });

  it('chỉ thay khi cụm đứng trọn từ: "bong hongkong" hay "thit bachi" không đổi', () => {
    expect(dialectVariants('bong hongkong')).toEqual([]);
    expect(dialectVariants('thit bachi')).toEqual([]);
  });

  it('không có cụm nào thì rỗng; nhiều cụm thì mỗi cụm một biến thể', () => {
    expect(dialectVariants('nuoc giat')).toEqual([]);
    const v = dialectVariants('thit heo ba chi');
    expect(v).toEqual(expect.arrayContaining([
      { query: 'thit lon ba chi', phrase: 'thit lon' },
      { query: 'thit heo ba roi', phrase: 'ba roi' },
    ]));
  });

  it('hai nhóm trong một câu: biến thể một nhóm đứng trước, rồi biến thể thay cả hai (khai đủ hai cụm phải trọn từ)', () => {
    expect(dialectVariants('thit lon ba roi')).toEqual([
      { query: 'thit lon ba chi', phrase: 'ba chi' },
      { query: 'thit heo ba roi', phrase: 'thit heo' },
      { query: 'thit heo ba chi', phrase: 'ba chi', also: 'thit heo' },
    ]);
    expect(dialectVariants('ba roi thit lon').map((v) => v.query)).toContain('ba chi thit heo');
  });

  it('ba nhóm: đủ ba biến thể một nhóm rồi mới tới một biến thể hai nhóm, trần 4', () => {
    const v = dialectVariants('thit lon ba roi dua leo');
    expect(v.map((x) => x.query)).toEqual([
      'thit lon ba chi dua leo',
      'thit heo ba roi dua leo',
      'thit lon ba roi dua chuot',
      'thit heo ba chi dua leo',
    ]);
    expect(v.filter((x) => x.also)).toHaveLength(1);
  });

  it('từ bốn nhóm trở lên: trần 4 dành hết cho biến thể một nhóm', () => {
    const v = dialectVariants('thit lon ba roi dua leo ngo ri khoai mi');
    expect(v).toHaveLength(4);
    expect(v.some((x) => x.also)).toBe(false);
  });

  it('mỗi nhóm đã gấp dấu, không trùng cụm giữa các nhóm, không có cụm một từ (một từ như "lon", "bong" quá rộng)', () => {
    const all = DIALECT_GROUPS.flat();
    for (const p of all) {
      expect(foldVietnamese(p)).toBe(p);
      expect(p.split(' ').length).toBeGreaterThanOrEqual(2);
    }
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('occasionTags: ý định dịp tặng sang thẻ khu Hoa', () => {
  // Hàng PROD chỉ mang thẻ bộ sưu tập nguồn (bo-hoa, hoa-hong-ecuador...), ít khi có dip-*: phải khớp cả hai, như bộ lọc dịp của /hoa-tuoi.
  const BDAY = ['dip-sinh-nhat', 'bo-hoa', 'hoa-hong-ecuador', 'set-hoa-qua'];

  it('"qua sinh nhat", "hoa sinh nhat", "sinh nhat" ra dip-sinh-nhat và các bộ sưu tập nguồn của dịp', () => {
    expect(occasionTags('qua sinh nhat')).toEqual(BDAY);
    expect(occasionTags('hoa sinh nhat')).toEqual(BDAY);
    expect(occasionTags('sinh nhat')).toEqual(BDAY);
    expect(occasionTags('bo hoa tang sinh nhat me')).toEqual(BDAY);
  });

  it('"giang sinh" và "noel" ra dip-noel; "khai truong", "chia buon", "tet"', () => {
    expect(occasionTags('qua giang sinh')).toEqual(['dip-noel']);
    expect(occasionTags('hoa noel')).toEqual(['dip-noel']);
    expect(occasionTags('ke hoa khai truong')).toEqual(['dip-khai-truong', 'ke-hoa-chuc-mung', 'hoa-su-kien']);
    expect(occasionTags('hoa chia buon')).toEqual(['dip-chia-buon', 'ke-hoa-chia-buon']);
    expect(occasionTags('qua tet')).toEqual(['dip-tet']);
  });

  it('chữ còn lại không phải chữ quà/hoa thì không đoán ("banh sinh nhat", "banh tet", "nen sinh nhat")', () => {
    expect(occasionTags('banh sinh nhat')).toEqual([]);
    expect(occasionTags('banh tet')).toEqual([]);
    expect(occasionTags('nen sinh nhat')).toEqual([]);
  });

  it('dịp phải đứng trọn từ ("tetra" không phải Tết)', () => {
    expect(occasionTags('tetra')).toEqual([]);
    expect(occasionTags('nuoc giat')).toEqual([]);
  });
});

describe('telexFold: chữ gõ Telex/VNI khi bộ gõ tắt', () => {
  it.each([
    ['hongf', 'hong'],
    ['nhaatj', 'nhat'],
    ['chenf', 'chen'],
    ['ruwar', 'rua'],
    ['ddaauf', 'dau'],
    ['thitj', 'thit'],
    ['hoong', 'hong'],
    ['ho62ng', 'hong'],
    ['nha65t', 'nhat'],
  ])('%s → %s', (raw, out) => {
    expect(telexFold(raw)).toBe(out);
  });

  it('chữ thường không đổi', () => {
    expect(telexFold('hong')).toBe('hong');
    expect(telexFold('rua')).toBe('rua');
  });
});

describe('wordRegex', () => {
  it('ranh giới từ ở hai đầu, khoảng cách giữa các từ là ký tự không chữ/số', () => {
    const re = new RegExp(wordRegex('ba roi'));
    expect(re.test('thit ba roi rut suon 500g')).toBe(true);
    expect(re.test('thit ba-roi')).toBe(true);
    expect(re.test('thit baroi')).toBe(false);
    expect(re.test('bao roi')).toBe(false);
  });

  it('escape ký tự đặc biệt của regex', () => {
    const re = new RegExp(wordRegex('c++ 1.5l'));
    expect(re.test('dau c++ 1.5l')).toBe(true);
    expect(re.test('dau c 1x5l')).toBe(false);
  });
});

describe('wordRegex: từ cuối khớp tiền tố khi khách đang gõ dở', () => {
  it('"dau go" khớp cả cụm "dau goi" (gõ dở), không chỉ "dau lau san go"', () => {
    const re = new RegExp(wordRegex('dau go', { openEnd: true }));
    expect(re.test('dau goi fuwa3e 500ml')).toBe(true);
    expect(re.test('xa dau go')).toBe(true);
    expect(re.test('dau lau san go')).toBe(false);
    expect(re.test('dau xgo')).toBe(false);
  });

  it('xếp hạng: từ cuối của từ khoá khớp tiền tố ở cả mức cụm và mức từng từ', () => {
    const sql = relevanceMatchSql('dau go', { variants: [], tags: [] });
    expect(sql.values).toEqual(expect.arrayContaining([wordRegex('dau go', { openEnd: true }), wordRegex('go', { openEnd: true }), wordRegex('dau')]));
  });
});

describe('xếp hạng: trọn từ trên đầu từ, đúng dấu trên sai dấu', () => {
  const order = (q: string) => {
    const s = relevanceMatchSql(q, { variants: [], tags: [] });
    return { text: sqlText(s).slice(sqlText(s).indexOf('ORDER BY')), values: s.values };
  };

  it('"tra": mức trọn từ đứng trên mức đầu từ ("trai", "trang")', () => {
    const { text, values } = order('tra');
    expect(text).toMatch(/THEN 4 .*THEN 3 /);
    expect(values).toEqual(expect.arrayContaining([wordRegex('tra'), wordRegex('tra', { openEnd: true })]));
  });

  it('gõ có dấu thì thêm khoá "tên đúng dấu" ngay sau mức khớp; gõ không dấu thì không', () => {
    const { text, values } = order('Trà');
    expect(values).toContain(accentedWordRegex('trà'));
    expect(text.indexOf('normalize(p.name, NFC)')).toBeGreaterThan(text.indexOf('GREATEST'));
    expect(text.indexOf('normalize(p.name, NFC)')).toBeLessThan(text.indexOf('EXISTS'));
    expect(order('tra').text).not.toContain('normalize(');
  });

  it('accentedWordRegex: đúng dấu, trọn từ, không phân biệt hoa thường', () => {
    const re = new RegExp(accentedWordRegex('trà'));
    expect(re.test('Trà gạo lứt')).toBe(true);
    expect(re.test('HỘP TRÀ XANH')).toBe(true);
    expect(re.test('Cá tra phi lê')).toBe(false);
    expect(re.test('Bó hoa Tràn Đầy')).toBe(false);
    expect(new RegExp(accentedWordRegex('a')).test('Đa năng')).toBe(false);
  });

  it.each([
    ['sức khỏe', 'Trà sức khoẻ'],
    ['sức khoẻ', 'Trà SỨC KHỎE'],
    ['hòa', 'Xà phòng Thanh Hoà'],
    ['thủy', 'Thuỷ tinh'],
  ])('accentedWordRegex: "%s" nhận cả hai cách đặt dấu ("%s")', (typed, name) => {
    expect(new RegExp(accentedWordRegex(typed)).test(name)).toBe(true);
  });
});

describe('expandQuery', () => {
  it('gộp biến thể vùng miền và thẻ dịp từ từ khoá thô có dấu', () => {
    expect(expandQuery('Thịt ba chỉ')).toEqual({ variants: [{ query: 'thit ba roi', phrase: 'ba roi' }], tags: [] });
    expect(expandQuery('Quà sinh nhật')).toEqual({ variants: [], tags: ['dip-sinh-nhat', 'bo-hoa', 'hoa-hong-ecuador', 'set-hoa-qua'] });
  });
});

describe('relevanceMatchSql', () => {
  it('mọi giá trị khách gõ là tham số ràng buộc, ESCAPE là chữ trong câu', () => {
    const sql = relevanceMatchSql("x'; DROP TABLE products; --", { variants: [], tags: [] });
    expect(sqlText(sql)).not.toContain('DROP');
    expect(sqlText(sql)).toContain("ESCAPE '!'");
    expect(sql.values).toEqual(expect.arrayContaining(["x'; drop table products; --"]));
  });

  it('xếp: khớp nguyên cụm/nguyên từ → còn hàng → bán 30 ngày → tổng bán → nổi bật', () => {
    const s = sqlText(relevanceMatchSql('rua chen', { variants: [], tags: [] }));
    const i = (needle: string) => s.indexOf(needle);
    expect(i('GREATEST')).toBeGreaterThan(-1);
    expect(i('EXISTS')).toBeGreaterThan(i('GREATEST'));
    expect(i('"soldApp30d"')).toBeGreaterThan(i('EXISTS'));
    expect(i('"soldExternal"')).toBeGreaterThan(i('"soldApp30d"'));
    expect(i('"isFeatured"')).toBeGreaterThan(i('"soldExternal"'));
  });

  it('điều kiện isActive/approvalStatus viết literal (chỉ mục một phần dùng được)', () => {
    const s = sqlText(relevanceMatchSql('rua chen', { variants: [], tags: [] }));
    expect(s).toContain(`p."isActive" = true`);
    expect(s).toContain(`p."approvalStatus" = 'APPROVED'`);
  });

  it('biến thể hai nhóm: tên hàng phải chứa trọn từ CẢ hai cụm thay vào', () => {
    const variant = { query: 'thit heo ba chi', phrase: 'ba chi' };
    const one = relevanceMatchSql('thit lon ba roi', { variants: [variant], tags: [] });
    const two = relevanceMatchSql('thit lon ba roi', { variants: [{ ...variant, also: 'thit heo' }], tags: [] });
    expect(one.values).not.toContain(wordRegex('thit heo'));
    expect(two.values).toEqual(expect.arrayContaining([wordRegex('ba chi'), wordRegex('thit heo')]));
  });

  it('biến thể và thẻ dịp thêm vào cùng một câu (một lượt DB), thẻ đi qua &&', () => {
    const sql = relevanceMatchSql('qua sinh nhat', { variants: [{ query: 'a b', phrase: 'a b' }], tags: ['dip-sinh-nhat'] });
    expect(sqlText(sql)).toContain('p.tags &&');
    // Món khớp thẻ (dịp, hay thẻ khách gõ nguyên văn) cùng mức với khớp nguyên cụm: ý định đã rõ, bán chạy quyết thứ tự.
    const order = sqlText(sql).slice(sqlText(sql).indexOf('ORDER BY'));
    expect(order.slice(0, order.indexOf('EXISTS'))).toMatch(/CASE WHEN p\.tags && ARRAY\[[^\]]+\]::text\[\] THEN 4 ELSE 0 END/);
    expect(sql.values).toEqual(expect.arrayContaining(['dip-sinh-nhat', wordRegex('a b')]));
  });
});
