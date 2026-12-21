import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DID_YOU_MEAN_MAX,
  FUZZY_LIMIT,
  buildVocabulary,
  clipDidYouMean,
  correctPhrase,
  editDistance,
  fuzzyMatchSql,
  shouldTryFuzzy,
  synonymMatch,
  synonymQuery,
} from './search-fuzzy';

const NAMES = ['Nước giặt hương Cam Fuwa3e 500ml', 'Nước giặt cho bé Pineboo 500ml', 'Nước rửa chén Fuwa3e 100ml', 'Bọt rửa bình sữa cho bé Pineboo 500ml', 'Xịt khử mùi ô tô Fuwa3e 150ml'];

describe('search-fuzzy: helper thuần', () => {
  it('shouldTryFuzzy: chỉ khi chính xác ra dưới 3 món và từ khoá (bỏ dấu cách) từ 4 chữ', () => {
    expect(shouldTryFuzzy('nuoc gait', 0)).toBe(true);
    expect(shouldTryFuzzy('nuoc gait', 2)).toBe(true);
    expect(shouldTryFuzzy('nuoc gait', 3)).toBe(false);
    expect(shouldTryFuzzy('a b c', 0)).toBe(false);
    expect(shouldTryFuzzy('abcd', 0)).toBe(true);
  });

  it('editDistance: đổi chỗ 2 chữ kề = 1, thiếu chữ = 1, vượt trần thì trả trần + 1', () => {
    expect(editDistance('gait', 'giat', 1)).toBe(1);
    expect(editDistance('giat', 'giat', 1)).toBe(0);
    expect(editDistance('nuc', 'nuoc', 1)).toBe(1);
    expect(editDistance('nuowc', 'nuoc', 1)).toBe(1);
    expect(editDistance('abcdef', 'zzzzzz', 2)).toBe(3);
    expect(editDistance('a', 'abcd', 1)).toBe(2);
  });

  it('buildVocabulary: khoá gấp dấu, hiện dạng có dấu hay gặp nhất, bỏ dấu câu hai đầu', () => {
    const v = buildVocabulary([...NAMES, '[CHO BÉ] Mật cô đặc']);
    expect(v.get('giat')?.display).toBe('giặt');
    expect(v.get('be')?.display).toBe('bé');
    expect(v.get('be')?.count).toBe(3);
    expect(v.has('[cho')).toBe(false);
    expect(v.get('cho')?.count).toBe(3);
  });

  it('correctPhrase: sửa từ gõ sai và tách từ dính; giữ nguyên thì null; còn từ lạ không sửa được thì null', () => {
    const v = buildVocabulary(NAMES);
    expect(correctPhrase('nuoc gait', v)).toEqual({ folded: 'nuoc giat', display: 'nước giặt' });
    expect(correctPhrase('nuocgiat', v)).toEqual({ folded: 'nuoc giat', display: 'nước giặt' });
    expect(correctPhrase('nuowc rua chen', v)).toEqual({ folded: 'nuoc rua chen', display: 'nước rửa chén' });
    expect(correctPhrase('nuoc giat', v)).toBeNull();
    expect(correctPhrase('qzxw', v)).toBeNull();
    expect(correctPhrase('nuoc qzxw', v)).toBeNull();
  });

  it('correctPhrase: chữ gõ Telex/VNI khi bộ gõ tắt về đúng từ có trong tên hàng, kể cả sai 2 ký tự ở từ ngắn', () => {
    const v = buildVocabulary([...NAMES, 'Hộp hoa hồng sinh nhật']);
    expect(correctPhrase('hoa hongf', v)).toEqual({ folded: 'hoa hong', display: 'hoa hồng' });
    expect(correctPhrase('sinh nhaatj', v)).toEqual({ folded: 'sinh nhat', display: 'sinh nhật' });
    expect(correctPhrase('ruwar chesn', v)).toEqual({ folded: 'rua chen', display: 'rửa chén' });
    expect(correctPhrase('ho62ng', v)).toEqual({ folded: 'hong', display: 'hồng' });
  });

  it('correctPhrase: từ tiếng Anh không bị luật Telex rút thành từ 2 chữ ("box" không thành "bộ", "mix" không thành "mì")', () => {
    const v = buildVocabulary(['Hộp quà bộ', 'Mì trộn']);
    expect(correctPhrase('hop qua box', v)).toBeNull();
    expect(correctPhrase('mix', v)).toBeNull();
  });

  it('synonymQuery: chỉ khớp trọn từ, cụm dài thắng, không đổi gì thì null', () => {
    const syn = [
      { term: 'rua bat', canonical: 'rua chen' },
      { term: 'nuoc rua bat', canonical: 'nuoc rua chen' },
      { term: 'oto', canonical: 'o to' },
    ];
    expect(synonymQuery('nuoc rua bat fuwa', syn)).toBe('nuoc rua chen fuwa');
    expect(synonymQuery('rua bat', syn)).toBe('rua chen');
    expect(synonymQuery('motor', syn)).toBeNull();
    expect(synonymQuery('khu mui oto', syn)).toBe('khu mui o to');
    expect(synonymQuery('nuoc giat', syn)).toBeNull();
  });

  it('fuzzyMatchSql: điều kiện món đang bán + đã duyệt viết literal đúng WHERE của chỉ mục trigram một phần (planner mới dùng được)', () => {
    const migration = readFileSync(join(__dirname, '../../../prisma/migrations/20261122090000_w16_03_products_active_approved_trgm_idx/migration.sql'), 'utf8');
    const where = /WHERE ("isActive") = true AND ("approvalStatus") = 'APPROVED'/.exec(migration);
    expect(where).not.toBeNull();
    const sql = fuzzyMatchSql('nuoc giat').sql;
    expect(sql).toContain(`p.${where![1]} = true`);
    expect(sql).toContain(`p.${where![2]} = 'APPROVED'`);
  });

  it('fuzzyMatchSql: toán tử <% dùng chỉ mục, mọi giá trị là tham số, LIMIT là tham số', () => {
    const sql = fuzzyMatchSql("o'reilly %_!");
    expect(sql.sql).toContain('<% p."nameSearch"');
    expect(sql.sql).not.toContain("o'reilly");
    expect(sql.values).toEqual(["o'reilly %_!", "o'reilly %_!", FUZZY_LIMIT]);
  });

  it('clipDidYouMean: cắt tên dài', () => {
    expect(clipDidYouMean('  nước giặt ')).toBe('nước giặt');
    const long = clipDidYouMean('a'.repeat(100));
    expect(long.length).toBe(DID_YOU_MEAN_MAX);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('synonymMatch (tubu-w101): chữ thừa quanh cụm đồng nghĩa', () => {
  const syn = [{ term: 'rua rau', canonical: 'ngam rua thuc pham' }, { term: 'rua', canonical: 'rua tay' }];
  it('trả cả cụm đã thay (giữ chữ thừa) và riêng cụm thay thế; cụm dài khớp trước', () => {
    expect(synonymMatch('rua rau cu', syn)).toEqual({ query: 'ngam rua thuc pham cu', canonical: 'ngam rua thuc pham' });
    expect(synonymMatch('rua rau', syn)).toEqual({ query: 'ngam rua thuc pham', canonical: 'ngam rua thuc pham' });
  });
  it('không khớp theo ranh giới từ ("rauma" không chứa "rau"), hay thay ra đúng cụm cũ thì null', () => {
    expect(synonymMatch('rauma', syn)).toBeNull();
    expect(synonymMatch('nuoc', syn)).toBeNull();
    expect(synonymMatch('a', [{ term: 'a', canonical: 'a' }])).toBeNull();
  });
  it('synonymQuery giữ nguyên hành vi cũ', () => {
    expect(synonymQuery('rua rau cu', syn)).toBe('ngam rua thuc pham cu');
  });
});
