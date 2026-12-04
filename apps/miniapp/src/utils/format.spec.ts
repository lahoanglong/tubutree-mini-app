import { describe, it, expect } from 'vitest';
import * as format from './format';
import {
  formatRatePct,
  formatPoints,
  formatVndShort,
  formatMultiplier,
  formatNumber,
  formatDrops,
  formatDate,
  formatDateTime,
  formatVnd,
  formatSold,
} from './format';

// Seed lưu baseRate dạng phân số: Shopee 0.035, Lazada 0.042, TikTok 0.049.
describe('formatRatePct — tỉ lệ hoàn tiền (DB lưu phân số, hiển thị phần trăm)', () => {
  it('0.035 → "3,5%" (KHÔNG phải "0.035%")', () => {
    expect(formatRatePct(0.035)).toBe('3,5%');
  });

  it('nhận cả chuỗi (Decimal serialize thành string qua API)', () => {
    expect(formatRatePct('0.042')).toBe('4,2%');
  });

  it('số tròn → bỏ phần thập phân: 0.05 → "5%"', () => {
    expect(formatRatePct(0.05)).toBe('5%');
  });

  it('0 / null / undefined / rác → "0%" (không hiện NaN%)', () => {
    expect(formatRatePct(0)).toBe('0%');
    expect(formatRatePct(null)).toBe('0%');
    expect(formatRatePct(undefined)).toBe('0%');
    expect(formatRatePct('abc')).toBe('0%');
  });
});

// Trước đây mỗi màn tự format điểm một kiểu: "1.250 điểm" (Ví), "1250 Điểm Xanh" (Điểm Xanh),
// "1250" (Cá nhân) — cùng một con số trông như ba giá trị khác nhau.
describe('formatPoints — điểm Xanh hiển thị thống nhất', () => {
  it('luôn có dấu phân cách nghìn + đơn vị', () => {
    expect(formatPoints(1250)).toBe('1.250 điểm');
  });

  it('số nhỏ vẫn giữ đúng định dạng', () => {
    expect(formatPoints(5)).toBe('5 điểm');
  });

  it('null/undefined/rác → 0 điểm, không ra NaN', () => {
    expect(formatPoints(null)).toBe('0 điểm');
    expect(formatPoints(undefined)).toBe('0 điểm');
    expect(formatPoints(Number('x'))).toBe('0 điểm');
  });
});

// Xu đã gộp vào Điểm Xanh (PD-3): không còn định dạng "N xu" nào cho khách.
describe('format — không còn formatXu', () => {
  it('module chỉ xuất định dạng điểm, không xuất formatXu', () => {
    expect('formatXu' in format).toBe(false);
    expect(format.formatPoints(50_000)).toBe('50.000 điểm');
  });
});

// Mốc rút tối thiểu và hệ số Ví Tubu đến từ config BE — FE chỉ định dạng lại, không bịa số.
describe('formatVndShort — số tiền rút gọn trong câu chữ', () => {
  it('50000 → "50k"', () => {
    expect(formatVndShort(50_000)).toBe('50k');
  });

  it('1500000 → "1,5tr" (dấu phẩy thập phân kiểu Việt)', () => {
    expect(formatVndShort(1_500_000)).toBe('1,5tr');
  });

  it('2000000 → "2tr" (bỏ ",0" thừa)', () => {
    expect(formatVndShort(2_000_000)).toBe('2tr');
  });

  it('số lẻ không tròn nghìn giữ nguyên dạng đầy đủ để không nói sai con số', () => {
    expect(formatVndShort(50_500)).toBe('50.500đ');
  });

  it('0 → "0đ"; giá thiếu (null/undefined/NaN) → "—", không giả làm "0đ"', () => {
    expect(formatVndShort(0)).toBe('0đ');
    expect(formatVndShort(null)).toBe('—');
    expect(formatVndShort(undefined)).toBe('—');
    expect(formatVndShort(Number('x'))).toBe('—');
  });
});

describe('formatMultiplier — hệ số nhân', () => {
  it('1.5 → "1,5"', () => {
    expect(formatMultiplier(1.5)).toBe('1,5');
  });

  it('2 → "2" (không có ",00")', () => {
    expect(formatMultiplier(2)).toBe('2');
  });

  it('1.25 → "1,25"', () => {
    expect(formatMultiplier(1.25)).toBe('1,25');
  });

  it('thiếu config → "1" (không nhân sai lên)', () => {
    expect(formatMultiplier(undefined)).toBe('1');
  });
});

// Game/Home/Chi tiết đơn từng in số trần ("1250000", "89000") cạnh "65.000 điểm" — cùng một kiểu số mà
// mỗi màn một dáng (C-083). Mọi số hiển thị đi qua helper dùng chung.
describe('formatNumber — số có dấu phân cách nghìn kiểu Việt', () => {
  it('1250000 → "1.250.000", số nhỏ giữ nguyên', () => {
    expect(formatNumber(1_250_000)).toBe('1.250.000');
    expect(formatNumber(89_000)).toBe('89.000');
    expect(formatNumber(999)).toBe('999');
  });

  it('null/undefined/rác/vô cực → "0", không ra NaN', () => {
    expect(formatNumber(null)).toBe('0');
    expect(formatNumber(undefined)).toBe('0');
    expect(formatNumber(Number('x'))).toBe('0');
    expect(formatNumber(Infinity)).toBe('0');
  });

  it('nhận cả chuỗi số (Decimal serialize qua API)', () => {
    expect(formatNumber('65000' as unknown as number)).toBe('65.000');
  });
});

describe('formatVnd — cùng đường định dạng với formatNumber', () => {
  it('289000 → "289.000đ"', () => {
    expect(formatVnd(289_000)).toBe('289.000đ');
  });

  it('nhận cả chuỗi số (Decimal serialize qua API)', () => {
    expect(formatVnd('65000')).toBe('65.000đ');
    expect(formatVnd('65000.00')).toBe('65.000đ');
  });

  it('số âm giữ dấu', () => {
    expect(formatVnd(-5_000)).toBe('-5.000đ');
  });
});

// Giá thiếu (API không trả, chuỗi rỗng, phép tính ra NaN) không được hiện như một mức giá thật: "0đ" nghĩa là MIỄN PHÍ.
describe('formatVnd — giá thiếu hiện "—", giá 0 hợp lệ vẫn là "0đ"', () => {
  it('0 và "0" là giá hợp lệ → "0đ"', () => {
    expect(formatVnd(0)).toBe('0đ');
    expect(formatVnd('0')).toBe('0đ');
    expect(formatVnd(-0)).toBe('0đ');
  });

  it('null / undefined / chuỗi rỗng hoặc toàn khoảng trắng → "—"', () => {
    expect(formatVnd(null)).toBe('—');
    expect(formatVnd(undefined)).toBe('—');
    expect(formatVnd('')).toBe('—');
    expect(formatVnd('   ')).toBe('—');
  });

  it('NaN / vô cực / chuỗi không phải số → "—" (không in "NaNđ", không giả làm "0đ")', () => {
    expect(formatVnd(Number('x'))).toBe('—');
    expect(formatVnd(Infinity)).toBe('—');
    expect(formatVnd(-Infinity)).toBe('—');
    expect(formatVnd('abc')).toBe('—');
  });
});

describe('formatDrops — giọt nước 💧 của Vườn Xanh', () => {
  it('có dấu nghìn + biểu tượng giọt nước', () => {
    expect(formatDrops(1250)).toBe('1.250💧');
    expect(formatDrops(20)).toBe('20💧');
  });

  it('rác → "0💧"', () => {
    expect(formatDrops(undefined)).toBe('0💧');
  });
});

// toLocale*String('vi-VN') phụ thuộc phiên bản ICU của webview ("15-10" thay vì "15/10" trên Node 24),
// nên ngày giờ tự ghép để mọi máy ra cùng một chuỗi.
describe('formatDate / formatDateTime — ngày giờ theo giờ Việt Nam, không phụ thuộc ICU hay múi giờ máy', () => {
  const d = new Date('2026-10-05T00:04:09.000Z'); // 07:04:09 05/10/2026 giờ Việt Nam

  it('formatDate → dd/MM/yyyy', () => {
    expect(formatDate(d)).toBe('05/10/2026');
    expect(formatDate(d.toISOString())).toBe('05/10/2026');
  });

  it('formatDateTime → HH:mm dd/MM/yyyy (bỏ giây)', () => {
    expect(formatDateTime(d)).toBe('07:04 05/10/2026');
  });

  it('qua nửa đêm UTC vẫn ra ngày Việt Nam', () => {
    expect(formatDateTime('2026-10-28T18:30:00.000Z')).toBe('01:30 29/10/2026');
    expect(formatDate('2026-12-31T17:00:00.000Z')).toBe('01/01/2027');
  });

  it('rỗng / ngày hỏng → "—", không in "Invalid Date"', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate('không phải ngày')).toBe('—');
    expect(formatDateTime(undefined)).toBe('—');
    expect(formatDateTime('')).toBe('—');
  });
});

describe('formatSold — kiểu Shopee', () => {
  it('null/undefined/0/âm/NaN → ẩn (null)', () => {
    expect(formatSold(null)).toBeNull();
    expect(formatSold(undefined)).toBeNull();
    expect(formatSold(0)).toBeNull();
    expect(formatSold(-5)).toBeNull();
    expect(formatSold(Number.NaN)).toBeNull();
  });

  it('dưới ngưỡng 10 → ẩn (W191), từ 10 → hiện số thật', () => {
    expect(formatSold(1)).toBeNull();
    expect(formatSold(9)).toBeNull();
    expect(formatSold(10)).toBe('Đã bán 10');
    expect(formatSold(12)).toBe('Đã bán 12');
    expect(formatSold(999)).toBe('Đã bán 999');
  });

  it('≥ 1000 và < 1 triệu → rút gọn "k+", bỏ .0 thừa', () => {
    expect(formatSold(1000)).toBe('Đã bán 1k+');
    expect(formatSold(1200)).toBe('Đã bán 1,2k+');
    expect(formatSold(1234)).toBe('Đã bán 1,2k+');
  });

  it('biên 999.999 → "999,9k+" (làm tròn xuống: không in "1000k+" và không nói quá "1tr+")', () => {
    expect(formatSold(999_999)).toBe('Đã bán 999,9k+');
  });

  it('≥ 1 triệu → rút gọn "tr+"', () => {
    expect(formatSold(1_000_000)).toBe('Đã bán 1tr+');
    expect(formatSold(1_500_000)).toBe('Đã bán 1,5tr+');
    expect(formatSold(2_500_000)).toBe('Đã bán 2,5tr+');
  });
});
