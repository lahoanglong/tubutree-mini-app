import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEFAULT_LEGAL_DELIVERY,
  DEFAULT_LEGAL_SUPPORT,
  DEFAULT_LEGAL_VARS,
  FOOTER_POLICY_LINKS,
  LEGAL_COD_MAX_PER_PARCEL,
  LEGAL_COMPLAINT_WORKING_DAYS,
  LEGAL_DRAFT_NOTICE,
  LEGAL_PAGES,
  LEGAL_SLUGS,
  TUBU_TREE_MERCHANT,
  defaultLegalContent,
  isBctNoticeUrl,
  isLegalSlug,
  companyLegalLine,
  footerCompanyLine,
  legalHeadingIds,
  legalSummary,
  legalDeliveryOf,
  merchantIdentityOrDefault,
  normalizeRegistrationDate,
  type LegalDelivery,
} from './legal';

const VARS = { returnWindowDays: 7, freeshipThreshold: 199000 };
const SUPPORT = { hotline: '0984 606 774', email: 'tubutree@gmail.com' };

describe('DEFAULT_LEGAL_VARS (Q12)', () => {
  it('ngưỡng freeship dự phòng 199.000đ', () => {
    expect(DEFAULT_LEGAL_VARS.freeshipThreshold).toBe(199000);
  });
});

describe('legal — khung trang điều khoản/chính sách (D5-01)', () => {
  it('đúng tám trang, theo thứ tự hiển thị ở chân trang', () => {
    expect([...LEGAL_SLUGS]).toEqual(['dieu-khoan', 'bao-mat', 'doi-tra', 'van-chuyen', 'thanh-toan', 'gia', 'khieu-nai', 'dieu-kien-cung-cap']);
    for (const slug of LEGAL_SLUGS) expect(LEGAL_PAGES[slug].title.length).toBeGreaterThan(5);
    expect(LEGAL_PAGES['thanh-toan'].title).toBe('Chính sách và hình thức thanh toán');
    expect(LEGAL_PAGES['thanh-toan'].footerLabel).toBe('Thanh toán');
  });

  it('isLegalSlug chỉ nhận tám mã, kể cả khi đường dẫn là tên thuộc tính của Object', () => {
    for (const ok of LEGAL_SLUGS) expect(isLegalSlug(ok)).toBe(true);
    for (const bad of ['', 'constructor', '__proto__', 'toString', 'hasOwnProperty', 'Dieu-Khoan', 'dieu-khoan/', 'thanh-toan/', 'admin']) {
      expect(isLegalSlug(bad)).toBe(false);
    }
  });

  it('thông báo bản nháp ghi rõ chờ Tubu Tree duyệt', () => {
    expect(LEGAL_DRAFT_NOTICE).toContain('BẢN NHÁP');
    expect(LEGAL_DRAFT_NOTICE).toContain('chờ Tubu Tree duyệt');
  });

  it('chính sách bảo mật mặc định ghi rõ website dùng Meta Pixel và không gửi thông tin định danh', () => {
    const text = defaultLegalContent('bao-mat', VARS, SUPPORT);
    expect(text).toContain('Meta Pixel');
    expect(text).toMatch(/không gửi họ tên, số điện thoại, email hay địa chỉ/);
  });

  it('chính sách bảo mật mặc định nêu Meta có thể gắn với tài khoản Facebook/Instagram và chỉ cách tắt (quyết định 12/12: không banner thì chính sách phải nêu)', () => {
    const text = defaultLegalContent('bao-mat', VARS, SUPPORT);
    expect(text).toContain('Meta có thể kết hợp thông tin này với tài khoản Facebook/Instagram');
    expect(text).toContain('Hoạt động bên ngoài Meta');
    // Mục Pixel nằm trong mục Cookie, trước mục Thay đổi chính sách, và chỉ nói về sự kiện có thật.
    expect(text.indexOf('Meta Pixel')).toBeGreaterThan(text.indexOf('## 8. Cookie'));
    expect(text.indexOf('Hoạt động bên ngoài Meta')).toBeLessThan(text.indexOf('## 9. Thay đổi chính sách'));
    expect(text).toContain('xem sản phẩm, thêm vào giỏ, bắt đầu thanh toán, đặt hàng');
  });

  describe.each(LEGAL_SLUGS)('bản nháp mặc định %s', (slug) => {
    const text = defaultLegalContent(slug, VARS, SUPPORT);

    it('có nội dung đủ dài, có mục đánh số và nêu cách liên hệ lấy từ cấu hình hỗ trợ', () => {
      expect(text.length).toBeGreaterThan(600);
      expect(text).toMatch(/^## 1\./m);
      expect(text).toContain('0984 606 774');
      expect(text).toContain('tubutree@gmail.com');
    });

    it('để trống chỗ pháp nhân bằng [Tên công ty], không bịa mã số thuế hay địa chỉ', () => {
      expect(text).toContain('[Tên công ty]');
      expect(text).toMatch(/Mã số thuế: \[[^\]]+\]/);
      expect(text).toMatch(/Địa chỉ: \[[^\]]+\]/);
      expect(text).not.toMatch(/\b\d{10}(-\d{3})?\b/);
    });

    it('không để lọt chỗ trống mẫu kiểu {biến} hay undefined', () => {
      expect(text).not.toMatch(/\{[a-zA-Z]+\}|undefined|NaN|null/);
    });
  });

  it('đổi trả: số ngày và ngưỡng freeship lấy từ biến truyền vào, không cứng trong chữ', () => {
    const doiTra = defaultLegalContent('doi-tra', { returnWindowDays: 10, freeshipThreshold: 300000 }, SUPPORT);
    expect(doiTra).toContain('10 ngày');
    // Thời gian hoàn tiền (7 ngày làm việc) là mốc cố định riêng, không phải số ngày đổi trả.
    expect(doiTra).toContain('Thời gian hoàn tiền: 7 ngày làm việc kể từ khi');
    expect(doiTra.replace('7 ngày làm việc', '')).not.toContain('7 ngày');
    const vanChuyen = defaultLegalContent('van-chuyen', { returnWindowDays: 10, freeshipThreshold: 300000 }, SUPPORT);
    expect(vanChuyen).toContain('300.000đ');
    expect(vanChuyen).not.toContain('199.000đ');
  });

  it('ngưỡng freeship 0: ghi "miễn phí vận chuyển cho mọi đơn", không in "Đơn từ 0đ" hay mốc mặc định 199.000đ', () => {
    const text = defaultLegalContent('van-chuyen', { returnWindowDays: 7, freeshipThreshold: 0 }, SUPPORT);
    expect(text).toContain('Mọi phần hàng do Tubu Tree giao đều được miễn phí vận chuyển');
    expect(text).not.toContain('Đơn từ');
    expect(text).not.toContain('từ 0đ');
    expect(text).not.toContain('0đ');
    expect(text).not.toContain('199.000đ');
    expect(text).not.toContain('ngưỡng miễn phí khác');
  });

  it('hạn đổi trả 0 ngày: nói thẳng chưa nhận đổi trả sau khi giao, không in "trong vòng 0 ngày"', () => {
    const text = defaultLegalContent('doi-tra', { returnWindowDays: 0, freeshipThreshold: 199000 }, SUPPORT);
    expect(text).not.toContain('0 ngày');
    expect(text).toContain('chưa nhận yêu cầu đổi trả sau khi giao');
  });

  it('đổi trả và vận chuyển dẫn chéo nhau, điều khoản dẫn tới bảo mật/đổi trả/vận chuyển bằng đường dẫn nội bộ', () => {
    const dk = defaultLegalContent('dieu-khoan', VARS, SUPPORT);
    for (const other of ['bao-mat', 'doi-tra', 'van-chuyen', 'thanh-toan']) expect(dk).toContain(`](/chinh-sach/${other})`);
    expect(defaultLegalContent('doi-tra', VARS, SUPPORT)).toContain('](/chinh-sach/van-chuyen)');
  });

  it('bảo mật: chỉ hứa tự sửa họ tên trong Tài khoản (số điện thoại chỉ đọc), đổi số thì gửi yêu cầu qua liên hệ', () => {
    const text = defaultLegalContent('bao-mat', VARS, SUPPORT);
    expect(text).toContain('tự sửa họ tên trong mục Tài khoản');
    expect(text).not.toMatch(/tự sửa tên và số điện thoại/);
    expect(text).toMatch(/đổi số điện thoại[^.]*thông tin liên hệ/);
  });

  it('chỉ nêu các cách thanh toán mà trang thanh toán thật có (COD, chuyển khoản, Ví Tubu)', () => {
    const dk = defaultLegalContent('dieu-khoan', VARS, SUPPORT);
    expect(dk).toContain('thanh toán khi nhận hàng (COD)');
    expect(dk).toContain('chuyển khoản ngân hàng');
    expect(dk).toContain('Ví Tubu');
    expect(dk).not.toMatch(/Visa|MasterCard|MoMo|ZaloPay|VNPay/i);
  });
});

describe('legal — đơn vị vận hành điền từ cấu hình', () => {
  const FILLED = { ...VARS, legalName: 'Công ty TNHH Tubu', taxCode: '0312345678', address: '1 Đường A, Quận B' };

  it.each(LEGAL_SLUGS)('%s: điền tên, MST, địa chỉ khi có, không còn chỗ giữ [ ] của pháp nhân', (slug) => {
    const text = defaultLegalContent(slug, FILLED, SUPPORT);
    expect(text).toContain('- Đơn vị vận hành: Công ty TNHH Tubu');
    expect(text).toContain('- Mã số thuế: 0312345678');
    expect(text).toContain('- Địa chỉ: 1 Đường A, Quận B');
    expect(text).not.toMatch(/\[(Tên công ty|Mã số thuế|Địa chỉ trụ sở)\]/);
  });

  it('điều khoản và bảo mật gọi đúng tên công ty trong câu mở đầu', () => {
    expect(defaultLegalContent('dieu-khoan', FILLED, SUPPORT)).toContain('do Công ty TNHH Tubu ("Tubu Tree"');
    expect(defaultLegalContent('bao-mat', FILLED, SUPPORT)).toContain('cách Công ty TNHH Tubu ("Tubu Tree"');
  });

  it('điền từng phần: phần thiếu vẫn giữ chỗ [ ]', () => {
    const text = defaultLegalContent('dieu-khoan', { ...VARS, taxCode: '0312345678' }, SUPPORT);
    expect(text).toContain('- Mã số thuế: 0312345678');
    expect(text).toContain('- Đơn vị vận hành: [Tên công ty]');
    expect(text).toContain('- Địa chỉ: [Địa chỉ trụ sở]');
  });
});

describe('legal — phí vận chuyển đúng luật tính phí thật', () => {
  const vc = (v: object) => defaultLegalContent('van-chuyen', { ...VARS, ...v }, SUPPORT);

  it('miễn phí từ ngưỡng, dưới ngưỡng là phí cố định lấy từ cấu hình, không nói theo địa chỉ hay khối lượng đơn', () => {
    const text = vc({ freeshipThreshold: 300000, shippingFlatFee: 25000 });
    expect(text).toContain('Phần hàng do Tubu Tree giao từ 300.000đ được miễn phí vận chuyển');
    expect(text).toContain('của riêng phần đó');
    expect(text).toContain('kho nhà cung cấp đóng gói và bàn giao cho đơn vị vận chuyển thay Tubu Tree. Phí của kiện này theo mức của từng kho');
    expect(text).toContain('phí vận chuyển cố định 25.000đ');
    expect(text).not.toContain('được tính theo địa chỉ nhận hàng và khối lượng');
  });

  it('thiếu biến phí thì dùng 19.000đ; phí 0 thì nói không mất phí; freeship mọi đơn thì không nói phí cố định', () => {
    expect(vc({})).toContain('phí vận chuyển cố định 19.000đ');
    expect(vc({ shippingFlatFee: 0 })).toContain('cũng không mất phí vận chuyển');
    expect(vc({ freeshipThreshold: 0 })).not.toContain('phí vận chuyển cố định');
  });
});

describe('legal — chính sách đổi trả: tiền hoàn đi đâu', () => {
  const text = defaultLegalContent('doi-tra', VARS, SUPPORT);
  it('nói đúng như Mini App và luồng hoàn tiền của API: Ví Tubu hoặc tài khoản ngân hàng khách chọn sau khi duyệt', () => {
    expect(text).toContain('hoàn tiền vào Ví Tubu hoặc tài khoản ngân hàng bạn chọn sau khi duyệt');
    expect(text).not.toContain('theo cách bạn đã thanh toán');
  });
});

describe('legal — Chính sách và hình thức thanh toán (thanh-toan)', () => {
  const text = defaultLegalContent('thanh-toan', VARS, SUPPORT);

  it('nêu đủ các hình thức đang có: COD, chuyển khoản VietQR, Ví Tubu, Điểm Xanh', () => {
    for (const phrase of ['Thanh toán khi nhận hàng (COD)', 'Chuyển khoản ngân hàng (quét mã VietQR)', 'Ví Tubu', 'Điểm Xanh']) {
      expect(text).toContain(phrase);
    }
  });

  it('không hứa ZaloPay/VNPAY: web chỉ có COD và chuyển khoản, cổng trực tuyến chưa mở', () => {
    expect(text).not.toMatch(/ZaloPay|VNPay|thanh toán trực tuyến/i);
    expect(defaultLegalContent('doi-tra', VARS, SUPPORT)).not.toMatch(/ZaloPay|VNPay/i);
  });

  it('không thu tiền trước khi giao, trừ khi khách chủ động chọn trả trước và có đối soát minh bạch', () => {
    expect(text).toContain('Với đơn COD, Tubu Tree không thu tiền trước khi giao hàng');
    expect(text).toContain('Chỉ khi bạn chủ động chọn chuyển khoản');
    expect(text).toContain('đối soát và ghi nhận minh bạch');
  });

  it('hoàn tiền: trường hợp, về Ví Tubu hoặc tài khoản ngân hàng khách chọn, thời hạn khớp với chính sách đổi trả', () => {
    expect(text).toContain('Ví Tubu hoặc tài khoản ngân hàng bạn chọn');
    expect(text).toContain('7 ngày làm việc');
    expect(text).toContain('](/chinh-sach/doi-tra)');
    expect(defaultLegalContent('doi-tra', VARS, SUPPORT)).toContain('Thời gian hoàn tiền: 7 ngày làm việc');
  });

  it('bảo mật giao dịch: không lưu số thẻ, xác thực tại cổng, không nhận OTP', () => {
    expect(text).toContain('không lưu số thẻ ngân hàng');
    expect(text).toContain('xác thực tại chính cổng thanh toán');
    expect(text).toContain('không nhận mật khẩu hay mã OTP');
  });

  it('đầu mối khiếu nại lấy từ cấu hình hỗ trợ, không bịa số điện thoại hay email mới', () => {
    const custom = defaultLegalContent('thanh-toan', VARS, { hotline: '0900 111 222', email: 'ho-tro@example.vn' });
    expect(custom).toContain('hotline 0900 111 222 hoặc email ho-tro@example.vn');
    expect(custom).not.toContain('0984 606 774');
    expect(text).toContain(`hotline ${DEFAULT_LEGAL_SUPPORT.hotline} hoặc email ${DEFAULT_LEGAL_SUPPORT.email}`);
  });

  it('không nhắc cổng thanh toán ngoài danh sách (Visa, MasterCard, MoMo, VNPay)', () => {
    expect(text).not.toMatch(/Visa|MasterCard|MoMo|VNPay/i);
  });
});

describe('legal — tiểu mục "Chính sách kiểm hàng khi nhận hàng"', () => {
  const HEADING = 'Chính sách kiểm hàng khi nhận hàng';

  it.each(['doi-tra', 'van-chuyen'] as const)('%s: có tiểu mục riêng, nêu đồng kiểm, quay video, thời hạn báo và hoàn tiền', (slug) => {
    const text = defaultLegalContent(slug, VARS, SUPPORT);
    expect(text).toMatch(new RegExp(`^#{2,3} (\\d+\\. )?${HEADING}$`, 'm'));
    const section = text.slice(text.indexOf(HEADING));
    expect(section).toContain('Đồng kiểm');
    expect(section).toContain('cùng nhân viên giao hàng (bưu tá) kiểm tra ngoại quan kiện hàng và số lượng');
    expect(section).toContain('quay video');
    expect(section).toContain('Thời hạn báo');
    expect(section).toContain('Hoàn tiền');
  });

  it('thời hạn báo lấy từ số ngày đổi trả đang chạy, ở cả hai trang', () => {
    for (const slug of ['doi-tra', 'van-chuyen'] as const) {
      expect(defaultLegalContent(slug, { ...VARS, returnWindowDays: 10 }, SUPPORT)).toContain('trong vòng 10 ngày kể từ khi đơn được giao thành công, kèm ảnh hoặc video');
    }
  });

  it('hạn đổi trả 0 ngày: bảo khách báo ngay lúc nhận, không in "0 ngày"', () => {
    for (const slug of ['doi-tra', 'van-chuyen'] as const) {
      const text = defaultLegalContent(slug, { ...VARS, returnWindowDays: 0 }, SUPPORT);
      expect(text).toContain('báo ngay tại thời điểm nhận hàng');
      expect(text).not.toContain('0 ngày');
    }
  });
});

describe('legal — bản cập nhật PROD trong migration W168', () => {
  const sql = readFileSync(resolve(__dirname, '../../../apps/api/prisma/migrations/20261115172000_w168_legal_thanh_toan/migration.sql'), 'utf8');

  it('thêm khoá legal.thanh-toan bằng INSERT ... ON CONFLICT DO NOTHING (không đè bản admin đã sửa)', () => {
    expect(sql).toMatch(/INSERT INTO "system_configs"[\s\S]*'legal\.thanh-toan'[\s\S]*ON CONFLICT \("key"\) DO NOTHING/);
  });

  it('nội dung thanh-toan trong migration đủ các ý bắt buộc và đúng thông tin thương nhân', () => {
    for (const phrase of [
      'Thanh toán khi nhận hàng (COD)',
      'VietQR',
      'Ví Tubu',
      'ZaloPay',
      'Điểm Xanh',
      'không thu tiền trước khi giao hàng',
      'Hoàn tiền',
      'không lưu số thẻ ngân hàng',
      TUBU_TREE_MERCHANT.legalName,
      TUBU_TREE_MERCHANT.taxCode,
      TUBU_TREE_MERCHANT.address,
      DEFAULT_LEGAL_SUPPORT.hotline,
      DEFAULT_LEGAL_SUPPORT.email,
    ]) {
      expect(sql).toContain(phrase);
    }
  });

  it('chỉ nối tiểu mục kiểm hàng vào bản PROD đang có nội dung mà CHƯA có chữ "kiểm hàng"', () => {
    for (const key of ['legal.van-chuyen', 'legal.doi-tra']) expect(sql).toContain(`'${key}'`);
    expect(sql).toContain(`jsonb_typeof(c."value") = 'string'`);
    expect(sql).toContain(`btrim(c."value" #>> '{}') <> ''`);
    expect(sql).toMatch(/NOT ILIKE '%kiểm hàng%'/);
    expect(sql).toContain('## Chính sách kiểm hàng khi nhận hàng');
    for (const phrase of ['Đồng kiểm', 'quay video', 'Thời hạn báo', 'Hoàn tiền']) expect(sql).toContain(phrase);
  });
});

describe('merchantIdentityOrDefault — thông tin thương nhân ở chân trang', () => {
  it('chưa nhập gì (rỗng, khoảng trắng, null, undefined) thì dùng thông tin đã đăng ký của Tubu Tree', () => {
    const expected = { legalName: 'CÔNG TY TNHH TUBU TREE', taxCode: '0319585995', address: 'Số 33, đường 1B, phường Long Bình, Thành phố Hồ Chí Minh' };
    expect(merchantIdentityOrDefault(undefined)).toEqual(expected);
    expect(merchantIdentityOrDefault(null)).toEqual(expected);
    expect(merchantIdentityOrDefault({ legalName: null, taxCode: '  ', address: '' })).toEqual(expected);
  });

  it('admin đã nhập bất kỳ trường nào thì giữ đúng những gì họ nhập, không trộn với mặc định', () => {
    expect(merchantIdentityOrDefault({ legalName: 'Công ty X', taxCode: null, address: null })).toEqual({ legalName: 'Công ty X', taxCode: undefined, address: undefined });
    expect(merchantIdentityOrDefault({ taxCode: '0312345678' }).legalName).toBeUndefined();
  });
});

describe('isBctNoticeUrl — chỉ link thật của Bộ Công Thương mới được hiện huy hiệu', () => {
  it.each([
    'https://online.gov.vn/Home/WebDetails/12345',
    'https://online.gov.vn',
    'https://ONLINE.gov.vn/x',
    'https://www.online.gov.vn/Home/WebDetails/1',
    'https://tmdt.gov.vn/xac-nhan',
  ])('nhận %s', (url) => {
    expect(isBctNoticeUrl(url)).toBe(true);
  });

  it.each([
    ['rỗng', ''],
    ['chỉ khoảng trắng', '   '],
    ['http không mã hoá', 'http://online.gov.vn/x'],
    ['tên miền lạ', 'https://example.com/online.gov.vn'],
    ['giả tên miền bằng hậu tố', 'https://online.gov.vn.evil.com/x'],
    ['giả tên miền bằng gạch nối', 'https://evilgov.vn/x'],
    ['có tên đăng nhập (@ lừa host)', 'https://online.gov.vn@evil.com/x'],
    ['có mật khẩu', 'https://u:p@online.gov.vn/x'],
    ['cổng lạ', 'https://online.gov.vn:8443/x'],
    ['javascript', 'javascript:alert(1)'],
    ['không phải URL', 'online.gov.vn'],
    ['dài quá 500 ký tự', `https://online.gov.vn/${'a'.repeat(500)}`],
    ['thừa khoảng trắng', ' https://online.gov.vn/x'],
  ])('từ chối: %s', (_name, url) => {
    expect(isBctNoticeUrl(url)).toBe(false);
  });

  it.each([null, undefined, 5, {}, ['https://online.gov.vn']])('từ chối giá trị không phải chuỗi: %j', (v) => {
    expect(isBctNoticeUrl(v)).toBe(false);
  });
});

describe('companyLegalLine — người đại diện và ĐKDN ở chân trang', () => {
  const HOUSEHOLD = { legalName: 'Hộ kinh doanh Tubu', taxCode: '8123456789' };

  it('chưa nhập gì: số ĐKDN là MST của thương nhân mặc định (công ty: mã số doanh nghiệp đồng thời là MST), không bịa ngày, nơi cấp hay người đại diện', () => {
    const line = `Giấy chứng nhận đăng ký doanh nghiệp số ${TUBU_TREE_MERCHANT.taxCode}`;
    expect(companyLegalLine(undefined)).toBe(line);
    expect(companyLegalLine({})).toBe(line);
    expect(companyLegalLine({ representative: ' ', registrationNumber: null, registrationDate: '', registrationPlace: '  ' })).toBe(line);
  });

  it('admin đã nhập tên công ty và MST (như PROD) mà chưa nhập số ĐKDN: số ĐKDN lấy đúng MST đó', () => {
    expect(companyLegalLine({ legalName: 'CÔNG TY TNHH TUBU TREE', taxCode: '0319585995', address: 'Số 33' })).toBe(
      'Giấy chứng nhận đăng ký doanh nghiệp số 0319585995',
    );
    expect(companyLegalLine({ legalName: 'Công ty Cổ phần A', taxCode: '0312345678' })).toBe('Giấy chứng nhận đăng ký doanh nghiệp số 0312345678');
    expect(companyLegalLine({ legalName: 'Công ty Cổ phần A', taxCode: '0312345678', registrationNumber: '0399999999' })).toBe(
      'Giấy chứng nhận đăng ký doanh nghiệp số 0399999999',
    );
  });

  it('doanh nghiệp tư nhân cũng có mã số doanh nghiệp là MST', () => {
    expect(companyLegalLine({ legalName: 'Doanh nghiệp tư nhân Xanh', taxCode: '0312345678' })).toBe('Giấy chứng nhận đăng ký doanh nghiệp số 0312345678');
  });

  it('không phải doanh nghiệp (hộ kinh doanh), thiếu MST hoặc MST không phải 10 số (chi nhánh 13 số): không suy số ĐKDN từ MST', () => {
    expect(companyLegalLine(HOUSEHOLD)).toBeNull();
    expect(companyLegalLine({ legalName: 'Công ty Cổ phần A', address: 'Số 1' })).toBeNull();
    expect(companyLegalLine({ legalName: 'Công ty Cổ phần A', taxCode: '0312345678-001' })).toBeNull();
    expect(companyLegalLine({ legalName: 'Công tyX', taxCode: '0312345678' })).toBeNull();
  });

  it('đủ bốn trường: một dòng, số + nơi cấp + ngày cấp', () => {
    expect(
      companyLegalLine({ representative: 'Nguyễn Văn A', registrationNumber: '0319585995', registrationDate: '12/03/2020', registrationPlace: 'Sở Tài chính Thành phố Hồ Chí Minh' }),
    ).toBe('Người đại diện theo pháp luật: Nguyễn Văn A · Giấy chứng nhận đăng ký doanh nghiệp số 0319585995 do Sở Tài chính Thành phố Hồ Chí Minh cấp ngày 12/03/2020');
  });

  it('chỉ nêu phần đã nhập: không bịa nơi cấp hay ngày còn thiếu', () => {
    expect(companyLegalLine({ ...HOUSEHOLD, representative: 'Nguyễn Văn A' })).toBe('Người đại diện theo pháp luật: Nguyễn Văn A');
    expect(companyLegalLine({ ...HOUSEHOLD, registrationNumber: '0319585995' })).toBe('Giấy chứng nhận đăng ký doanh nghiệp số 0319585995');
    expect(companyLegalLine({ ...HOUSEHOLD, registrationNumber: '0319585995', registrationDate: '12/03/2020' })).toBe(
      'Giấy chứng nhận đăng ký doanh nghiệp số 0319585995, cấp ngày 12/03/2020',
    );
    expect(companyLegalLine({ ...HOUSEHOLD, registrationNumber: '0319585995', registrationPlace: 'Sở Tài chính' })).toBe(
      'Giấy chứng nhận đăng ký doanh nghiệp số 0319585995 do Sở Tài chính cấp',
    );
    expect(companyLegalLine({ ...HOUSEHOLD, registrationDate: '12/03/2020' })).toBe('Giấy chứng nhận đăng ký doanh nghiệp cấp ngày 12/03/2020');
  });
});

describe('legal — thời gian giao theo lịch kho đang chạy (w11-02)', () => {
  const vc = (delivery?: LegalDelivery) => defaultLegalContent('van-chuyen', { ...VARS, ...(delivery ? { delivery } : {}) }, SUPPORT);

  it('mặc định là lịch PO duyệt: TP.HCM 1–2, tỉnh khác 2–4 ngày làm việc, cắt đơn 15:00, Thứ 2 đến Thứ 7; không còn chỗ giữ [số ngày]', () => {
    const text = vc();
    expect(text).toContain('- Nội thành Thành phố Hồ Chí Minh: 1–2 ngày làm việc.');
    expect(text).toContain('- Tỉnh thành khác: 2–4 ngày làm việc.');
    expect(text).toContain('Kho Tubu Tree xuất hàng từ Thứ 2 đến Thứ 7, trừ ngày lễ. Đơn đặt trước 15:00');
    expect(text).toContain('Ngày nhận dự kiến hiển thị trong ứng dụng chỉ để tham khảo; thời gian giao áp dụng là thời gian ở hai dòng trên.');
    expect(text).not.toContain('tính theo đúng lịch');
    expect(text).not.toContain('[số ngày]');
    expect(vc(DEFAULT_LEGAL_DELIVERY)).toBe(text);
  });

  it('đổi lịch kho thì chính sách đổi theo: một ngày không in khoảng, ngày làm không liền nhau thì liệt kê, có Chủ nhật', () => {
    const text = vc({ cutoff: '14:00', workDays: [1, 3, 5], hcmDays: [1, 1], provinceDays: [3, 5] });
    expect(text).toContain('Thành phố Hồ Chí Minh: 1 ngày làm việc.');
    expect(text).toContain('Tỉnh thành khác: 3–5 ngày làm việc.');
    expect(text).toContain('xuất hàng từ Thứ 2, Thứ 4, Thứ 6, trừ ngày lễ. Đơn đặt trước 14:00');
    expect(vc({ ...DEFAULT_LEGAL_DELIVERY, workDays: [0, 1, 2, 3, 4, 5, 6] })).toContain('xuất hàng từ Thứ 2 đến Chủ nhật');
  });

  it('khoảng có 0 ngày: không in "0–2 ngày" hay "0 ngày"', () => {
    const text = vc({ ...DEFAULT_LEGAL_DELIVERY, hcmDays: [0, 0], provinceDays: [0, 2] });
    expect(text).toContain('- Nội thành Thành phố Hồ Chí Minh: giao trong ngày.');
    expect(text).toContain('- Tỉnh thành khác: trong vòng 2 ngày làm việc.');
    expect(text).not.toMatch(/\b0(–\d+)? ngày/);
  });

  it('legalDeliveryOf: nhận lịch hợp lệ, trường hỏng về lịch chuẩn', () => {
    expect(legalDeliveryOf({ cutoff: '09:30', workDays: [5, 1, 1], hcmDays: [0, 2], provinceDays: [4, 4] })).toEqual({
      cutoff: '09:30',
      workDays: [1, 5],
      hcmDays: [0, 2],
      provinceDays: [4, 4],
    });
    for (const bad of [null, undefined, 'x', [], { cutoff: '24:00', workDays: [7], hcmDays: [2, 1], provinceDays: [1.5, 2] }]) {
      expect(legalDeliveryOf(bad)).toEqual(DEFAULT_LEGAL_DELIVERY);
    }
  });
});

describe('legal — căn cứ bảo vệ thông tin cá nhân trong TMĐT (w11-02)', () => {
  it('bản nháp chính sách bảo mật nêu Luật TMĐT 122/2025/QH15 và Nghị định 248/2026/NĐ-CP, không dẫn NĐ 52/2013, 85/2021 đã hết hiệu lực', () => {
    const text = defaultLegalContent('bao-mat', VARS, SUPPORT);
    expect(text).toContain('Luật Thương mại điện tử 2025 (số 122/2025/QH15)');
    expect(text).toContain('Nghị định 248/2026/NĐ-CP');
    expect(text).not.toContain('52/2013');
    expect(text).not.toContain('85/2021');
  });
});

describe('legal — bản PROD đã lưu khớp luật đang chạy (migration w11-02)', () => {
  const sql = readFileSync(resolve(__dirname, '../../../apps/api/prisma/migrations/20261120233000_w11_02_legal_live_rules/migration.sql'), 'utf8');
  const pairs = (key: string) => {
    const part = sql.split('UNION ALL').find((p) => p.includes(`c."key" = '${key}'`)) ?? '';
    return [...part.matchAll(/\$o(\d)\$([\s\S]*?)\$o\1\$,\s*\$n\1\$([\s\S]*?)\$n\1\$/g)].map((m) => [m[2], m[3]] as const);
  };

  it('chỉ thay đúng câu cũ, giữ nguyên bản admin đã sửa, ghi lịch sử một lần', () => {
    expect(sql).toContain(`normalize(c."value" #>> '{}', NFC)`);
    expect(sql).toContain('WHERE body <> nfc_body');
    expect(sql).toMatch(/INSERT INTO "system_config_history"[\s\S]*'sch_w1102_' \|\| md5\(t."key"\)[\s\S]*ON CONFLICT \("id"\) DO NOTHING/);
    expect(sql).not.toMatch(/DELETE|DROP|ALTER/);
  });

  it('dòng hiệu lực đầu văn bản thêm "Cập nhật ngày" (giờ Việt Nam), chỉ trên bản thật sự đổi', () => {
    expect(sql).toContain(`'^(Hiệu lực từ ngày [0-9/]+\\.)( Cập nhật ngày [0-9/]+\\.)?'`);
    expect(sql).toContain(`to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY')`);
    expect(sql).toMatch(/WHERE body <> nfc_body/);
  });

  it('bảo mật: bỏ đường gửi về kho đang tắt, nêu hai đường đang mở và căn cứ Nghị định 52/2013, 85/2021', () => {
    const bm = pairs('legal.bao-mat');
    expect(bm).toHaveLength(3);
    const after = bm.map(([, n]) => n).join('\n');
    expect(bm.map(([o]) => o).join('\n')).toContain('gửi về kho');
    expect(after).not.toContain('gửi về kho');
    expect(after).toContain('mang tới điểm nhận, shipper lấy tận nhà hoặc thu kèm đơn hàng');
    expect(after).toContain('Nghị định 52/2013/NĐ-CP, Nghị định 85/2021/NĐ-CP');
  });

  it('vận chuyển: tỉnh khác 2–4 ngày làm việc và câu lịch kho trùng bản nháp mặc định', () => {
    const vcPairs = pairs('legal.van-chuyen');
    expect(vcPairs).toHaveLength(2);
    const draft = defaultLegalContent('van-chuyen', VARS, SUPPORT);
    expect(vcPairs[0]![1]).toBe('- Các tỉnh thành khác: 2–4 ngày làm việc.');
    expect(draft).toContain(vcPairs[1]![1]);
    for (const [o] of vcPairs) expect(draft).not.toContain(o);
  });
});

describe('normalizeRegistrationDate — ngày cấp ĐKDN', () => {
  const now = new Date('2026-11-16T12:00:00Z');
  it('nhận dd/mm/yyyy, d/m/yyyy, yyyy-mm-dd và trả dd/mm/yyyy', () => {
    expect(normalizeRegistrationDate('12/03/2020', now)).toBe('12/03/2020');
    expect(normalizeRegistrationDate('2/3/2020', now)).toBe('02/03/2020');
    expect(normalizeRegistrationDate(' 2020-03-12 ', now)).toBe('12/03/2020');
  });
  it('ngày không có thật, tương lai, trước 1990 hoặc sai kiểu là null', () => {
    for (const bad of ['31/02/2020', '2020-02-30', '00/01/2020', '12/13/2020', '18/11/2026', '01/01/1989', 'mai', '', null, 20200312]) {
      expect(normalizeRegistrationDate(bad, now)).toBeNull();
    }
    expect(normalizeRegistrationDate('16/11/2026', now)).toBe('16/11/2026');
    // Chừa một ngày cho lệch múi giờ (máy chủ UTC, admin ở UTC+7): "ngày mai" theo giờ UTC vẫn là hôm nay ở Việt Nam.
    expect(normalizeRegistrationDate('17/11/2026', now)).toBe('17/11/2026');
  });
});

describe('footerCompanyLine — khối pháp lý gọn ở chân trang (tubu-w62-01)', () => {
  const TUBU = 'CÔNG TY TNHH TUBU TREE · MST 0319585995 · Cấp ngày 09/06/2026 tại TP.HCM · Số 33, đường 1B, phường Long Bình, Thành phố Hồ Chí Minh';
  it('chưa nhập gì: thương nhân đã đăng ký kèm ngày, nơi cấp trên giấy chứng nhận của Tubu Tree', () => {
    expect(footerCompanyLine(undefined)).toBe(TUBU);
    expect(footerCompanyLine({ representative: ' ', registrationDate: '', registrationPlace: '  ' })).toBe(TUBU);
  });
  it('admin đã nhập thì theo admin: số ĐKDN khác MST, nơi cấp, ngày cấp, người đại diện', () => {
    expect(
      footerCompanyLine({ legalName: 'Công ty TNHH A', taxCode: '0312345678', address: '1 Đường A', registrationNumber: '41A000001', registrationDate: '12/03/2020', registrationPlace: 'Sở Tài chính TP.HCM', representative: 'Nguyễn Văn A' }),
    ).toBe('Công ty TNHH A · MST 0312345678 · ĐKDN số 41A000001 · Cấp ngày 12/03/2020 tại Sở Tài chính TP.HCM · Người đại diện: Nguyễn Văn A · 1 Đường A');
    expect(footerCompanyLine({ legalName: 'CÔNG TY TNHH TUBU TREE', taxCode: '0319585995', registrationNumber: '0319585995', registrationPlace: 'Sở Tài chính TP.HCM' })).toBe(
      'CÔNG TY TNHH TUBU TREE · MST 0319585995 · Cấp ngày 09/06/2026 tại Sở Tài chính TP.HCM',
    );
  });
  it('đơn vị khác Tubu Tree chưa nhập ngày, nơi cấp: không bịa; thiếu phần nào thì bỏ phần đó, không dấu nối thừa', () => {
    expect(footerCompanyLine({ legalName: 'Hộ kinh doanh B', taxCode: '0312345678' })).toBe('Hộ kinh doanh B · MST 0312345678');
    expect(footerCompanyLine({ taxCode: '0312345678' })).toBe('MST 0312345678');
    expect(footerCompanyLine({ taxCode: '0312345678', registrationDate: '12/03/2020' })).toBe('MST 0312345678 · Cấp ngày 12/03/2020');
  });
});

describe('legal — ba trang bổ sung cho hồ sơ Bộ Công Thương (gia, khieu-nai, dieu-kien-cung-cap)', () => {
  const FULL = { ...VARS, shippingFlatFee: 19000, ...TUBU_TREE_MERCHANT };
  const NEW_SLUGS = ['gia', 'khieu-nai', 'dieu-kien-cung-cap'] as const;

  it('mỗi bản nháp dựng được, mở đầu bằng khối đơn vị vận hành và không còn chỗ giữ [ ]', () => {
    for (const slug of NEW_SLUGS) {
      const text = defaultLegalContent(slug, FULL, SUPPORT);
      expect(text.length, slug).toBeGreaterThan(800);
      expect(text, slug).toContain('- Đơn vị vận hành: CÔNG TY TNHH TUBU TREE');
      expect(text, slug).toContain('- Mã số thuế: 0319585995');
      expect(text, slug).toContain('- Hotline: 0984 606 774');
      expect(text, slug).toContain('- Email: tubutree@gmail.com');
      expect(text, slug).not.toMatch(/\[[^\]\n]*\](?!\()/);
      expect(text, slug).not.toMatch(/52\/2013|85\/2021|13\/2023/);
    }
  });

  it('chính sách giá: số lấy từ vars, nêu thuế, giá chốt, giá sai và hoá đơn', () => {
    const text = defaultLegalContent('gia', { ...FULL, freeshipThreshold: 250000, shippingFlatFee: 25000 }, SUPPORT);
    expect(text).toContain('250.000đ');
    expect(text).toContain('25.000đ');
    expect(text).not.toContain('199.000đ');
    expect(text).not.toContain('19.000đ');
    expect(text).toContain('Giá niêm yết đã bao gồm thuế giá trị gia tăng (nếu có)');
    expect(text).toContain('Hoá đơn điện tử được xuất theo yêu cầu');
    expect(text).toContain('hoàn lại đủ số tiền');
    expect(text).toContain('Giờ vàng');
    expect(defaultLegalContent('gia', { ...FULL, freeshipThreshold: 0 }, SUPPORT)).toContain('được miễn phí vận chuyển');
  });

  it('khiếu nại: kênh, bốn bước, thời hạn lấy từ một hằng số, đầu mối là Tubu Tree', () => {
    const text = defaultLegalContent('khieu-nai', FULL, { hotline: '0900 111 222', email: 'ho-tro@example.vn' });
    expect(text).toContain('0900 111 222');
    expect(text).toContain('ho-tro@example.vn');
    for (const step of ['1. Tiếp nhận', '2. Xác nhận', '3. Xác minh', '4. Trả lời']) expect(text).toContain(step);
    expect(text).toContain('1 ngày làm việc');
    expect(text).not.toContain('gian hàng đối tác');
    expect(text).toContain(`tối đa ${LEGAL_COMPLAINT_WORKING_DAYS} ngày làm việc`);
    expect(text).toContain('Tubu Tree vẫn là đầu mối');
    expect(text).toContain('toà án');
  });

  it('điều kiện cung cấp: mức COD lấy từ hằng số, không bịa tên khu vực, nêu quyền từ chối đơn', () => {
    const text = defaultLegalContent('dieu-kien-cung-cap', FULL, SUPPORT);
    expect(text).toContain(`${LEGAL_COD_MAX_PER_PARCEL.toLocaleString('vi-VN')}đ`);
    expect(text).toContain('Ví Tubu');
    for (const reason of ['Hết hàng', 'Giá hiển thị sai rõ ràng', 'Không liên lạc được', 'dấu hiệu gian lận']) expect(text).toContain(reason);
    expect(text).toContain('hoàn lại số tiền đã trả');
  });

  it('bản tóm tắt Mini có đủ ba trang, kèm liên hệ và địa chỉ bản đầy đủ', () => {
    for (const slug of NEW_SLUGS) {
      const text = legalSummary(slug, FULL, SUPPORT, 'https://app.tubutree.com');
      expect(text, slug).toContain(`tubutree.com/chinh-sach/${slug}`);
      expect(text, slug).toContain('0984 606 774');
    }
  });
});

describe('FOOTER_POLICY_LINKS và neo tiêu đề chính sách (Bộ Công Thương, tubu-w62-01)', () => {
  it('đủ các mục Bộ Công Thương yêu cầu (giá, điều kiện cung cấp, khiếu nại) cùng điều khoản sử dụng, mỗi lối trỏ tới trang chính sách có thật', () => {
    expect(FOOTER_POLICY_LINKS.map((l) => l.label)).toEqual(['Hướng dẫn mua hàng', 'Chính sách giá', 'Thanh toán', 'Vận chuyển', 'Điều kiện cung cấp', 'Đổi trả', 'Kiểm hàng', 'Bảo mật thông tin', 'Điều khoản sử dụng', 'Khiếu nại']);
    expect(FOOTER_POLICY_LINKS.find((l) => l.label === 'Khiếu nại')).toEqual({ label: 'Khiếu nại', slug: 'khieu-nai' });
    expect(FOOTER_POLICY_LINKS).toHaveLength(10);
    for (const l of FOOTER_POLICY_LINKS) expect(LEGAL_SLUGS).toContain(l.slug);
  });
  it('neo của chân trang có thật trong bản chính sách mặc định: tiêu đề đầu tiên nhắc "đặt hàng" / "kiểm hàng" mang id đó', () => {
    for (const l of FOOTER_POLICY_LINKS.filter((x) => x.anchor)) {
      const headings = defaultLegalContent(l.slug, VARS, SUPPORT)
        .split('\n')
        .filter((line) => /^#{1,6}\s/.test(line))
        .map((line) => line.replace(/^#{1,6}\s+/, ''));
      expect(legalHeadingIds(headings), l.label).toContain(l.anchor);
    }
  });
  it('mỗi id chỉ gắn cho một tiêu đề; tiêu đề khác không có id', () => {
    expect(legalHeadingIds(['1. Giới thiệu', '3. Đặt hàng và thanh toán', 'Kiểm hàng khi nhận', 'Lại đặt hàng', 'Chính sách KIỂM HÀNG', '15. Khiếu nại và giải quyết tranh chấp', 'Gửi khiếu nại'])).toEqual([undefined, 'dat-hang', 'kiem-hang', undefined, undefined, 'khieu-nai', undefined]);
  });
});

describe('mô tả meta trang chính sách', () => {
  it('đủ dài để Google không tự dựng lại (>= 100 ký tự) và không quá 160', () => {
    for (const slug of LEGAL_SLUGS) {
      const len = LEGAL_PAGES[slug].description.length;
      expect(len, slug).toBeGreaterThanOrEqual(100);
      expect(len, slug).toBeLessThanOrEqual(160);
    }
  });
});

describe('legal — căn cứ Luật TMĐT 122/2025 và NĐ 248/2026 (W107)', () => {
  const REPEALED = [/52\/2013/, /85\/2021/, /13\/2023/];
  const WEB = 'https://app.tubutree.com';

  it('mọi bản mặc định và bản tóm tắt không dẫn nghị định đã hết hiệu lực', () => {
    for (const slug of LEGAL_SLUGS) {
      for (const text of [defaultLegalContent(slug, VARS, SUPPORT), legalSummary(slug, VARS, SUPPORT, WEB), legalSummary(slug, VARS, SUPPORT, WEB, false)]) {
        for (const re of REPEALED) expect(text, `${slug} ${re}`).not.toMatch(re);
      }
    }
  });

  it('bản nháp trong docs/legal-drafts không dẫn nghị định đã hết hiệu lực', () => {
    for (const f of ['dieu-khoan', 'bao-mat', 'doi-tra', 'van-chuyen']) {
      const text = readFileSync(resolve(__dirname, `../../../docs/legal-drafts/${f}.md`), 'utf8');
      for (const re of REPEALED) expect(text, `${f}.md ${re}`).not.toMatch(re);
    }
  });

  it('bản đổi trả: mục tóm tắt giữ đủ điều kiện của bản đầy đủ, migration ghi đúng khối đó vào bản đã lưu', () => {
    const SUMMARY = [
      '## 1. Đổi trả trong 7 ngày kể từ khi nhận hàng',
      '',
      '- Nhận khi: hàng lỗi, bể vỡ, giao sai, hết hạn, không đúng mô tả. Lý do khác: Tubu Tree xem từng trường hợp.',
      '- Không nhận khi: quá 7 ngày, hỏng do dùng hoặc bảo quản sai, đã mở nắp hoặc đã dùng mà không do lỗi sản xuất hay vận chuyển, mất tem, nhãn hoặc bao bì đến mức không xác định được là hàng của Tubu Tree, quà tặng kèm hoặc hàng ghi rõ "không đổi trả" từ trước khi bạn mua. Đơn đại lý trả cả đơn.',
      '- Cách gửi: mở đơn đã giao, bấm "Yêu cầu đổi/trả", chọn món và lý do, kèm ảnh. Tubu Tree trả lời trong 24 giờ.',
      '- Phí gửi trả: lỗi của Tubu Tree, nhà sản xuất hoặc vận chuyển thì Tubu Tree trả. Trường hợp khác bạn được báo chi phí trước khi gửi. Trả một phần đơn vì lý do khác thì phí giao đã trả không được hoàn.',
      '- Hoàn tiền: hoàn số bạn thực trả cho phần hàng được trả. Về Ví Tubu ngay khi duyệt, hoặc về tài khoản ngân hàng trong 7 ngày làm việc kể từ khi nhận lại và kiểm hàng, miễn phí. Đơn trả bằng Ví chỉ hoàn về Ví.',
      '- Điểm Xanh: điểm đã dùng cho hàng trả được hoàn, điểm đã tích từ hàng trả bị thu lại (tối đa bằng số điểm bạn đang có).',
    ].join('\n');
    const root = resolve(__dirname, '../../..');
    const draft = readFileSync(resolve(root, 'docs/legal-drafts/doi-tra.md'), 'utf8');
    expect(draft).toContain(`${SUMMARY}\n\nChính sách này do`);
    expect(draft).not.toContain('Tóm tắt nhanh');
    const sql = readFileSync(resolve(root, 'apps/api/prisma/migrations/20270101090000_doi_tra_tom_tat/migration.sql'), 'utf8');
    expect(sql).toContain(SUMMARY.replace('## 1. ', ''));
  });

  it('điều khoản mặc định không khẳng định giá đã/chưa gồm thuế, nêu tổng tiền ở bước thanh toán và có mục Khiếu nại', () => {
    const dk = defaultLegalContent('dieu-khoan', VARS, SUPPORT);
    expect(dk).not.toMatch(/đã gồm thuế|đã bao gồm thuế|chưa gồm thuế/i);
    expect(dk).toContain('tổng số tiền bạn phải trả hiện ở bước thanh toán');
    expect(dk).toContain('## 11. Khiếu nại');
    expect(dk).toContain('Khiếu nại gửi qua hotline hoặc email ở mục Liên hệ');
    expect(dk).toContain('Luật Thương mại điện tử 2025 (số 122/2025/QH15)');
    expect(dk).toContain('Nghị định 248/2026/NĐ-CP');
    expect(legalSummary('dieu-khoan', VARS, SUPPORT, WEB)).not.toMatch(/đã gồm thuế/i);
  });

  it('chỗ chủ phải điền chỉ nằm ở điều khoản nháp, mỗi chỗ ghi rõ "CHỦ ĐIỀN"; ba bài còn lại không có', () => {
    const read = (f: string) => readFileSync(resolve(__dirname, `../../../docs/legal-drafts/${f}.md`), 'utf8');
    const dk = read('dieu-khoan');
    expect(dk.match(/\[CHỦ ĐIỀN:/g)?.length).toBeGreaterThanOrEqual(4);
    expect(dk).not.toMatch(/\[(?!CHỦ ĐIỀN:)[^\]\n]*\](?!\()/); // không có chỗ giữ [ ] nào khác kiểu cũ
    for (const f of ['bao-mat', 'doi-tra', 'van-chuyen']) expect(read(f)).not.toContain('CHỦ ĐIỀN');
  });
});
