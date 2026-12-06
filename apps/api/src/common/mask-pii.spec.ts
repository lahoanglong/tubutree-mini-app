import { maskPhone, maskPhoneEnds, maskPhoneLikeRuns, maskPhoneOrNull, maskVnPhonesInText } from './mask-pii';

describe('mask-pii (R2-PLATFORM-10: không ghi SĐT nguyên văn vào log)', () => {
  it('SĐT giữ 3 số đầu + 3 số cuối', () => {
    expect(maskPhone('0910087109')).toBe('091****109');
    expect(maskPhone('+84910087109')).toBe('+84****109');
  });

  it('chuỗi ngắn hoặc rỗng không lộ gì', () => {
    expect(maskPhone('12345')).toBe('***');
    expect(maskPhone(null)).toBe('(không có SĐT)');
    expect(maskPhone('')).toBe('(không có SĐT)');
  });
});

describe('mask SĐT: ba biến thể đang chạy giữ nguyên đầu ra', () => {
  // [đầu vào, maskPhone (log), maskPhoneOrNull (merchant), maskPhoneEnds (loyalty; null do nơi gọi xử lý)]
  const table: Array<[string | null | undefined, string, string | null, string | null]> = [
    ['0910087109', '091****109', '091****109', '091****109'],
    ['+84910087109', '+84****109', '+84****109', '+84****109'],
    ['0123456', '012****456', '012****456', '012****456'],
    ['012345', '***', '***', '012****345'],
    ['12345', '***', '***', '123****345'],
    ['1', '***', '***', '1****1'],
    ['', '(không có SĐT)', null, null],
    [null, '(không có SĐT)', null, null],
    [undefined, '(không có SĐT)', null, null],
  ];

  it.each(table)('%j', (input, log, orNull, ends) => {
    expect(maskPhone(input)).toBe(log);
    expect(maskPhoneOrNull(input)).toBe(orNull);
    expect(input ? maskPhoneEnds(input) : null).toBe(ends);
  });
});

describe('maskVnPhonesInText: chỉ che SĐT VN, giữ mã đối soát của kế toán', () => {
  it('che SĐT có dấu cách, chấm, gạch, +84; giữ 3 số cuối', () => {
    expect(maskVnPhonesInText('gọi 0912 345 678 trước')).toBe('gọi **** *** 678 trước');
    expect(maskVnPhonesInText('0912.345.678')).toBe('****.***.678');
    expect(maskVnPhonesInText('+84 912-345-678')).not.toMatch(/912/);
    expect(maskVnPhonesInText('84912345678')).toBe('********678');
  });

  it('che cả SĐT dính sau chữ, ngăn cách nhiều ký tự, ngoặc, gạch dưới', () => {
    for (const raw of ['sdt:0912345678', 'SĐT: 84912345678', '0912 - 345 - 678', '(091) 234 5678', '0912_345_678', 'liên hệ:0912/345/678']) {
      const out = maskVnPhonesInText(raw);
      expect(out).not.toMatch(/0912|912|091|2345|234 5678/);
      expect(out.replace(/\D/g, '').length).toBe(3);
    }
  });

  it('che 0084, dấu phẩy, dấu gạch mềm U+00AD giữa các số', () => {
    expect(maskVnPhonesInText('0084901234567')).toBe('**********567');
    expect(maskVnPhonesInText('0901,234,567')).toBe('****,***,567');
    expect(maskVnPhonesInText('0901\u00AD234\u00AD567')).toBe('****\u00AD***\u00AD567');
    expect(maskVnPhonesInText('0912\u00AD345678')).not.toMatch(/912|345/);
  });

  it('GHN 0912345678 (cách một dấu trắng) vẫn che; 901 234 567 không đầu 0 để nguyên', () => {
    expect(maskVnPhonesInText('GHN 0912345678')).toBe('GHN *******678');
    expect(maskVnPhonesInText('901 234 567')).toBe('901 234 567');
  });

  it('không che dãy số dính sau chữ hoặc số trong mã vận đơn', () => {
    for (const keep of ['SPXVN0123456789', 'GHN0912345678', 'VN0084901234567', '10912345678', 'SPXVN84912345678']) {
      expect(maskVnPhonesInText(keep)).toBe(keep);
    }
  });

  it('không che số tiền dạng 84.000.000đ, 840.000.000, 1.000.000', () => {
    for (const keep of ['84.000.000đ', '840.000.000', '1.000.000', '1,000,000đ']) {
      expect(maskVnPhonesInText(keep)).toBe(keep);
    }
  });

  it('không che mã giao dịch ngân hàng, số tiền, mã đơn', () => {
    for (const keep of ['FT26270123456789', 'CK 12.500.000đ', '12500000', 'Mã GD FT26270001 · đơn TB-20261018-0007', 'đơn 900033', '84000000đ', 'TUBU20261018123', 'DLR1', 'TB-20261018-0007']) {
      expect(maskVnPhonesInText(keep)).toBe(keep);
    }
  });
});

describe('maskVnPhonesInText: biến thể SĐT lọt phiếu soạn hàng và ghi chú kho (w81-01)', () => {
  // [đầu vào, đầu ra]: chỉ còn 3 số cuối, ký tự cách và nhãn giữ nguyên.
  const masked: Array<[string, string]> = [
    ['sdt0912345678', 'sdt*******678'],
    ['SDT0912345678', 'SDT*******678'],
    ['sđt0912345678', 'sđt*******678'],
    ['SĐT0912345678', 'SĐT*******678'],
    ['Sđt0912.345.678', 'Sđt****.***.678'],
    ['dt0912345678', 'dt*******678'],
    ['đt84912345678', 'đt********678'],
    ['tel0912345678', 'tel*******678'],
    ['Zalo0912345678', 'Zalo*******678'],
    ['hotline0912345678', 'hotline*******678'],
    ['lh0912345678', 'lh*******678'],
    ['gọi0912345678 trước khi giao', 'gọi*******678 trước khi giao'],
    ['0912|345|678', '****|***|678'],
    ['0912 | 345 | 678', '**** | *** | 678'],
    ['chị Lan 0912|345678', 'chị Lan ****|***678'],
    ['+84|912|345|678', '+**|***|***|678'],
    ['0912\\345\\678', '****\\***\\678'],
    ['0912·345·678', '****·***·678'],
    ['0912•345•678', '****•***•678'],
    ['sdt0912|345|678', 'sdt****|***|678'],
    ['ĐTDĐ0912345678', 'ĐTDĐ*******678'],
    ['dtdd0912345678', 'dtdd*******678'],
    ['dd0912345678', 'dd*******678'],
    ['số0912345678', 'số*******678'],
    ['Số0912 345 678', 'Số**** *** 678'],
    ['sodt0912345678', 'sodt*******678'],
    ['sốđt0912345678', 'sốđt*******678'],
  ];

  it.each(masked)('che %j', (raw, out) => {
    expect(maskVnPhonesInText(raw)).toBe(out);
  });

  // Mã đơn, mã vận đơn, số tiền, mã giao dịch: kế toán và kho còn phải đọc được.
  const kept = [
    'TB-20261018-0007',
    'TUBU20261018123',
    'đơn 900033',
    'SPXVN0123456789',
    'GHN0912345678',
    'SO0912345678',
    'VNLH0912345678',
    'abcsdt0912345678',
    'abcdd0912345678',
    'xso0912345678',
    'FT26270123456789',
    '120.000đ|150.000đ',
    '1.250.000đ | 990.000đ',
    'Tổng 84.000.000đ',
    'giao 08:30 - 09:30',
    'đơn TB-20261018-0007 | TB-20261018-0008',
    'sdt 901 234 567',
  ];

  it.each(kept)('giữ nguyên %j', (raw) => {
    expect(maskVnPhonesInText(raw)).toBe(raw);
  });
});

describe('maskPhoneLikeRuns: dấu "|" giữa các nhóm số cũng là ký tự cách (w81-01)', () => {
  it('0912|345|678 chỉ còn 3 số cuối', () => {
    expect(maskPhoneLikeRuns('0912|345|678')).toBe('****|***|678');
  });
});

describe('maskVnPhonesInText: ngày, bảng tiền và số dính tên người (w81-06)', () => {
  // Che nhầm: ngày đủ năm kéo theo số tiền đứng sau thành "SĐT"; số 0 đứng riêng trước dấu "|" của bảng tiền.
  const kept = [
    'DT 01/12/2026 125.000',
    'DT 01/12/2026 | CK 0 | 125.000',
    'giao 01/12/2026 08:30',
    'ngày 05.01.2027 1.250.000đ',
    'hạn 31-12-2026 125.000',
    '2026-12-01 1.250.000',
    'CK 0 | 125.000 | 30.000',
    'SL 0 | 12.500.000đ',
    'TM 0 | CK 0 | 1.250.000đ',
  ];

  it.each(kept)('giữ nguyên %j', (raw) => {
    expect(maskVnPhonesInText(raw)).toBe(raw);
  });

  // Lọt: SĐT viết dính sau tên người. Tên viết hoa chữ đầu ("Lan"), hoặc tên viết thường ngay sau cách gọi (chị, anh, cô, c, a...).
  const masked: Array<[string, string]> = [
    ['chị Lan0912345678', 'chị Lan*******678'],
    ['anh Minh0912.345.678', 'anh Minh****.***.678'],
    ['Gửi cô Hoa0912 345 678 giúp', 'Gửi cô Hoa**** *** 678 giúp'],
    ['Nguyễn Thị Lan0912345678', 'Nguyễn Thị Lan*******678'],
    ['anh Đức84912345678', 'anh Đức********678'],
    ['c.Lan0912345678', 'c.Lan*******678'],
    ['chị lan0912345678', 'chị lan*******678'],
    ['a minh0912345678', 'a minh*******678'],
    ['Cô Hoa+84912345678', 'Cô Hoa+********678'],
    // SĐT viết giống đuôi ngày vẫn là SĐT: nhóm số liền trước chặn việc coi là ngày.
    ['0989.12.12.12', '****.**.*2.12'],
    ['0912.01.2026', '****.**.*026'],
    // Số 0 có số liền sau, hoặc có số 0 khác trước dấu "|", vẫn là SĐT.
    ['CK 0 | 0912345678', 'CK 0 | *******678'],
  ];

  it.each(masked)('che %j', (raw, out) => {
    expect(maskVnPhonesInText(raw)).toBe(out);
  });

  // Chữ viết hoa toàn bộ hay chữ thường không có cách gọi đứng trước: không phân biệt được với mã vận đơn, mã đơn nên giữ như cũ.
  it.each(['GHN0912345678', 'SPXVN84912345678', 'VNLH0912345678', 'SO0912345678', 'abcsdt0912345678', 'xso0912345678', 'LAN0912345678', 'lan0912345678', '1Lan0912345678'])(
    'giữ nguyên %j',
    (raw) => {
      expect(maskVnPhonesInText(raw)).toBe(raw);
    },
  );
});

describe('maskVnPhonesInText: số 0 trước "|" chỉ là ô bảng tiền khi phần sau không phải một SĐT di động', () => {
  it.each<[string, string]>([
    ['0|912|345|679', '*|***|***|679'],
    ['SĐT: 0| 912.345.678', 'SĐT: *| ***.***.678'],
    ['sđt 0 | 912 345 678', 'sđt * | *** *** 678'],
    ['CK 0 | 0912345678', 'CK 0 | *******678'],
  ])('che %j', (raw, out) => {
    expect(maskVnPhonesInText(raw)).toBe(out);
  });

  it.each(['CK 0 | 125.000 | 30.000', 'SL 0 | 12.500.000đ', 'CK 0 | 125.000 | 300.000 | 30.000'])('giữ nguyên %j', (raw) => {
    expect(maskVnPhonesInText(raw)).toBe(raw);
  });
});

describe('maskVnPhonesInText: cách gọi, người thân viết dính số', () => {
  it.each<[string, string]>([
    ['chồng0912345679', 'chồng*******679'],
    ['anh0912345679', 'anh*******679'],
    ['chị0912345679', 'chị*******679'],
    ['gọi vợ0912.345.679', 'gọi vợ****.***.679'],
    ['a0912345679', 'a*******679'],
  ])('che %j', (raw, out) => {
    expect(maskVnPhonesInText(raw)).toBe(out);
  });
});

describe('maskVnPhonesInText strict (gửi ra hệ thống ngoài): chỉ giữ số dính chữ viết hoa toàn bộ từ 2 chữ cái', () => {
  it.each<[string, string]>([
    ['lan0912345678', 'lan*******678'],
    ['1Lan0912345678', '1Lan*******678'],
    ['abcsdt0912345678', 'abcsdt*******678'],
  ])('che %j', (raw, out) => {
    expect(maskVnPhonesInText(raw, { strict: true })).toBe(out);
  });

  it.each(['GHN0912345678', 'SPXVN84912345678', 'SO0912345678', 'DT 01/12/2026 125.000', 'CK 0 | 125.000 | 30.000'])('giữ nguyên %j', (raw) => {
    expect(maskVnPhonesInText(raw, { strict: true })).toBe(raw);
  });
});

describe('maskPhoneLikeRuns: ngày đủ năm không bị coi là số tài khoản (w81-06)', () => {
  it.each(['DT 01/12/2026', 'DT 01/12/2026 125.000', 'ngày 2026-12-01', 'Hạn 05.01.2027'])('giữ nguyên %j', (raw) => {
    expect(maskPhoneLikeRuns(raw)).toBe(raw);
  });

  it('dãy số dài vẫn che, kể cả khi đứng cạnh một ngày', () => {
    expect(maskPhoneLikeRuns('STK 1903 1234 5678')).toBe('STK **** **** *678');
    expect(maskPhoneLikeRuns('01/12/2026 STK 19031234567')).toBe('01/12/2026 STK ********567');
    expect(maskPhoneLikeRuns('0912.01.2026')).toBe('****.**.*026');
  });
});

describe('maskVnPhonesInText: không đổi chữ khi không có số để che (C-T4-MASK-FOLLOW 3)', () => {
  it.each(['Hết hàng… sẽ báo lại', 'Giá ① hộp ½ lít', 'ｆｕｌｌ ｗｉｄｔｈ không có số', 'Hoàn 1.250.000đ ngày 07/12/2026', ''])('%p: trả đúng chuỗi vào, không chuẩn hoá NFKC', (text) => {
    expect(maskVnPhonesInText(text)).toBe(text);
  });

  it('có số bị che: trả bản che (đã chuẩn hoá), số dạng toàn chiều rộng vẫn bị che', () => {
    expect(maskVnPhonesInText('Gọi ０９０００００１２３ nhé')).not.toMatch(/0900000123|０９０００００１２３/);
    expect(maskVnPhonesInText('Chờ… gọi 0900000123')).toContain('123');
  });
});
