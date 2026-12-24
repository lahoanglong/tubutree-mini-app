import { guestReviewerName, maskFullName, maskName, publicDisplayName } from './mask-name';

describe('guestReviewerName (đánh giá của khách chưa đăng nhập)', () => {
  it.each([
    ['NguyenVanAn', 'Khách Tubu'],
    ['  nguyenvanan 🌸 ', 'Khách Tubu'],
    ['NguyễnVănAn'.normalize('NFD'), 'Khách Tubu'],
    ['abcdefghi', 'Khách Tubu'],
    ['abcdefgh', 'abcdefgh'],
    ['Phượnggg'.normalize('NFD'), 'Phượnggg'.normalize('NFD')],
    ['Nguyễn Văn An', 'An N.'],
    ['0912345678', 'Khách Tubu'],
    [null, 'Khách Tubu'],
  ])('%j → %s', (name, want) => {
    expect(guestReviewerName(name)).toBe(want);
  });

  it('tên của người đã đăng nhập không đổi', () => {
    expect(publicDisplayName('NguyenVanAn')).toBe('NguyenVanAn');
  });
});

// Bảng ca dùng chung với đặc tả ở game/game-gift/game-season/merchant (viết trước khi gom, xanh trên
// bản chép tay): hai hàm phải cho đúng kết quả của các bản cũ trên cùng một tập đầu vào.
const NAME_INPUTS: [string, string | null | undefined][] = [
  ['null', null],
  ['undefined', undefined],
  ['rỗng', ''],
  ['chỉ khoảng trắng', '   '],
  ['một từ', 'Long'],
  ['nhiều từ', 'Lã Hoàng Long'],
  ['thừa khoảng trắng đầu/cuối', '  Nguyễn An  '],
  ['hai dấu cách liền nhau', 'Lã  Long'],
  ['tab giữa tên', 'Lã\tLong'],
  ['nbsp giữa tên', 'Lã Long'],
];

const MASK_NAME_EXPECTED = [
  'Bạn Tubu',
  'Bạn Tubu',
  'Bạn Tubu',
  'Bạn Tubu',
  'Long***',
  'Long***',
  'An***',
  'Long***',
  'Long***',
  'Long***',
];

const MASK_FULL_NAME_EXPECTED = [
  'Khách Tubu',
  'Khách Tubu',
  'Khách Tubu',
  'Khách Tubu',
  'Long***',
  'Long***',
  'An***',
  'Long***',
  'Long***',
  'Long***',
];

describe('maskName (BXH / bạn bè Vườn Xanh)', () => {
  it.each(NAME_INPUTS.map(([label, input], i) => [label, input, MASK_NAME_EXPECTED[i]] as const))(
    '%s',
    (_label, input, expected) => {
      expect(maskName(input)).toBe(expected);
    },
  );
});

describe('maskFullName (đơn gian hàng đối tác)', () => {
  it.each(NAME_INPUTS.map(([label, input], i) => [label, input, MASK_FULL_NAME_EXPECTED[i]] as const))(
    '%s',
    (_label, input, expected) => {
      expect(maskFullName(input)).toBe(expected);
    },
  );
});

describe('publicDisplayName (bài viết, bình luận, đánh giá công khai)', () => {
  it.each([
    ['Nguyễn Thị Quay Lại', 'Lại N.'],
    ['  Lã  Hoàng Long ', 'Long L.'],
    ['đỗ hương', 'hương Đ.'],
    ['Long', 'Long'],
  ])('%s -> %s', (name, want) => {
    expect(publicDisplayName(name)).toBe(want);
  });

  it.each([null, undefined, '', '   '])('trống (%p) dùng tên chung', (name) => {
    expect(publicDisplayName(name)).toBe('Bạn Tubu');
    expect(publicDisplayName(name, 'Khách Tubu')).toBe('Khách Tubu');
  });

  it.each(['0912345678', '+84 912 345 678', '0912.345.678', 'Long 0912345678', 'an@mail.com'])('"%s" giống số điện thoại hoặc email: không in ra', (name) => {
    expect(publicDisplayName(name)).toBe('Bạn Tubu');
  });
});

describe('tên giống số điện thoại hay email không bao giờ ra BXH, bạn bè hay đơn đối tác', () => {
  it.each(['0912345678', 'an@mail.com', 'Long 0912345678', '０９１２３４５６７８', '𝟎𝟗𝟏𝟐𝟑𝟒𝟓𝟔𝟕𝟖'])('"%s"', (name) => {
    expect(maskName(name)).toBe('Bạn Tubu');
    expect(maskFullName(name)).toBe('Khách Tubu');
    expect(publicDisplayName(name)).toBe('Bạn Tubu');
  });

  it('tên thường vẫn rút gọn như cũ', () => {
    expect(maskName('Lã Hoàng Long')).toBe('Long***');
    expect(maskFullName('Lã Hoàng Long')).toBe('Long***');
  });
});

describe('publicDisplayName: chọn từ khi tên có emoji, dấu câu, ngoặc, khoảng trắng rộng 0', () => {
  it.each([
    ['Hoa 🌸', 'Hoa'],
    ['🌸', 'Bạn Tubu'],
    ['Lan (Shop cây)', 'Lan'],
    ['Lan [Shop cây] Nguyễn', 'Nguyễn L.'],
    ['Nguyễn​Văn​An', 'An N.'],
    ['Nguyễn Văn An.', 'An N.'],
    ['~Mai~ ✨', 'Mai'],
    ['Quỳnh-Anh Trần', 'Trần Q.'],
    ['(Shop)', 'Bạn Tubu'],
  ])('%s -> %s', (name, want) => {
    expect(publicDisplayName(name)).toBe(want);
  });
});

describe('maskName và maskFullName làm sạch tên như publicDisplayName', () => {
  it.each([
    ['Nguyễn​Thị​Lan', 'Lan***'],
    ['Hoa 🌸', 'Hoa***'],
    ['Lan (Shop cây)', 'Lan***'],
    ['Nguyễn Văn An.', 'An***'],
  ])('%s -> %s', (name, want) => {
    expect(maskName(name)).toBe(want);
    expect(maskFullName(name)).toBe(want);
  });

  it.each(['🌸🌸', '(Mẹ Bin)', '~ ~'])('"%s" không còn từ nào: tên chung', (name) => {
    expect(maskName(name)).toBe('Bạn Tubu');
    expect(maskFullName(name)).toBe('Khách Tubu');
  });
});

describe('tên dính liền bằng dấu phân cách không phải khoảng trắng vẫn bị che', () => {
  it.each([
    ['Nguyễn.Văn.Lại', 'Lại N.'],
    ['Nguyen_Van_Lai', 'Lai N.'],
    ['Nguyễn-Văn-Lại', 'Lại N.'],
    ['Nguyễn・Văn・Lại', 'Lại N.'],
    ['Nguyễn­Văn­Lại', 'Lại N.'],
    ['Nguyễn⁣Văn⁣Lại', 'Lại N.'],
    ['Nguyễn᠎Văn᠎Lại', 'Lại N.'],
    ['Nguyễn/Văn|Lại', 'Lại N.'],
    ['Nguyễn\u3164Văn\u3164Lại', 'Lại N.'],
    ['Nguyễn\uFFA0Văn\uFFA0Lại', 'Lại N.'],
    ['Nguyễn\u115FVăn\u1160Lại', 'Lại N.'],
    ['Nguyễn\u2800Văn\u2800Lại', 'Lại N.'],
    ['Nguyễn\u034FVăn\u034FLại', 'Lại N.'],
    ['Nguyễn\u17B4Văn\u17B5Lại', 'Lại N.'],
    ['Nguyễn\u180BVăn\u180DLại', 'Lại N.'],
  ])('publicDisplayName(%j) = %s, không lộ họ tên đầy đủ', (name, want) => {
    expect(publicDisplayName(name)).toBe(want);
    expect(maskName(name)).toBe(`${want.split(' ')[0]}***`);
    expect(maskFullName(name)).toBe(`${want.split(' ')[0]}***`);
  });

  it('chữ có dấu kết hợp (dạng NFD) không bị cắt ở dấu', () => {
    expect(publicDisplayName('Nguyễn Văn Lại')).toBe('Lại N.');
  });
});
