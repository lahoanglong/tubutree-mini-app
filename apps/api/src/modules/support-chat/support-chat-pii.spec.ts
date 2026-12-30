import { buildForwardText } from './forward-delivery';
import { formatForward, forwardItemLength, isForwardHeader, maskPhone } from './forward-format';
import { replyPreview } from './reply-notifier';
import { parseStaffReply } from './staff-reply-parse';

const RAW = '0900000234';
const MASKED = '09•••••234';

describe('maskPhone: ngắn tới đâu cũng không lộ cả số', () => {
  it('số 10 chữ số: giữ 2 đầu, 3 cuối', () => {
    expect(maskPhone(RAW)).toBe(MASKED);
    expect(maskPhone('84900000234')).toBe('84••••••234');
  });
  it('chuỗi từ 5 ký tự trở xuống che hết (nếu không, 2 đầu + 3 cuối chính là cả chuỗi)', () => {
    expect(maskPhone('12345')).toBe('•••••');
    expect(maskPhone('1234')).toBe('••••');
    expect(maskPhone('')).toBe('');
  });
  it('6 ký tự: vẫn che ít nhất một ký tự giữa', () => {
    expect(maskPhone('123456')).toBe('12•456');
  });
});

describe('replyPreview (chuông gửi tới màn khoá của khách): không để lộ số điện thoại nhân viên gõ tay', () => {
  it.each([
    ['0900000234', '…'],
    ['0900 000 234', '…'],
    ['0900.000.234', '…'],
    ['0900-000-234', '…'],
    ['912345678', '…'],
    ['+84 900 000 234', '+…'],
  ])('số %s được thay bằng dấu …', (phone, shown) => {
    const out = replyPreview(`Gọi ${phone} nhé`, null);
    expect(out).toBe(`Gọi ${shown} nhé`);
  });
  it('hai số trong một câu: che cả hai', () => {
    expect(replyPreview('Gọi 0900 000 234 hoặc 0901 000 235 nhé', null)).toBe('Gọi … hoặc … nhé');
  });
  it('ngưỡng: dãy 8 chữ số bị che, dãy 7 chữ số (không phải số điện thoại) giữ nguyên', () => {
    expect(replyPreview('đơn 12345678 ok', null)).toBe('đơn … ok');
    expect(replyPreview('đơn 1234567 ok', null)).toBe('đơn 1234567 ok');
  });
  it('gộp xuống dòng và khoảng trắng thừa thành một dấu cách, cắt hai đầu', () => {
    expect(replyPreview('  dòng 1\n\n  dòng 2\t\tdòng 3  ', null)).toBe('dòng 1 dòng 2 dòng 3');
  });
});

describe('isForwardHeader: chỉ đầu tin do cầu nối dựng mới bị coi là dội lại', () => {
  it('đúng dạng #MÃ · (mã 4 ký tự trong bảng chữ nhân viên gõ được)', () => {
    expect(isForwardHeader('#K7Q2 · Lan · 09•••••234')).toBe(true);
    expect(isForwardHeader('#K7Q2 · ')).toBe(true);
  });
  it.each([
    ['chữ thường', '#k7q2 · Lan'],
    ['có số 0', '#K0Q2 · Lan'],
    ['có số 1', '#K1Q2 · Lan'],
    ['có chữ I', '#KIQ2 · Lan'],
    ['có chữ O', '#KOQ2 · Lan'],
    ['thiếu dấu cách sau chấm giữa', '#K7Q2 ·Lan'],
    ['mã 5 ký tự', '#K7Q2X · Lan'],
    ['mã 3 ký tự', '#K7Q · Lan'],
    ['có khoảng trắng đầu', ' #K7Q2 · Lan'],
    ['không có dấu #', 'K7Q2 · Lan'],
    ['dùng gạch ngang thay chấm giữa', '#K7Q2 - Lan'],
  ])('%s: không phải đầu tin chuyển', (_name, text) => {
    expect(isForwardHeader(text)).toBe(false);
  });
  it('đầu tin do formatForward dựng luôn khớp', () => {
    const text = formatForward({ code: 'K7Q2', name: 'Lan', phone: RAW, tier: null, context: null, items: [{ body: 'a', imageUrl: null }] });
    expect(isForwardHeader(text)).toBe(true);
  });
});

describe('forwardItemLength: số ký tự một tin đóng góp vào hạn mức 3.000 của tin nhóm', () => {
  it('chữ + 1 (dòng xuống)', () => {
    expect(forwardItemLength({ body: 'abc', imageUrl: null })).toBe(4);
    expect(forwardItemLength({ body: '', imageUrl: null })).toBe(1);
  });
  it('ảnh tính cả dòng "Ảnh: <url>"', () => {
    expect(forwardItemLength({ body: '', imageUrl: 'https://x/a.jpg' })).toBe('Ảnh: https://x/a.jpg'.length + 1);
    expect(forwardItemLength({ body: 'abc', imageUrl: 'https://x/a.jpg' })).toBe(3 + 'Ảnh: https://x/a.jpg'.length + 1);
  });
});

describe('parseStaffReply: mã hội thoại không có chữ số 0 và 1', () => {
  it('#A1B2 và #A0B2 không phải mã: không tách, nội dung giữ nguyên', () => {
    expect(parseStaffReply('#A1B2 chào')).toEqual({ code: null, body: '#A1B2 chào' });
    expect(parseStaffReply('#A0B2 chào')).toEqual({ code: null, body: '#A0B2 chào' });
  });
  it('mã sau khoảng trắng hoặc xuống dòng đầu câu vẫn nhận', () => {
    expect(parseStaffReply('\n  #k7q2\nDạ vâng')).toEqual({ code: 'K7Q2', body: 'Dạ vâng' });
  });
});

describe('buildForwardText: nội dung đăng lên nhóm Zalo', () => {
  const conv = { userId: 'u1', code: 'K7Q2' };
  const m = (id: string, body: string, context: unknown = null) => ({ id, body, imageUrl: null, context }) as never;
  const build = (user: unknown, messages: never[]) => {
    const prisma: any = { user: { findUnique: jest.fn().mockResolvedValue(user) } };
    return buildForwardText(prisma, conv, messages);
  };

  it('SĐT trên đầu tin bị che, số đầy đủ không xuất hiện ở đâu trong tin', async () => {
    const text = await build({ fullName: 'Lan', phone: RAW, phoneVerifiedAt: new Date(), tier: null }, [m('1', 'cần hỗ trợ đơn')]);
    expect(text.split('\n')[0]).toBe(`#K7Q2 · Lan · ${MASKED}`);
    expect(text).not.toContain(RAW);
  });

  it('số khách tự khai (chưa xác minh): đầu tin nói rõ, vẫn che số và vẫn nhận ra là tin chuyển', async () => {
    const text = await build({ fullName: 'Lan', phone: RAW, phoneVerifiedAt: null, tier: { name: 'Vàng' } }, [m('1', 'đơn của tôi đâu')]);
    expect(text.split('\n')[0]).toBe(`#K7Q2 · Lan · ${MASKED} (số tự khai) · Hạng Vàng`);
    expect(text).not.toContain(RAW);
    expect(isForwardHeader(text)).toBe(true);
  });

  it('ngữ cảnh lấy từ tin MỚI NHẤT có ngữ cảnh, không phải tin đầu', async () => {
    const text = await build({ fullName: 'Lan', phone: RAW, tier: null }, [
      m('1', 'a', { orderCode: 'TB-CU' }),
      m('2', 'b'),
      m('3', 'c', { orderCode: 'TB-MOI' }),
      m('4', 'd'),
    ]);
    expect(text).toContain('Về đơn TB-MOI');
    expect(text).not.toContain('TB-CU');
  });

  it('không tin nào có ngữ cảnh: không có dòng "Về ..."', async () => {
    const text = await build({ fullName: 'Lan', phone: RAW, tier: null }, [m('1', 'a'), m('2', 'b')]);
    expect(text).not.toContain('Về ');
  });

  it('khách chưa có tên hoặc tên rỗng: ghi "Khách", không để trống giữa dấu chấm', async () => {
    const phoneVerifiedAt = new Date();
    expect((await build({ fullName: null, phone: RAW, phoneVerifiedAt, tier: null }, [m('1', 'a')])).split('\n')[0]).toBe(`#K7Q2 · Khách · ${MASKED}`);
    expect((await build({ fullName: '', phone: RAW, phoneVerifiedAt, tier: null }, [m('1', 'a')])).split('\n')[0]).toBe(`#K7Q2 · Khách · ${MASKED}`);
  });

  it('không tra được khách (đã xoá) hoặc khách chưa có SĐT: không có phần SĐT, không in "null" hay "undefined"', async () => {
    const gone = await build(null, [m('1', 'a')]);
    expect(gone.split('\n')[0]).toBe('#K7Q2 · Khách');
    const noPhone = await build({ fullName: 'Lan', phone: null, tier: null }, [m('1', 'a')]);
    expect(noPhone.split('\n')[0]).toBe('#K7Q2 · Lan');
    expect(gone + noPhone).not.toMatch(/null|undefined/);
  });

  it('hạng thành viên ghi "Hạng <tên>"', async () => {
    const text = await build({ fullName: 'Lan', phone: RAW, phoneVerifiedAt: new Date(), tier: { name: 'Vàng' } }, [m('1', 'a')]);
    expect(text.split('\n')[0]).toBe(`#K7Q2 · Lan · ${MASKED} · Hạng Vàng`);
  });

  // LỖI THẬT (pool P-T1-801): fullName nhập tự do (tối đa 120 ký tự, không chặn chữ số) đi nguyên văn lên đầu tin nhóm Zalo.
  // Khách đặt tên là số điện thoại của mình thì che SĐT bằng maskPhone vô tác dụng. it.failing: đỏ-mong-đợi tới khi sửa, sửa xong
  // jest báo "expected to fail" để bỏ .failing.
  it.failing('tên khách là chính số điện thoại: đầu tin nhóm vẫn không được chứa số đầy đủ', async () => {
    const text = await build({ fullName: RAW, phone: RAW, tier: null }, [m('1', 'a')]);
    expect(text.split('\n')[0]).not.toContain(RAW);
  });
});
