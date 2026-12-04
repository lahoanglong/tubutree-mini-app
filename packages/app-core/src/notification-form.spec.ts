import { describe, expect, it } from 'vitest';
import { buildNotificationForm, countNotificationFormGaps } from './notification-form';

const SITE = 'https://app.tubutree.com/';

describe('buildNotificationForm (Mẫu 01 điền sẵn)', () => {
  it('Tubu Tree mặc định: điền tên, MST, địa chỉ, số ĐKDN = MST, ngày/nơi cấp của Tubu; người đại diện chưa nhập thì để chờ điền, không bịa', () => {
    const md = buildNotificationForm({ siteUrl: SITE });
    expect(md).toContain('Tên chủ quản: CÔNG TY TNHH TUBU TREE');
    expect(md).toContain('Mã số thuế: 0319585995');
    expect(md).toContain('Số 33, đường 1B, phường Long Bình');
    expect(md).toContain('số 0319585995, cấp ngày 09/06/2026, nơi cấp TP.HCM');
    expect(md).toContain('Người đại diện theo pháp luật: [CHƯA CÓ: họ tên người đại diện');
    expect(md).toContain('Địa chỉ website: https://app.tubutree.com');
    expect(md).not.toContain('https://app.tubutree.com//');
  });

  it('có người đại diện thì điền ở Phần 1 và ở phần cam kết', () => {
    const md = buildNotificationForm({ siteUrl: SITE, company: { representative: 'Nguyễn Văn A' } });
    expect(md).toContain('Người đại diện theo pháp luật: Nguyễn Văn A');
    expect(md).toContain('Người đại diện ký: Nguyễn Văn A');
    expect(md).not.toContain('họ tên người đại diện, nhập ở Quản trị');
  });

  it('công ty khác chưa nhập số giấy/ngày/nơi cấp: không mượn dữ liệu của Tubu Tree, để chờ điền', () => {
    const md = buildNotificationForm({ siteUrl: SITE, company: { legalName: 'Công ty ABC', taxCode: '0100000001', address: '1 Đường X' } });
    expect(md).toContain('Tên chủ quản: Công ty ABC');
    expect(md).toContain('số [CHƯA CÓ: số giấy chứng nhận ĐKDN], cấp ngày [CHƯA CÓ: ngày cấp], nơi cấp [CHƯA CÓ: nơi cấp]');
    expect(md).not.toContain('09/06/2026');
    expect(md).not.toContain('TUBU TREE');
  });

  it('admin đã nhập số, ngày, nơi cấp thì dùng đúng giá trị đó', () => {
    const md = buildNotificationForm({ siteUrl: SITE, company: { registrationNumber: '0319585995-001', registrationDate: '01/02/2027', registrationPlace: 'Sở Tài chính TP.HCM' } });
    expect(md).toContain('số 0319585995-001, cấp ngày 01/02/2027, nơi cấp Sở Tài chính TP.HCM');
  });

  it('năm trang chính sách có link theo địa chỉ website; thiếu địa chỉ website thì ghi chờ điền, không dựng link giả', () => {
    const md = buildNotificationForm({ siteUrl: SITE });
    for (const slug of ['dieu-khoan', 'bao-mat', 'doi-tra', 'van-chuyen', 'thanh-toan']) expect(md).toContain(`https://app.tubutree.com/chinh-sach/${slug}`);
    const none = buildNotificationForm({ siteUrl: '  ' });
    expect(none).not.toContain('/chinh-sach/dieu-khoan\n');
    expect(none).toContain('[CHƯA CÓ: địa chỉ website]');
  });

  it('ô không có trong cấu hình (chủ tên miền, hosting, logo, người vận hành, ngành hàng, ngày nộp) luôn là ô chờ điền; đếm đúng số ô', () => {
    const md = buildNotificationForm({ siteUrl: SITE, company: { representative: 'Nguyễn Văn A' } });
    for (const g of ['tên người hoặc tổ chức đứng tên tên miền', 'tên đơn vị hosting', 'tệp logo', 'họ tên, chức danh, liên hệ', 'ngành hàng', 'ngày nộp']) expect(md).toContain(`[CHƯA CÓ: ${g}`);
    expect(countNotificationFormGaps(md)).toBe(8);
    expect(countNotificationFormGaps('không có gì')).toBe(0);
  });

  it('liên hệ lấy từ cấu hình, thiếu thì dùng mặc định đang hiện ở web', () => {
    expect(buildNotificationForm({ siteUrl: SITE, hotline: '0900 000 000', email: 'a@b.vn' })).toContain('Email nhận thông tin: a@b.vn');
    expect(buildNotificationForm({ siteUrl: SITE })).toContain('Điện thoại: 0984 606 774');
  });

  it('nêu rõ đây là bản chưa đối chiếu biểu mẫu gốc và chọn đúng thủ tục "Thông báo"', () => {
    const md = buildNotificationForm();
    expect(md).toContain('chưa đối chiếu biểu mẫu gốc');
    expect(md).toContain('- [x] Thông báo');
    expect(md).toContain('- [ ] Chấm dứt thông báo');
  });
});
